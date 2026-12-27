"""Frontera UTC del ORM, intervalos del dominio y rollback de fechas extremas."""

from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from django.test import SimpleTestCase

from apps.reservations.domain.dates import (
    get_reservation_interval, get_time_zone, to_epoch_microseconds,
)
from apps.reservations.models import (
    IdempotencyRecord, Reservation, ReservationEvent, ResourceBlock, TableAllocation,
)
from apps.reservations.services import (
    ReservationSelection, _representable_utc_interval, cancel_reservation,
    create_reservation, reactivate_reservation, reschedule_reservation,
    validate_reservation_projection,
)
from apps.tables.models import Restaurant, RestaurantConfigurationVersion
from core.exceptions import ServiceError

from .support import CONTACT, DAY, PersistenceCase, small_configuration


MIN_UTC_US = -62_135_596_800_000_000
MAX_UTC_US = 253_402_300_799_999_999
OUT_OF_RANGE = "RESERVATION_INTERVAL_OUT_OF_RANGE"


class UTCIntervalConversionTests(SimpleTestCase):
    def test_exact_lower_and_upper_limits_preserve_every_microsecond(self):
        cases = (
            ((MIN_UTC_US, MIN_UTC_US + 1), (
                datetime(1, 1, 1, tzinfo=timezone.utc),
                datetime(1, 1, 1, microsecond=1, tzinfo=timezone.utc),
            )),
            ((MAX_UTC_US - 1, MAX_UTC_US), (
                datetime(9999, 12, 31, 23, 59, 59, 999998, tzinfo=timezone.utc),
                datetime(9999, 12, 31, 23, 59, 59, 999999, tzinfo=timezone.utc),
            )),
        )
        for absolute, expected in cases:
            with self.subTest(absolute=absolute):
                actual = _representable_utc_interval(absolute)
                self.assertEqual(actual, expected)
                self.assertTrue(all(value.tzinfo is timezone.utc for value in actual))
                self.assertEqual(tuple(to_epoch_microseconds(value) for value in actual), absolute)

    def test_one_microsecond_outside_either_limit_is_a_controlled_error(self):
        for absolute in (
            (MIN_UTC_US - 1, MIN_UTC_US + 1),
            (MAX_UTC_US, MAX_UTC_US + 1),
            (MAX_UTC_US + 1, MAX_UTC_US + 2),
            (MIN_UTC_US - 2, MIN_UTC_US - 1),
        ):
            with self.subTest(absolute=absolute), self.assertRaises(ServiceError) as error:
                _representable_utc_interval(absolute)
            self.assertEqual(error.exception.code, OUT_OF_RANGE)

    def test_negative_microseconds_are_not_rounded_to_the_epoch(self):
        self.assertEqual(_representable_utc_interval((-1, 1)), (
            datetime(1969, 12, 31, 23, 59, 59, 999999, tzinfo=timezone.utc),
            datetime(1970, 1, 1, microsecond=1, tzinfo=timezone.utc),
        ))


