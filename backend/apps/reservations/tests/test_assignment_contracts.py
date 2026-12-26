"""Independent physical invariants, including the original 92,928-case product.

The oracle uses only the approved default seating formula. It never imports
production candidate generation or capacity helpers to decide feasibility.
"""

from dataclasses import FrozenInstanceError, replace
from math import ceil
from unittest import TestCase

from apps.reservations.domain.assignment import (
    get_interior_required_tables,
    get_table_assignment_result,
    get_terrace_required_tables,
)
from apps.reservations.domain.configuration import DEFAULT_RESTAURANT_CONFIGURATION
from apps.reservations.domain.types import TablePreference


def reference_solution_exists(terrace, interior, guests, preference, exception_allowed):
    """Default capacities and zone constraints, independent of production search."""
    required_terrace = 1 if guests <= 3 else max(2, ceil((guests - 2) / 2))
    terrace_exists = len(terrace) >= required_terrace
    conventional = ceil(guests / 2)
    if preference.kind == "specific":
        origin = preference.table_id
        if origin in terrace:
            return terrace_exists
        if origin not in interior:
            return False
        if len(interior) >= conventional:
            return True
        if terrace_exists:
            return False
    elif terrace_exists:
        return True
    if len(interior) >= conventional:
        return True
    if not exception_allowed:
        return False
    for table_count in range(1, conventional):
        head_limit = 1 if table_count == 1 else 2
        capacity = 3 if table_count == 1 else table_count * 2 + 2
        if (len(interior) >= table_count and 1 <= guests - table_count * 2 <= head_limit
                and guests <= capacity):
            return True
    return False


