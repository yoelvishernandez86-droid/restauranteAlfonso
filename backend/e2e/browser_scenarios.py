"""Ejecución explícita: manage.py test e2e.browser_scenarios.

LiveServerTestCase crea la base test_ de PostgreSQL, levanta Django y ejecuta
React/Vite/Chromium. Nunca reutiliza la base de desarrollo para las reservas.
"""

import json
import os
from pathlib import Path
import socket
import subprocess
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from urllib.error import URLError
from urllib.request import urlopen

from django.test import LiveServerTestCase

from apps.reservations.models import IdempotencyRecord, Reservation, ReservationEvent, ResourceBlock
from apps.reservations.services import validate_reservation_projection
from apps.tables.services import initialize_restaurant


class RealReservationBrowserTests(LiveServerTestCase):
    host = "127.0.0.1"

    def test_desktop_and_mobile_confirm_and_recover_real_commits(self):
        restaurant = initialize_restaurant()
        revision = restaurant.availability_revision
        frontend = Path(__file__).resolve().parents[2] / "frontend"
        self.assertTrue((frontend / "node_modules/@playwright/test").is_dir(), "Ejecuta npm ci en frontend y playwright install chromium.")
        with socket.socket() as available:
            available.bind(("127.0.0.1", 0))
            port = available.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"
        with TemporaryDirectory(prefix="alfonso-e2e-") as temporary:
            report = Path(temporary) / "confirmations.jsonl"
            environment = os.environ | {"DJANGO_PROXY_TARGET": self.live_server_url, "ALFONSO_E2E_BASE_URL": origin, "ALFONSO_E2E_RESULT_FILE": str(report)}
            with (Path(temporary) / "vite.log").open("w+") as log:
                process = subprocess.Popen(["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", str(port), "--strictPort"], cwd=frontend, env=environment, stdout=log, stderr=subprocess.STDOUT)
                try:
                    deadline = monotonic() + 25
                    while True:
                        try:
                            with urlopen(origin, timeout=1) as response:
                                self.assertEqual(response.status, 200)
                            break
                        except (URLError, TimeoutError):
                            if process.poll() is not None or monotonic() >= deadline:
                                log.seek(0)
                                self.fail("No se pudo iniciar Vite: " + log.read())
                            sleep(0.1)
                    result = subprocess.run(["npm", "run", "test:e2e:live"], cwd=frontend, env=environment, capture_output=True, text=True, timeout=180)
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                    confirmations = [json.loads(line) for line in report.read_text().splitlines()]
                finally:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=5)
        self.assertEqual(len(confirmations), 6)
        self.assertEqual(len({entry["id"] for entry in confirmations}), 6)
        self.assertEqual((Reservation.objects.count(), ResourceBlock.objects.count(), ReservationEvent.objects.count(), IdempotencyRecord.objects.count()), (6, 6, 6, 6))
        for entry in confirmations:
            reservation = Reservation.objects.get(pk=entry["id"])
            validate_reservation_projection(reservation)
            self.assertEqual(reservation.status, "confirmed")
            self.assertEqual(reservation.origin, "online")
            self.assertIsNone(reservation.customer_user_id)
            self.assertIsNone(reservation.created_by_id)
            self.assertEqual(reservation.starts_at.isoformat(), entry["starts_at"])
            self.assertEqual(reservation.ends_at.isoformat(), entry["ends_at"])
            self.assertEqual(reservation.public_code, entry["confirmation_code"])
            self.assertEqual(list(reservation.resource_block.allocations.order_by("position").values_list("table__engine_id", flat=True)), entry["table_ids"])
            self.assertEqual(reservation.normalized_phone, "+34600123456")
        restaurant.refresh_from_db()
        self.assertEqual(restaurant.availability_revision, revision + 6)
