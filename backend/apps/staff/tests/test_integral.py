"""Auditoría 2.8: empleados distintos, HTTP real y conflictos sobre PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from queue import Queue
from threading import Barrier, Event
from time import monotonic
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.db import connections

from apps.reservations.domain.compatibility import configuration_conflicts
from apps.reservations.models import IdempotencyRecord, Reservation, ReservationEvent, ResourceBlock
from apps.reservations.selectors import compatibility_inputs
from apps.reservations.services import validate_reservation_projection
from apps.reservations.tests_api.support import PublicAPICase
from apps.reservations.tests_persistence.support import DAY, REFERENCE, small_configuration
from apps.tables.selectors import configuration_to_domain
from core.persistence import restaurant_transaction


ROOT = "/api/v1/staff/"


class IntegralConcurrencyTests(PublicAPICase):
    def setUp(self):
        super().setUp()
        permission = Permission.objects.get(content_type__app_label="reservations", codename="operate_reservation")
        self.employees = []
        self.sessions = []
        for i in range(4):
            user = get_user_model().objects.create_user(username=f"empleado-{i}")
            user.user_permissions.add(permission)
            self.employees.append(user)
            self.sessions.append(self.new_client(user=user))

    def operate(self, employee, path, body, *, key=None):
        client, token = self.sessions[employee]
        return client.post(ROOT + path, body, format="json", HTTP_X_CSRFTOKEN=token,
                           HTTP_IDEMPOTENCY_KEY=key or uuid4().hex)

    def independent(self, action, barrier=None, pids=None):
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
            if barrier:
                barrier.wait(timeout=10)
            response = action()
            return response.status_code, response.json(), pid
        finally:
            database.close()

    def race(self, *actions):
        barrier = Barrier(len(actions))
        with ThreadPoolExecutor(max_workers=len(actions)) as pool:
            futures = [pool.submit(self.independent, action, barrier) for action in actions]
            outcomes = [future.result(timeout=30) for future in futures]
        self.assertEqual(len({row[2] for row in outcomes}), len(actions))
        self.assert_consistent()
        return outcomes

    def assert_consistent(self):
        self.restaurant.refresh_from_db()
        configuration = configuration_to_domain(self.restaurant.active_configuration)
        self.assertEqual(configuration_conflicts(configuration, *compatibility_inputs(self.restaurant.pk, configuration, REFERENCE)), ())
        for booking in Reservation.objects.all():
            validate_reservation_projection(booking)
            self.assertEqual(booking.events.count(), booking.revision)
            self.assertEqual(booking.idempotency_records.count(), booking.revision)
        self.assertEqual(Reservation.objects.count(), ResourceBlock.objects.count())
        self.assertEqual(ReservationEvent.objects.count(), IdempotencyRecord.objects.count())

    def test_four_employees_cannot_exceed_arrival_limit_on_different_tables(self):
        self.activate(small_configuration(ids=(1, 2, 3, 4), chairs=12, max_reservations_per_slot=3))
        results = self.race(*[
            lambda i=i: self.operate(i, "reservations/", self.payload(origin="phone", preference={"kind": "specific", "table_id": i + 1}))
            for i in range(4)
        ])
        self.assertCountEqual([row[0] for row in results], [201, 201, 201, 409])
        self.assertEqual(next(row[1]["error"]["code"] for row in results if row[0] == 409), "SLOT_FULL")
        self.assertEqual(len(set(Reservation.objects.values_list("created_by_id", flat=True))), 3)

    def test_edit_and_customer_compete_for_same_new_resource_without_partial_contact_changes(self):
        self.activate(small_configuration(max_reservations_per_slot=10))
        booking = self.create(table=1)
        edit = self.payload(time="15:00", name="Contacto modificado", preference={"kind": "specific", "table_id": 2}, expected_revision=1)
        results = self.race(
            lambda: self.operate(0, f"reservations/{booking.pk}/edit/", edit),
            lambda: self.post(self.payload(time="15:00", preference={"kind": "specific", "table_id": 2})),
        )
        self.assertCountEqual([row[0] for row in results], [201, 409])
        booking.refresh_from_db()
        if results[0][0] == 201:
            self.assertEqual((booking.local_time, booking.contact_name, booking.revision), ("15:00", "Contacto modificado", 2))
        else:
            self.assertEqual((booking.local_time, booking.contact_name, booking.revision), ("13:00", " Nombre original ", 1))

    def test_distinct_employees_edit_same_revision_with_a_single_complete_winner(self):
        booking = self.create()
        results = self.race(*[
            lambda i=i: self.operate(i, f"reservations/{booking.pk}/edit/", self.payload(time=f"{15+i}:00", name=f"Empleado {i}", expected_revision=1))
            for i in range(2)
        ])
        self.assertCountEqual([row[0] for row in results], [201, 409])
        self.assertEqual(next(row[1]["error"]["code"] for row in results if row[0] == 409), "RESERVATION_CHANGED")
        booking.refresh_from_db()
        winner = next(i for i, row in enumerate(results) if row[0] == 201)
        self.assertEqual((booking.local_time, booking.contact_name), (f"{15+winner}:00", f"Empleado {winner}"))
        self.assertEqual(booking.events.get(revision=2).actor_id, self.employees[winner].pk)

    def test_cancel_and_edit_by_distinct_employees_use_same_revision_guard(self):
        booking = self.create()
        results = self.race(
            lambda: self.operate(0, f"reservations/{booking.pk}/cancel/", {"expected_revision": 1}),
            lambda: self.operate(1, f"reservations/{booking.pk}/edit/", self.payload(time="15:00", expected_revision=1)),
        )
        self.assertCountEqual([row[0] for row in results], [201, 409])
        booking.refresh_from_db()
        self.assertEqual(booking.revision, 2)
        self.assertEqual((booking.status, booking.local_time), ("cancelled", "13:00") if results[0][0] == 201 else ("confirmed", "15:00"))

    def test_same_employee_concurrent_retries_return_one_receipt_and_event(self):
        body = self.payload(origin="staff_manual")
        # Sesiones independientes de la misma cuenta comparten ámbito user:ID.
        self.sessions[1] = self.new_client(user=self.employees[0])
        results = self.race(*[lambda i=i: self.operate(i, "reservations/", body, key="same-intention") for i in range(2)])
        self.assertEqual([row[0] for row in results], [201, 201])
        self.assertEqual(results[0][1], results[1][1])
        self.assertEqual((Reservation.objects.count(), ReservationEvent.objects.count()), (1, 1))

    def test_permission_revoked_during_real_lock_wait_is_rechecked_before_writing(self):
        pids = Queue()
        with ThreadPoolExecutor(max_workers=1) as pool:
            with restaurant_transaction(self.restaurant.pk):
                pending = pool.submit(self.independent, lambda: self.operate(0, "reservations/", self.payload(origin="phone")), None, pids)
                pid = pids.get(timeout=10)
                waiting = False
                deadline = monotonic() + 10
                while monotonic() < deadline:
                    with connections["default"].cursor() as cursor:
                        cursor.execute("SELECT pg_stat_clear_snapshot()")
                        cursor.execute("SELECT wait_event_type FROM pg_stat_activity WHERE pid = %s", [pid])
                        waiting = cursor.fetchone() == ("Lock",)
                    if waiting:
                        break
                    Event().wait(0.01)
                self.assertTrue(waiting, "La petición debe haber superado permisos HTTP y esperar el bloqueo SQL")
                self.employees[0].user_permissions.clear()
            result = pending.result(timeout=20)
        self.assertEqual((result[0], result[1]["error"]["code"]), (403, "PERMISSION_DENIED"))
        self.assertEqual((Reservation.objects.count(), ReservationEvent.objects.count(), IdempotencyRecord.objects.count()), (0, 0, 0))
