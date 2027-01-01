"""Ocupación real, permisos institucionales, recursos y carreras PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.apps import apps
from importlib import import_module
from django.db import IntegrityError, connection, connections, transaction
from rest_framework.test import APIClient

from apps.accounts.models import InstitutionalDevice
from apps.accounts.services import DEVICE_SESSION_KEY
from apps.reservations import occupancy as occupancy_services
from apps.reservations.domain.dates import local_datetime_to_instant
from apps.reservations.models import IdempotencyRecord, Occupancy, OccupancyEvent, Reservation, ReservationEvent, ResourceBlock, TableAllocation
from apps.reservations.services import reservation_snapshot
from apps.reservations.selectors import reservation_inputs
from apps.reservations.tests_api.support import PublicAPICase
from apps.reservations.tests_persistence.support import REFERENCE, small_configuration
from apps.tables.services import activate_configuration_version, create_configuration_version, validate_configuration_version
from core.exceptions import ServiceError
from core.persistence import restaurant_transaction

ROOT = "/api/v1/staff/occupancies/"


class PhysicalOccupancyTests(PublicAPICase):
    def setUp(self):
        super().setUp()
        user = get_user_model().objects.create_user(username="tablet-ocupacion", identity_kind="institutional")
        user.user_permissions.add(Permission.objects.get(codename="operate_reservation"))
        self.device = InstitutionalDevice.objects.create(user=user, authorized_by=self.staff, authorized_at=REFERENCE)
        self.operator, self.token = self.new_client(user=user)
        session = self.operator.session
        session[DEVICE_SESSION_KEY] = str(self.device.pk)
        session.save()

    def operate(self, suffix="", values=None, *, key=None, client=None):
        return (client or self.operator).post(ROOT + suffix, values or {}, format="json", HTTP_X_CSRFTOKEN=self.token,
                                            HTTP_IDEMPOTENCY_KEY=key or uuid4().hex)

    def occupied(self, **overrides):
        response = self.operate(values={"table_ids": [1], "guest_count": 2,
            "expected_configuration_id": self.restaurant.active_configuration_id, **overrides})
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def edit(self, row, **values):
        return self.operate(f"{row['id']}/edit/", {"expected_revision": row["revision"],
            "expected_configuration_id": self.restaurant.active_configuration_id, **values})

    def floor(self):
        response = self.operator.get("/api/v1/staff/floor/")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def arrival(self, booking, source, *, key=None, **values):
        if source == "floor":
            return self.operate(values={"reservation_id": str(booking.pk), "expected_reservation_revision": 1,
                "expected_configuration_id": self.restaurant.active_configuration_id, **values}, key=key)
        return self.operator.post(f"/api/v1/staff/reservations/{booking.pk}/arrive/",
            {"expected_revision": 1, **values}, format="json", HTTP_X_CSRFTOKEN=self.token,
            HTTP_IDEMPOTENCY_KEY=key or uuid4().hex)

    def test_institutional_identity_device_permission_csrf_and_no_role_injection(self):
        self.assert_error(self.client.get("/api/v1/staff/floor/"), 403, "PERMISSION_DENIED")
        customer = get_user_model().objects.create_user(username="customer-permission")
        customer.user_permissions.add(Permission.objects.get(codename="operate_reservation"))
        client, token = self.new_client(user=customer)
        self.assert_error(client.get("/api/v1/staff/floor/"), 403, "PERMISSION_DENIED")
        self.assert_error(client.post(ROOT, {}, format="json", HTTP_X_CSRFTOKEN=token), 403, "PERMISSION_DENIED")
        self.assert_error(self.operator.post(ROOT, {}, format="json"), 403, "CSRF_FAILED")
        self.assert_error(self.operate(values={"guest_count": 2, "table_ids": [1], "expected_configuration_id": self.restaurant.active_configuration_id, "created_by": 1}), 400, "INVALID_INPUT")
        self.device.revoked_at = REFERENCE
        self.device.save(update_fields=["revoked_at"])
        self.assert_error(self.operator.get("/api/v1/staff/floor/"), 403, "PERMISSION_DENIED")
        self.assertEqual(Occupancy.objects.count(), 0)

    def test_walkin_is_not_a_reservation_and_does_not_consume_arrival_slots(self):
        self.activate(small_configuration(max_reservations_per_slot=1))
        row = self.occupied()
        self.assertIsNone(row["reservation_id"])
        self.assertEqual(Reservation.objects.count(), 0)
        self.assertEqual((Occupancy.objects.count(), ResourceBlock.objects.count(), TableAllocation.objects.count()), (1, 1, 1))
        self.assertEqual(OccupancyEvent.objects.get().after, row)
        resources, arrivals = reservation_inputs(self.restaurant.pk, REFERENCE, REFERENCE + timedelta(hours=2), reference=REFERENCE)
        self.assertEqual((len(resources), len(arrivals)), (1, 0))
        booking = self.create(table=2)
        self.assertEqual(booking.status, "confirmed")
        self.assertEqual(self.floor()["tables"][0]["state"], "occupied")

    def test_default_and_short_duration_respect_later_reservations(self):
        booking = self.create(table=1)
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(minutes=45)):
            conflict = self.operate(values={"guest_count": 2, "table_ids": [1], "expected_configuration_id": self.restaurant.active_configuration_id})
            self.assert_error(conflict, 409, "OCCUPANCY_CONFLICT")
            row = self.occupied(duration_minutes=30)
            self.assertEqual((Occupancy.objects.get().estimated_end_at - Occupancy.objects.get().started_at).total_seconds(), 1800)
            self.assertEqual(self.floor()["tables"][0]["state"], "occupied")
        booking.refresh_from_db()
        self.assertEqual(booking.status, "confirmed")
        self.assertEqual(booking.events.count(), 1)
        self.assertIsNone(row["reservation_id"])

    def test_arrival_uses_one_physical_block_preserves_booking_assignment_and_releases_both_lifecycles(self):
        booking = self.create(table=1)
        original = (booking.starts_at, booking.ends_at, booking.duration_minutes, booking.guest_count)
        row = self.occupied(reservation_id=str(booking.pk), expected_reservation_revision=1, table_ids=[2])
        booking.refresh_from_db()
        self.assertEqual((booking.status, booking.revision), ("arrived", 2))
        self.assertEqual((booking.starts_at, booking.ends_at, booking.duration_minutes, booking.guest_count), original)
        self.assertFalse(booking.resource_block.blocks_availability)
        self.assertEqual(list(booking.resource_block.allocations.values_list("table__engine_id", flat=True)), [1])
        resources, arrivals = reservation_inputs(self.restaurant.pk, REFERENCE, REFERENCE + timedelta(hours=5), reference=REFERENCE)
        self.assertEqual((len(resources), len(arrivals), resources[0].table_ids), (1, 1, (2,)))
        released = self.operate(f"{row['id']}/release/", {"expected_revision": 1})
        self.assertEqual(released.status_code, 201, released.content)
        booking.refresh_from_db()
        self.assertEqual((booking.status, booking.revision, booking.events.count()), ("completed", 3, 3))
        self.assertFalse(ResourceBlock.objects.filter(blocks_availability=True).exists())

    def test_table_add_remove_move_guests_and_estimate_have_immutable_history(self):
        row = self.occupied()
        end = REFERENCE + timedelta(minutes=45)
        response = self.edit(row, table_ids=[1, 2], guest_count=4, estimated_end_at=end.isoformat())
        self.assertEqual(response.status_code, 201, response.content)
        changed = response.json()
        moved = self.edit(changed, table_ids=[3, 4], guest_count=3)
        self.assertEqual(moved.status_code, 201, moved.content)
        reduced = self.edit(moved.json(), table_ids=[3], guest_count=2)
        self.assertEqual(reduced.status_code, 201, reduced.content)
        history = self.operator.get(ROOT + f"{row['id']}/history/").json()
        self.assertEqual([e["revision"] for e in history["events"]], [1, 2, 3, 4])
        self.assertEqual(history["events"][0]["after"], row)
        self.assertEqual(history["events"][1]["before"], row)
        self.assertEqual(history["occupancy"]["table_ids"], [3])
        self.assertEqual(Reservation.objects.count(), 0)

    def test_overdue_never_releases_and_prevents_booking_assignments_until_extended_or_released(self):
        row = self.occupied(duration_minutes=15)
        with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(hours=3)):
            floor = self.floor()
            self.assertTrue(floor["occupancies"][0]["overdue"])
            self.assertEqual(floor["tables"][0]["state"], "occupied")
            availability = self.tables(time="14:00", preference="specific", table_id=1).json()
            self.assertIsNone(availability["requested_assignment"])
            self.assert_error(self.edit(row, guest_count=2), 409, "OCCUPANCY_ESTIMATE_REQUIRED")
            extended = self.edit(row, extend_minutes=15)
            self.assertEqual(extended.status_code, 201, extended.content)
            self.assertFalse(extended.json()["overdue"])
            self.assertGreater(OccupancyEvent.objects.get(revision=2).overrun_seconds, 0)
            self.assertIsNotNone(self.tables(time="14:00", preference="specific", table_id=1).json()["requested_assignment"])
        self.assertIsNone(Occupancy.objects.get().ended_at)

    def test_overdue_blocks_current_service_tables_and_chairs_without_projecting_into_future_days(self):
        self.activate(small_configuration(chairs=2, max_guests=2))
        row = self.occupied(duration_minutes=15)
        with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(hours=3)):
            for table in (1, 2):
                self.assertIsNone(self.tables(time="20:00", preference="specific", table_id=table).json()["requested_assignment"])
            resources, _ = reservation_inputs(self.restaurant.pk, REFERENCE, REFERENCE + timedelta(days=10),
                                               reference=REFERENCE + timedelta(hours=3))
            self.assertEqual(resources[0].end_at, local_datetime_to_instant("2030-06-15", "22:00", "Atlantic/Canary"))
            for day in ("2030-06-16", "2030-06-22", "2031-06-15"):
                for table in (1, 2):
                    with self.subTest(day=day, table=table):
                        self.assertIsNotNone(self.tables(date=day, preference="specific", table_id=table).json()["requested_assignment"])
                self.assertTrue(any(slot["status"] == "available" for slot in self.slots(date=day).json()["slots"]))
            response = self.post(self.payload(date="2030-06-16", preference={"kind": "specific", "table_id": 1}))
            self.assertEqual(response.status_code, 201, response.content)
        booking = Reservation.objects.get(pk=response.json()["id"])
        with patch("django.utils.timezone.now", return_value=booking.starts_at):
            self.assertTrue(self.floor()["occupancies"][0]["overdue"])
            self.assertIsNone(self.tables(date="2030-06-16", time="16:00", preference="specific", table_id=2).json()["requested_assignment"])
            self.assert_error(self.arrival(booking, "floor"), 409, "OCCUPANCY_TABLE_OCCUPIED")
            self.assertEqual(self.operate(f"{row['id']}/release/", {"expected_revision": 1}).status_code, 201)
            self.assertEqual(self.arrival(booking, "floor").status_code, 201)
        self.assertIsNotNone(Occupancy.objects.get(pk=row["id"]).ended_at)

    def test_slightly_late_arrivals_keep_confirmed_end_even_after_configuration_duration_changes(self):
        bookings = [self.create(table=table) for table in (1, 2)]
        following = [self.create(time="14:30", table=table) for table in (1, 2)]
        originals = [reservation_snapshot(booking) for booking in bookings + following]
        self.activate(small_configuration(duration_minutes=120))
        reference = bookings[0].starts_at + timedelta(minutes=5)
        with patch("django.utils.timezone.now", return_value=reference):
            for source, booking in zip(("floor", "agenda"), bookings):
                with self.subTest(source=source):
                    result = self.arrival(booking, source)
                    self.assertEqual(result.status_code, 201, result.content)
                    physical = Occupancy.objects.get(reservation=booking)
                    self.assertEqual((physical.started_at, physical.estimated_end_at), (reference, booking.ends_at))
                    self.assertFalse(ResourceBlock.objects.get(reservation=booking).blocks_availability)
            for booking, original in zip(bookings + following, originals):
                booking.refresh_from_db()
                current = reservation_snapshot(booking)
                for field in ("starts_at", "ends_at", "duration_minutes", "guest_count", "assignment", "configuration_id"):
                    self.assertEqual(current[field], original[field])
            self.assertTrue(all(booking.events.count() == 1 for booking in following))

    def test_both_arrival_paths_accept_explicit_remaining_duration_and_replay_the_same_operation(self):
        for source, table in (("floor", 1), ("agenda", 2)):
            with self.subTest(source=source):
                booking = self.create(table=table)
                original = reservation_snapshot(booking)
                reference = booking.starts_at + timedelta(minutes=5)
                key = uuid4().hex
                with patch("django.utils.timezone.now", return_value=reference):
                    response = self.arrival(booking, source, key=key, duration_minutes=25)
                    self.assertEqual(response.status_code, 201, response.content)
                    self.assertEqual(response.json(), self.arrival(booking, source, key=key, duration_minutes=25).json())
                    self.assert_error(self.arrival(booking, source, key=key, duration_minutes=26), 409, "IDEMPOTENCY_KEY_REUSED")
                physical = Occupancy.objects.get(reservation=booking)
                self.assertEqual(physical.estimated_end_at, reference + timedelta(minutes=25))
                self.assertEqual((physical.events.count(), booking.events.count()), (1, 2))
                booking.refresh_from_db()
                for field in ("starts_at", "ends_at", "duration_minutes", "assignment"):
                    self.assertEqual(reservation_snapshot(booking)[field], original[field])

    def test_arrival_after_confirmed_end_requires_an_explicit_estimate_on_both_paths(self):
        for source, table in (("floor", 1), ("agenda", 2)):
            booking = self.create(table=table)
            with self.subTest(source=source), patch("django.utils.timezone.now", return_value=booking.ends_at):
                before = self.database_state()
                self.assert_error(self.arrival(booking, source), 409, "OCCUPANCY_ESTIMATE_REQUIRED")
                self.assertEqual(self.database_state(), before)
                self.assertFalse(Occupancy.objects.filter(reservation=booking).exists())
                self.assertEqual(self.arrival(booking, source, duration_minutes=15).status_code, 201)

    def test_agenda_arrival_duration_is_strict_and_other_transitions_do_not_accept_it(self):
        booking = self.create(table=1)
        before = self.database_state()
        for duration in (0, 1441, True, "30", None):
            self.assert_error(self.arrival(booking, "agenda", duration_minutes=duration), 400, "INVALID_INPUT")
        response = self.operator.post(f"/api/v1/staff/reservations/{booking.pk}/cancel/",
            {"expected_revision": 1, "duration_minutes": 30}, format="json", HTTP_X_CSRFTOKEN=self.token,
            HTTP_IDEMPOTENCY_KEY=uuid4().hex)
        self.assert_error(response, 400, "INVALID_INPUT")
        self.assertEqual(self.database_state(), before)

    def test_arriving_a_future_booking_revalidates_the_whole_physical_interval_on_both_paths(self):
        tomorrow = (REFERENCE + timedelta(days=1)).date().isoformat()
        for time in ("13:00", "16:00"):
            response = self.post(self.payload(date=tomorrow, time=time, preference={"kind": "specific", "table_id": 1}))
            self.assertEqual(response.status_code, 201, response.content)
        booking = Reservation.objects.get(pk=response.json()["id"])
        before = self.database_state()
        for source in ("floor", "agenda"):
            with self.subTest(source=source):
                self.assert_error(self.arrival(booking, source), 409, "OCCUPANCY_CONFLICT")
                self.assertEqual(self.database_state(), before)
                self.assertFalse(Occupancy.objects.exists())
                self.assertFalse(OccupancyEvent.objects.exists())

    def test_actual_overrun_can_be_recorded_with_risk_confirmation_without_cancelling_booking(self):
        booking = self.create(table=1)
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(minutes=45)):
            row = self.occupied(duration_minutes=30)
        original = self.database_state()["reservations.Reservation"]
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(minutes=5)):
            self.assert_error(self.edit(row, extend_minutes=60), 409, "OCCUPANCY_CONFLICT")
            result = self.edit(row, extend_minutes=60, confirm_conflicts=True)
            self.assertEqual(result.status_code, 201, result.content)
            self.assertEqual(self.floor()["tables"][0]["state"], "risk")
            event = OccupancyEvent.objects.get(revision=2)
            self.assertGreater(event.overrun_seconds, 0)
            self.assertIn(str(booking.pk), {c.get("reservation_id") for c in event.conflicts})
        self.assertEqual(self.database_state()["reservations.Reservation"], original)
        self.assertEqual(booking.events.count(), 1)

    def test_conflict_confirmation_cannot_add_move_or_increase_incompatible_resources(self):
        self.activate(small_configuration(ids=(1, 2, 3), chairs=3))
        booking = self.create(table=2)
        row = self.occupied(duration_minutes=15)
        before = self.database_state()
        physical_before = list(Occupancy.objects.values())
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(minutes=5)):
            for changes in ({"table_ids": [1, 2]}, {"table_ids": [2]}, {"guest_count": 3}):
                with self.subTest(changes=changes):
                    self.assert_error(self.edit(row, extend_minutes=30, confirm_conflicts=True, **changes), 409, "OCCUPANCY_CONFLICT")
                    self.assertEqual(self.database_state(), before)
                    self.assertEqual(list(Occupancy.objects.values()), physical_before)
                    self.assertEqual(OccupancyEvent.objects.count(), 1)
            recorded = self.edit(row, extend_minutes=30, confirm_conflicts=True)
            self.assertEqual(recorded.status_code, 201, recorded.content)
            self.assertEqual((recorded.json()["table_ids"], recorded.json()["guest_count"]), ([1], 2))
            self.assertIn({"rule": "INSUFFICIENT_CHAIRS"}, OccupancyEvent.objects.get(revision=2).conflicts)
        self.assertEqual(booking.events.count(), 1)

    def test_existing_physical_chair_conflict_can_be_recorded_without_authorizing_new_resources(self):
        self.activate(small_configuration(ids=(1, 2, 3), chairs=3))
        row = self.occupied(duration_minutes=15)
        # Estado real heredado: dos grupos ya sentados superan las sillas.
        with restaurant_transaction(self.restaurant.pk) as restaurant:
            other = Occupancy.objects.create(restaurant=restaurant, configuration=restaurant.active_configuration,
                guest_count=2, zone="terraza", started_at=REFERENCE, estimated_end_at=REFERENCE + timedelta(hours=1),
                created_by=self.device.user, created_at=REFERENCE, updated_at=REFERENCE)
            occupancy_services._persist(other, [2])
            occupancy_services._event(other, self.device.user, REFERENCE, "occupied", {})
        with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(minutes=20)):
            self.assert_error(self.edit(row, extend_minutes=30), 409, "INSUFFICIENT_CHAIRS")
            for changes in ({"table_ids": [1, 3]}, {"table_ids": [3]}, {"guest_count": 3}):
                self.assert_error(self.edit(row, extend_minutes=30, confirm_conflicts=True, **changes), 409, "INSUFFICIENT_CHAIRS")
            self.assert_error(self.edit(row, table_ids=[2], extend_minutes=30, confirm_conflicts=True), 409, "OCCUPANCY_TABLE_OCCUPIED")
            response = self.edit(row, extend_minutes=30, confirm_conflicts=True)
            self.assertEqual(response.status_code, 201, response.content)
            event = OccupancyEvent.objects.get(occupancy_id=row["id"], revision=2)
            self.assertEqual(event.conflicts, [{"rule": "INSUFFICIENT_CHAIRS"}])
            self.assertGreater(event.overrun_seconds, 0)
        self.assertEqual((Occupancy.objects.count(), OccupancyEvent.objects.count()), (2, 3))
        self.assertEqual(list(other.resource_block.allocations.values_list("table__engine_id", flat=True)), [2])

    def test_free_upcoming_occupied_and_risk_states_are_derived_from_server_time(self):
        booking = self.create(table=1)
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(minutes=60)):
            floor = self.floor()
            self.assertEqual(floor["tables"][0]["state"], "reserved")
            self.assertEqual(floor["tables"][1]["state"], "free")
            self.occupied(table_ids=[2], duration_minutes=15)
            self.assertEqual(self.floor()["tables"][1]["state"], "occupied")

    def test_idempotent_response_is_original_after_other_edits_and_releases(self):
        payload = {"table_ids": [1], "guest_count": 2, "expected_configuration_id": self.restaurant.active_configuration_id}
        first = self.operate(values=payload, key="uncertain").json()
        changed = self.edit(first, extend_minutes=15).json()
        self.operate(f"{first['id']}/release/", {"expected_revision": changed["revision"]})
        replay = self.operate(values=payload, key="uncertain")
        self.assertEqual(replay.status_code, 201)
        self.assertEqual(replay.json(), first)
        self.assertEqual((Occupancy.objects.count(), OccupancyEvent.objects.count(), IdempotencyRecord.objects.count()), (1, 3, 3))
        self.assert_error(self.operate(values={**payload, "guest_count": 3}, key="uncertain"), 409, "IDEMPOTENCY_KEY_REUSED")

    def race(self, *actions):
        barrier = Barrier(len(actions))
        def run(action):
            connections.close_all()
            try:
                client = APIClient(enforce_csrf_checks=True)
                client.cookies = deepcopy(self.operator.cookies)
                barrier.wait(timeout=10)
                response = action(client)
                return response.status_code, response.json()
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=len(actions)) as pool:
            return list(pool.map(run, actions))

    def test_concurrent_claim_and_replay_are_serialized(self):
        payload = {"table_ids": [1], "guest_count": 2, "expected_configuration_id": self.restaurant.active_configuration_id}
        results = self.race(*[lambda client: self.operate(values=payload, client=client) for _ in range(2)])
        self.assertCountEqual([status for status, _ in results], [201, 409])
        self.assertEqual(Occupancy.objects.count(), 1)
        payload["table_ids"] = [2]
        same = self.race(*[lambda client: self.operate(values=payload, key="concurrent-replay", client=client) for _ in range(2)])
        self.assertEqual([status for status, _ in same], [201, 201])
        self.assertEqual(same[0][1], same[1][1])
        self.assertEqual(Occupancy.objects.count(), 2)

    def test_concurrent_updates_and_arrivals_have_only_one_winner(self):
        row = self.occupied()
        values = {"expected_revision": 1, "expected_configuration_id": self.restaurant.active_configuration_id, "extend_minutes": 15}
        outcomes = self.race(*[lambda client: self.operate(f"{row['id']}/edit/", values, client=client) for _ in range(2)])
        self.assertCountEqual([s for s, _ in outcomes], [201, 409])
        booking = self.create(table=2)
        payload = {"reservation_id": str(booking.pk), "expected_reservation_revision": 1, "expected_configuration_id": self.restaurant.active_configuration_id}
        outcomes = self.race(*[lambda client: self.operate(values=payload, client=client) for _ in range(2)])
        self.assertCountEqual([s for s, _ in outcomes], [201, 409])
        self.assertEqual(Occupancy.objects.filter(reservation=booking).count(), 1)

    def test_shared_chairs_and_active_physical_claims_cannot_be_overridden(self):
        self.activate(small_configuration(ids=(1, 2, 3), chairs=4, max_reservations_per_slot=10))
        first = self.occupied(table_ids=[1])
        second = self.occupied(table_ids=[2])
        self.assert_error(self.edit(second, guest_count=3), 409, "INSUFFICIENT_CHAIRS")
        self.assert_error(self.edit(first, table_ids=[2]), 409, "OCCUPANCY_TABLE_OCCUPIED")

    def test_future_booking_and_walkin_cannot_commit_incompatible_resources_concurrently(self):
        payload = {"table_ids": [1], "guest_count": 2, "duration_minutes": 240,
                   "expected_configuration_id": self.restaurant.active_configuration_id}
        outcomes = self.race(lambda client: self.operate(values=payload, client=client),
                             lambda client: self.post(self.payload(preference={"kind": "specific", "table_id": 1})))
        self.assertCountEqual([status for status, _ in outcomes], [201, 409])
        self.assertEqual(Occupancy.objects.count() + Reservation.objects.count(), 1)
        self.assertEqual(IdempotencyRecord.objects.count(), 1)

    def test_manager_cannot_remove_a_table_consumed_by_an_active_walkin(self):
        self.occupied()
        version = create_configuration_version(self.restaurant.pk, small_configuration(ids=(2,), chairs=3), context=self.context)
        conflicts = validate_configuration_version(self.restaurant.pk, version.pk, context=self.context)
        self.assertIn("OCCUPANCY_INCOMPATIBLE", {c["rule"] for c in conflicts})
        with self.assertRaisesRegex(ServiceError, "CONFIGURATION_INCOMPATIBLE"):
            activate_configuration_version(self.restaurant.pk, version.pk, expected_active_version_id=self.restaurant.active_configuration_id,
                context=self.context, reason="Retirar mesa ocupada")

    def test_legacy_arrivals_are_migrated_without_changing_original_booking_conditions(self):
        booking = self.create(table=1)
        initial = reservation_snapshot(booking)
        with restaurant_transaction(self.restaurant.pk):
            booking.status, booking.revision = "arrived", 2
            booking.save(update_fields=["status", "revision"])
            ReservationEvent.objects.create(reservation=booking, event_type="arrived", actor=self.staff, occurred_at=REFERENCE,
                previous_status="confirmed", new_status="arrived", revision=2, before=initial, after={**initial, "status": "arrived", "revision": 2})
            import_module("apps.reservations.migrations.0007_occupancy_integrity").preserve_arrivals(apps, connection.schema_editor())
        booking.refresh_from_db()
        self.assertEqual((booking.status, booking.revision), ("arrived", 2))
        current = reservation_snapshot(booking)
        for field in ("starts_at", "ends_at", "guest_count", "original_name", "original_phone", "assignment"):
            self.assertEqual(current[field], initial[field])
        self.assertFalse(booking.resource_block.blocks_availability)
        self.assertEqual(Occupancy.objects.get().reservation_id, booking.pk)
        self.assertEqual(OccupancyEvent.objects.get().event_type, "migrated_arrival")

    def test_shapes_invalid_groups_and_stale_configuration_are_rejected_without_writes(self):
        for values in ({"table_ids": [1, 1], "guest_count": 2}, {"table_ids": [1], "guest_count": True},
                       {"table_ids": [1], "guest_count": 2, "duration_minutes": 0}, {"reservation_id": str(uuid4())},
                       {"table_ids": [1]}, {"table_ids": [1], "guest_count": 2, "reference": "2030-01-01"}):
            self.assert_error(self.operate(values={"expected_configuration_id": self.restaurant.active_configuration_id, **values}), 400, "INVALID_INPUT")
        self.assertEqual(Occupancy.objects.count(), 0)
        row = self.occupied()
        self.assert_error(self.edit(row, table_ids=[1, 11]), 409, "NO_VALID_COMBINATION")
        self.assert_error(self.edit(row, extend_minutes=15, confirm_conflicts="true"), 400, "INVALID_INPUT")
        self.assert_error(self.edit(row, estimated_end_at="2030-06-15T12:00:00"), 400, "INVALID_INPUT")
        self.assertEqual(OccupancyEvent.objects.count(), 1)

    def test_real_responses_and_requests_match_openapi(self):
        from openapi_schema_validator import OAS30Validator, oas30_format_checker
        from apps.reservations.tests_api.test_openapi import DOCUMENT
        def contract(response, path, method="get", request=None):
            operation = DOCUMENT["paths"][path][method]
            schema = operation["responses"][str(response.status_code)]["content"]["application/json"]["schema"]
            OAS30Validator({**schema, "components": DOCUMENT["components"]}, format_checker=oas30_format_checker).validate(response.json())
            if request:
                schema = operation["requestBody"]["content"]["application/json"]["schema"]
                OAS30Validator({**schema, "components": DOCUMENT["components"]}, format_checker=oas30_format_checker).validate(request)
            return response.json()
        contract(self.operator.get("/api/v1/staff/floor/"), "/staff/floor/")
        payload = {"table_ids": [1], "guest_count": 2, "expected_configuration_id": self.restaurant.active_configuration_id}
        row = contract(self.operate(values=payload), "/staff/occupancies/", "post", payload)
        edit = {"expected_revision": 1, "expected_configuration_id": self.restaurant.active_configuration_id, "extend_minutes": 15}
        changed = contract(self.operate(f"{row['id']}/edit/", edit), "/staff/occupancies/{occupancy_id}/edit/", "post", edit)
        contract(self.operator.get(ROOT + f"{row['id']}/history/"), "/staff/occupancies/{occupancy_id}/history/")
        release = {"expected_revision": changed["revision"]}
        contract(self.operate(f"{row['id']}/release/", release), "/staff/occupancies/{occupancy_id}/release/", "post", release)
        booking = self.create(table=1)
        arrival = {"expected_revision": 1, "duration_minutes": 25}
        contract(self.arrival(booking, "agenda", duration_minutes=25), "/staff/reservations/{reservation_id}/arrive/", "post", arrival)
        booking = self.create(table=2)
        arrival = {"reservation_id": str(booking.pk), "expected_reservation_revision": 1,
                   "expected_configuration_id": self.restaurant.active_configuration_id, "duration_minutes": 25}
        contract(self.operate(values=arrival), "/staff/occupancies/", "post", arrival)

    def test_database_guards_history_owner_and_double_physical_claims(self):
        row = self.occupied()
        for sql, args in [("DELETE FROM reservations_occupancyevent WHERE occupancy_id = %s", [row["id"]]),
                          ("UPDATE reservations_occupancy SET guest_count = 3 WHERE id = %s", [row["id"]]),
                          ("DELETE FROM reservations_resourceblock WHERE occupancy_id = %s", [row["id"]])]:
            with self.assertRaises(IntegrityError), transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(sql, args)
                    cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
