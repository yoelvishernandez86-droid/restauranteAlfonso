"""Versiones, auditoría de compatibilidad e inicialización reproducible."""

from dataclasses import replace
from datetime import datetime, timedelta, timezone
from io import StringIO
from unittest.mock import patch
from uuid import uuid4

from django.core.exceptions import PermissionDenied
from django.core.management import call_command

from apps.reservations.domain.configuration import DEFAULT_RESTAURANT_CONFIGURATION
from apps.reservations.domain.types import TablePreference
from apps.reservations.domain.dates import get_local_date_key, get_local_minute_of_day
from apps.reservations.domain.availability import get_arrival_slot_bounds
from apps.reservations.models import Reservation
from apps.reservations.selectors import compatibility_inputs
from apps.reservations.services import (
    ReservationContact, ReservationSelection, create_reservation, reservation_snapshot, reschedule_reservation, update_reservation_contact,
)
from apps.tables.models import Restaurant, RestaurantConfigurationVersion, RestaurantTable
from apps.tables.selectors import assignment_from_json, assignment_to_json, configuration_to_domain
from apps.tables.services import activate_configuration_version, create_configuration_version, validate_configuration_version
from core.exceptions import ServiceError

from .support import CONTACT, DAY, REFERENCE, PersistenceCase, small_configuration


