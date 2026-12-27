"""Contratos públicos, disponibilidad real y separación de recursos/llegadas."""

from dataclasses import replace
from datetime import datetime, timezone
from unittest.mock import patch

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.reservations.domain.types import TablePreference
from apps.reservations.models import IdempotencyRecord, Reservation
from apps.reservations.services import (
    ReservationSelection, arrive_reservation, complete_reservation, create_reservation,
)
from apps.reservations.tests_persistence.support import CONTACT, DAY, REFERENCE, small_configuration
from apps.tables.selectors import configuration_to_domain
from core.public_api import GUEST_SESSION_KEY

from .support import CONFIGURATION_URL, CREATE_URL, PublicAPICase


class PublicQueriesTests(PublicAPICase):
    def test_configuration_is_active_persisted_inventory_and_has_no_internal_fields(self):
        response = self.client.get(CONFIGURATION_URL)
        data = response.json()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(data["configuration_id"], self.restaurant.active_configuration_id)
        self.assertEqual(data["availability_revision"], self.restaurant.availability_revision)
        self.assertEqual(data["calculated_at"], REFERENCE.isoformat())
        self.assertEqual((data["opening_time"], data["first_reservation_time"], data["latest_start_time"]), ("12:00", "13:00", "20:30"))
        self.assertEqual((data["time_zone"], data["duration_minutes"], data["slot_minutes"], data["minimum_advance_minutes"]), ("Atlantic/Canary", 90, 30, 60))
        self.assertEqual((data["min_guests"], data["max_guests"], data["total_chairs"]), (1, 22, 42))
        self.assertEqual([table["id"] for table in data["tables"]], list(range(1, 21)))
        self.assertEqual(set(data["tables"][0]), {"id", "number", "zone", "x", "y", "normal_chair_count"})
        self.assertTrue({"assignment_rules", "created_by", "activated_by", "activation_reason", "history"}.isdisjoint(data))
        self.assertEqual(response["Cache-Control"], "no-store")

    def test_effective_configuration_changes_all_three_queries(self):
        configuration = configuration_to_domain(self.restaurant.active_configuration)
        version = self.activate(replace(configuration, reservation=replace(configuration.reservation, duration_minutes=120)))
        for response in (self.client.get(CONFIGURATION_URL), self.slots(), self.tables()):
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["configuration_id"], version.pk)
            self.assertEqual(response.json()["availability_revision"], self.restaurant.availability_revision)
        self.assertEqual(self.client.get(CONFIGURATION_URL).json()["duration_minutes"], 120)
        self.assertEqual(self.slots().json()["slots"][-1]["time"], "20:00")

    def test_configuration_initializes_server_session_and_csrf_without_account(self):
        identity = self.client.session[GUEST_SESSION_KEY]
        self.assertEqual(self.client.get(CONFIGURATION_URL).status_code, 200)
        self.assertEqual(self.client.session[GUEST_SESSION_KEY], identity)
        self.assertIn("sessionid", self.client.cookies)
        self.assertTrue(self.client.cookies["sessionid"]["httponly"])
        self.assertIn("csrftoken", self.client.cookies)
        self.assertEqual(Reservation.objects.count(), 0)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

    def test_slots_and_tables_use_real_committed_reservations(self):
        self.assertEqual(self.slots().json()["slots"][0], {"time": "13:00", "status": "available"})
        self.create(table=1)
        data = self.tables(preference="specific", table_id=1).json()
        self.assertEqual(data["assignment_reason"], "REQUESTED_TABLE_UNAVAILABLE")
        self.assertIsNone(data["requested_assignment"])
        self.assertIsNotNone(data["automatic_assignment"])
        self.assertFalse(next(t for t in data["tables"] if t["id"] == 1)["available"])
        self.assertTrue(next(t for t in data["tables"] if t["id"] == 2)["available"])
        self.create(table=2)
        self.assertEqual(self.slots().json()["slots"][0]["status"], "unavailable")
        self.assertEqual(self.tables().json()["assignment_reason"], "SLOT_FULL")
        self.assertEqual(self.slots().json()["slots"][1]["status"], "available")

    def test_table_available_means_participation_in_assignment_for_whole_group(self):
        data = self.tables(guest_count=8).json()
        self.assertTrue(data["tables"][0]["available"])
        assignment = data["requested_assignment"]
        self.assertEqual(assignment["guest_count"], 8)
        self.assertGreater(len(assignment["table_ids"]), 1)

    def test_completed_reservation_keeps_arrival_after_resources_are_released(self):
        self.activate(small_configuration(max_reservations_per_slot=1))
        booking = self.create(table=1)
        arrive_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs())
        complete_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs(revision=2))
        booking.refresh_from_db()
        self.assertFalse(booking.resource_block.blocks_availability)
        data = self.tables().json()
        self.assertEqual(data["assignment_reason"], "SLOT_FULL")
        self.assertTrue(all(not table["available"] for table in data["tables"]))
        self.assertIsNotNone(self.tables(time="13:30").json()["requested_assignment"])

    def test_shared_chairs_are_independent_from_arrival_slots_and_zones(self):
        self.activate(small_configuration(ids=(1, 2, 3), chairs=4, max_reservations_per_slot=10,
                                          zones={3: "interior"}))
        self.create(guests=3, table=1)
        data = self.tables(time="13:30").json()
        self.assertEqual(data["assignment_reason"], "INSUFFICIENT_CHAIRS")
        self.assertTrue(all(not table["available"] for table in data["tables"]))
        self.assertIsNotNone(self.tables(time="13:30", guest_count=1).json()["requested_assignment"])

    def test_previous_civil_date_commitment_is_selected_by_absolute_overlap(self):
        self.activate(small_configuration(
            time_zone="Pacific/Honolulu", opening_time="00:00", first_reservation_time="00:00",
            closing_time="23:00", latest_start_time="21:00", duration_minutes=120,
        ))
        # Se activa otra zona después de vencer el compromiso y se consulta con
        # un reloj anterior explícito. Su local_date histórico sigue siendo 15,
        # aunque ocupa recursos del día 16 en la zona ahora activa.
        result = create_reservation(
            self.restaurant.pk, ReservationSelection(DAY, "15:00", 2, TablePreference("specific", 1)),
            CONTACT, context=self.guest, idempotency_key="cross-day",
        )
        with patch("django.utils.timezone.now", return_value=datetime(2030, 6, 16, 5, tzinfo=timezone.utc)):
            self.activate(small_configuration(
                time_zone="UTC", opening_time="00:00", first_reservation_time="00:00",
                closing_time="23:00", latest_start_time="21:00", duration_minutes=120,
            ))
        response = self.tables(date="2030-06-16", time="01:00", preference="specific", table_id=1)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["assignment_reason"], "REQUESTED_TABLE_UNAVAILABLE")
        self.assertEqual(Reservation.objects.get(pk=result.reservation_id).local_date.isoformat(), DAY)

    def test_one_server_reference_per_availability_query(self):
        for action in (self.slots, self.tables):
            with self.subTest(action=action), patch("apps.reservations.public_services._server_reference", return_value=REFERENCE) as clock:
                response = action()
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["calculated_at"], REFERENCE.isoformat())
                clock.assert_called_once()

    def test_read_only_repeatable_read_is_set_before_business_reads_without_write_lock(self):
        with CaptureQueriesContext(connection) as queries:
            self.tables()
        sql = [query["sql"] for query in queries]
        snapshot_index = next(i for i, statement in enumerate(sql) if statement.startswith("SET TRANSACTION"))
        restaurant_index = next(i for i, statement in enumerate(sql) if 'FROM "tables_restaurant"' in statement)
        self.assertLess(snapshot_index, restaurant_index)
        self.assertIn("REPEATABLE READ, READ ONLY", sql[snapshot_index])
        self.assertFalse(any("FOR UPDATE" in statement for statement in sql))
        self.assertFalse(any(statement.startswith(("INSERT", "UPDATE", "DELETE")) for statement in sql))
        with connection.cursor() as cursor:
            cursor.execute("SHOW transaction_isolation")
            self.assertEqual(cursor.fetchone()[0], "read committed")
            cursor.execute("SHOW transaction_read_only")
            self.assertEqual(cursor.fetchone()[0], "off")

    def test_valid_past_date_is_no_availability_not_malformed_request(self):
        data = self.slots(date="2029-01-01").json()
        self.assertTrue(data["slots"])
        self.assertTrue(all(slot["status"] == "unavailable" for slot in data["slots"]))
        response = self.tables(date="2029-01-01")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["assignment_reason"], "INVALID_TIME")

    def test_no_list_or_individual_reservation_exposes_other_people(self):
        booking = self.create()
        for path in (CREATE_URL, f"{CREATE_URL}{booking.pk}/", f"{CREATE_URL}{booking.public_code}/"):
            response = self.client.get(path)
            self.assertIn(response.status_code, (404, 405))
            for value in (CONTACT.name.strip(), CONTACT.phone, str(booking.pk), booking.public_code):
                self.assertNotIn(value, response.content.decode())
