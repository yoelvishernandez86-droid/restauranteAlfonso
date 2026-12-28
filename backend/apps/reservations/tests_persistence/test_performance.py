"""Mediciones reproducibles en test_ PostgreSQL, sin umbrales de tiempo frágiles.

Ejecutar: python manage.py test --tag performance --verbosity 2.
Genera histórico mediante servicios reales; nunca utiliza datos de desarrollo.
"""
import json
from datetime import timedelta
from statistics import median
from time import perf_counter
from unittest.mock import patch
from uuid import uuid4

from django.db import connection
from django.test import tag
from django.test.utils import CaptureQueriesContext

from apps.reservations.domain.types import TablePreference
from apps.reservations.domain.dates import get_local_date_key
from apps.reservations.models import Reservation
from apps.reservations.public_services import public_slots, public_tables
from apps.reservations.selectors import compatibility_inputs
from apps.reservations.services import (
    ReservationSelection, arrive_reservation, complete_reservation, create_reservation,
)
from apps.staff.services import agenda
from apps.tables.selectors import configuration_to_domain

from .support import CONTACT, DAY, REFERENCE, PersistenceCase


@tag("performance")
class ReservationPerformanceTests(PersistenceCase):
    history_size = 1000
    repeats = 7

    def measure(self, action):
        action()  # Calienta conexión, permisos e importaciones fuera de las muestras.
        samples, counts, result = [], [], None
        for _ in range(self.repeats):
            started = perf_counter()
            with CaptureQueriesContext(connection) as queries:
                result = action()
            samples.append((perf_counter() - started) * 1000)
            counts.append(len(queries))
        self.assertEqual(len(set(counts)), 1)
        return {"median_ms": round(median(samples), 3), "max_ms": round(max(samples), 3), "queries": counts[0]}, result

    def record_visit(self, day, *, time="13:00", finished=False):
        selection = ReservationSelection(day, time, 2, TablePreference())
        result = create_reservation(self.restaurant.pk, selection, CONTACT, context=self.context,
                                    idempotency_key=uuid4().hex, origin="phone")
        if finished:
            arrive_reservation(self.restaurant.pk, result.reservation_id, **self.command_kwargs())
            complete_reservation(self.restaurant.pk, result.reservation_id, **self.command_kwargs(revision=2))

    def test_queries_remain_bounded_with_daily_agenda_and_growing_history(self):
        configuration = configuration_to_domain(self.restaurant.active_configuration)
        actions = {
            "slots": lambda: public_slots(DAY, 2),
            "tables": lambda: public_tables(DAY, "13:00", 2, TablePreference()),
            "agenda": lambda: agenda(self.context, date=DAY),
            "configuration_compatibility": lambda: compatibility_inputs(self.restaurant.pk, configuration, REFERENCE),
        }
        self.record_visit(DAY)
        before = {name: self.measure(action)[0] for name, action in actions.items()}
        # 24 visitas del día bajo configuración efectiva (2 por franja de 30m).
        slots = public_slots(DAY, 2)["slots"]
        times = [slot["time"] for slot in slots]
        for i in range(1, 24):
            self.record_visit(DAY, time=times[i // configuration.reservation.max_reservations_per_slot])
        daily = {name: self.measure(action)[0] for name, action in actions.items()}
        started = perf_counter()
        for offset in range(3, self.history_size + 3):
            reference = REFERENCE - timedelta(days=offset)
            with patch("django.utils.timezone.now", return_value=reference):
                self.record_visit(reference.date().isoformat(), finished=True)
        seed_seconds = round(perf_counter() - started, 3)
        after = {name: self.measure(action)[0] for name, action in actions.items()}
        for name in actions:
            self.assertEqual(after[name]["queries"], daily[name]["queries"], name)
            # La agenda y disponibilidad precargan recursos en consultas constantes.
            self.assertLessEqual(after[name]["queries"], before[name]["queries"] + 2, name)
        self.assertEqual(Reservation.objects.count(), self.history_size + 24)
        with patch("apps.reservations.selectors.get_local_date_key", wraps=get_local_date_key) as civil_dates:
            compatibility_inputs(self.restaurant.pk, configuration, REFERENCE)
        # Una fecha del reloj + visitas actuales + el margen conservador reciente.
        # Detecta la regresión aunque el número de consultas SQL siga constante.
        self.assertLessEqual(civil_dates.call_count, 26)
        current = agenda(self.context, date=DAY)
        unchanged_metrics, unchanged = self.measure(lambda: agenda(self.context, date=DAY, known_date=DAY, known_revision=current["availability_revision"]))
        self.assertTrue(unchanged["unchanged"])
        self.assertEqual(unchanged["reservations"], [])
        self.assertLess(unchanged_metrics["queries"], after["agenda"]["queries"])
        # Conserva planes del PostgreSQL real, sin forzar índices ni cambiar planner.
        plans = {
            "agenda": Reservation.objects.filter(restaurant=self.restaurant, local_date=DAY).order_by("local_time").explain(),
            "arrivals": Reservation.objects.filter(restaurant=self.restaurant, starts_at__gte=REFERENCE-timedelta(days=2)).explain(),
        }
        with connection.cursor() as cursor:
            cursor.execute("SHOW server_version")
            postgres = cursor.fetchone()[0]
        print("\nPERFORMANCE " + json.dumps({"postgres": postgres, "historical_visits": self.history_size,
              "daily_visits": 24, "repeats": self.repeats, "seed_seconds": seed_seconds,
              "compatibility_civil_dates_processed": civil_dates.call_count,
              "one_visit": before, "daily": daily, "with_history": after,
              "unchanged_agenda": unchanged_metrics, "plans": plans}, sort_keys=True), flush=True)
