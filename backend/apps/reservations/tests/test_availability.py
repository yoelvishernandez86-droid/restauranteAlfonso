"""Reglas temporales, políticas aprobadas y compromisos de versiones previas."""

from dataclasses import FrozenInstanceError, replace
from datetime import datetime, timedelta, timezone
import unittest

from apps.reservations.domain.availability import (
    get_assignment_result, get_available_tables, get_time_slots, get_table_capacity,
    overlaps,
)
from apps.reservations.domain.configuration import (
    DEFAULT_RESTAURANT_CONFIGURATION as DEFAULT,
    LEGACY_RESTAURANT_CONFIGURATION as LEGACY,
)
from apps.reservations.domain.dates import local_datetime_to_instant, to_epoch_microseconds
from apps.reservations.domain.types import (
    AUTHORIZED_STAFF_POLICY, ONLINE_POLICY, ExistingReservation, ReservationPolicy,
    TablePreference,
)

DAY = "2026-12-27"
AUTO = TablePreference()
REFERENCE = datetime(2026, 12, 27, 10, tzinfo=timezone.utc)


def instant(date, time, zone="Atlantic/Canary"):
    result = local_datetime_to_instant(date, time, zone)
    if result is None:
        raise AssertionError(f"Fixture local no único: {date} {time} {zone}")
    return result


def booking(time, guests=2, ids=(1,), *, minutes=90, date=DAY, zone="Atlantic/Canary"):
    start = instant(date, time, zone)
    return ExistingReservation(start, start + timedelta(minutes=minutes), guests, ids)


