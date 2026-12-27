"""Solicitudes HTTP concurrentes con conexiones PostgreSQL independientes."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier, Event
from unittest.mock import patch

from django.db import connections
from rest_framework.test import APIClient

from apps.reservations import public_services
from apps.reservations.domain.compatibility import configuration_conflicts
from apps.reservations.models import IdempotencyRecord, Reservation, ReservationEvent, ResourceBlock, TableAllocation
from apps.reservations.selectors import compatibility_inputs
from apps.reservations.services import validate_reservation_projection
from apps.reservations.tests_persistence.support import DAY, REFERENCE, small_configuration
from apps.tables.selectors import configuration_to_domain

from .support import SLOTS_URL, TABLES_URL, PublicAPICase


class PublicConcurrencyTests(PublicAPICase):
    def independent_request(self, action, barrier=None):
        database = connections["default"]
        database.close()
        try:
            with database.cursor() as cursor:
                cursor.execute("SET lock_timeout = '8s'")
                cursor.execute("SET statement_timeout = '12s'")
                cursor.execute("SELECT pg_backend_pid()")
                pid = cursor.fetchone()[0]
            if barrier is not None:
                barrier.wait(timeout=10)
            response = action()
            return response.status_code, response.json(), pid
        finally:
            database.close()

    def race(self, first_payload, second_payload, *, shared_key=False):
        first_client, first_csrf = self.new_client()
        if shared_key:
            second_client = APIClient(enforce_csrf_checks=True)
            second_client.cookies = deepcopy(first_client.cookies)
            second_csrf = first_csrf
        else:
            second_client, second_csrf = self.new_client()
        barrier = Barrier(3)
        revision = self.restaurant.availability_revision
        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(self.independent_request, lambda: self.post(
                first_payload, key="race", client=first_client, csrf=first_csrf,
            ), barrier), executor.submit(self.independent_request, lambda: self.post(
                second_payload, key="race", client=second_client, csrf=second_csrf,
            ), barrier)]
            barrier.wait(timeout=10)
            results = [future.result(timeout=25) for future in futures]
        self.assertNotEqual(results[0][2], results[1][2])
        self.assert_committed_state()
        self.restaurant.refresh_from_db()
        self.assertEqual(self.restaurant.availability_revision, revision + Reservation.objects.count())
        return results

    def assert_committed_state(self):
        self.restaurant.refresh_from_db()
        configuration = configuration_to_domain(self.restaurant.active_configuration)
        self.assertEqual(configuration_conflicts(configuration, *compatibility_inputs(self.restaurant.pk, configuration, REFERENCE)), ())
        self.assertEqual(Reservation.objects.count(), ResourceBlock.objects.count())
        self.assertEqual(Reservation.objects.count(), ReservationEvent.objects.count())
        self.assertEqual(Reservation.objects.count(), IdempotencyRecord.objects.count())
        for booking in Reservation.objects.all():
            validate_reservation_projection(booking)
            self.assertEqual(booking.revision, 1)

    def test_incompatible_http_requests_for_same_table_commit_only_one_reservation(self):
        self.activate(small_configuration(max_reservations_per_slot=10))
        payload = self.payload(preference={"kind": "specific", "table_id": 1})
        results = self.race(payload, payload)
        self.assertCountEqual([row[0] for row in results], [201, 409])
        self.assertEqual(next(row[1]["error"]["code"] for row in results if row[0] == 409), "REQUESTED_TABLE_UNAVAILABLE")
        self.assertEqual((Reservation.objects.count(), TableAllocation.objects.count()), (1, 1))

    def test_compatible_http_requests_both_commit_distinct_reservations(self):
        self.activate(small_configuration())
        results = self.race(self.payload(preference={"kind": "specific", "table_id": 1}),
                            self.payload(preference={"kind": "specific", "table_id": 2}))
        self.assertEqual([row[0] for row in results], [201, 201])
        self.assertNotEqual(results[0][1]["id"], results[1][1]["id"])
        self.assertEqual((Reservation.objects.count(), TableAllocation.objects.count()), (2, 2))
        self.assertEqual(sum(ResourceBlock.objects.values_list("chair_count", flat=True)), 4)

    def test_http_race_does_not_exceed_shared_chairs_with_different_tables(self):
        self.activate(small_configuration(chairs=3, max_reservations_per_slot=10))
        results = self.race(self.payload(preference={"kind": "specific", "table_id": 1}),
                            self.payload(preference={"kind": "specific", "table_id": 2}))
        self.assertCountEqual([row[0] for row in results], [201, 409])
        self.assertEqual(next(row[1]["error"]["code"] for row in results if row[0] == 409), "INSUFFICIENT_CHAIRS")
        self.assertEqual(sum(ResourceBlock.objects.values_list("chair_count", flat=True)), 2)

    def test_http_race_does_not_exceed_arrival_limit_with_free_resources(self):
        self.activate(small_configuration(max_reservations_per_slot=1))
        results = self.race(self.payload(preference={"kind": "specific", "table_id": 1}),
                            self.payload(preference={"kind": "specific", "table_id": 2}))
        self.assertCountEqual([row[0] for row in results], [201, 409])
        self.assertEqual(next(row[1]["error"]["code"] for row in results if row[0] == 409), "SLOT_FULL")
        self.assertEqual(Reservation.objects.count(), 1)

    def test_concurrent_same_key_in_same_session_confirms_exactly_once(self):
        self.activate(small_configuration())
        results = self.race(self.payload(), self.payload(), shared_key=True)
        self.assertEqual([row[0] for row in results], [201, 201])
        self.assertEqual(results[0][1], results[1][1])
        self.assertEqual((Reservation.objects.count(), ReservationEvent.objects.count(), IdempotencyRecord.objects.count()), (1, 1, 1))

    def table_request(self, client):
        return client.get(TABLES_URL, {"date": DAY, "time": "13:00", "guest_count": 2, "preference": "automatic"})

    def test_query_snapshot_does_not_mix_old_revision_with_new_resources_or_arrivals(self):
        self.activate(small_configuration(max_reservations_per_slot=1))
        reader, _ = self.new_client()
        original_inputs = public_services.reservation_inputs
        started, written = Event(), Event()
        revision = self.restaurant.availability_revision

        def delayed_inputs(*args, **kwargs):
            with connections["default"].cursor() as cursor:
                cursor.execute("SHOW transaction_isolation")
                self.assertEqual(cursor.fetchone()[0], "repeatable read")
                cursor.execute("SHOW transaction_read_only")
                self.assertEqual(cursor.fetchone()[0], "on")
            started.set()
            if not written.wait(timeout=15):
                raise TimeoutError("El escritor no puede quedar bloqueado por la consulta.")
            return original_inputs(*args, **kwargs)

        with ThreadPoolExecutor(max_workers=1) as executor:
            with patch("apps.reservations.public_services.reservation_inputs", side_effect=delayed_inputs):
                future = executor.submit(self.independent_request, lambda: self.table_request(reader))
                try:
                    self.assertTrue(started.wait(timeout=10))
                    self.assertEqual(self.post().status_code, 201)
                finally:
                    written.set()
                status, data, _ = future.result(timeout=20)
        self.assertEqual(status, 200)
        self.assertEqual(data["availability_revision"], revision)
        self.assertIsNone(data["assignment_reason"])
        self.assertTrue(all(table["available"] for table in data["tables"]))
        current = self.table_request(reader).json()
        self.assertEqual(current["availability_revision"], revision + 1)
        self.assertEqual(current["assignment_reason"], "SLOT_FULL")
        self.assert_committed_state()

    def test_snapshot_keeps_configuration_inventory_revision_and_commitments_together(self):
        self.activate(small_configuration(max_reservations_per_slot=1))
        reader, _ = self.new_client()
        old_configuration_id = self.restaurant.active_configuration_id
        old_revision = self.restaurant.availability_revision
        original_conversion = public_services.configuration_to_domain
        started, written = Event(), Event()

        def delayed_configuration(version):
            started.set()
            if not written.wait(timeout=15):
                raise TimeoutError("La activación no puede quedar bloqueada por una consulta.")
            return original_conversion(version)

        with ThreadPoolExecutor(max_workers=1) as executor:
            with patch("apps.reservations.public_services.configuration_to_domain", side_effect=delayed_configuration):
                future = executor.submit(self.independent_request, lambda: self.table_request(reader))
                try:
                    self.assertTrue(started.wait(timeout=10))
                    self.activate(small_configuration(ids=(1, 2, 3), chairs=9, duration_minutes=120, max_reservations_per_slot=1))
                    self.assertEqual(self.post().status_code, 201)
                finally:
                    written.set()
                status, data, _ = future.result(timeout=20)
        self.assertEqual(status, 200)
        self.assertEqual((data["configuration_id"], data["availability_revision"]), (old_configuration_id, old_revision))
        self.assertEqual([table["id"] for table in data["tables"]], [1, 2])
        self.assertIsNone(data["assignment_reason"])
        current = self.table_request(reader).json()
        self.assertEqual(current["configuration_id"], self.restaurant.active_configuration_id)
        self.assertEqual([table["id"] for table in current["tables"]], [1, 2, 3])
        self.assertEqual(current["assignment_reason"], "SLOT_FULL")
        self.assert_committed_state()

    def test_slots_query_keeps_its_snapshot_when_an_arrival_commits_mid_read(self):
        self.activate(small_configuration(max_reservations_per_slot=1))
        reader, _ = self.new_client()
        revision = self.restaurant.availability_revision
        original_inputs = public_services.reservation_inputs
        started, written = Event(), Event()

        def delayed_inputs(*args, **kwargs):
            started.set()
            if not written.wait(timeout=15):
                raise TimeoutError("La consulta de franjas no debe bloquear el alta.")
            return original_inputs(*args, **kwargs)

        def read_slots():
            return reader.get(SLOTS_URL, {"date": DAY, "guest_count": 2})

        with ThreadPoolExecutor(max_workers=1) as executor:
            with patch("apps.reservations.public_services.reservation_inputs", side_effect=delayed_inputs):
                future = executor.submit(self.independent_request, read_slots)
                try:
                    self.assertTrue(started.wait(timeout=10))
                    self.assertEqual(self.post().status_code, 201)
                finally:
                    written.set()
                status, data, _ = future.result(timeout=20)
        self.assertEqual(status, 200)
        self.assertEqual(data["availability_revision"], revision)
        self.assertEqual(data["slots"][0]["status"], "available")
        self.assertEqual(read_slots().json()["slots"][0]["status"], "unavailable")
        self.assert_committed_state()
