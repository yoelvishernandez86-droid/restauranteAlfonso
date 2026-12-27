"""Carreras reales con TransactionTestCase, transacciones y conexiones propias."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from queue import Queue
from threading import Barrier, Event
from time import monotonic
from unittest.mock import patch

from django.db import connections

from apps.reservations.domain.compatibility import configuration_conflicts
from apps.reservations.domain.types import TablePreference
from apps.reservations.models import IdempotencyRecord, Reservation, ReservationEvent, ResourceBlock, TableAllocation
from apps.reservations.selectors import compatibility_inputs
from apps.reservations.services import (
    ReservationContact, ReservationSelection, cancel_reservation, reactivate_reservation,
    update_reservation_contact, validate_reservation_projection,
)
from apps.tables.selectors import configuration_to_domain
from apps.tables.services import activate_configuration_version, create_configuration_version
from core.exceptions import ServiceError
from core.persistence import restaurant_transaction

from .support import DAY, REFERENCE, PersistenceCase, small_configuration


class ConcurrentReservationTests(PersistenceCase):
    def independent_call(self, action, barrier=None, pids=None):
        database = connections["default"]
        database.close()
        try:
            with database.cursor() as cursor:
                cursor.execute("SET lock_timeout = '10s'")
                cursor.execute("SET statement_timeout = '15s'")
                cursor.execute("SELECT pg_backend_pid()")
                pid = cursor.fetchone()[0]
            if pids is not None:
                pids.put(pid)
            if barrier is not None:
                barrier.wait(timeout=10)
            try:
                result = action()
                return "ok", getattr(result, "pk", getattr(result, "reservation_id", None)), pid
            except ServiceError as error:
                return error.code, None, pid
        finally:
            database.close()

    def race(self, *actions):
        barrier = Barrier(len(actions) + 1)
        with ThreadPoolExecutor(max_workers=len(actions)) as executor:
            futures = [executor.submit(self.independent_call, action, barrier) for action in actions]
            barrier.wait(timeout=10)
            results = [f.result(timeout=30) for f in futures]
        self.assertEqual(len({r[2] for r in results}), len(actions))
        self.assert_valid_committed_state()
        return [r[0] for r in results]

    def assert_valid_committed_state(self):
        self.restaurant.refresh_from_db()
        configuration = configuration_to_domain(self.restaurant.active_configuration)
        self.assertEqual(configuration_conflicts(configuration, *compatibility_inputs(self.restaurant.pk, configuration, REFERENCE)), ())
        for booking in Reservation.objects.all():
            validate_reservation_projection(booking)
            self.assertEqual(booking.events.count(), booking.revision)
        self.assertEqual(Reservation.objects.count(), ResourceBlock.objects.count())
        self.assertEqual(ReservationEvent.objects.count(), IdempotencyRecord.objects.count())

    def test_two_requests_for_last_free_table_only_one_commits(self):
        self.activate(small_configuration(max_reservations_per_slot=10))
        self.create(guests=1, table=2)
        outcomes = self.race(lambda: self.create(table=1), lambda: self.create(table=1))
        self.assertCountEqual(outcomes, ["ok", "REQUESTED_TABLE_UNAVAILABLE"])
        self.assertEqual((Reservation.objects.count(), TableAllocation.objects.count()), (2, 2))

    def test_different_free_tables_cannot_exceed_shared_chairs(self):
        self.activate(small_configuration(ids=(1, 2, 3), chairs=4, max_reservations_per_slot=10))
        self.create(guests=1, table=3)
        outcomes = self.race(lambda: self.create(table=1), lambda: self.create(table=2))
        self.assertCountEqual(outcomes, ["ok", "INSUFFICIENT_CHAIRS"])
        self.assertEqual(sum(ResourceBlock.objects.values_list("chair_count", flat=True)), 3)
        self.assertEqual(Reservation.objects.count(), 2)

    def test_different_free_tables_cannot_exceed_arrival_slot_limit(self):
        self.create(table=3)
        outcomes = self.race(lambda: self.create(table=1), lambda: self.create(table=2))
        self.assertCountEqual(outcomes, ["ok", "SLOT_FULL"])
        self.assertEqual(Reservation.objects.count(), 2)

    def test_compatible_requests_both_commit(self):
        self.assertEqual(self.race(lambda: self.create(table=1), lambda: self.create(table=2)), ["ok", "ok"])
        self.assertEqual((Reservation.objects.count(), ResourceBlock.objects.count(), TableAllocation.objects.count()), (2, 2, 2))

    def test_consecutive_requests_for_same_table_both_commit(self):
        self.assertEqual(self.race(lambda: self.create(table=1), lambda: self.create(time="14:30", table=1)), ["ok", "ok"])
        first, second = Reservation.objects.order_by("starts_at")
        self.assertEqual(first.ends_at, second.starts_at)

    def test_concurrent_duplicate_requests_return_one_original_reservation(self):
        self.assertEqual(self.race(lambda: self.create(key="duplicate"), lambda: self.create(key="duplicate")), ["ok", "ok"])
        self.assertEqual((Reservation.objects.count(), IdempotencyRecord.objects.count(), ReservationEvent.objects.count()), (1, 1, 1))

    def test_same_concurrent_key_with_different_content_is_rejected(self):
        outcomes = self.race(lambda: self.create(key="collision", guests=2), lambda: self.create(key="collision", guests=3))
        self.assertCountEqual(outcomes, ["ok", "IDEMPOTENCY_KEY_REUSED"])
        self.assertEqual(Reservation.objects.count(), 1)

    def test_two_employee_edits_with_same_revision_do_not_overwrite(self):
        booking = self.create()
        outcomes = self.race(
            lambda: update_reservation_contact(self.restaurant.pk, booking.pk, ReservationContact("Uno", "111"), **self.command_kwargs()),
            lambda: update_reservation_contact(self.restaurant.pk, booking.pk, ReservationContact("Dos", "222"), **self.command_kwargs()),
        )
        self.assertCountEqual(outcomes, ["ok", "RESERVATION_CHANGED"])
        booking.refresh_from_db()
        self.assertEqual(booking.revision, 2)
        self.assertIn(booking.contact_name, ("Uno", "Dos"))

    def test_activation_and_create_share_same_lock_and_revalidate_after_wait(self):
        self.activate(small_configuration())
        candidate = create_configuration_version(self.restaurant.pk, small_configuration(chairs=2, max_guests=2), context=self.context)
        active_id = self.restaurant.active_configuration_id
        outcomes = self.race(
            lambda: self.create(guests=3, table=1),
            lambda: activate_configuration_version(self.restaurant.pk, candidate.pk,
                expected_active_version_id=active_id, context=self.context, reason="Carrera con alta"),
        )
        self.assertEqual(outcomes.count("ok"), 1)
        self.assertTrue(set(outcomes) <= {"ok", "CONFIGURATION_INCOMPATIBLE", "INVALID_GUEST_COUNT"})
        self.restaurant.refresh_from_db()
        if Reservation.objects.exists():
            self.assertEqual(self.restaurant.active_configuration_id, active_id)
        else:
            self.assertEqual(self.restaurant.active_configuration_id, candidate.pk)

    def test_reactivation_and_new_reservation_cannot_claim_same_table(self):
        self.activate(small_configuration())
        booking = self.create(table=1)
        cancel_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs())
        outcomes = self.race(
            lambda: reactivate_reservation(self.restaurant.pk, booking.pk,
                ReservationSelection(DAY, "13:00", 2, TablePreference("specific", 1)),
                reason="Corrección", **self.command_kwargs(revision=2)),
            lambda: self.create(table=1),
        )
        self.assertCountEqual(outcomes, ["ok", "REQUESTED_TABLE_UNAVAILABLE"])
        self.assertEqual(ResourceBlock.objects.filter(blocks_availability=True).count(), 1)

    def test_cancel_and_create_observe_committed_release_without_partial_state(self):
        self.activate(small_configuration())
        booking = self.create(table=1)
        outcomes = self.race(
            lambda: cancel_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs()),
            lambda: self.create(table=1),
        )
        self.assertEqual(outcomes[0], "ok")
        self.assertIn(outcomes[1], ("ok", "REQUESTED_TABLE_UNAVAILABLE"))
        booking.refresh_from_db()
        self.assertEqual(booking.status, "cancelled")
        self.assertEqual(ResourceBlock.objects.filter(blocks_availability=True).count(), int(outcomes[1] == "ok"))

    def test_clock_is_captured_once_after_actual_postgresql_lock_wait(self):
        # 13:00 Canarias = 12:00 UTC. La espera cruza el mínimo online de 60m.
        before = REFERENCE.replace(hour=10, minute=59)
        after = before + timedelta(minutes=2)
        reference = [before]
        pids = Queue()
        with patch("django.utils.timezone.now", side_effect=lambda: reference[0]) as clock:
            with ThreadPoolExecutor(max_workers=1) as executor:
                with restaurant_transaction(self.restaurant.pk):
                    future = executor.submit(self.independent_call, lambda: self.create(table=1), None, pids)
                    pid = pids.get(timeout=10)
                    waiting = False
                    deadline = monotonic() + 10
                    while monotonic() < deadline:
                        with connections["default"].cursor() as cursor:
                            # La conexión observadora mantiene una transacción:
                            # renueva la fotografía de estadísticas en cada sondeo.
                            cursor.execute("SELECT pg_stat_clear_snapshot()")
                            cursor.execute("SELECT wait_event_type FROM pg_stat_activity WHERE pid = %s", [pid])
                            waiting = cursor.fetchone() == ("Lock",)
                        if waiting:
                            break
                        Event().wait(0.01)
                    self.assertTrue(waiting, "La conexión independiente debe estar esperando el bloqueo PostgreSQL")
                    self.assertEqual(clock.call_count, 0)
                    reference[0] = after
                outcome = future.result(timeout=20)
            self.assertEqual(clock.call_count, 1)
        self.assertEqual(outcome[0], "INVALID_TIME")
        self.assertEqual(Reservation.objects.count(), 0)
