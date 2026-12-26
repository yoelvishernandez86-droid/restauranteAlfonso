"""Civil calendar and absolute-time regressions migrated from step 1.

Calendar labels and React month-grid rendering remain frontend responsibilities.
These tests preserve their underlying civil-date guarantees and exercise the
Python conversion boundaries, including UTC instants outside datetime's years.
"""

from dataclasses import replace
from datetime import datetime, timedelta, timezone
from importlib.metadata import version
from importlib.resources import files as resource_files
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import time as process_time
from unittest import TestCase
from unittest.mock import patch
import zoneinfo
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from apps.reservations.domain.configuration import (
    DEFAULT_RESTAURANT_CONFIGURATION, LEGACY_RESTAURANT_CONFIGURATION,
)
from apps.reservations.domain.availability import get_assignment_result, get_time_slots
from apps.reservations.domain.dates import (
    add_calendar_days, format_time, get_date_difference_in_days,
    get_effective_latest_start, get_local_date_key, get_local_minute_of_day,
    get_ordinary_latest_start, get_time_zone, get_zoned_datetime_timestamp, is_integer,
    is_valid_reservation_date_key, is_valid_reservation_time_value,
    local_datetime_to_instant, parse_reservation_time, to_epoch_microseconds,
)
from apps.reservations.domain.types import TablePreference


UTC = timezone.utc
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
ZONES = ("Atlantic/Canary", "Europe/Madrid", "Pacific/Kiritimati",
         "Pacific/Honolulu", "America/Havana", "UTC")


def timedelta_microseconds(value):
    """Integer expectation using datetime arithmetic, never float timestamps."""
    return (value.days * 86400 + value.seconds) * 1_000_000 + value.microseconds


def iso_microseconds(value):
    return timedelta_microseconds(datetime.fromisoformat(value) - EPOCH)