class AvailabilityTests(unittest.TestCase):
    def evaluate(self, time="13:00", guests=2, preference=AUTO, *, bookings=(),
                 configuration=DEFAULT, reference=REFERENCE, policy=ONLINE_POLICY, date=DAY):
        return get_assignment_result(
            date, time, guests, preference, configuration=configuration,
            reservations=bookings, reference=reference, policy=policy,
        )

    def test_approved_default_separates_opening_and_first_reservation(self):
        self.assertEqual(DEFAULT.reservation.opening_time, "12:00")
        self.assertEqual(DEFAULT.reservation.first_reservation_time, "13:00")
        self.assertEqual(DEFAULT.reservation.minimum_advance_minutes, 60)
        slots = get_time_slots(DAY, 2, configuration=DEFAULT, reservations=(), reference=REFERENCE)
        self.assertEqual([slot.time for slot in slots], [
            f"{minute // 60:02d}:{minute % 60:02d}" for minute in range(780, 1231, 30)
        ])
        for time in ("12:00", "12:30", "20:31", "21:00", "22:00"):
            with self.subTest(time=time):
                self.assertEqual(self.evaluate(time).reason, "INVALID_TIME")
        self.assertIsNotNone(self.evaluate("20:30").assignment)

    def test_legacy_baseline_is_kept_explicit_and_isolated(self):
        self.assertEqual(self.evaluate("12:00").reason, "INVALID_TIME")
        self.assertIsNotNone(self.evaluate("12:00", configuration=LEGACY).assignment)
        self.assertEqual(DEFAULT.reservation.first_reservation_time, "13:00")

    def test_online_minimum_advance_boundary_uses_seconds_and_microseconds(self):
        arrival = instant(DAY, "13:00")
        for delta, allowed in ((timedelta(hours=1, microseconds=1), True),
                               (timedelta(hours=1), True),
                               (timedelta(hours=1) - timedelta(microseconds=1), False),
                               (timedelta(minutes=59), False)):
            with self.subTest(delta=delta):
                result = self.evaluate(reference=arrival - delta)
                self.assertEqual(result.assignment is not None, allowed)
                if not allowed:
                    self.assertEqual(result.reason, "INVALID_TIME")

    def test_authorized_staff_only_bypasses_advance(self):
        reference = instant(DAY, "12:59") + timedelta(seconds=59)
        self.assertEqual(self.evaluate(reference=reference).reason, "INVALID_TIME")
        self.assertIsNotNone(self.evaluate(reference=reference, policy=AUTHORIZED_STAFF_POLICY).assignment)
        self.assertIsNotNone(self.evaluate(reference=instant(DAY, "12:01"), policy=AUTHORIZED_STAFF_POLICY).assignment)

    def test_staff_retains_full_current_minute_and_past_frontier(self):
        for policy in (ONLINE_POLICY, AUTHORIZED_STAFF_POLICY):
            for reference in (instant(DAY, "13:00"), instant(DAY, "13:00") + timedelta(seconds=59),
                              instant(DAY, "13:01"), instant("2026-12-28", "10:00")):
                with self.subTest(policy=policy, reference=reference):
                    self.assertEqual(self.evaluate(reference=reference, policy=policy).reason, "INVALID_TIME")

    def test_staff_retains_all_other_restrictions_and_rejection_precedence(self):
        full = (booking("13:00", 20, (1,)), booking("13:15", 20, (2,)))
        cases = (
            ({"guests": 0, "date": "bad", "time": "bad"}, "INVALID_GUEST_COUNT"),
            ({"date": "2026-02-29", "time": "bad"}, "INVALID_DATE"),
            ({"time": "12:00"}, "INVALID_TIME"),
            ({"time": "13:10"}, "INVALID_TIME"),
            ({"bookings": full, "guests": 22}, "SLOT_FULL"),
            ({"bookings": (booking("12:30", 41),), "guests": 2}, "INSUFFICIENT_CHAIRS"),
            ({"bookings": (booking("12:30", 2),), "preference": TablePreference("specific", 1)}, "REQUESTED_TABLE_UNAVAILABLE"),
        )
        for arguments, reason in cases:
            with self.subTest(arguments=arguments):
                self.assertEqual(self.evaluate(policy=AUTHORIZED_STAFF_POLICY, **arguments).reason, reason)

    def test_policy_is_a_server_contract_not_a_request_mapping(self):
        for policy in ({"bypass_minimum_advance": True}, True, "staff", None):
            with self.subTest(policy=policy), self.assertRaises(ValueError):
                self.evaluate(policy=policy)
        with self.assertRaises(TypeError):
            self.evaluate(bypass_minimum_advance=True)
        with self.assertRaises(ValueError):
            ReservationPolicy(bypass_minimum_advance="true")

    def test_invalid_input_returns_existing_reason_codes(self):
        for guest in (True, False, "2", None, 2.5, 0, -1, 23, float("nan"), float("inf")):
            with self.subTest(guest=guest):
                self.assertEqual(self.evaluate(guests=guest).reason, "INVALID_GUEST_COUNT")
        for date in ("2026-2-01", "2026-02-29", "0000-01-01", "2026-12-27\n", "２０２６-12-27", None):
            with self.subTest(date=date):
                self.assertEqual(self.evaluate(date=date).reason, "INVALID_DATE")
        for time in ("13:0", "13:00:00", "13:00 ", "１３:００", "24:00", None):
            with self.subTest(time=time):
                self.assertEqual(self.evaluate(time=time).reason, "INVALID_TIME")
        self.assertIsNotNone(self.evaluate(guests=2.0).assignment)

    def test_individual_durations_and_consecutive_table_reuse(self):
        commitments = (booking("12:00", ids=(1,), minutes=180),
                       booking("12:30", ids=(2,), minutes=30),
                       booking("14:00", ids=(3,), minutes=45))
        # La duración activa de90 no convierte el compromiso180 en90 ni el30 en90.
        for table_id, reason in ((1, "REQUESTED_TABLE_UNAVAILABLE"), (2, None), (3, "REQUESTED_TABLE_UNAVAILABLE")):
            with self.subTest(table=table_id):
                self.assertEqual(self.evaluate(preference=TablePreference("specific", table_id), bookings=commitments).reason, reason)
        self.assertIsNotNone(self.evaluate("15:00", preference=TablePreference("specific", 1), bookings=commitments).assignment)

    def test_new_duration_never_retimes_confirmed_reservations(self):
        old = booking("13:00", 2, (1,), minutes=180)
        for duration in (30, 60, 90, 120):
            configuration = replace(DEFAULT, reservation=replace(DEFAULT.reservation, duration_minutes=duration))
            with self.subTest(duration=duration):
                self.assertEqual(self.evaluate("15:00", preference=TablePreference("specific", 1), bookings=(old,), configuration=configuration).reason,
                                 "REQUESTED_TABLE_UNAVAILABLE")
                self.assertIsNotNone(self.evaluate("16:00", preference=TablePreference("specific", 1), bookings=(old,), configuration=configuration).assignment)
        self.assertEqual(old.end_at - old.start_at, timedelta(hours=3))

    def test_previously_confirmed_conditions_are_not_revalidated(self):
        # Fuera del primer inicio actual, más de max_guests actual y con mesa
        # ausente del inventario activo: sigue siendo un compromiso de sillas.
        old = booking("12:15", 30, (999,), minutes=180)
        self.assertEqual(self.evaluate(guests=13, bookings=(old,)).reason, "INSUFFICIENT_CHAIRS")
        self.assertIsNotNone(self.evaluate(guests=12, bookings=(old,)).assignment)

    def test_cross_midnight_commitments_block_tables_and_chairs(self):
        old = booking("23:00", 41, (1,), minutes=15 * 60, date="2026-12-26")
        self.assertEqual(self.evaluate(bookings=(old,)).reason, "INSUFFICIENT_CHAIRS")
        small = replace(old, guest_count=1)
        self.assertEqual(self.evaluate(bookings=(small,), preference=TablePreference("specific", 1)).reason,
                         "REQUESTED_TABLE_UNAVAILABLE")
        self.assertIsNotNone(self.evaluate("14:00", bookings=(old,)).assignment)

    def test_another_date_does_not_count_as_arrival_but_can_occupy_resources(self):
        previous = booking("23:00", 2, (1,), minutes=15 * 60, date="2026-12-26")
        previous_two = replace(previous, table_ids=(2,))
        self.assertIsNotNone(self.evaluate(bookings=(previous, previous_two)).assignment)
        today = (booking("13:00", ids=(3,)), booking("13:15", ids=(4,)))
        self.assertEqual(self.evaluate(bookings=(*today, previous)).reason, "SLOT_FULL")

    def test_half_open_intervals_reject_any_positive_overlap(self):
        old = booking("12:00", ids=(1,), minutes=60)
        self.assertIsNotNone(self.evaluate(bookings=(old,), preference=TablePreference("specific", 1)).assignment)
        just_over = replace(old, end_at=old.end_at + timedelta(microseconds=1))
        self.assertEqual(self.evaluate(bookings=(just_over,), preference=TablePreference("specific", 1)).reason,
                         "REQUESTED_TABLE_UNAVAILABLE")
        future = booking("14:30", ids=(1,))
        self.assertIsNotNone(self.evaluate(bookings=(future,), preference=TablePreference("specific", 1)).assignment)
        just_before = replace(future, start_at=future.start_at - timedelta(microseconds=1))
        self.assertEqual(self.evaluate(bookings=(just_before,), preference=TablePreference("specific", 1)).reason,
                         "REQUESTED_TABLE_UNAVAILABLE")
        self.assertFalse(overlaps(0, 10, 10, 20))
        self.assertTrue(overlaps(0, 11, 10, 20))

    def test_integral_float_minutes_preserve_microseconds_at_year_9999(self):
        # 90.0 es un número entero válido en el contrato de TypeScript. También
        # con esta representación se conserva la frontera de un microsegundo.
        configuration = replace(DEFAULT, reservation=replace(DEFAULT.reservation, duration_minutes=90.0))
        arrival = instant("9999-12-30", "13:00")
        old = ExistingReservation(arrival + timedelta(minutes=90, microseconds=-1),
                                  arrival + timedelta(hours=3), 2, (1,))
        result = self.evaluate(date="9999-12-30", configuration=configuration,
                               reference=instant("9999-12-29", "10:00"), bookings=(old,),
                               preference=TablePreference("specific", 1))
        self.assertEqual(result.reason, "REQUESTED_TABLE_UNAVAILABLE")

    def test_shared_chairs_allow_exact_stock_in_both_zones(self):
        commitments = (booking("12:00", 20, (1, 2, 3, 4, 5, 6, 7, 8, 9)),)
        result = self.evaluate(guests=22, bookings=commitments)
        self.assertIsNotNone(result.assignment)
        self.assertEqual(result.assignment.zone, "interior")
        over = (replace(commitments[0], guest_count=21),)
        self.assertEqual(self.evaluate(guests=22, bookings=over).reason, "INSUFFICIENT_CHAIRS")

    def test_chair_sweep_does_not_sum_disjoint_reservations(self):
        commitments = (booking("12:30", 30, (19,), minutes=60),
                       booking("13:30", 30, (20,), minutes=60))
        self.assertIsNotNone(self.evaluate(guests=12, bookings=commitments).assignment)
        self.assertEqual(self.evaluate(guests=13, bookings=commitments).reason, "INSUFFICIENT_CHAIRS")
        self.assertIsNotNone(self.evaluate(guests=12, bookings=commitments[::-1]).assignment)

    def test_chair_sweep_checks_peak_after_candidate_arrival(self):
        commitments = (booking("12:30", 10, (19,), minutes=90),
                       booking("14:00", 31, (20,), minutes=30))
        self.assertIsNotNone(self.evaluate(guests=11, bookings=commitments).assignment)
        self.assertEqual(self.evaluate(guests=12, bookings=commitments).reason, "INSUFFICIENT_CHAIRS")

    def test_slot_counts_arrivals_not_guests_tables_or_ongoing_bookings(self):
        commitments = (booking("13:00", 10, (1, 2, 3, 4)),)
        self.assertIsNotNone(self.evaluate(bookings=commitments).assignment)
        self.assertEqual(self.evaluate(bookings=(*commitments, booking("13:29", ids=(5,)))).reason, "SLOT_FULL")
        self.assertIsNotNone(self.evaluate("13:30", bookings=(*commitments, booking("13:29", ids=(5,)))).assignment)

    def test_slot_is_anchored_to_opening_independently_of_first_start(self):
        configuration = replace(DEFAULT, reservation=replace(
            DEFAULT.reservation, opening_time="12:10", first_reservation_time="13:00", slot_minutes=45,
        ))
        slots = get_time_slots(DAY, 2, configuration=configuration, reservations=(), reference=REFERENCE)
        self.assertEqual([s.time for s in slots][:2], ["13:40", "14:25"])
        commitments = (booking("13:40", ids=(1,)), booking("14:24", ids=(2,)))
        self.assertEqual(self.evaluate("13:40", bookings=commitments, configuration=configuration).reason, "SLOT_FULL")
        self.assertIsNotNone(self.evaluate("14:25", bookings=commitments, configuration=configuration).assignment)

    def test_effective_last_start_limits_and_aligns_duration(self):
        for duration, latest in ((90, "20:00"), (100, "20:00"), (125, "19:30")):
            configuration = replace(DEFAULT, reservation=replace(
                DEFAULT.reservation, closing_time="21:50", latest_start_time="21:30", duration_minutes=duration,
            ))
            with self.subTest(duration=duration):
                slots = get_time_slots(DAY, 2, configuration=configuration, reservations=(), reference=REFERENCE)
                self.assertEqual(slots[-1].time, latest)

    def test_reference_zone_is_restaurant_zone_and_is_explicit(self):
        configuration = replace(DEFAULT, reservation=replace(DEFAULT.reservation, time_zone="Pacific/Kiritimati"))
        ref = datetime(2026, 12, 27, 23, 30, tzinfo=timezone.utc)
        self.assertEqual(self.evaluate(configuration=configuration, reference=ref).reason, "INVALID_TIME")
        self.assertIsNotNone(self.evaluate(configuration=configuration, reference=ref, date="2026-12-28", time="15:00").assignment)
        with self.assertRaises(TypeError):
            get_assignment_result(DAY, "13:00", 2, AUTO, configuration=DEFAULT, reservations=())
        with self.assertRaises(ValueError):
            self.evaluate(reference=datetime(2026, 12, 27, 10))

    def test_spring_advance_and_duration_are_absolute(self):
        day = "2026-03-29"
        configuration = replace(LEGACY, reservation=replace(
            LEGACY.reservation, opening_time="00:00", first_reservation_time="00:00",
            latest_start_time="04:30", closing_time="06:00", minimum_advance_minutes=60,
        ))
        # 00:45UTC →02:00 local son15m absolutos, aunque el reloj civil avance75m.
        reference = datetime(2026, 3, 29, 0, 45, tzinfo=timezone.utc)
        self.assertEqual(self.evaluate("02:00", date=day, configuration=configuration, reference=reference).reason, "INVALID_TIME")
        self.assertIsNotNone(self.evaluate("02:00", date=day, configuration=configuration, reference=reference, policy=AUTHORIZED_STAFF_POLICY).assignment)
        # Confirmada00:30UTC hasta02:00UTC (03:00 local), con90 minutos absolutos.
        old = booking("00:30", ids=(1,), date=day)
        before = datetime(2026, 3, 28, 12, tzinfo=timezone.utc)
        self.assertEqual(self.evaluate("02:30", date=day, configuration=configuration, reference=before, bookings=(old,), preference=TablePreference("specific", 1)).reason,
                         "REQUESTED_TABLE_UNAVAILABLE")
        self.assertIsNotNone(self.evaluate("03:00", date=day, configuration=configuration, reference=before, bookings=(old,), preference=TablePreference("specific", 1)).assignment)

    def test_dst_gaps_and_folds_disabled_even_for_staff(self):
        configuration = replace(LEGACY, reservation=replace(
            LEGACY.reservation, opening_time="00:00", first_reservation_time="00:00",
            latest_start_time="04:30", closing_time="06:00",
        ))
        for date in ("2026-03-29", "2026-10-25"):
            reference = instant(date, "00:00") - timedelta(days=1)
            for policy in (ONLINE_POLICY, AUTHORIZED_STAFF_POLICY):
                for time in ("01:00", "01:30"):
                    with self.subTest(date=date, policy=policy, time=time):
                        self.assertEqual(self.evaluate(time, date=date, configuration=configuration, reference=reference, policy=policy).reason, "INVALID_TIME")
            slots = get_time_slots(date, 2, configuration=configuration, reservations=(), reference=reference)
            self.assertEqual({s.time: s.status for s in slots}["01:30"], "unavailable")
            tables = get_available_tables(date, "01:30", 2, configuration=configuration, reservations=(), reference=reference)
            self.assertEqual(len(tables), 20)
            self.assertFalse(any(t.available for t in tables))

    def test_confirmed_fold_instants_remain_absolute_individual_commitments(self):
        configuration = replace(LEGACY, reservation=replace(
            LEGACY.reservation, opening_time="00:00", first_reservation_time="00:00",
            latest_start_time="04:30", closing_time="06:00",
        ))
        # La hora civil repetida1:15 está confirmada con un instante explícito;
        # solo las solicitudes locales nuevas requieren unicidad.
        old = ExistingReservation(datetime(2026, 10, 25, 0, 15, tzinfo=timezone.utc),
                                  datetime(2026, 10, 25, 2, 15, tzinfo=timezone.utc), 2, (1,))
        self.assertEqual(self.evaluate("02:00", date="2026-10-25", configuration=configuration,
                                       reference=datetime(2026, 10, 24, 12, tzinfo=timezone.utc),
                                       bookings=(old,), preference=TablePreference("specific", 1)).reason,
                         "REQUESTED_TABLE_UNAVAILABLE")

    def test_existing_interval_validation_does_not_depend_on_new_policy(self):
        start = instant(DAY, "13:00")
        invalid = (
            (start, start, 2, (1,)), (start, start - timedelta(seconds=1), 2, (1,)),
            (start.replace(tzinfo=None), start + timedelta(hours=1), 2, (1,)),
            (start, start + timedelta(hours=1), True, (1,)),
            (start, start + timedelta(hours=1), 2, (True,)),
            (start, start + timedelta(hours=1), 2, (1, 1)),
            (start, start + timedelta(hours=1), 2, ()),
        )
        for values in invalid:
            with self.subTest(values=values), self.assertRaises(ValueError):
                ExistingReservation(*values)
        # Se comparan instantes: intervalos en zonas distintas también son válidos.
        end = (start + timedelta(hours=1)).astimezone(timezone(timedelta(hours=5)))
        self.assertGreater(to_epoch_microseconds(ExistingReservation(start, end, 2, (1,)).end_at), to_epoch_microseconds(start))

    def test_inputs_and_outputs_are_immutable_and_repeatable(self):
        ids = [1]
        old = booking("12:00", ids=ids, minutes=180)
        ids.append(2)
        self.assertEqual(old.table_ids, (1,))
        bookings = [old]
        snapshot = bookings[:]
        result = self.evaluate(bookings=bookings)
        self.assertEqual(self.evaluate(bookings=bookings), result)
        self.assertEqual(bookings, snapshot)
        with self.assertRaises(FrozenInstanceError):
            old.end_at = old.end_at + timedelta(hours=1)
        with self.assertRaises(FrozenInstanceError):
            result.reason = "INVALID_TIME"
        with self.assertRaises(FrozenInstanceError):
            DEFAULT.reservation.minimum_advance_minutes = 0

    def test_capacity_helper_is_limited_by_largest_single_zone(self):
        self.assertEqual([get_table_capacity(n, DEFAULT) for n in range(1, 11)], [3, 6, 8, 10, 12, 14, 16, 18, 20, 22])
        for count in (True, 0, -1, 1.5, 11):
            with self.subTest(count=count), self.assertRaises(ValueError):
                get_table_capacity(count, DEFAULT)
