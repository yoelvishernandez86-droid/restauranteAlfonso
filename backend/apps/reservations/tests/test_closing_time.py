"""Date-dependent closing boundaries around DST, measured as absolute time.

The TypeScript wall-clock cutoff remains a historical migration reference.
New bookings must finish by the unique instant of the configured local close;
existing commitments keep their originally supplied individual intervals.
"""

from dataclasses import replace
from datetime import datetime, timedelta, timezone
import unittest

from apps.reservations.domain.availability import (
    get_assignment_result, get_available_tables, get_reservation_availability,
    get_table_assignment, get_time_slots,
)
from apps.reservations.domain.configuration import (
    LEGACY_RESTAURANT_CONFIGURATION, create_restaurant_configuration,
    validate_restaurant_configuration,
)
from apps.reservations.domain.dates import (
    get_configured_latest_start, get_effective_latest_start, get_ordinary_latest_start,
    get_reservation_interval, is_valid_reservation_time_value,
    local_datetime_to_instant, to_epoch_microseconds,
)
from apps.reservations.domain.types import (
    AUTHORIZED_STAFF_POLICY, ONLINE_POLICY, ExistingReservation, TablePreference,
)


def night_configuration(*, close="03:00", latest="02:30", duration=90,
                        zone="Atlantic/Canary", advance=0):
    legacy = LEGACY_RESTAURANT_CONFIGURATION
    return replace(legacy, reservation=replace(
        legacy.reservation, time_zone=zone, opening_time="00:00",
        first_reservation_time="00:00", closing_time=close,
        latest_start_time=latest, duration_minutes=duration,
        slot_minutes=15, minimum_advance_minutes=advance,
    ))


def dependencies(date, configuration, **overrides):
    previous_day = datetime.fromisoformat(f"{date}T08:00:00+00:00") - timedelta(days=1)
    return dict(configuration=configuration, reservations=(), reference=previous_day, **overrides)