class CivilCalendarTests(TestCase):
    def test_strict_gregorian_dates_and_ascii_formats(self):
        valid = ("0001-01-01", "0004-02-29", "0096-02-29", "0099-12-31",
                 "0400-02-29", "1600-02-29", "2000-02-29", "2024-02-29",
                 "2026-03-29", "2026-10-25", "9999-12-31")
        invalid = ("0000-01-01", "0001-02-29", "0099-02-29", "0100-02-29",
                   "1900-02-29", "2100-02-29", "2026-04-31", "2026-13-01",
                   "2026-00-15", "2026-12-00", "2026-02-30", "99-01-01",
                   "10000-01-01", "+2026-01-01", "2026-1-01", "2026-01-1",
                   "2026-01-01\n", " 2026-01-01", "2026-01-01 ",
                   "２０２６-０１-０１", "٢٠٢٦-٠١-٠١", "2026/01/01", "", None, 20260101)
        for value in valid:
            with self.subTest(value=value):
                self.assertTrue(is_valid_reservation_date_key(value))
        for value in invalid:
            with self.subTest(value=value):
                self.assertFalse(is_valid_reservation_date_key(value))
                self.assertIsNone(get_zoned_datetime_timestamp(value, "12:00", "UTC"))
                with self.assertRaises(ValueError):
                    add_calendar_days(value, 1)
                with self.assertRaises(ValueError):
                    get_date_difference_in_days(value, "2026-01-01")
                with self.assertRaises(ValueError):
                    get_date_difference_in_days("2026-01-01", value)

    def test_strict_time_values_and_roundtrip_for_each_minute(self):
        for minute in range(1440):
            self.assertEqual(parse_reservation_time(format_time(minute)), minute)
        for value in ("", " ", "7:00", "19:0", "19:00:15", "19:00:00",
                      "19:00abc", "25:00", "24:00", "12:60", "-1:30",
                      " 19:00", "19:00 ", "19:00\n", "１９:００", "١٩:٠٠", None, 1900):
            with self.subTest(value=value):
                self.assertIsNone(parse_reservation_time(value))
                self.assertIsNone(local_datetime_to_instant("2026-01-01", value, "UTC"))

    def test_calendar_arithmetic_preserves_low_years_and_dst_days(self):
        cases = (
            ("0099-01-01", 1, "0099-01-02"), ("0099-01-31", 1, "0099-02-01"),
            ("0099-03-01", -1, "0099-02-28"), ("0099-12-31", 1, "0100-01-01"),
            ("0100-01-01", -1, "0099-12-31"), ("0001-01-01", 0, "0001-01-01"),
            ("0001-01-01", 1, "0001-01-02"), ("0004-02-28", 1, "0004-02-29"),
            ("0004-02-29", 1, "0004-03-01"), ("0004-03-01", -1, "0004-02-29"),
            ("2026-03-28", 1, "2026-03-29"), ("2026-03-29", 1, "2026-03-30"),
            ("2026-10-25", -1, "2026-10-24"), ("2026-12-31", 1, "2027-01-01"),
            ("2011-12-29", 1, "2011-12-30"), ("9999-12-30", 1, "9999-12-31"),
        )
        for start, days, expected in cases:
            with self.subTest(start=start, days=days):
                self.assertEqual(add_calendar_days(start, days), expected)
                self.assertEqual(get_date_difference_in_days(start, expected), days)
                self.assertEqual(get_date_difference_in_days(expected, start), -days)
        self.assertEqual(get_date_difference_in_days("0001-01-01", "0100-01-01"), 36159)
        self.assertEqual(get_date_difference_in_days("0004-02-28", "0004-03-01"), 2)
        self.assertEqual(get_date_difference_in_days("2026-03-28", "2026-03-30"), 2)
        self.assertEqual(get_date_difference_in_days("2026-10-24", "2026-10-26"), 2)
        for date, days in (("0001-01-01", -1), ("9999-12-31", 1)):
            with self.assertRaises(OverflowError):
                add_calendar_days(date, days)
        for days in (1.0, True, "1", None):
            with self.assertRaises(ValueError):
                add_calendar_days("2026-01-01", days)

    def test_low_year_keys_and_textual_order(self):
        for date in ("0001-01-01", "0004-02-29", "0099-01-01", "0099-12-31", "0100-01-01"):
            for time in ("00:00", "12:00", "23:59"):
                with self.subTest(date=date, time=time):
                    reference = datetime.fromisoformat(f"{date}T{time}:00+00:00")
                    self.assertEqual(get_local_date_key(reference, "UTC"), date)
                    self.assertEqual(get_local_minute_of_day(reference, "UTC"), parse_reservation_time(time))
                    self.assertEqual(get_zoned_datetime_timestamp(date, time, "UTC"),
                                     timedelta_microseconds(reference - EPOCH) // 1000)
        self.assertLess("0099-12-31", "0100-01-01")
        self.assertLess("0001-01-01", "9999-12-31")

    def test_latest_start_uses_duration_and_opening_grid(self):
        legacy = LEGACY_RESTAURANT_CONFIGURATION.reservation
        date = "2026-12-27"
        cases = (({}, 20 * 60 + 30), ({"closing_time": "21:00"}, 19 * 60 + 30),
                 ({"closing_time": "21:15"}, 19 * 60 + 30),
                 ({"latest_start_time": "20:20"}, 20 * 60),
                 ({"opening_time": "13:15", "first_reservation_time": "13:15",
                   "closing_time": "21:00"}, 19 * 60 + 15))
        for overrides, expected in cases:
            with self.subTest(overrides=overrides):
                self.assertEqual(get_effective_latest_start(replace(legacy, **overrides), date), expected)
                self.assertEqual(get_ordinary_latest_start(replace(legacy, **overrides)), expected)
        for overrides in ({"slot_minutes": 0}, {"slot_minutes": 1.5}, {"duration_minutes": 0},
                          {"duration_minutes": -1}, {"duration_minutes": 1000},
                          {"opening_time": "bad"}, {"latest_start_time": "25:00"}):
            with self.subTest(overrides=overrides):
                self.assertIsNone(get_effective_latest_start(replace(legacy, **overrides), date))
                self.assertIsNone(get_ordinary_latest_start(replace(legacy, **overrides)))
        self.assertTrue(is_valid_reservation_time_value("12:00", legacy, date))
        current = DEFAULT_RESTAURANT_CONFIGURATION.reservation
        self.assertFalse(is_valid_reservation_time_value("12:00", current, date))
        self.assertTrue(is_valid_reservation_time_value("13:00", current, date))
        self.assertTrue(is_valid_reservation_time_value("20:30", current, date))
        self.assertFalse(is_valid_reservation_time_value("21:00", current, date))
        custom = replace(current, opening_time="12:15", first_reservation_time="13:10")
        self.assertFalse(is_valid_reservation_time_value("12:45", custom, date))
        self.assertTrue(is_valid_reservation_time_value("13:15", custom, date))
        self.assertFalse(is_valid_reservation_time_value("13:30", custom, date))

    def test_dated_time_helpers_reject_invalid_dates_and_zones(self):
        r = DEFAULT_RESTAURANT_CONFIGURATION.reservation
        for date in (None, "", "2026-02-29", "2026-12-27\n", "0000-01-01", "10000-01-01"):
            with self.subTest(date=date):
                self.assertIsNone(get_effective_latest_start(r, date))
                self.assertFalse(is_valid_reservation_time_value("13:00", r, date))
        invalid_zone = replace(r, time_zone="Unknown/Zone")
        self.assertIsNone(get_effective_latest_start(invalid_zone, "2026-12-27"))
        self.assertFalse(is_valid_reservation_time_value("13:00", invalid_zone, "2026-12-27"))


class ZonedInstantTests(TestCase):
    def test_reference_may_observe_a_local_year_outside_the_reservation_calendar(self):
        earliest = datetime(1, 1, 1, tzinfo=UTC)
        self.assertEqual(get_local_date_key(earliest, "Atlantic/Canary"), "0000-12-31")
        self.assertEqual(get_local_minute_of_day(earliest, "Atlantic/Canary"), 22 * 60 + 58)
        self.assertEqual(get_local_date_key(earliest, "Etc/GMT+12"), "0000-12-31")
        self.assertEqual(get_local_minute_of_day(earliest, "Etc/GMT+12"), 12 * 60)
        latest = datetime(9999, 12, 31, 23, 59, tzinfo=UTC)
        self.assertEqual(get_local_date_key(latest, "Etc/GMT-14"), "10000-01-01")
        self.assertEqual(get_local_minute_of_day(latest, "Etc/GMT-14"), 13 * 60 + 59)
        self.assertEqual(get_local_date_key(latest, "Pacific/Kiritimati"), "10000-01-01")
        self.assertFalse(is_valid_reservation_date_key("0000-12-31"))
        self.assertFalse(is_valid_reservation_date_key("10000-01-01"))

    def test_availability_at_calendar_boundaries_uses_the_absolute_reference(self):
        legacy = LEGACY_RESTAURANT_CONFIGURATION
        result = get_assignment_result("0001-01-01", "12:00", 2, TablePreference(),
                                       configuration=legacy, reservations=(),
                                       reference=datetime(1, 1, 1, tzinfo=UTC))
        self.assertIsNone(result.reason)
        self.assertIsNotNone(result.assignment)
        beyond = replace(legacy, reservation=replace(legacy.reservation, time_zone="Etc/GMT-14"))
        reference = datetime(9999, 12, 31, 23, 59, tzinfo=UTC)
        result = get_assignment_result("9999-12-31", "20:30", 2, TablePreference(),
                                       configuration=beyond, reservations=(), reference=reference)
        self.assertEqual(result.reason, "INVALID_TIME")
        self.assertTrue(all(slot.status == "unavailable" for slot in get_time_slots(
            "9999-12-31", 2, configuration=beyond, reservations=(), reference=reference)))

    def test_local_day_and_minutes_for_distant_time_zones(self):
        reference = datetime.fromisoformat("2026-01-01T00:30:45.123456+00:00")
        expected = (
            ("Atlantic/Canary", "2026-01-01", 30), ("Europe/Madrid", "2026-01-01", 90),
            ("Pacific/Kiritimati", "2026-01-01", 870), ("Pacific/Honolulu", "2025-12-31", 870),
            ("America/Havana", "2025-12-31", 1170), ("UTC", "2026-01-01", 30),
        )
        for zone, date, minute in expected:
            with self.subTest(zone=zone):
                self.assertEqual(get_local_date_key(reference, zone), date)
                self.assertEqual(get_local_minute_of_day(reference, zone), minute)
        summer = datetime.fromisoformat("2026-07-01T23:30:00+00:00")
        self.assertEqual(get_local_date_key(summer, "Atlantic/Canary"), "2026-07-02")
        self.assertEqual(get_local_minute_of_day(summer, "Atlantic/Canary"), 30)

    def test_offsets_with_historical_seconds_and_local_roundtrip(self):
        expectations = (
            ("Atlantic/Canary", "0099-01-01T13:01:36+00:00"),
            ("Europe/Madrid", "0099-01-01T12:14:44+00:00"),
            ("Pacific/Kiritimati", "0099-01-01T22:29:20+00:00"),
            ("Pacific/Honolulu", "0099-01-01T22:31:26+00:00"),
            ("America/Havana", "0099-01-01T17:29:28+00:00"),
        )
        for zone, iso in expectations:
            with self.subTest(zone=zone):
                instant = local_datetime_to_instant("0099-01-01", "12:00", zone)
                self.assertEqual(to_epoch_microseconds(instant), iso_microseconds(iso))
                self.assertEqual(get_zoned_datetime_timestamp("0099-01-01", "12:00", zone),
                                 iso_microseconds(iso) // 1000)
                self.assertEqual(get_local_date_key(instant, zone), "0099-01-01")
                self.assertEqual(get_local_minute_of_day(instant, zone), 720)
                local = instant.astimezone(get_time_zone(zone))
                self.assertEqual((local.year, local.month, local.day, local.hour, local.minute, local.second),
                                 (99, 1, 1, 12, 0, 0))

    def test_year_one_even_when_utc_is_in_astronomical_year_zero(self):
        year_one_utc = timedelta_microseconds(datetime(1, 1, 1, tzinfo=UTC) - EPOCH)
        offsets = (("Asia/Kolkata", 5 * 3600 + 53 * 60 + 28), ("Etc/GMT-14", 14 * 3600),
                   ("Atlantic/Canary", -(3600 + 96)), ("Europe/Madrid", -(14 * 60 + 44)),
                   ("Pacific/Kiritimati", -(10 * 3600 + 29 * 60 + 20)),
                   ("Pacific/Honolulu", -(10 * 3600 + 31 * 60 + 26)),
                   ("America/Havana", -(5 * 3600 + 29 * 60 + 28)), ("UTC", 0))
        for zone, seconds in offsets:
            with self.subTest(zone=zone):
                instant = local_datetime_to_instant("0001-01-01", "00:00", zone)
                self.assertIsNotNone(instant)
                expected = year_one_utc - seconds * 1_000_000
                self.assertEqual(to_epoch_microseconds(instant), expected)
                self.assertEqual(get_zoned_datetime_timestamp("0001-01-01", "00:00", zone), expected // 1000)
                self.assertEqual(get_local_date_key(instant, zone), "0001-01-01")
                self.assertEqual(get_local_minute_of_day(instant, zone), 0)

    def test_year_9999_even_when_utc_is_in_year_10000(self):
        last_minute_utc = timedelta_microseconds(datetime(9999, 12, 31, 23, 59, tzinfo=UTC) - EPOCH)
        offsets = (("UTC", 0), ("Atlantic/Canary", 0), ("Europe/Madrid", 3600),
                   ("Pacific/Kiritimati", 14 * 3600), ("Asia/Kolkata", 5 * 3600 + 30 * 60),
                   ("Pacific/Honolulu", -10 * 3600), ("America/Havana", -5 * 3600),
                   ("Etc/GMT+12", -12 * 3600))
        for zone, seconds in offsets:
            with self.subTest(zone=zone):
                instant = local_datetime_to_instant("9999-12-31", "23:59", zone)
                self.assertIsNotNone(instant)
                expected = last_minute_utc - seconds * 1_000_000
                self.assertEqual(to_epoch_microseconds(instant), expected)
                self.assertEqual(get_zoned_datetime_timestamp("9999-12-31", "23:59", zone), expected // 1000)
                self.assertEqual(get_local_date_key(instant, zone), "9999-12-31")
                self.assertEqual(get_local_minute_of_day(instant, zone), 1439)

    def test_all_minutes_of_dst_gaps_and_folds_are_rejected(self):
        changes = (("2026-03-29", 1, "Atlantic/Canary"), ("2026-10-25", 1, "Atlantic/Canary"),
                   ("2026-03-29", 2, "Europe/Madrid"), ("2026-10-25", 2, "Europe/Madrid"),
                   ("2026-03-08", 0, "America/Havana"), ("2025-11-02", 0, "America/Havana"))
        for date, hour, zone in changes:
            for minute in range(60):
                time = f"{hour:02d}:{minute:02d}"
                with self.subTest(date=date, time=time, zone=zone):
                    self.assertIsNone(local_datetime_to_instant(date, time, zone))
                    self.assertIsNone(get_zoned_datetime_timestamp(date, time, zone))

    def test_unique_neighbors_of_dst_changes_have_exact_absolute_instants(self):
        cases = (
            ("2026-03-29", "00:30", "Atlantic/Canary", "2026-03-29T00:30:00+00:00"),
            ("2026-03-29", "02:30", "Atlantic/Canary", "2026-03-29T01:30:00+00:00"),
            ("2026-03-29", "03:30", "Europe/Madrid", "2026-03-29T01:30:00+00:00"),
            ("2026-03-08", "01:30", "America/Havana", "2026-03-08T05:30:00+00:00"),
            ("2025-11-02", "01:30", "America/Havana", "2025-11-02T06:30:00+00:00"),
            ("2026-10-25", "00:30", "Atlantic/Canary", "2026-10-24T23:30:00+00:00"),
            ("2026-10-25", "02:30", "Atlantic/Canary", "2026-10-25T02:30:00+00:00"),
        )
        for date, time, zone, iso in cases:
            with self.subTest(date=date, time=time, zone=zone):
                instant = local_datetime_to_instant(date, time, zone)
                self.assertEqual(to_epoch_microseconds(instant), iso_microseconds(iso))
                self.assertEqual(get_local_date_key(instant, zone), date)
                self.assertEqual(get_local_minute_of_day(instant, zone), parse_reservation_time(time))
        spring_start = local_datetime_to_instant("2026-03-29", "00:30", "Atlantic/Canary")
        spring_end = local_datetime_to_instant("2026-03-29", "02:30", "Atlantic/Canary")
        self.assertEqual(to_epoch_microseconds(spring_end) - to_epoch_microseconds(spring_start), 3600_000_000)
        fall_start = local_datetime_to_instant("2026-10-25", "00:30", "Atlantic/Canary")
        fall_end = local_datetime_to_instant("2026-10-25", "02:30", "Atlantic/Canary")
        self.assertEqual(to_epoch_microseconds(fall_end) - to_epoch_microseconds(fall_start), 3 * 3600_000_000)

    def test_previously_confirmed_fold_instants_keep_their_distinct_absolute_times(self):
        zone = get_time_zone("Atlantic/Canary")
        first = datetime(2026, 10, 25, 1, 30, tzinfo=zone, fold=0)
        second = datetime(2026, 10, 25, 1, 30, tzinfo=zone, fold=1)
        self.assertEqual(to_epoch_microseconds(first), iso_microseconds("2026-10-25T00:30:00+00:00"))
        self.assertEqual(to_epoch_microseconds(second), iso_microseconds("2026-10-25T01:30:00+00:00"))
        self.assertEqual(to_epoch_microseconds(second) - to_epoch_microseconds(first), 3600_000_000)
        self.assertEqual(get_local_date_key(first, "Atlantic/Canary"), "2026-10-25")
        self.assertEqual(get_local_date_key(second, "Atlantic/Canary"), "2026-10-25")
        self.assertEqual(get_local_minute_of_day(first, "Atlantic/Canary"), 90)
        self.assertEqual(get_local_minute_of_day(second, "Atlantic/Canary"), 90)
        self.assertIsNone(local_datetime_to_instant("2026-10-25", "01:30", "Atlantic/Canary"))

    def test_havana_2026_difference_is_the_pinned_iana_data_update(self):
        # The original TS fixtures use ICU tz2025c. The backend already pinned
        # tzdata 2026.6 in step 2.2. IANA 2026f canceled Cuba's 2026 fall-back:
        # https://www.iana.org/time-zones/releases/2026f
        # Keep the historical fold test above and record both expectations here;
        # never imitate outdated data by adding a business exception to the engine.
        import tzdata

        self.assertEqual(tzdata.IANA_VERSION, "2026f")
        original_ts_expectations = {
            "00:30": None,
            "01:30": iso_microseconds("2026-11-01T06:30:00+00:00") // 1000,
        }
        pinned_expectations = {
            "00:30": iso_microseconds("2026-11-01T04:30:00+00:00") // 1000,
            "01:30": iso_microseconds("2026-11-01T05:30:00+00:00") // 1000,
        }
        for time, expected in pinned_expectations.items():
            with self.subTest(time=time):
                result = get_zoned_datetime_timestamp("2026-11-01", time, "America/Havana")
                self.assertEqual(result, expected)
                self.assertNotEqual(result, original_ts_expectations[time])

    def test_skipped_day_remains_a_valid_civil_date_without_a_local_instant(self):
        self.assertTrue(is_valid_reservation_date_key("2011-12-30"))
        for hour in range(24):
            for minute in (0, 15, 30, 45):
                self.assertIsNone(local_datetime_to_instant("2011-12-30", f"{hour:02d}:{minute:02d}", "Pacific/Apia"))
        self.assertEqual(get_zoned_datetime_timestamp("2011-12-29", "12:00", "Pacific/Apia"),
                         iso_microseconds("2011-12-29T22:00:00+00:00") // 1000)
        self.assertEqual(get_zoned_datetime_timestamp("2011-12-31", "12:00", "Pacific/Apia"),
                         iso_microseconds("2011-12-30T22:00:00+00:00") // 1000)

    def test_integer_microseconds_preserve_precision_and_offset_equivalence(self):
        self.assertEqual(to_epoch_microseconds(EPOCH), 0)
        self.assertEqual(to_epoch_microseconds(EPOCH - timedelta(microseconds=1)), -1)
        self.assertEqual(to_epoch_microseconds(EPOCH + timedelta(microseconds=1)), 1)
        far_future = datetime(9999, 12, 31, 23, 59, 59, 999999, tzinfo=timezone(-timedelta(hours=12)))
        far_past = datetime(1, 1, 1, 0, 0, 0, 1, tzinfo=timezone(timedelta(hours=14)))
        for value in (far_future, far_past):
            utc_fields = value.replace(tzinfo=UTC)
            expected = timedelta_microseconds(utc_fields - EPOCH - value.utcoffset())
            self.assertEqual(to_epoch_microseconds(value), expected)
            self.assertEqual(to_epoch_microseconds(value.replace(microsecond=value.microsecond - 1)), expected - 1)
        instant = datetime.fromisoformat("2026-07-01T12:34:56.123456+00:00")
        for zone in ZONES:
            self.assertEqual(to_epoch_microseconds(instant.astimezone(get_time_zone(zone))),
                             to_epoch_microseconds(instant))
        for invalid in (datetime(2026, 1, 1), None, "2026-01-01T00:00:00Z"):
            with self.assertRaises(ValueError):
                to_epoch_microseconds(invalid)


class ReproducibleTimeZoneDataTests(TestCase):
    def tearDown(self):
        get_time_zone.cache_clear()

    def test_installed_tzdata_version_is_the_repository_pin(self):
        requirements = Path(__file__).resolve().parents[3] / "requirements" / "base.txt"
        pinned = re.search(r"^tzdata==([^\s#]+)", requirements.read_text(), re.MULTILINE)
        self.assertIsNotNone(pinned)
        self.assertEqual(version("tzdata"), pinned.group(1))

    def test_domain_reads_the_pinned_package_even_with_conflicting_os_tzpath(self):
        old_path = zoneinfo.TZPATH
        get_time_zone.cache_clear()
        try:
            with TemporaryDirectory() as shadow:
                # The OS's UTC now deliberately lies seven hours behind UTC.
                (Path(shadow) / "UTC").write_bytes(resource_files("tzdata.zoneinfo").joinpath("Etc", "GMT+7").read_bytes())
                zoneinfo.reset_tzpath((shadow,))
                ZoneInfo.clear_cache()
                self.assertEqual(datetime(2026, 1, 1, tzinfo=ZoneInfo("UTC")).utcoffset(), -timedelta(hours=7))
                with patch("apps.reservations.domain.dates.files", wraps=resource_files) as loader:
                    domain_zone = get_time_zone("UTC")
                    self.assertEqual(datetime(2026, 1, 1, tzinfo=domain_zone).utcoffset(), timedelta(0))
                    self.assertIs(get_time_zone("UTC"), domain_zone)
                    loader.assert_called_once_with("tzdata.zoneinfo")
                self.assertEqual(get_zoned_datetime_timestamp("2026-01-01", "12:00", "UTC"),
                                 iso_microseconds("2026-01-01T12:00:00+00:00") // 1000)
        finally:
            zoneinfo.reset_tzpath(old_path)
            ZoneInfo.clear_cache()

    def test_domain_is_independent_of_the_process_time_zone(self):
        reference = datetime.fromisoformat("2026-07-01T23:30:00+00:00")
        try:
            for process_zone in ("UTC", "Europe/Madrid", "Pacific/Kiritimati", "Pacific/Honolulu"):
                with self.subTest(process_zone=process_zone), patch.dict(os.environ, {"TZ": process_zone}):
                    if hasattr(process_time, "tzset"):
                        process_time.tzset()
                    self.assertEqual(get_local_date_key(reference, "Atlantic/Canary"), "2026-07-02")
                    self.assertEqual(get_local_minute_of_day(reference, "Atlantic/Canary"), 30)
                    self.assertEqual(get_zoned_datetime_timestamp("2026-03-29", "02:30", "Atlantic/Canary"),
                                     iso_microseconds("2026-03-29T01:30:00+00:00") // 1000)
        finally:
            if hasattr(process_time, "tzset"):
                process_time.tzset()

    def test_unknown_and_non_iana_paths_cannot_load_zones(self):
        for zone in ("Invalid/Zone", "", "/UTC", "../UTC", "Etc/../UTC", "./UTC", "Etc//UTC",
                     "UTC/", "Etc\\UTC", "..\\UTC", "C:\\Windows\\UTC", "C:/Windows/UTC"):
            with self.subTest(zone=zone):
                with self.assertRaises(ZoneInfoNotFoundError):
                    get_time_zone(zone)
                self.assertIsNone(local_datetime_to_instant("2026-01-01", "12:00", zone))

    def test_integer_validation_matches_javascript_numbers(self):
        for value in (0, 1, -1, 22, 2.0):
            self.assertTrue(is_integer(value))
        for value in (True, False, None, "2", 1.5, float("nan"), float("inf")):
            self.assertFalse(is_integer(value))
