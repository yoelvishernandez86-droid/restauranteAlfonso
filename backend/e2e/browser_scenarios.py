"""Ejecución explícita: manage.py test e2e.browser_scenarios.

LiveServerTestCase crea la base test_ de PostgreSQL, levanta Django y ejecuta
React/Vite/Chromium. Nunca reutiliza la base de desarrollo para las reservas.
"""

import json
import os
from pathlib import Path
import socket
import subprocess
from uuid import uuid4
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from urllib.error import URLError
from urllib.request import urlopen

from django.test import Client, LiveServerTestCase, override_settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core.cache import cache
from django.utils import timezone
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode
from apps.accounts.models import InstitutionalDevice
from apps.accounts.tokens import email_verification_token

from apps.reservations.models import IdempotencyRecord, Reservation, ReservationEvent, ResourceBlock
from apps.reservations.services import validate_reservation_projection
from apps.tables.services import initialize_restaurant


def run_browser_scenarios(case, extra_environment=None):
    # Django recrea la BD entre casos, pero no la caché. Los contadores de otro
    # recorrido no deben contaminar este; se conservan las tasas reales y las
    # pruebas específicas de límites, sin excepciones en los endpoints.
    cache.clear()
    frontend = Path(__file__).resolve().parents[2] / "frontend"
    case.assertTrue((frontend / "node_modules/@playwright/test").is_dir(), "Ejecuta npm ci en frontend y playwright install chromium.")
    with socket.socket() as available:
        available.bind(("127.0.0.1", 0))
        port = available.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    with TemporaryDirectory(prefix="alfonso-e2e-") as temporary:
        report = Path(temporary) / "confirmations.jsonl"
        environment = os.environ | (extra_environment or {}) | {"DJANGO_PROXY_TARGET": case.live_server_url, "ALFONSO_E2E_BASE_URL": origin, "ALFONSO_E2E_RESULT_FILE": str(report)}
        with (Path(temporary) / "vite.log").open("w+") as log:
            process = subprocess.Popen(["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", str(port), "--strictPort"], cwd=frontend, env=environment, stdout=log, stderr=subprocess.STDOUT)
            try:
                deadline = monotonic() + 25
                while True:
                    try:
                        with urlopen(origin, timeout=1) as response:
                            case.assertEqual(response.status, 200)
                        break
                    except (URLError, TimeoutError):
                        if process.poll() is not None or monotonic() >= deadline:
                            log.seek(0)
                            case.fail("No se pudo iniciar Vite: " + log.read())
                        sleep(0.1)
                with override_settings(REVIEWS_FRONTEND_ORIGIN=origin):
                    result = subprocess.run(["npm", "run", "test:e2e:live"], cwd=frontend, env=environment, capture_output=True, text=True, timeout=240)
                case.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                confirmations = [json.loads(line) for line in report.read_text().splitlines()]
            finally:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
    return confirmations


class RealReservationBrowserTests(LiveServerTestCase):
    host = "127.0.0.1"

    def test_desktop_and_mobile_confirm_and_recover_real_commits(self):
        restaurant = initialize_restaurant()
        revision = restaurant.availability_revision
        customer = get_user_model().objects.create_user(username="cliente-e2e-existente")
        client = Client()
        client.force_login(customer)
        confirmations = run_browser_scenarios(self, {"ALFONSO_E2E_CUSTOMER_SESSION": client.cookies["sessionid"].value})
        self.assertEqual(len(confirmations), 10)
        self.assertEqual(len({entry["id"] for entry in confirmations}), 10)
        self.assertEqual(sum(entry["registered"] for entry in confirmations), 2)
        self.assertEqual((Reservation.objects.count(), ResourceBlock.objects.count(), ReservationEvent.objects.count(), IdempotencyRecord.objects.count()), (10, 10, 10, 10))
        for entry in confirmations:
            reservation = Reservation.objects.get(pk=entry["id"])
            validate_reservation_projection(reservation)
            self.assertEqual(reservation.status, "confirmed")
            self.assertEqual(reservation.origin, "online")
            owner_id = customer.pk if entry["registered"] else None
            self.assertEqual(reservation.customer_user_id, owner_id)
            self.assertEqual(reservation.created_by_id, owner_id)
            self.assertEqual(reservation.starts_at.isoformat(), entry["starts_at"])
            self.assertEqual(reservation.ends_at.isoformat(), entry["ends_at"])
            self.assertEqual(reservation.public_code, entry["confirmation_code"])
            self.assertEqual(list(reservation.resource_block.allocations.order_by("position").values_list("table__engine_id", flat=True)), entry["table_ids"])
            self.assertEqual(reservation.normalized_phone, "+34600123456")
        restaurant.refresh_from_db()
        self.assertEqual(restaurant.availability_revision, revision + 10)


