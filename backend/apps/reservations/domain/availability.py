"""Disponibilidad pura: una configuración, ocupaciones y referencia explícitas.

No consulta relojes, mocks, usuarios ni almacenamiento. Las reservas existentes
son compromisos absolutos y nunca se recalculan con la duración activa.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Sequence

from .assignment import get_table_assignment_result as assign_tables
from .configuration import (
    ReservationConfiguration, RestaurantConfiguration, assert_valid_configuration,
    get_physical_table_capacity,
)
from .dates import (
    format_time, get_effective_latest_start, get_local_date_key, get_local_minute_of_day,
    get_reservation_interval,
    is_integer, is_valid_guest_count, is_valid_reservation_date_key,
    parse_reservation_time,
    to_epoch_microseconds,
)
from .types import (
    ONLINE_POLICY, AssignmentReason, ExistingArrival, ExistingReservation, ReservationAvailability,
    ReservationPolicy, TableAssignment, TableAssignmentResult, TableAvailability,
    TablePreference, TimeSlotAvailability,
)


@dataclass(frozen=True)
class _Interval:
    start: int
    end: int
    guest_count: int
    table_ids: tuple[int, ...]
    arrival_date: str | None
    arrival_minute: int | None


@dataclass(frozen=True)
class _Context:
    configuration: RestaurantConfiguration
    intervals: tuple[_Interval, ...]
    arrivals: tuple[tuple[str | None, int | None], ...]
    reference: datetime
    policy: ReservationPolicy


def _create_context(configuration, reservations, reference, policy, arrivals=None) -> _Context:
    assert_valid_configuration(configuration)
    to_epoch_microseconds(reference)
    if not isinstance(policy, ReservationPolicy):
        raise ValueError("La política efectiva debe proporcionarla el servidor.")
    intervals = []
    reservations = tuple(reservations)
    for booking in reservations:
        if not isinstance(booking, ExistingReservation):
            raise ValueError("Se requieren ocupaciones con intervalos absolutos individuales.")
        try:
            arrival_date = get_local_date_key(booking.start_at, configuration.reservation.time_zone)
            arrival_minute = get_local_minute_of_day(booking.start_at, configuration.reservation.time_zone)
        except (OverflowError, ValueError):
            # Una llegada fuera del calendario admitido puede ocupar parte de
            # su frontera; sigue contando sillas y mesas aunque no su franja.
            arrival_date, arrival_minute = None, None
        intervals.append(_Interval(
            to_epoch_microseconds(booking.start_at), to_epoch_microseconds(booking.end_at),
            booking.guest_count, booking.table_ids, arrival_date, arrival_minute,
        ))
    if arrivals is None:
        # Compatibilidad del paso 2.3: cada compromiso suponía también llegada.
        arrival_values = tuple((i.arrival_date, i.arrival_minute) for i in intervals)
    else:
        values = []
        for arrival in tuple(arrivals):
            if not isinstance(arrival, ExistingArrival):
                raise ValueError("Se requieren llegadas con inicio absoluto.")
            try:
                values.append((
                    get_local_date_key(arrival.start_at, configuration.reservation.time_zone),
                    get_local_minute_of_day(arrival.start_at, configuration.reservation.time_zone),
                ))
            except (OverflowError, ValueError):
                values.append((None, None))
        arrival_values = tuple(values)
    return _Context(configuration, tuple(intervals), arrival_values, reference, policy)


def overlaps(first_start: int, first_end: int, second_start: int, second_end: int) -> bool:
    """Intervalos absolutos semiabiertos; extremos en una misma unidad temporal."""
    return first_start < second_end and second_start < first_end


def _resource_usage(start, end, intervals):
    events, busy_ids = {}, set()
    for interval in intervals:
        if not overlaps(start, end, interval.start, interval.end):
            continue
        left, right = max(start, interval.start), min(end, interval.end)
        events[left] = events.get(left, 0) + interval.guest_count
        events[right] = events.get(right, 0) - interval.guest_count
        busy_ids.update(interval.table_ids)
    occupied = peak = 0
    for timestamp in sorted(events):
        occupied += events[timestamp]
        if timestamp < end:
            peak = max(peak, occupied)
    return peak, busy_ids


def get_resource_usage(starts_at, ends_at, resources):
    """El mismo barrido temporal para reservas y ocupaciones sin rejilla horaria."""
    return _resource_usage(to_epoch_microseconds(starts_at), to_epoch_microseconds(ends_at), tuple(
        _Interval(to_epoch_microseconds(r.start_at), to_epoch_microseconds(r.end_at), r.guest_count, r.table_ids, None, None)
        for r in resources))


def get_arrival_slot_bounds(arrival_minute: int, configuration: ReservationConfiguration) -> tuple[int, int]:
    opening = parse_reservation_time(configuration.opening_time)
    slot_minutes = int(configuration.slot_minutes)
    start = opening + ((arrival_minute - opening) // slot_minutes) * slot_minutes
    return start, start + slot_minutes


def _input_reason(date, time, guest_count, context: _Context) -> AssignmentReason | None:
    r = context.configuration.reservation
    if not is_valid_guest_count(guest_count, r):
        return "INVALID_GUEST_COUNT"
    if not is_valid_reservation_date_key(date):
        return "INVALID_DATE"
    minute = parse_reservation_time(time)
    opening = parse_reservation_time(r.opening_time)
    first = parse_reservation_time(r.first_reservation_time)
    latest = get_effective_latest_start(r, date)
    if (
        minute is None or latest is None or not max(opening, first) <= minute <= latest
        or (minute - opening) % int(r.slot_minutes) != 0
    ):
        return "INVALID_TIME"
    return None


def _candidate(date, time, guest_count, context: _Context) -> tuple[AssignmentReason | None, tuple[int, ...]]:
    reason = _input_reason(date, time, guest_count, context)
    if reason:
        return reason, ()
    configuration, reference = context.configuration, context.reference
    r = configuration.reservation
    today = get_local_date_key(reference, r.time_zone)
    minute = parse_reservation_time(time)
    if date < today or (date == today and minute <= get_local_minute_of_day(reference, r.time_zone)):
        return "INVALID_TIME", ()
    interval = get_reservation_interval(date, time, r)
    if interval is None:
        return "INVALID_TIME", ()
    start, end = interval
    advance = 0 if context.policy.bypass_minimum_advance else int(r.minimum_advance_minutes)
    if start - to_epoch_microseconds(reference) < advance * 60_000_000:
        return "INVALID_TIME", ()
    slot_start, slot_end = get_arrival_slot_bounds(minute, r)
    arrivals = sum(
        arrival_date == date and arrival_minute is not None
        and slot_start <= arrival_minute < slot_end
        for arrival_date, arrival_minute in context.arrivals
    )
    if arrivals >= r.max_reservations_per_slot:
        return "SLOT_FULL", ()
    # Eventos recortados a la ventana; entradas y salidas simultáneas se
    # compensan antes de comprobar el pico global compartido entre zonas.
    peak, busy_ids = _resource_usage(start, end, context.intervals)
    if peak + guest_count > r.total_chairs:
        return "INSUFFICIENT_CHAIRS", ()
    return None, tuple(table.id for table in configuration.tables if table.id not in busy_ids)


def _result(date, time, guest_count, preference, context) -> TableAssignmentResult:
    reason, free_ids = _candidate(date, time, guest_count, context)
    if reason:
        return TableAssignmentResult(reason=reason)
    return assign_tables(
        configuration=context.configuration, free_table_ids=free_ids,
        guest_count=guest_count, preference=preference,
    )


def get_assignment_result(
    date: str, time: str, guest_count: int, preference: TablePreference, *,
    configuration: RestaurantConfiguration, reservations: Sequence[ExistingReservation],
    reference: datetime, policy: ReservationPolicy = ONLINE_POLICY,
    arrivals: Sequence[ExistingArrival] | None = None,
) -> TableAssignmentResult:
    """Precedencia: grupo → fecha → hora → cupo → sillas → motor físico."""
    context = _create_context(configuration, reservations, reference, policy, arrivals)
    return _result(date, time, guest_count, preference, context)


def get_table_assignment(
    date: str, time: str, guest_count: int, preference: TablePreference, *,
    configuration: RestaurantConfiguration, reservations: Sequence[ExistingReservation],
    reference: datetime, policy: ReservationPolicy = ONLINE_POLICY,
    arrivals: Sequence[ExistingArrival] | None = None,
) -> TableAssignment | None:
    return get_assignment_result(
        date, time, guest_count, preference, configuration=configuration,
        reservations=reservations, reference=reference, policy=policy, arrivals=arrivals,
    ).assignment


def _tables(guest_count, free_ids, context) -> tuple[TableAvailability, ...]:
    return tuple(TableAvailability(
        id=t.id, number=t.number, zone=t.zone, x=t.x, y=t.y, normal_chair_count=t.normal_chair_count,
        available=assign_tables(
            configuration=context.configuration, free_table_ids=free_ids,
            guest_count=guest_count, preference=TablePreference("specific", t.id),
        ).assignment is not None,
    ) for t in context.configuration.tables)


def get_available_tables(
    date: str, time: str, guest_count: int, *,
    configuration: RestaurantConfiguration, reservations: Sequence[ExistingReservation],
    reference: datetime, policy: ReservationPolicy = ONLINE_POLICY,
    arrivals: Sequence[ExistingArrival] | None = None,
) -> tuple[TableAvailability, ...]:
    context = _create_context(configuration, reservations, reference, policy, arrivals)
    if _input_reason(date, time, guest_count, context):
        return ()
    _, free_ids = _candidate(date, time, guest_count, context)
    return _tables(guest_count, free_ids, context)


def get_time_slots(
    date: str, guest_count: int, *, configuration: RestaurantConfiguration,
    reservations: Sequence[ExistingReservation], reference: datetime,
    policy: ReservationPolicy = ONLINE_POLICY,
    arrivals: Sequence[ExistingArrival] | None = None,
) -> tuple[TimeSlotAvailability, ...]:
    context = _create_context(configuration, reservations, reference, policy, arrivals)
    r = configuration.reservation
    if not is_valid_reservation_date_key(date) or not is_valid_guest_count(guest_count, r):
        return ()
    opening = parse_reservation_time(r.opening_time)
    first = parse_reservation_time(r.first_reservation_time)
    latest = get_effective_latest_start(r, date)
    if latest is None:
        return ()
    # Ancla en apertura aunque el umbral del primer inicio sea independiente.
    slot_minutes = int(r.slot_minutes)
    first_slot = opening + ((max(opening, first) - opening + slot_minutes - 1) // slot_minutes) * slot_minutes
    return tuple(TimeSlotAvailability(
        time=format_time(minute),
        status="available" if _result(date, format_time(minute), guest_count, TablePreference(), context).assignment else "unavailable",
    ) for minute in range(first_slot, latest + 1, slot_minutes))


def get_reservation_availability(
    date: str, time: str, guest_count: int, preference: TablePreference, *,
    configuration: RestaurantConfiguration, reservations: Sequence[ExistingReservation],
    reference: datetime, policy: ReservationPolicy = ONLINE_POLICY,
    arrivals: Sequence[ExistingArrival] | None = None,
) -> ReservationAvailability:
    context = _create_context(configuration, reservations, reference, policy, arrivals)
    reason, free_ids = _candidate(date, time, guest_count, context)
    if reason:
        tables = tuple(TableAvailability(
            id=t.id, number=t.number, zone=t.zone, x=t.x, y=t.y,
            normal_chair_count=t.normal_chair_count, available=False,
        ) for t in configuration.tables)
        return ReservationAvailability(tables, reason, None, None)
    requested = assign_tables(configuration=configuration, free_table_ids=free_ids, guest_count=guest_count, preference=preference)
    automatic = assign_tables(configuration=configuration, free_table_ids=free_ids, guest_count=guest_count, preference=TablePreference())
    return ReservationAvailability(_tables(guest_count, free_ids, context), requested.reason, automatic.assignment, requested.assignment)


def get_table_capacity(table_count: int, configuration: RestaurantConfiguration) -> int:
    largest_zone = max(sum(t.zone == zone for t in configuration.tables) for zone in ("terraza", "interior"))
    if not is_integer(table_count) or not 1 <= table_count <= largest_zone:
        raise ValueError("El número de mesas está fuera del rango disponible.")
    return get_physical_table_capacity(table_count, configuration.assignment)


get_available_time_slots = get_time_slots