class PersistedIntervalTests(PersistenceCase):
    def database_state(self):
        # Compara filas completas, incluidas revisiones, identificadores y JSON;
        # contar filas solamente no detectaría una modificación parcial.
        return {model._meta.label: list(model.objects.order_by("pk").values()) for model in (
            Restaurant, RestaurantConfigurationVersion, Reservation, ResourceBlock,
            TableAllocation, ReservationEvent, IdempotencyRecord,
        )}

    def create_selection(self, selection, key="temporal"):
        return create_reservation(self.restaurant.pk, selection, CONTACT,
                                  context=self.guest, idempotency_key=key)

    def assert_rejected_without_writes(self, action, code=OUT_OF_RANGE):
        before = self.database_state()
        with patch("apps.reservations.services.reservation_inputs") as inputs:
            with self.assertRaises(ServiceError) as error:
                action()
            inputs.assert_not_called()
        self.assertEqual(error.exception.code, code)
        self.assertEqual(self.database_state(), before)

    def assert_saved_interval(self, selection, expected, configuration):
        absolute = get_reservation_interval(selection.date, selection.time, configuration.reservation)
        self.assertEqual(absolute, tuple(to_epoch_microseconds(value) for value in expected))
        result = self.create_selection(selection)
        # Una lectura nueva de PostgreSQL comprueba también que el driver puede
        # recuperar los extremos; no basta con el objeto aún residente en Python.
        booking = Reservation.objects.get(pk=result.reservation_id)
        self.assertEqual((booking.starts_at, booking.ends_at), expected)
        self.assertTrue(all(value.tzinfo is timezone.utc for value in (booking.starts_at, booking.ends_at)))
        self.assertEqual(booking.local_date.isoformat(), selection.date)
        self.assertEqual(booking.local_time, selection.time)
        self.assertEqual(booking.ends_at - booking.starts_at, timedelta(minutes=90))
        block = ResourceBlock.objects.get(reservation=booking)
        self.assertEqual((block.starts_at, block.ends_at), expected)
        for allocation in TableAllocation.objects.filter(block=block):
            self.assertEqual((allocation.starts_at, allocation.ends_at), expected)
        self.assertEqual(booking.events.get().after["starts_at"], expected[0].isoformat())
        self.assertEqual(booking.events.get().after["ends_at"], expected[1].isoformat())
        self.assertEqual(booking.idempotency_records.get().result, result.snapshot)
        validate_reservation_projection(booking)
        return booking

    def test_representable_start_with_unrepresentable_end_is_rejected_before_resource_queries(self):
        configuration = small_configuration(time_zone="Pacific/Honolulu")
        self.activate(configuration)
        selection = ReservationSelection("9999-12-31", "13:00", 2)
        absolute = get_reservation_interval(selection.date, selection.time, configuration.reservation)
        self.assertIsNotNone(absolute)
        self.assertLessEqual(absolute[0], MAX_UTC_US)
        self.assertGreater(absolute[1], MAX_UTC_US)
        self.assert_rejected_without_writes(lambda: self.create_selection(selection))

    def test_start_above_utc_datetime_range_is_rejected_without_database_side_effects(self):
        configuration = small_configuration(time_zone="Pacific/Honolulu")
        self.activate(configuration)
        selection = ReservationSelection("9999-12-31", "14:00", 2)
        absolute = get_reservation_interval(selection.date, selection.time, configuration.reservation)
        self.assertIsNotNone(absolute)
        self.assertGreater(absolute[0], MAX_UTC_US)
        self.assert_rejected_without_writes(lambda: self.create_selection(selection))

    def test_start_below_utc_datetime_range_is_rejected_without_database_side_effects(self):
        configuration = small_configuration(
            time_zone="Asia/Tokyo", opening_time="00:00", first_reservation_time="00:00",
            closing_time="03:00", latest_start_time="01:30",
        )
        self.activate(configuration)
        selection = ReservationSelection("0001-01-01", "00:00", 2)
        absolute = get_reservation_interval(selection.date, selection.time, configuration.reservation)
        self.assertIsNotNone(absolute)
        self.assertLess(absolute[0], MIN_UTC_US)
        self.assert_rejected_without_writes(lambda: self.create_selection(selection))

    def test_representable_last_civil_date_can_be_persisted_and_retrieved(self):
        configuration = small_configuration(time_zone="Pacific/Honolulu", first_reservation_time="12:00")
        self.activate(configuration)
        self.assert_saved_interval(ReservationSelection("9999-12-31", "12:00", 2), (
            datetime(9999, 12, 31, 22, tzinfo=timezone.utc),
            datetime(9999, 12, 31, 23, 30, tzinfo=timezone.utc),
        ), configuration)

    def test_representable_first_civil_date_can_be_persisted_and_retrieved(self):
        configuration = small_configuration(
            time_zone="UTC", opening_time="00:00", first_reservation_time="00:00",
            closing_time="03:00", latest_start_time="01:30",
        )
        with patch("django.utils.timezone.now", return_value=datetime(1, 1, 1, tzinfo=timezone.utc)):
            self.activate(configuration)
            self.assert_saved_interval(ReservationSelection("0001-01-01", "01:00", 2), (
                datetime(1, 1, 1, 1, tzinfo=timezone.utc),
                datetime(1, 1, 1, 2, 30, tzinfo=timezone.utc),
            ), configuration)

    def test_first_civil_date_preserves_historical_offset_seconds(self):
        configuration = small_configuration(
            time_zone="Asia/Tokyo", opening_time="09:00", first_reservation_time="09:00",
            minimum_advance_minutes=0,
        )
        with patch("django.utils.timezone.now", return_value=datetime(1, 1, 1, tzinfo=timezone.utc)):
            self.activate(configuration)
            self.assert_saved_interval(ReservationSelection("0001-01-01", "10:00", 2), (
                datetime(1, 1, 1, 0, 41, 1, tzinfo=timezone.utc),
                datetime(1, 1, 1, 2, 11, 1, tzinfo=timezone.utc),
            ), configuration)

    def test_ordinary_reservation_keeps_original_absolute_interval(self):
        configuration = small_configuration()
        self.activate(configuration)
        self.assert_saved_interval(ReservationSelection(DAY, "13:00", 2), (
            datetime(2030, 6, 15, 12, tzinfo=timezone.utc),
            datetime(2030, 6, 15, 13, 30, tzinfo=timezone.utc),
        ), configuration)

    def test_spring_transition_persists_absolute_duration_and_unique_closing(self):
        configuration = small_configuration(
            opening_time="00:00", first_reservation_time="00:00", closing_time="03:00",
            latest_start_time="02:30", slot_minutes=15,
        )
        with patch("django.utils.timezone.now", return_value=datetime(2027, 3, 27, 12, tzinfo=timezone.utc)):
            self.activate(configuration)
            booking = self.assert_saved_interval(ReservationSelection("2027-03-28", "00:30", 2), (
                datetime(2027, 3, 28, 0, 30, tzinfo=timezone.utc),
                datetime(2027, 3, 28, 2, tzinfo=timezone.utc),
            ), configuration)
        self.assertEqual(booking.ends_at.astimezone(get_time_zone("Atlantic/Canary")).hour, 3)

    def test_fall_transition_persists_absolute_duration_into_second_occurrence(self):
        configuration = small_configuration(
            opening_time="00:00", first_reservation_time="00:00", closing_time="03:00",
            latest_start_time="02:30", slot_minutes=15,
        )
        with patch("django.utils.timezone.now", return_value=datetime(2027, 10, 30, 12, tzinfo=timezone.utc)):
            self.activate(configuration)
            booking = self.assert_saved_interval(ReservationSelection("2027-10-31", "00:45", 2), (
                datetime(2027, 10, 30, 23, 45, tzinfo=timezone.utc),
                datetime(2027, 10, 31, 1, 15, tzinfo=timezone.utc),
            ), configuration)
        self.assertEqual(booking.ends_at.astimezone(get_time_zone("Atlantic/Canary")).fold, 1)

    def test_nonexistent_or_ambiguous_starts_still_fail_without_writes(self):
        configuration = small_configuration(
            opening_time="00:00", first_reservation_time="00:00", closing_time="03:00",
            latest_start_time="02:30", slot_minutes=15,
        )
        self.activate(configuration)
        for date, reference in (
            ("2027-03-28", datetime(2027, 3, 27, 12, tzinfo=timezone.utc)),
            ("2027-10-31", datetime(2027, 10, 30, 12, tzinfo=timezone.utc)),
        ):
            with self.subTest(date=date), patch("django.utils.timezone.now", return_value=reference):
                self.assert_rejected_without_writes(
                    lambda: self.create_selection(ReservationSelection(date, "01:00", 2)), "INVALID_TIME",
                )

    def test_unrepresentable_rescheduling_preserves_every_original_row_and_revision(self):
        self.activate(small_configuration(time_zone="Pacific/Honolulu"))
        booking = self.create()
        for time in ("13:00", "14:00"):
            with self.subTest(time=time):
                self.assert_rejected_without_writes(lambda: reschedule_reservation(
                    self.restaurant.pk, booking.pk, ReservationSelection("9999-12-31", time, 2),
                    **self.command_kwargs(),
                ))

    def test_unrepresentable_reactivation_preserves_cancelled_reservation_and_history(self):
        self.activate(small_configuration(time_zone="Pacific/Honolulu"))
        booking = self.create()
        cancel_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs())
        for time in ("13:00", "14:00"):
            with self.subTest(time=time):
                self.assert_rejected_without_writes(lambda: reactivate_reservation(
                    self.restaurant.pk, booking.pk, ReservationSelection("9999-12-31", time, 2),
                    reason="Corrección temporal", **self.command_kwargs(revision=2),
                ))

    def test_rejected_out_of_range_request_does_not_consume_its_idempotency_key(self):
        self.activate(small_configuration(time_zone="Pacific/Honolulu"))
        self.assert_rejected_without_writes(lambda: self.create_selection(ReservationSelection("9999-12-31", "13:00", 2)))
        valid = ReservationSelection(DAY, "13:00", 2)
        result = self.create_selection(valid)
        self.assertEqual(self.create_selection(valid), result)
        self.assertEqual((Reservation.objects.count(), IdempotencyRecord.objects.count()), (1, 1))
