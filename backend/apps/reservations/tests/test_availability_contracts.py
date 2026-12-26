"""Consistency guarantees of the domain's public availability queries."""

from dataclasses import FrozenInstanceError, replace
from datetime import datetime, timedelta, timezone
import unittest

from apps.reservations.domain.availability import (
    get_assignment_result,
    get_available_tables,
    get_reservation_availability,
    get_table_assignment,
    get_time_slots,
)
from apps.reservations.domain.configuration import DEFAULT_RESTAURANT_CONFIGURATION
from apps.reservations.domain.dates import local_datetime_to_instant
from apps.reservations.domain.types import (
    AUTHORIZED_STAFF_POLICY, ONLINE_POLICY, ExistingReservation, TablePreference,
)


CONFIGURATION = DEFAULT_RESTAURANT_CONFIGURATION
DATE = "2026-07-15"
REFERENCE = datetime(2026, 7, 14, 8, tzinfo=timezone.utc)


def booking(time, guests, ids, *, duration=90):
    start = local_datetime_to_instant(DATE, time, "Atlantic/Canary")
    return ExistingReservation(start, start + timedelta(minutes=duration), guests, tuple(ids))


class AvailabilityContractTests(unittest.TestCase):
    def test_summary_plan_and_assignment_agree_across_preferences(self):
        # A specific failure may coexist with a successful automatic proposal;
        # every enabled table must participate in a complete valid assignment.
        occupancies = (
            (), (booking("14:00", 2, range(1, 11)),),
            (booking("14:00", 2, range(11, 21)),),
        )
        for reservations in occupancies:
            options = dict(configuration=CONFIGURATION,
                           reservations=reservations, reference=REFERENCE)
            for guests in (2, 3, 8, 22):
                tables = get_available_tables(DATE, "14:00", guests, **options)
                automatic = get_table_assignment(
                    DATE, "14:00", guests, TablePreference(), **options,
                )
                for selected in (TablePreference(), TablePreference("specific", 1),
                                 TablePreference("specific", 11), TablePreference("specific", 21)):
                    with self.subTest(reservations=reservations, guests=guests, selected=selected):
                        result = get_assignment_result(DATE, "14:00", guests, selected, **options)
                        summary = get_reservation_availability(DATE, "14:00", guests, selected, **options)
                        self.assertEqual(summary.tables, tables)
                        self.assertEqual(summary.automatic_assignment, automatic)
                        self.assertEqual(summary.requested_assignment, result.assignment)
                        self.assertEqual(summary.assignment_reason, result.reason)
                        self.assertEqual([table.id for table in summary.tables], list(range(1, 21)))
                        if selected.kind == "specific" and selected.table_id <= 20:
                            flag = next(table.available for table in tables if table.id == selected.table_id)
                            self.assertEqual(flag, result.assignment is not None)

    def test_global_rejections_disable_every_table_and_proposal(self):
        full_slot = (booking("14:00", 1, (1,)), booking("14:15", 1, (2,)))
        no_chairs = (booking("13:30", 22, range(1, 11)),
                     booking("13:45", 20, range(11, 21)))
        cases = (
            (DATE, "14:00", 0, (), "INVALID_GUEST_COUNT"),
            ("2026-02-29", "14:00", 2, (), "INVALID_DATE"),
            (DATE, "12:00", 2, (), "INVALID_TIME"),
            (DATE, "14:00", 2, full_slot, "SLOT_FULL"),
            (DATE, "14:00", 2, no_chairs, "INSUFFICIENT_CHAIRS"),
        )
        for date, time, guests, reservations, reason in cases:
            with self.subTest(reason=reason):
                summary = get_reservation_availability(
                    date, time, guests, TablePreference("specific", 21),
                    configuration=CONFIGURATION, reservations=reservations,
                    reference=REFERENCE,
                )
                self.assertEqual(summary.assignment_reason, reason)
                self.assertIsNone(summary.requested_assignment)
                self.assertIsNone(summary.automatic_assignment)
                self.assertEqual(len(summary.tables), 20)
                self.assertFalse(any(table.available for table in summary.tables))

    def test_staff_policy_propagates_through_all_queries(self):
        # 12:30 local: a 13:00 booking is online-too-soon but future for staff.
        reference = datetime(2026, 7, 15, 11, 30, tzinfo=timezone.utc)
        for policy, available in ((ONLINE_POLICY, False), (AUTHORIZED_STAFF_POLICY, True)):
            with self.subTest(policy=policy):
                options = dict(configuration=CONFIGURATION, reference=reference,
                               reservations=(), policy=policy)
                summary = get_reservation_availability(DATE, "13:00", 2, TablePreference(), **options)
                self.assertEqual(summary.automatic_assignment is not None, available)
                self.assertEqual(summary.requested_assignment is not None, available)
                self.assertEqual(any(table.available for table in summary.tables), available)
                self.assertEqual(
                    next(slot.status for slot in get_time_slots(DATE, 2, **options) if slot.time == "13:00"),
                    "available" if available else "unavailable",
                )
                self.assertEqual(any(table.available for table in get_available_tables(
                    DATE, "13:00", 2, **options,
                )), available)

    def test_client_dictionary_cannot_act_as_effective_server_policy(self):
        for policy in ({"bypass_minimum_advance": True}, True, "staff", None):
            with self.subTest(policy=policy), self.assertRaises(ValueError):
                get_reservation_availability(
                    DATE, "14:00", 2, TablePreference(),
                    configuration=CONFIGURATION, reservations=(),
                    reference=REFERENCE, policy=policy,
                )

    def test_summary_is_an_immutable_snapshot_preserving_inventory_order(self):
        configuration = replace(CONFIGURATION, tables=CONFIGURATION.tables[::-1])
        reservations = [booking("14:00", 2, (1,))]
        before = reservations[:]
        summary = get_reservation_availability(
            DATE, "14:00", 8, TablePreference(),
            configuration=configuration, reservations=reservations,
            reference=REFERENCE,
        )
        self.assertEqual(reservations, before)
        self.assertEqual(tuple(table.id for table in summary.tables), tuple(range(20, 0, -1)))
        with self.assertRaises(FrozenInstanceError):
            summary.assignment_reason = "INVALID_TIME"
        with self.assertRaises(FrozenInstanceError):
            summary.tables[0].available = False
        reservations.clear()
        self.assertEqual(len(summary.tables), 20)
        self.assertFalse(next(table.available for table in summary.tables if table.id == 1))