class RealStaffBrowserTests(LiveServerTestCase):
    host = "127.0.0.1"

    def test_tablet_and_mobile_operate_real_public_and_staff_reservations(self):
        from unittest.mock import patch
        from apps.reservations.models import Occupancy, OccupancyEvent
        from apps.reservations.tests_persistence.support import REFERENCE

        restaurant = initialize_restaurant()
        revision = restaurant.availability_revision
        password = uuid4().hex
        user = get_user_model().objects.create_user(username="encargado-e2e", email="encargado-e2e@example.test", identity_kind="manager", password=password)
        user.user_permissions.add(*Permission.objects.filter(codename__in=["operate_reservation", "manage_institutional_access"]))
        # 14:30 en Canarias: la reserva pública empieza a las 15:30 y la manual
        # a las 15:00, de modo que la asignación automática separa sus mesas.
        reference = REFERENCE.replace(hour=13, minute=30)
        with patch("django.utils.timezone.now", return_value=reference):
            reports = run_browser_scenarios(self, {
                "ALFONSO_E2E_STAFF_ONLY": "1", "ALFONSO_E2E_STAFF_USERNAME": user.username,
                "ALFONSO_E2E_STAFF_PASSWORD": password,
            })
        self.assertEqual(len(reports), 2)
        self.assertEqual((Reservation.objects.count(), ResourceBlock.objects.count(), ReservationEvent.objects.count(), IdempotencyRecord.objects.count()), (4, 6, 12, 12))
        self.assertEqual((Occupancy.objects.count(), OccupancyEvent.objects.count()), (2, 4))
        for report in reports:
            manual = Reservation.objects.get(pk=report["manual_id"])
            public = Reservation.objects.get(pk=report["public_id"])
            self.assertEqual((manual.status, manual.revision, manual.origin, manual.created_by_id), ("completed", 4, "staff_manual", InstitutionalDevice.objects.get(user_id=manual.created_by_id).user_id))
            self.assertEqual((manual.original_name, manual.contact_name), ("Cliente del personal", "Contacto actualizado"))
            self.assertEqual(manual.local_time, "16:00")
            self.assertEqual((manual.local_date, public.local_date), (reference.date(), reference.date()))
            self.assertIsNone(manual.customer_user_id)
            self.assertFalse(manual.resource_block.blocks_availability)
            physical = Occupancy.objects.get(reservation=manual)
            self.assertEqual((physical.started_at, physical.estimated_end_at, physical.ended_at, physical.revision),
                             (reference, manual.ends_at, reference, 2))
            self.assertEqual(physical.events.count(), 2)
            self.assertFalse(physical.resource_block.blocks_availability)
            self.assertEqual((public.status, public.revision, public.origin), ("cancelled", 2, "online"))
            self.assertIsNone(public.created_by_id)
            self.assertIsNone(public.customer_user_id)
            for booking in (manual, public):
                validate_reservation_projection(booking)
                self.assertEqual(booking.events.count(), booking.revision)
            self.assertEqual(report["edit_attempts"], 2)
        restaurant.refresh_from_db()
        self.assertEqual(restaurant.availability_revision, revision + 12)