class ConfigurationPersistenceTests(PersistenceCase):
    def test_arrival_history_cutoff_matches_full_history_across_zones_and_calendar_edges(self):
        # Entradas a ambos lados del margen y del día, con instantes SQL reales.
        for offset in (-10, -4, -3, -1, 0, 1, 10):
            reference = REFERENCE + timedelta(days=offset)
            with patch("django.utils.timezone.now", return_value=reference):
                create_reservation(self.restaurant.pk, ReservationSelection(reference.date().isoformat(), "13:00", 2),
                                   CONTACT, context=self.context, idempotency_key=uuid4().hex, origin="phone")
        starts = list(Reservation.objects.values_list("starts_at", flat=True))
        for zone in ("Atlantic/Canary", "Pacific/Kiritimati", "Pacific/Honolulu", "America/Havana"):
            for reference in (REFERENCE, datetime(1, 1, 2, 12, tzinfo=timezone.utc), datetime(9999, 12, 30, 12, tzinfo=timezone.utc)):
                with self.subTest(zone=zone, reference=reference):
                    config = small_configuration(time_zone=zone)
                    r = config.reservation
                    today, minute = get_local_date_key(reference, zone), get_local_minute_of_day(reference, zone)
                    expected = {start for start in starts if get_local_date_key(start, zone) > today or
                                (get_local_date_key(start, zone) == today and get_arrival_slot_bounds(get_local_minute_of_day(start, zone), r)[1] > minute)}
                    actual = compatibility_inputs(self.restaurant.pk, config, reference)[2]
                    self.assertEqual({arrival.start_at for arrival in actual}, expected)

    def candidate(self, configuration):
        return create_configuration_version(self.restaurant.pk, configuration, context=self.context)

    def rejected(self, configuration, rule):
        before = {str(r.pk): reservation_snapshot(r) for r in Reservation.objects.all()}
        version = self.candidate(configuration)
        previous_id = self.restaurant.active_configuration_id
        previous_revision = Restaurant.objects.get(pk=self.restaurant.pk).availability_revision
        conflicts = validate_configuration_version(self.restaurant.pk, version.pk, context=self.context)
        self.assertIn(rule, {c["rule"] for c in conflicts})
        with self.assertRaises(ServiceError) as error:
            activate_configuration_version(self.restaurant.pk, version.pk, expected_active_version_id=previous_id,
                                           context=self.context, reason="Intento incompatible")
        self.assertEqual(error.exception.code, "CONFIGURATION_INCOMPATIBLE")
        self.restaurant.refresh_from_db()
        version.refresh_from_db()
        self.assertEqual((self.restaurant.active_configuration_id, self.restaurant.availability_revision), (previous_id, previous_revision))
        self.assertIsNone(version.activated_at)
        self.assertEqual({str(r.pk): reservation_snapshot(r) for r in Reservation.objects.all()}, before)

    def test_initialization_command_is_idempotent_and_converts_to_approved_domain(self):
        original_id = self.restaurant.active_configuration_id
        for _ in range(2):
            call_command("initialize_restaurant", stdout=StringIO())
        self.restaurant.refresh_from_db()
        self.assertEqual(Restaurant.objects.count(), 1)
        self.assertEqual(RestaurantTable.objects.count(), 20)
        self.assertEqual(RestaurantConfigurationVersion.objects.count(), 1)
        self.assertEqual(self.restaurant.active_configuration_id, original_id)
        self.assertEqual(configuration_to_domain(self.restaurant.active_configuration), DEFAULT_RESTAURANT_CONFIGURATION)

    def test_initialization_never_replaces_later_active_configuration(self):
        version = self.activate(small_configuration())
        call_command("initialize_restaurant", stdout=StringIO())
        self.restaurant.refresh_from_db()
        self.assertEqual(self.restaurant.active_configuration_id, version.pk)
        self.assertEqual(RestaurantConfigurationVersion.objects.count(), 2)

    def test_candidates_validate_and_permissions_and_expected_active_version_are_enforced(self):
        current = configuration_to_domain(self.restaurant.active_configuration)
        invalid = replace(current, reservation=replace(current.reservation, total_chairs=0))
        with self.assertRaises(ValueError):
            self.candidate(invalid)
        self.assertEqual(RestaurantConfigurationVersion.objects.count(), 1)
        with self.assertRaises(PermissionDenied):
            create_configuration_version(self.restaurant.pk, current, context=self.guest)
        pending = self.candidate(current)
        with self.assertRaisesRegex(ServiceError, "CONFIGURATION_CHANGED"):
            activate_configuration_version(self.restaurant.pk, pending.pk, expected_active_version_id=None,
                                           context=self.context, reason="Revisión antigua")

    def test_assignment_json_has_explicit_schema_types_and_canonical_map_keys(self):
        payload = assignment_to_json(DEFAULT_RESTAURANT_CONFIGURATION.assignment)
        self.assertEqual(assignment_from_json(payload), DEFAULT_RESTAURANT_CONFIGURATION.assignment)
        for changes in ({"unknown": []}, {"seats_per_table": True}, {"terrace_pair_tables": [1, 2]},
                        {"terrace_eight_person_preferences": {"01": [1, 2]}}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                assignment_from_json(dict(payload, **changes))
        with self.assertRaises(ValueError):
            assignment_from_json({})

    def test_new_duration_and_advance_preserve_old_intervals_including_last_start(self):
        booking = self.create(time="20:30", table=1)
        original = reservation_snapshot(booking)
        current = configuration_to_domain(self.restaurant.active_configuration)
        version = self.activate(replace(current, reservation=replace(current.reservation, duration_minutes=120, minimum_advance_minutes=120)))
        booking.refresh_from_db()
        self.assertEqual(reservation_snapshot(booking), original)
        new = self.create(time="17:00", table=1)
        self.assertEqual((new.configuration_id, new.duration_minutes), (version.pk, 120))
        self.assertEqual((booking.duration_minutes, booking.ends_at.hour), (90, 21))
        update_reservation_contact(self.restaurant.pk, booking.pk, ReservationContact("Corrección", "123"), **self.command_kwargs())
        booking.refresh_from_db()
        self.assertEqual(booking.configuration_id, original["configuration_id"])
        reschedule_reservation(self.restaurant.pk, booking.pk, ReservationSelection(DAY, "15:00", 2, TablePreference("specific", 1)), **self.command_kwargs(revision=2))
        booking.refresh_from_db()
        self.assertEqual((booking.configuration_id, booking.duration_minutes), (version.pk, 120))
        self.assertEqual(booking.events.get(revision=3).before["duration_minutes"], 90)

    def test_reduced_shared_chairs_checks_combined_peak_not_each_group_separately(self):
        self.activate(small_configuration())
        self.create(guests=3, table=1)
        self.create(guests=3, table=2)
        self.rejected(small_configuration(chairs=5), "INSUFFICIENT_CHAIRS")

    def test_removing_or_moving_a_committed_table_is_incompatible(self):
        self.activate(small_configuration(chairs=3))
        self.create(table=1)
        self.rejected(small_configuration(ids=(2,), chairs=3), "TABLE_REMOVED")
        self.rejected(small_configuration(chairs=3, zones={1: "interior"}), "ASSIGNMENT_INCOMPATIBLE")

    def test_reducing_group_capacity_or_heads_rejects_preserved_assignment(self):
        current = small_configuration()
        self.activate(current)
        self.create(guests=3, table=1)
        self.rejected(replace(current, assignment=replace(current.assignment, seats_per_table=1, single_table_capacity=2)), "ASSIGNMENT_INCOMPATIBLE")
        self.rejected(replace(current, assignment=replace(current.assignment, single_table_capacity=2, single_table_head_seats=0)), "ASSIGNMENT_INCOMPATIBLE")

    def test_disabling_indoor_exception_rejects_an_existing_exception(self):
        current = small_configuration(ids=(11, 12), zones={11: "interior", 12: "interior"})
        self.activate(current)
        # Tres personas se sientan de forma convencional en dos mesas. Forzamos
        # la excepción real con un grupo de cinco que requiere ambas cabeceras.
        current = replace(current, reservation=replace(current.reservation, max_guests=6))
        self.activate(current)
        booking = self.create(guests=5)
        self.assertTrue(booking.is_exceptional)
        candidate = replace(current, reservation=replace(current.reservation, max_guests=4, allow_indoor_head_seats_as_last_resort=False))
        self.rejected(candidate, "ASSIGNMENT_INCOMPATIBLE")

    def test_hours_timezone_first_start_and_grid_check_original_conditions(self):
        current = small_configuration()
        self.activate(current)
        self.create(time="13:30", table=1)
        cases = (
            {"opening_time": "14:00", "first_reservation_time": "14:00"},
            {"first_reservation_time": "14:00"},
            {"closing_time": "14:30", "latest_start_time": "13:30", "duration_minutes": 60},
            {"time_zone": "Europe/Madrid"},
            {"slot_minutes": 60},
            {"latest_start_time": "13:00"},
        )
        for changes in cases:
            with self.subTest(changes=changes):
                self.rejected(replace(current, reservation=replace(current.reservation, **changes)), "SCHEDULE_INCOMPATIBLE")

    def test_reduced_arrival_limit_and_changed_slot_size_regroup_all_versions(self):
        current = small_configuration()
        self.activate(current)
        self.create(table=1)
        self.create(table=2)
        self.rejected(replace(current, reservation=replace(current.reservation, max_reservations_per_slot=1)), "SLOT_FULL")

    def test_new_grid_counts_different_original_start_times_in_same_candidate_slot(self):
        current = small_configuration(max_reservations_per_slot=1)
        self.activate(current)
        self.create(time="13:00", table=1)
        self.create(time="13:30", table=2)
        self.rejected(replace(current, reservation=replace(current.reservation, slot_minutes=60)), "SLOT_FULL")

    def test_priority_changes_do_not_redistribute_physically_valid_assignments(self):
        current = small_configuration()
        self.activate(current)
        booking = self.create()
        original = reservation_snapshot(booking)
        candidate = replace(current, assignment=replace(current.assignment, terrace_small_table_priority=(2, 1)))
        version = self.activate(candidate)
        booking.refresh_from_db()
        self.assertEqual(reservation_snapshot(booking), original)
        self.assertEqual(version.activated_by_id, self.staff.pk)
        self.assertTrue(version.activation_reason)

    def test_physical_identities_are_not_renumbered_or_recycled_between_versions(self):
        current = small_configuration()
        renamed = replace(current, tables=(replace(current.tables[0], number=99), current.tables[1]))
        with self.assertRaisesRegex(ServiceError, "TABLE_IDENTITY_CHANGED"):
            self.candidate(renamed)
        self.assertEqual(RestaurantConfigurationVersion.objects.count(), 1)