class AssignmentContractsTests(TestCase):
    def assign(self, **overrides):
        arguments = dict(
            configuration=DEFAULT_RESTAURANT_CONFIGURATION,
            free_table_ids=(1, 2, 9, 10, 11, 12, 13),
            guest_count=2, preference=TablePreference(), occupied_chairs=0,
        )
        arguments.update(overrides)
        return get_table_assignment_result(**arguments)

    def test_defensive_physical_rejections_and_precedence(self):
        for preference in (None, TablePreference("specific", 0),
                           TablePreference("specific", -1), TablePreference("specific", 1.5),
                           TablePreference("specific", True), TablePreference("specific", float("nan"))):
            with self.subTest(preference=preference):
                self.assertEqual(self.assign(preference=preference).reason, "REQUESTED_TABLE_UNAVAILABLE")
        for ids in ((1, 1), (0,), (-1,), (1.5,), (True,), (float("nan"),), (999,)):
            with self.subTest(ids=ids):
                self.assertEqual(self.assign(free_table_ids=ids).reason, "NO_AVAILABLE_TABLES")
        for chairs in (-1, 43, 0.5, True, float("nan"), float("inf")):
            with self.subTest(chairs=chairs):
                self.assertEqual(self.assign(occupied_chairs=chairs).reason, "INSUFFICIENT_CHAIRS")
        for guests in (0, -1, 23, 1.5, True, float("nan"), float("inf")):
            with self.subTest(guests=guests):
                self.assertEqual(self.assign(guest_count=guests).reason, "INVALID_GUEST_COUNT")
        self.assertEqual(self.assign(free_table_ids=(1, 1), guest_count=0,
                                     occupied_chairs=-1).reason, "NO_AVAILABLE_TABLES")
        self.assertEqual(self.assign(guest_count=0, occupied_chairs=-1).reason, "INSUFFICIENT_CHAIRS")
        self.assertEqual(self.assign(guest_count=23, occupied_chairs=42).reason, "INVALID_GUEST_COUNT")
        self.assertEqual(self.assign(free_table_ids=(999,), occupied_chairs=42).reason, "INSUFFICIENT_CHAIRS")
        self.assertEqual(self.assign(free_table_ids=()).reason, "NO_AVAILABLE_TABLES")
        self.assertEqual(self.assign(free_table_ids=(), preference=TablePreference("specific", 1)).reason,
                         "REQUESTED_TABLE_UNAVAILABLE")

    def test_integral_floats_match_the_typescript_number_contract(self):
        self.assertEqual(self.assign(guest_count=2.0, free_table_ids=(1.0, 2.0), occupied_chairs=0.0),
                         self.assign(free_table_ids=(1, 2)))
        self.assertEqual(self.assign(preference=TablePreference("specific", 1.0)),
                         self.assign(preference=TablePreference("specific", 1)))

    def test_theoretical_minimum_helpers(self):
        configuration = DEFAULT_RESTAURANT_CONFIGURATION
        for guests in range(1, 23):
            with self.subTest(guests=guests):
                self.assertEqual(get_terrace_required_tables(guests, configuration.assignment, 22),
                                 1 if guests <= 3 else max(2, ceil((guests - 2) / 2)))
                self.assertEqual(get_interior_required_tables(guests, configuration.assignment, 22),
                                 ceil(guests / 2))
        for guests in (0, -1, 23, True, 2.5, float("nan")):
            for helper in (get_terrace_required_tables, get_interior_required_tables):
                with self.subTest(guests=guests, helper=helper.__name__):
                    with self.assertRaises(ValueError):
                        helper(guests, configuration.assignment, 22)

    def test_assignment_outputs_and_inputs_are_immutable(self):
        ids = [1, 2, 4, 11, 12]
        preference = TablePreference("specific", 1)
        result = self.assign(free_table_ids=ids, guest_count=8, preference=preference)
        self.assertEqual(ids, [1, 2, 4, 11, 12])
        self.assertEqual(result.assignment.table_ids, (1, 2, 4))
        with self.assertRaises(FrozenInstanceError):
            result.assignment.guest_count = 1
        with self.assertRaises(FrozenInstanceError):
            preference.table_id = 2
        ids.clear()
        self.assertEqual(result.assignment.table_ids, (1, 2, 4))

    def test_92928_sample_combinations_against_independent_oracle(self):
        terrace_masks = (0, 1, 2, 3, 7, 43, 173, 256, 512, 768, 1022, 1023)
        interior_counts = (0, 1, 2, 3, 4, 6, 8, 10)
        preferences = (TablePreference(), *(TablePreference("specific", origin) for origin in range(1, 22)))
        configuration = DEFAULT_RESTAURANT_CONFIGURATION
        no_exception = replace(configuration, reservation=replace(
            configuration.reservation, allow_indoor_head_seats_as_last_resort=False))
        checked = 0
        for mask in terrace_masks:
            terrace = tuple(table_id for table_id in range(1, 11) if mask & (1 << (table_id - 1)))
            for interior_count in interior_counts:
                interior = tuple(range(11, 11 + interior_count))
                free = terrace + interior
                for guests in range(1, 23):
                    for preference in preferences:
                        for exception_allowed, config in ((False, no_exception), (True, configuration)):
                            checked += 1
                            context = (mask, interior_count, guests, preference, exception_allowed)
                            result = get_table_assignment_result(configuration=config, free_table_ids=free,
                                                                 guest_count=guests, preference=preference)
                            should_exist = reference_solution_exists(terrace, interior, guests,
                                                                      preference, exception_allowed)
                            if (result.assignment is not None) != should_exist:
                                self.fail(f"Viabilidad inconsistente: {context!r}, resultado={result!r}")
                            assignment = result.assignment
                            if assignment is None:
                                self.assertIsNotNone(result.reason)
                                continue
                            self.assertIsNone(result.reason)
                            count = len(assignment.table_ids)
                            self.assertEqual(len(set(assignment.table_ids)), count)
                            self.assertEqual(assignment.required_tables, count)
                            self.assertTrue(set(assignment.table_ids) <= set(free))
                            self.assertLessEqual(guests, 3 if count == 1 else 2 * count + 2)
                            self.assertLessEqual(assignment.head_seats_used, 1 if count == 1 else 2)
                            self.assertTrue(all((table_id <= 10) == (assignment.zone == "terraza")
                                                for table_id in assignment.table_ids))
                            if preference.kind == "specific":
                                self.assertIn(preference.table_id, assignment.table_ids)
                            if assignment.is_exceptional:
                                self.assertEqual(assignment.zone, "interior")
                                self.assertGreater(assignment.head_seats_used, 0)
                                self.assertTrue(exception_allowed)
                            elif assignment.zone == "interior":
                                self.assertEqual(assignment.head_seats_used, 0)
                                self.assertLessEqual(guests, 2 * count)
        self.assertEqual(checked, 92_928)