class RealOccupancyBrowserTests(LiveServerTestCase):
    host = "127.0.0.1"

    def test_tablet_and_mobile_recover_and_operate_actual_occupancy_with_real_reservations(self):
        from unittest.mock import patch
        from apps.reservations.domain.types import TablePreference
        from apps.reservations.models import Occupancy, OccupancyEvent
        from apps.reservations.services import ReservationContact, ReservationSelection, create_reservation, reservation_snapshot
        from apps.reservations.tests_persistence.support import REFERENCE
        from core.actors import ActorContext

        with patch("django.utils.timezone.now", return_value=REFERENCE.replace(hour=12)):
            restaurant = initialize_restaurant()
            password = uuid4().hex + "-TestOnly!"
            manager = get_user_model().objects.create_user(username="manager-occupancy-e2e", identity_kind="manager", password=password)
            manager.user_permissions.add(*Permission.objects.filter(codename__in=["operate_reservation", "manage_institutional_access"]))
            fixtures, originals = {}, {}
            for project, table in (("tablet", 1), ("mobile", 7)):
                result = create_reservation(restaurant.pk,
                    ReservationSelection(REFERENCE.date().isoformat(), "14:00", 2, TablePreference("specific", table)),
                    ReservationContact("Llegada real " + project, "+34 600 123 456"),
                    context=ActorContext(session_id=uuid4()), idempotency_key=uuid4().hex)
                booking = Reservation.objects.get(pk=result.reservation_id)
                originals[str(booking.pk)] = reservation_snapshot(booking)
                fixtures[project] = {"reservation": str(booking.pk), "code": booking.public_code, "table": table, "extra": table + 1}
            restaurant.refresh_from_db()
            revision = restaurant.availability_revision
            reports = run_browser_scenarios(self, {"ALFONSO_E2E_OCCUPANCY_ONLY": "1",
                "ALFONSO_E2E_STAFF_USERNAME": manager.username, "ALFONSO_E2E_STAFF_PASSWORD": password,
                "ALFONSO_E2E_OCCUPANCY_FIXTURES": json.dumps(fixtures)})
        self.assertEqual(len(reports), 2)
        self.assertEqual((Reservation.objects.count(), Occupancy.objects.count(), ResourceBlock.objects.count()), (2, 4, 6))
        self.assertEqual((ReservationEvent.objects.count(), OccupancyEvent.objects.count(), IdempotencyRecord.objects.count()), (6, 14, 16))
        self.assertFalse(ResourceBlock.objects.filter(blocks_availability=True).exists())
        for report in reports:
            booking = Reservation.objects.get(pk=report["reservation_id"])
            current, original = reservation_snapshot(booking), originals[str(booking.pk)]
            for field in ("starts_at", "ends_at", "guest_count", "original_name", "original_phone", "assignment"):
                self.assertEqual(current[field], original[field])
            self.assertEqual((booking.status, booking.revision, booking.events.count()), ("completed", 3, 3))
            validate_reservation_projection(booking)
            linked = Occupancy.objects.get(pk=report["occupancy_id"])
            walkin = Occupancy.objects.get(pk=report["walkin_id"])
            self.assertEqual((linked.reservation_id, linked.revision, walkin.reservation_id, walkin.revision), (booking.pk, 2, None, 5))
            self.assertEqual(walkin.events.count(), 5)
            self.assertEqual(report["attempts"], 2)
            self.assertEqual(InstitutionalDevice.objects.get(user_id=walkin.created_by_id).user_id, linked.created_by_id)
        restaurant.refresh_from_db()
        self.assertEqual(restaurant.availability_revision, revision + 14)


class RealAccountsBrowserTests(LiveServerTestCase):
    host = "127.0.0.1"

    def test_customer_accounts_and_separate_institutional_and_manager_access(self):
        from django.test import override_settings
        initialize_restaurant()
        password = uuid4().hex + "-TestOnly!"
        fixtures = {}
        for project in ("desktop", "mobile"):
            user = get_user_model().objects.create_user(username=f"customer-{project}", email=f"customer-{project}@example.test",
                password=password, first_name="Carlos", last_name="Pérez", mobile="+34 600 123 456")
            fixtures[project] = {"email": user.email, "password": password,
                "uid": urlsafe_base64_encode(force_bytes(user.pk)), "token": email_verification_token.make_token(user)}
        manager = get_user_model().objects.create_user(username="manager-accounts-e2e", email="manager-accounts@example.test", identity_kind="manager", password=password)
        manager.user_permissions.add(*Permission.objects.filter(codename__in=["operate_reservation", "view_reservation_history",
            "manage_institutional_access", "view_customer_accounts", "correct_no_show"]))
        with override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend"):
            reports = []
            # Cada proyecto representa clientes independientes. Se reinicia la
            # caché entre proyectos, conservando los límites reales dentro de cada recorrido.
            for project in ("desktop", "mobile"):
                reports.extend(run_browser_scenarios(self, {"ALFONSO_E2E_ACCOUNTS_ONLY": "1", "ALFONSO_E2E_PROJECT": project,
                    "ALFONSO_E2E_CUSTOMERS": json.dumps(fixtures), "ALFONSO_E2E_MANAGER_EMAIL": manager.email,
                    "ALFONSO_E2E_MANAGER_PASSWORD": password}))
        self.assertEqual(len(reports), 4)
        for report in reports:
            if report["type"] == "customer":
                user = get_user_model().objects.get(email=report["email"])
                reservation = Reservation.objects.get(pk=report["id"])
                self.assertEqual((reservation.customer_user_id, reservation.status, reservation.revision), (user.pk, "cancelled", 3))
                self.assertEqual((user.get_full_name(), user.mobile), ("Carlos Pérez", "+34 600 123 456"))
                self.assertEqual((reservation.original_name, reservation.contact_name), ("María Pérez", "María Actualizada"))
                self.assertEqual((reservation.events.count(), reservation.idempotency_records.count()), (3, 3))
                self.assertEqual(report["attempts"], 2)
                self.assertTrue(get_user_model().objects.filter(email=report["registered_email"], identity_kind="customer").exists())
            else:
                device = InstitutionalDevice.objects.get(pk=report["device"])
                self.assertEqual(device.user_id, report["actor"])
                self.assertEqual(device.events.count(), 3)
                self.assertFalse(device.user.has_usable_password())
                self.assertFalse(device.user.has_perm("accounts.manage_institutional_access"))


