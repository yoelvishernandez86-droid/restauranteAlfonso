"""El esquema central aprobado y los snapshots no dependen de Django."""

from dataclasses import FrozenInstanceError, replace
import unittest

from apps.reservations.domain.availability import get_time_slots
from apps.reservations.domain.configuration import (
    DEFAULT_RESTAURANT_CONFIGURATION as DEFAULT,
    LEGACY_RESTAURANT_CONFIGURATION as LEGACY,
    assert_valid_configuration, create_restaurant_configuration,
    get_head_seats_limit, get_physical_table_capacity,
    validate_restaurant_configuration,
)
from apps.reservations.domain.dates import get_effective_latest_start, is_valid_reservation_time_value


class ConfigurationTests(unittest.TestCase):
    def test_initial_inventory_and_both_baselines_are_valid(self):
        for configuration in (DEFAULT, LEGACY):
            self.assertEqual(validate_restaurant_configuration(configuration), ())
        self.assertEqual(len(DEFAULT.tables), 20)
        self.assertEqual([t.number for t in DEFAULT.tables], list(range(1, 21)))
        self.assertEqual(sum(t.normal_chair_count for t in DEFAULT.tables), 42)
        self.assertEqual([t.id for t in DEFAULT.tables if t.zone == "terraza"], list(range(1, 11)))
        self.assertEqual([t.normal_chair_count for t in DEFAULT.tables if t.id in (9, 10)], [3, 3])

    def test_visible_table_numbers_are_unique_across_the_entire_restaurant(self):
        # Distinct physical IDs cannot share a displayed number, including when
        # their tables belong to different zones of the same restaurant.
        for origin_id, duplicate_id in ((1, 2), (11, 12), (1, 11)):
            with self.subTest(origin_id=origin_id, duplicate_id=duplicate_id):
                original_number = next(t.number for t in DEFAULT.tables if t.id == origin_id)
                tables = tuple(replace(t, number=original_number) if t.id == duplicate_id else t
                               for t in DEFAULT.tables)
                configuration = replace(DEFAULT, tables=tables)
                self.assertEqual(validate_restaurant_configuration(configuration), ("uniqueTableNumbers",))
                with self.assertRaisesRegex(ValueError, "uniqueTableNumbers"):
                    create_restaurant_configuration(tables=tables)
        self.assertEqual(validate_restaurant_configuration(create_restaurant_configuration()), ())
        self.assertEqual([t.number for t in DEFAULT.tables], list(range(1, 21)))

    def test_visible_number_and_physical_id_unicity_have_distinct_diagnostics(self):
        tables = tuple(replace(t, id=1) if t.id == 2 else t for t in DEFAULT.tables)
        errors = validate_restaurant_configuration(replace(DEFAULT, tables=tables))
        self.assertIn("uniqueTableIds", errors)
        self.assertNotIn("uniqueTableNumbers", errors)
        duplicated = tuple(replace(t, id=1, number=1) if t.id == 2 else t for t in DEFAULT.tables)
        errors = validate_restaurant_configuration(replace(DEFAULT, tables=duplicated))
        self.assertIn("uniqueTableIds", errors)
        self.assertIn("uniqueTableNumbers", errors)

    def test_factory_detaches_all_mutable_input_collections(self):
        priorities = list(range(10, 0, -1))
        sequence = [1, 2, 4]
        preferences = {1: sequence}
        pairs = [[1, 2]]
        tables = list(DEFAULT.tables)
        configuration = create_restaurant_configuration(
            reservation={"minimum_advance_minutes": 90}, tables=tables,
            assignment={"terrace_small_table_priority": priorities,
                        "terrace_eight_person_preferences": preferences,
                        "terrace_pair_tables": pairs},
        )
        priorities.clear()
        sequence.append(3)
        preferences.clear()
        pairs[0].append(3)
        tables.clear()
        self.assertEqual(configuration.assignment.terrace_small_table_priority, tuple(range(10, 0, -1)))
        self.assertEqual(configuration.assignment.terrace_eight_person_preferences[1], (1, 2, 4))
        self.assertEqual(configuration.assignment.terrace_pair_tables, ((1, 2),))
        self.assertEqual(len(configuration.tables), 20)
        self.assertEqual(DEFAULT.reservation.minimum_advance_minutes, 60)
        with self.assertRaises(TypeError):
            configuration.assignment.terrace_eight_person_preferences[1] = (2,)
        with self.assertRaises(FrozenInstanceError):
            configuration.tables[0].zone = "interior"

    def test_factory_validates_but_dataclass_replace_allows_reviewing_diagnostics(self):
        with self.assertRaisesRegex(ValueError, "reservationIntervals"):
            create_restaurant_configuration(reservation={"slot_minutes": True})
        self.assertIn("reservationIntervals", validate_restaurant_configuration(
            replace(DEFAULT, reservation=replace(DEFAULT.reservation, slot_minutes=True)),
        ))
        legacy = create_restaurant_configuration(base=LEGACY, reservation={"duration_minutes": 120})
        self.assertEqual(legacy.reservation.first_reservation_time, "12:00")
        self.assertEqual(legacy.reservation.minimum_advance_minutes, 0)
        with self.assertRaises(TypeError):
            create_restaurant_configuration(reservation={"client_can_bypass_advance": True})

    def test_invalid_operational_numbers_and_flags(self):
        cases = (
            ("slot_minutes", 0, "reservationIntervals"),
            ("slot_minutes", True, "reservationIntervals"),
            ("duration_minutes", -1, "reservationIntervals"),
            ("duration_minutes", 1.5, "reservationIntervals"),
            ("minimum_advance_minutes", -1, "reservationIntervals"),
            ("minimum_advance_minutes", False, "reservationIntervals"),
            ("max_reservations_per_slot", 0, "maxReservationsPerSlot"),
            ("max_reservations_per_slot", True, "maxReservationsPerSlot"),
            ("max_guests", 0, "maxGuests"),
            ("max_guests", 23, "maxGuestsExceedsPhysicalCapacity"),
            ("total_chairs", 0, "totalChairs"),
            ("total_chairs", 43, "totalChairs"),
            ("allow_indoor_head_seats_as_last_resort", "yes", "allowIndoorHeadSeatsAsLastResort"),
        )
        for name, value, expected in cases:
            with self.subTest(field=name, value=value):
                configuration = replace(DEFAULT, reservation=replace(DEFAULT.reservation, **{name: value}))
                self.assertIn(expected, validate_restaurant_configuration(configuration))
                with self.assertRaises(ValueError):
                    assert_valid_configuration(configuration)

    def test_invalid_time_zone_and_strict_time_formats(self):
        for zone in ("Invalid/Zone", "../UTC", "/UTC", "Atlantic\\Canary"):
            with self.subTest(zone=zone):
                configuration = replace(DEFAULT, reservation=replace(DEFAULT.reservation, time_zone=zone))
                self.assertIn("timeZone", validate_restaurant_configuration(configuration))
        for field in ("opening_time", "first_reservation_time", "latest_start_time", "closing_time"):
            for value in ("1:00", "24:00", "13:00\n", "１３:００"):
                with self.subTest(field=field, value=value):
                    configuration = replace(DEFAULT, reservation=replace(DEFAULT.reservation, **{field: value}))
                    self.assertIn("reservationTimeFormat", validate_restaurant_configuration(configuration))

    def test_structural_time_order_and_effective_first_start(self):
        cases = (
            ({"opening_time": "22:00"}, "openingClosing"),
            ({"latest_start_time": "23:00"}, "latestStartClosing"),
            ({"latest_start_time": "11:30"}, "latestStartOpening"),
            ({"duration_minutes": 601}, "durationOutsideOpeningHours"),
            ({"first_reservation_time": "11:30"}, "firstReservationTime"),
            ({"first_reservation_time": "21:00"}, "firstReservationTime"),
            ({"duration_minutes": 600}, "firstReservationTime"),
        )
        for changes, error in cases:
            with self.subTest(changes=changes):
                configuration = replace(DEFAULT, reservation=replace(DEFAULT.reservation, **changes))
                self.assertIn(error, validate_restaurant_configuration(configuration))
                with self.assertRaisesRegex(ValueError, error):
                    create_restaurant_configuration(reservation=changes)
        # Un umbral no alineado no desplaza la cuadrícula anclada en apertura.
        r = replace(DEFAULT.reservation, first_reservation_time="13:10")
        self.assertEqual(validate_restaurant_configuration(replace(DEFAULT, reservation=r)), ())
        self.assertFalse(is_valid_reservation_time_value("13:10", r, "2026-12-27"))
        self.assertFalse(is_valid_reservation_time_value("13:00", r, "2026-12-27"))
        self.assertTrue(is_valid_reservation_time_value("13:30", r, "2026-12-27"))

    def test_recurring_first_start_requires_an_ordinary_grid_slot(self):
        # A first-start threshold can leave time before closing but no full
        # duration on the opening-anchored grid. Equality at the limit is valid.
        for first, valid in (("20:00", True), ("20:01", False), ("20:10", False)):
            changes = dict(closing_time="21:50", latest_start_time="21:30",
                           duration_minutes=100, first_reservation_time=first)
            configuration = replace(DEFAULT, reservation=replace(DEFAULT.reservation, **changes))
            with self.subTest(first=first):
                if valid:
                    self.assertEqual(validate_restaurant_configuration(configuration), ())
                    self.assertEqual(create_restaurant_configuration(reservation=changes), configuration)
                else:
                    self.assertEqual(validate_restaurant_configuration(configuration), ("firstReservationTime",))
                    with self.assertRaisesRegex(ValueError, "firstReservationTime"):
                        create_restaurant_configuration(reservation=changes)
        # The complete ordinary opening window can be booked from its opening.
        full_window = create_restaurant_configuration(
            base=LEGACY, reservation={"duration_minutes": 600},
        )
        self.assertEqual(get_effective_latest_start(full_window.reservation, "2026-12-27"), 12 * 60)

    def test_invalid_inventory_ids_coordinates_chairs_and_stock(self):
        cases = (
            ((DEFAULT.tables[0], DEFAULT.tables[0]), "uniqueTableIds"),
            ((replace(DEFAULT.tables[0], id=True), *DEFAULT.tables[1:]), "tables"),
            ((replace(DEFAULT.tables[0], x=float("nan")), *DEFAULT.tables[1:]), "tables"),
            ((replace(DEFAULT.tables[0], y=float("inf")), *DEFAULT.tables[1:]), "tables"),
            ((replace(DEFAULT.tables[0], zone="roof"), *DEFAULT.tables[1:]), "tables"),
            ((replace(DEFAULT.tables[0], number=0), *DEFAULT.tables[1:]), "tables"),
            ((replace(DEFAULT.tables[0], normal_chair_count=True), *DEFAULT.tables[1:]), "table1ChairCount"),
            ((replace(DEFAULT.tables[0], normal_chair_count=0), *DEFAULT.tables[1:]), "table1ChairCount"),
            ((replace(DEFAULT.tables[0], normal_chair_count=1), *DEFAULT.tables[1:]), "totalChairs"),
            ((), "tables"),
        )
        for tables, expected in cases:
            with self.subTest(expected=expected, tables=tables[:1]):
                self.assertIn(expected, validate_restaurant_configuration(replace(DEFAULT, tables=tables)))

    def test_all_assignment_references_and_duplicates_are_validated(self):
        cases = (
            ({"terrace_pair_tables": ((1, 11),)}, "terracePairReference"),
            ({"terrace_pair_tables": ((1, 1),)}, "terracePairReference"),
            ({"terrace_pair_tables": ((1, 2, 3),)}, "terracePairReference"),
            ({"interior_table_order": (11, 12)}, "interiorTableOrder"),
            ({"interior_table_order": (11,) * 10}, "interiorTableOrder"),
            ({"interior_reverse_order_origins": (11, 11)}, "interiorReverseOrderOrigins"),
            ({"interior_reverse_order_origins": (1,)}, "interiorReverseOrderOrigins"),
            ({"terrace_preferred_sequences": ((1, 1),)}, "terraceSequence"),
            ({"terrace_origin_two_sequences": ((2, 20),)}, "terraceSequence"),
            ({"terrace_eight_person_preferences": {11: (1, 2, 4)}}, "provisionalTerraceSequence"),
            ({"terrace_eight_person_preferences": {1: (1, 2, 11)}}, "provisionalTerraceSequence"),
            ({"terrace_three_table_alternatives": (4, 4)}, "terraceThreeTableAlternativesDuplicate"),
            ({"terrace_three_table_alternatives": (14,)}, "terraceThreeTableAlternativesReference"),
            ({"terrace_three_person_priority": (1, 1)}, "terracePriorityReference"),
            ({"terrace_small_table_priority": (11,)}, "terracePriorityReference"),
            ({"terrace_small_table_priority": (True,)}, "terracePriorityReference"),
        )
        for changes, expected in cases:
            with self.subTest(changes=changes):
                configuration = replace(DEFAULT, assignment=replace(DEFAULT.assignment, **changes))
                self.assertIn(expected, validate_restaurant_configuration(configuration))

    def test_capacity_configuration_and_helpers_reject_booleans(self):
        for changes in ({"seats_per_table": 0}, {"single_table_capacity": True},
                        {"single_table_head_seats": -1}, {"group_head_seats": False},
                        {"single_table_capacity": 4}):
            with self.subTest(changes=changes):
                configuration = replace(DEFAULT, assignment=replace(DEFAULT.assignment, **changes))
                self.assertIn("assignmentCapacity", validate_restaurant_configuration(configuration))
        for count in (True, False, 0, -1, 1.5, "2"):
            for function in (get_physical_table_capacity, get_head_seats_limit):
                with self.subTest(function=function, count=count), self.assertRaises(ValueError):
                    function(count, DEFAULT.assignment)
        self.assertEqual(get_physical_table_capacity(2.0, DEFAULT.assignment), 6)
        self.assertEqual(get_head_seats_limit(10, DEFAULT.assignment), 2)

    def test_maximum_guests_is_bounded_by_real_single_zone_and_global_chairs(self):
        tables = tuple(replace(t, normal_chair_count=1) for t in DEFAULT.tables)
        configuration = replace(DEFAULT, tables=tables, reservation=replace(DEFAULT.reservation, total_chairs=20))
        self.assertIn("maxGuestsExceedsPhysicalCapacity", validate_restaurant_configuration(configuration))
        smaller = replace(configuration, reservation=replace(configuration.reservation, max_guests=12))
        self.assertEqual(validate_restaurant_configuration(smaller), ())

    def test_invalid_configuration_is_rejected_by_public_temporal_entry(self):
        from datetime import datetime, timezone
        invalid = replace(DEFAULT, reservation=replace(DEFAULT.reservation, slot_minutes=0))
        with self.assertRaisesRegex(ValueError, "reservationIntervals"):
            get_time_slots("2026-12-27", 2, configuration=invalid, reservations=(),
                           reference=datetime(2026, 12, 27, tzinfo=timezone.utc))

    def test_latest_start_calculation_is_safe_on_invalid_intervals(self):
        for changes in ({"slot_minutes": 0}, {"duration_minutes": True},
                        {"duration_minutes": 601}, {"closing_time": "bad"}):
            with self.subTest(changes=changes):
                self.assertIsNone(get_effective_latest_start(replace(DEFAULT.reservation, **changes), "2026-12-27"))