class AbsoluteClosingTimeTests(unittest.TestCase):
    def assert_configuration_rejected(self, configuration, error, times):
        self.assertIn(error, validate_restaurant_configuration(configuration))
        with self.assertRaisesRegex(ValueError, error):
            create_restaurant_configuration(base=configuration)
        for date in ("2027-10-30", "2027-10-31"):
            for policy in (ONLINE_POLICY, AUTHORIZED_STAFF_POLICY):
                options = dependencies(date, configuration, policy=policy)
                for time in times:
                    for query, args in (
                        (get_assignment_result, (date, time, 2, TablePreference())),
                        (get_table_assignment, (date, time, 2, TablePreference())),
                        (get_available_tables, (date, time, 2)),
                        (get_reservation_availability, (date, time, 2, TablePreference())),
                        (get_time_slots, (date, 2)),
                    ):
                        with self.subTest(date=date, policy=policy, time=time, query=query.__name__):
                            with self.assertRaisesRegex(ValueError, error):
                                query(*args, **options)

    def assert_rejected_by_all_queries(self, date, time, options):
        selected = TablePreference()
        result = get_assignment_result(date, time, 2, selected, **options)
        self.assertEqual(result.reason, "INVALID_TIME")
        self.assertIsNone(result.assignment)
        self.assertFalse(any(table.available for table in get_available_tables(
            date, time, 2, **options,
        )))
        summary = get_reservation_availability(date, time, 2, selected, **options)
        self.assertEqual(summary.assignment_reason, "INVALID_TIME")
        self.assertIsNone(summary.requested_assignment)
        self.assertIsNone(summary.automatic_assignment)
        self.assertFalse(any(table.available for table in summary.tables))

    def test_spring_booking_cannot_finish_after_absolute_closing(self):
        date = "2027-03-28"
        options = dependencies(date, night_configuration())
        closing = local_datetime_to_instant(date, "03:00", "Atlantic/Canary")
        start = local_datetime_to_instant(date, "00:45", "Atlantic/Canary")
        self.assertEqual(start + timedelta(minutes=90), closing + timedelta(minutes=15))
        self.assert_rejected_by_all_queries(date, "00:45", options)

    def test_spring_exact_absolute_closing_is_valid_and_is_offered(self):
        date = "2027-03-28"
        options = dependencies(date, night_configuration())
        result = get_assignment_result(date, "00:30", 2, TablePreference(), **options)
        self.assertIsNone(result.reason)
        self.assertIsNotNone(result.assignment)
        start = local_datetime_to_instant(date, "00:30", "Atlantic/Canary")
        closing = local_datetime_to_instant(date, "03:00", "Atlantic/Canary")
        self.assertEqual(start + timedelta(minutes=90), closing)
        available = [slot.time for slot in get_time_slots(date, 2, **options)
                     if slot.status == "available"]
        self.assertEqual(available, ["00:00", "00:15", "00:30"])

    def test_fall_valid_start_is_not_lost_by_subtracting_wall_clock_minutes(self):
        date = "2027-10-31"
        options = dependencies(date, night_configuration(close="02:00", latest="01:45"))
        start = local_datetime_to_instant(date, "00:45", "Atlantic/Canary")
        closing = local_datetime_to_instant(date, "02:00", "Atlantic/Canary")
        # 00:45 + 90 elapsed minutes ends at 01:15 of the second occurrence,
        # and therefore precedes the unique 02:00 closing instant.
        end = start + timedelta(minutes=90)
        self.assertEqual(end, datetime(2027, 10, 31, 1, 15, tzinfo=timezone.utc))
        self.assertLess(end, closing)
        result = get_assignment_result(date, "00:45", 2, TablePreference(), **options)
        self.assertIsNone(result.reason)
        self.assertIsNotNone(result.assignment)
        slots = {slot.time: slot.status for slot in get_time_slots(date, 2, **options)}
        self.assertEqual(slots.get("00:45"), "available")
        self.assertEqual(max(time for time, status in slots.items() if status == "available"), "00:45")

    def test_fall_ambiguous_starts_remain_rejected(self):
        date = "2027-10-31"
        options = dependencies(date, night_configuration(close="02:00", latest="01:45"))
        slots = {slot.time: slot.status for slot in get_time_slots(date, 2, **options)}
        for time in ("01:00", "01:15", "01:30", "01:45"):
            with self.subTest(time=time):
                self.assertIsNone(local_datetime_to_instant(date, time, "Atlantic/Canary"))
                self.assert_rejected_by_all_queries(date, time, options)
                self.assertNotEqual(slots.get(time), "available")

    def test_non_unique_closing_disables_new_bookings_for_that_date(self):
        for date in ("2027-03-28", "2027-10-31"):
            options = dependencies(date, night_configuration(
                close="01:30", latest="01:15", duration=30,
            ))
            with self.subTest(date=date):
                self.assertIsNone(local_datetime_to_instant(date, "01:30", "Atlantic/Canary"))
                self.assertFalse(any(slot.status == "available" for slot in get_time_slots(
                    date, 2, **options,
                )))
                for time in ("00:00", "00:15", "00:30", "00:45", "01:00"):
                    self.assert_rejected_by_all_queries(date, time, options)

    def test_staff_exception_does_not_bypass_absolute_closing(self):
        date = "2027-03-28"
        configuration = night_configuration(advance=60)
        options = dependencies(date, configuration)
        options["reference"] = datetime(2027, 3, 28, 0, 0, tzinfo=timezone.utc)
        for policy in (ONLINE_POLICY, AUTHORIZED_STAFF_POLICY):
            with self.subTest(policy=policy):
                self.assert_rejected_by_all_queries(date, "00:45", {**options, "policy": policy})
        self.assertEqual(get_assignment_result(
            date, "00:30", 2, TablePreference(), **options, policy=ONLINE_POLICY,
        ).reason, "INVALID_TIME")
        self.assertIsNotNone(get_assignment_result(
            date, "00:30", 2, TablePreference(), **options, policy=AUTHORIZED_STAFF_POLICY,
        ).assignment)

    def test_confirmed_occupancy_keeps_its_interval_beyond_current_closing(self):
        date = "2027-03-28"
        configuration = night_configuration()
        # A previously confirmed commitment ends at 03:30 local, after the new
        # configured close. It is not shortened or rejected as a new request.
        existing = ExistingReservation(
            datetime(2027, 3, 27, 23, 45, tzinfo=timezone.utc),
            datetime(2027, 3, 28, 2, 30, tzinfo=timezone.utc),
            2, (1,),
        )
        before = (to_epoch_microseconds(existing.start_at), to_epoch_microseconds(existing.end_at))
        options = dependencies(date, configuration)
        options["reservations"] = (existing,)
        self.assertEqual(get_assignment_result(
            date, "00:30", 2, TablePreference("specific", 1), **options,
        ).reason, "REQUESTED_TABLE_UNAVAILABLE")
        self.assertIsNotNone(get_assignment_result(
            date, "00:30", 2, TablePreference("specific", 2), **options,
        ).assignment)
        self.assertEqual((to_epoch_microseconds(existing.start_at), to_epoch_microseconds(existing.end_at)), before)
        self.assertGreater(existing.end_at, local_datetime_to_instant(date, "03:00", "Atlantic/Canary"))

    def test_date_dependent_closing_works_in_another_configured_zone(self):
        for date, close, latest in (
            ("2027-03-28", "04:00", "03:30"),
            ("2027-10-31", "03:00", "02:45"),
        ):
            options = dependencies(date, night_configuration(
                close=close, latest=latest, zone="Europe/Madrid",
            ))
            with self.subTest(date=date):
                at_boundary = get_assignment_result(date, "01:30", 2, TablePreference(), **options)
                self.assertIsNotNone(at_boundary.assignment)
                if date == "2027-03-28":
                    self.assert_rejected_by_all_queries(date, "01:45", options)
                else:
                    self.assertIsNotNone(get_assignment_result(
                        date, "01:45", 2, TablePreference(), **options,
                    ).assignment)
                    for time in ("02:00", "02:15", "02:30", "02:45"):
                        self.assert_rejected_by_all_queries(date, time, options)

    def test_every_available_slot_finishes_by_the_unique_absolute_close(self):
        for date, close, latest in (
            ("2027-03-28", "03:00", "02:30"),
            ("2027-10-31", "02:00", "01:45"),
            ("2027-03-27", "03:00", "02:30"),
            ("2027-11-01", "02:00", "01:45"),
        ):
            options = dependencies(date, night_configuration(close=close, latest=latest))
            closing = local_datetime_to_instant(date, close, "Atlantic/Canary")
            for slot in get_time_slots(date, 2, **options):
                if slot.status != "available":
                    continue
                with self.subTest(date=date, slot=slot.time):
                    start = local_datetime_to_instant(date, slot.time, "Atlantic/Canary")
                    self.assertIsNotNone(start)
                    self.assertLessEqual(start + timedelta(minutes=90), closing)

    def test_fall_first_start_without_an_ordinary_slot_is_rejected(self):
        configuration = night_configuration(close="02:00", latest="01:45")
        configuration = replace(configuration, reservation=replace(
            configuration.reservation, first_reservation_time="00:45",
        ))
        # An extra fall hour cannot make an otherwise unusable recurrence valid.
        self.assertEqual(validate_restaurant_configuration(configuration), ("firstReservationTime",))
        self.assert_configuration_rejected(configuration, "firstReservationTime", ("00:30", "00:45"))

    def test_duration_exceeding_ordinary_window_is_rejected_even_in_fall(self):
        configuration = night_configuration(close="02:00", latest="01:45", duration=120)
        configuration = replace(configuration, reservation=replace(
            configuration.reservation, opening_time="00:30", first_reservation_time="00:30",
        ))
        self.assertEqual(validate_restaurant_configuration(configuration),
                         ("durationOutsideOpeningHours", "firstReservationTime"))
        self.assert_configuration_rejected(configuration, "durationOutsideOpeningHours", ("00:30", "00:45"))

    def test_ordinary_validation_does_not_limit_dated_absolute_helpers(self):
        cases = (
            (night_configuration(), "2027-03-27", 150, 90, 90),
            (night_configuration(), "2027-03-28", 150, 90, 30),
            (night_configuration(close="02:00", latest="01:45"), "2027-10-30", 105, 30, 30),
            (night_configuration(close="02:00", latest="01:45"), "2027-10-31", 105, 30, 45),
        )
        for configuration, date, configured, ordinary, effective in cases:
            r = configuration.reservation
            with self.subTest(date=date):
                self.assertEqual(validate_restaurant_configuration(configuration), ())
                self.assertEqual(get_configured_latest_start(r), configured)
                self.assertEqual(get_ordinary_latest_start(r), ordinary)
                self.assertEqual(get_effective_latest_start(r, date), effective)
                time = f"{effective // 60:02d}:{effective % 60:02d}"
                self.assertTrue(is_valid_reservation_time_value(time, r, date))
                start = local_datetime_to_instant(date, time, r.time_zone)
                closing = local_datetime_to_instant(date, r.closing_time, r.time_zone)
                start_us = to_epoch_microseconds(start)
                interval = get_reservation_interval(date, time, r)
                self.assertEqual(interval, (start_us, start_us + 90 * 60_000_000))
                self.assertLessEqual(interval[1], to_epoch_microseconds(closing))
                following = effective + r.slot_minutes
                self.assertFalse(is_valid_reservation_time_value(
                    f"{following // 60:02d}:{following % 60:02d}", r, date,
                ))

    def test_valid_recurrence_can_have_no_absolute_slot_on_a_short_spring_day(self):
        configuration = night_configuration(duration=180)
        r = configuration.reservation
        self.assertEqual(validate_restaurant_configuration(configuration), ())
        self.assertEqual(create_restaurant_configuration(base=configuration), configuration)
        self.assertEqual(get_ordinary_latest_start(r), 0)
        self.assertEqual(get_effective_latest_start(r, "2027-03-27"), 0)
        self.assertIsNone(get_effective_latest_start(r, "2027-03-28"))
        self.assertFalse(is_valid_reservation_time_value("00:00", r, "2027-03-28"))
        ordinary_options = dependencies("2027-03-27", configuration)
        ordinary_slots = get_time_slots("2027-03-27", 2, **ordinary_options)
        self.assertEqual([(slot.time, slot.status) for slot in ordinary_slots], [("00:00", "available")])
        spring_options = dependencies("2027-03-28", configuration)
        self.assertEqual(get_time_slots("2027-03-28", 2, **spring_options), ())
        self.assert_rejected_by_all_queries("2027-03-28", "00:00", spring_options)

    def test_absolute_closing_does_not_remove_configured_latest_start_limit(self):
        for date, close in (("2027-03-28", "03:00"), ("2027-10-31", "02:00")):
            options = dependencies(date, night_configuration(close=close, latest="00:15"))
            with self.subTest(date=date):
                self.assertIsNotNone(get_assignment_result(
                    date, "00:15", 2, TablePreference(), **options,
                ).assignment)
                self.assert_rejected_by_all_queries(date, "00:30", options)
                self.assertEqual([slot.time for slot in get_time_slots(date, 2, **options)],
                                 ["00:00", "00:15"])

