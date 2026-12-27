"""Los contratos físicos y el cupo evolucionan sin perder la paridad anterior."""

from datetime import datetime, timedelta, timezone
import unittest

from apps.reservations.domain.availability import (
    get_assignment_result, get_available_tables, get_reservation_availability, get_table_assignment, get_time_slots,
)
from apps.reservations.domain.configuration import DEFAULT_RESTAURANT_CONFIGURATION
from apps.reservations.domain.types import ExistingArrival, ExistingReservation, TablePreference


class IndependentArrivalTests(unittest.TestCase):
    def setUp(self):
        self.start = datetime(2026, 12, 27, 13, tzinfo=timezone.utc)
        self.arguments = dict(configuration=DEFAULT_RESTAURANT_CONFIGURATION, reference=self.start - timedelta(hours=2))

    def test_completed_reservations_consume_arrivals_without_physical_resources(self):
        args = dict(self.arguments, reservations=(), arrivals=(ExistingArrival(self.start), ExistingArrival(self.start)))
        result = get_assignment_result("2026-12-27", "13:00", 2, TablePreference(), **args)
        self.assertEqual(result.reason, "SLOT_FULL")
        self.assertIsNone(get_table_assignment("2026-12-27", "13:00", 2, TablePreference(), **args))
        self.assertFalse(any(t.available for t in get_available_tables("2026-12-27", "13:00", 2, **args)))
        self.assertEqual(get_time_slots("2026-12-27", 2, **args)[0].status, "unavailable")
        self.assertEqual(get_reservation_availability("2026-12-27", "13:00", 2, TablePreference(), **args).assignment_reason, "SLOT_FULL")

    def test_physical_commitments_can_exist_without_consuming_arrivals(self):
        resource = ExistingReservation(self.start, self.start + timedelta(minutes=90), 2, (1, 2))
        args = dict(self.arguments, reservations=(resource,), arrivals=())
        result = get_assignment_result("2026-12-27", "13:00", 2, TablePreference("specific", 3), **args)
        self.assertIsNotNone(result.assignment)
        self.assertEqual(get_assignment_result("2026-12-27", "13:00", 2, TablePreference("specific", 1), **args).reason, "REQUESTED_TABLE_UNAVAILABLE")

    def test_one_multitable_resource_and_one_arrival_count_once_each(self):
        resource = ExistingReservation(self.start, self.start + timedelta(minutes=90), 22, tuple(range(1, 11)))
        args = dict(self.arguments, reservations=(resource,), arrivals=(ExistingArrival(self.start),))
        self.assertIsNotNone(get_assignment_result("2026-12-27", "13:00", 20, TablePreference(), **args).assignment)
        self.assertEqual(get_assignment_result("2026-12-27", "13:00", 21, TablePreference(), **args).reason, "INSUFFICIENT_CHAIRS")

    def test_omitting_arrivals_retains_step23_behavior(self):
        resources = tuple(ExistingReservation(self.start, self.start + timedelta(minutes=90), 2, (i,)) for i in (1, 2))
        self.assertEqual(get_assignment_result("2026-12-27", "13:00", 2, TablePreference(), reservations=resources, **self.arguments).reason, "SLOT_FULL")
        self.assertIsNotNone(get_assignment_result("2026-12-27", "13:00", 2, TablePreference(), reservations=resources, arrivals=(), **self.arguments).assignment)