class RealReviewsBrowserTests(LiveServerTestCase):
    host = "127.0.0.1"

    def test_tablet_and_mobile_send_private_comments_manage_and_revoke_real_qr(self):
        from xml.etree import ElementTree
        from apps.reviews.models import Review, ReviewQR

        restaurant = initialize_restaurant()
        revision = restaurant.availability_revision
        started = timezone.now()
        password = uuid4().hex + "-TestOnly!"
        manager = get_user_model().objects.create_user(username="manager-reviews-e2e", email="manager-reviews@example.test",
            identity_kind="manager", password=password)
        manager.user_permissions.add(*Permission.objects.filter(codename__in=["operate_reservation", "manage_reviews"]))
        reports = run_browser_scenarios(self, {"ALFONSO_E2E_REVIEWS_ONLY": "1",
            "ALFONSO_E2E_MANAGER_EMAIL": manager.email, "ALFONSO_E2E_MANAGER_PASSWORD": password})
        self.assertEqual(len(reports), 2)
        self.assertEqual((Review.objects.count(), ReviewQR.objects.count(), get_user_model().objects.count()), (2, 1, 1))
        self.assertEqual((Reservation.objects.count(), ResourceBlock.objects.count()), (0, 0))
        qr = ReviewQR.objects.get()
        self.assertEqual((qr.active, qr.revision, qr.updated_by_id), (False, 6, manager.pk))
        for report in reports:
            row = Review.objects.get(pk=report["id"])
            self.assertEqual((row.name, row.status, row.revision, row.managed_by_id), (report["name"], "archived", 3, manager.pk))
            self.assertIn(row.qr_revision, (1, 4))
            self.assertGreaterEqual(row.created_at, started)
            self.assertEqual(report["attempts"], 2)
            self.assertEqual(ElementTree.parse(report["svg_path"]).getroot().tag, "{http://www.w3.org/2000/svg}svg")
        restaurant.refresh_from_db()
        self.assertEqual(restaurant.availability_revision, revision)


class RealManagerConfigurationBrowserTests(LiveServerTestCase):
    host = "127.0.0.1"

    def test_tablet_and_mobile_validate_activate_audit_and_recover_real_configuration(self):
        from apps.tables.models import Restaurant, RestaurantConfigurationVersion
        from apps.reservations.api.serializers import ConfirmationSerializer
        from apps.reservations.services import reservation_snapshot

        restaurant = initialize_restaurant()
        revision = restaurant.availability_revision
        password = uuid4().hex + "-TestOnly!"
        manager = get_user_model().objects.create_user(username="manager-configuration-e2e",
            email="manager-configuration@example.test", identity_kind="manager", password=password)
        manager.user_permissions.add(*Permission.objects.filter(codename__in=[
            "operate_reservation", "view_reservation_history", "manage_configuration"]))
        reports = run_browser_scenarios(self, {"ALFONSO_E2E_CONFIGURATION_ONLY": "1",
            "ALFONSO_E2E_MANAGER_EMAIL": manager.email, "ALFONSO_E2E_MANAGER_PASSWORD": password})
        self.assertEqual(len(reports), 2)
        self.assertEqual(RestaurantConfigurationVersion.objects.count(), 5)
        self.assertEqual(RestaurantConfigurationVersion.objects.filter(activated_at__isnull=False).count(), 3)
        self.assertEqual(Reservation.objects.count(), 2)
        for report in reports:
            booking = Reservation.objects.get(pk=report["original"]["id"])
            self.assertEqual(dict(ConfirmationSerializer(reservation_snapshot(booking)).data), report["original"])
            self.assertEqual((booking.revision, booking.events.count(), booking.status), (1, 1, "confirmed"))
            version = RestaurantConfigurationVersion.objects.get(pk=report["version_id"])
            self.assertEqual((version.created_by_id, version.activated_by_id), (manager.pk, manager.pk))
            self.assertEqual(version.activation_reason, report["reason"])
            self.assertEqual(version.duration_minutes, report["duration"])
            self.assertEqual(version.inventory.get(table__engine_id=20).normal_chair_count, report["chairs"])
            validate_reservation_projection(booking)
        restaurant = Restaurant.objects.get(pk=restaurant.pk)
        self.assertEqual(restaurant.availability_revision, revision + 4)
        self.assertEqual(restaurant.active_configuration_id, reports[-1]["version_id"])
