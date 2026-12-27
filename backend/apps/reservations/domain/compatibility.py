"""Compatibilidad de condiciones confirmadas sin volver a crear una reserva."""

from collections import Counter
from dataclasses import dataclass
from datetime import datetime

from .assignment import _validate_assignment
from .availability import get_arrival_slot_bounds
from .configuration import assert_valid_configuration, get_head_seats_limit
from .dates import (
    get_configured_latest_start, get_local_date_key, get_local_minute_of_day,
    local_datetime_to_instant, parse_reservation_time, to_epoch_microseconds,
)
from .types import TableAssignment, TablePreference


@dataclass(frozen=True)
class ConfirmedConditions:
    id: str
    start_at: datetime
    end_at: datetime
    local_date: str
    local_time: str
    assignment: TableAssignment
    preference: TablePreference


def configuration_conflicts(configuration, conditions, resources, arrivals):
    """No aplica antelación ni duración nueva ni vuelve a elegir prioridades."""
    assert_valid_configuration(configuration)
    r, a = configuration.reservation, configuration.assignment
    by_id = {t.id: t for t in configuration.tables}
    conflicts = []
    for saved in conditions:
        assignment = saved.assignment
        ids = assignment.table_ids
        if any(i not in by_id for i in ids):
            conflicts.append({"reservation": saved.id, "rule": "TABLE_REMOVED"})
            continue
        validated = _validate_assignment(
            configuration.tables, set(by_id), assignment.guest_count, ids,
            assignment.zone, saved.preference, assignment.is_exceptional,
            0, r.total_chairs, a,
        )
        normal = sum(min(by_id[i].normal_chair_count, a.seats_per_table) for i in ids)
        if (validated is None or assignment.guest_count > r.max_guests
            or assignment.head_seats_used > get_head_seats_limit(len(ids), a)
            or assignment.guest_count - assignment.head_seats_used > normal
            or (assignment.is_exceptional and not r.allow_indoor_head_seats_as_last_resort)):
            conflicts.append({"reservation": saved.id, "rule": "ASSIGNMENT_INCOMPATIBLE"})
        minute = parse_reservation_time(saved.local_time)
        opening = parse_reservation_time(r.opening_time)
        first = parse_reservation_time(r.first_reservation_time)
        latest = get_configured_latest_start(r)
        start = local_datetime_to_instant(saved.local_date, saved.local_time, r.time_zone)
        close = local_datetime_to_instant(saved.local_date, r.closing_time, r.time_zone)
        if (start is None or close is None or start != saved.start_at
            or not max(opening, first) <= minute <= latest
            or (minute - opening) % r.slot_minutes
            or saved.end_at > close):
            conflicts.append({"reservation": saved.id, "rule": "SCHEDULE_INCOMPATIBLE"})
    # Los eventos simultáneos se compensan: los intervalos siguen siendo [inicio, fin).
    events = Counter()
    for resource in resources:
        events[to_epoch_microseconds(resource.start_at)] += resource.guest_count
        events[to_epoch_microseconds(resource.end_at)] -= resource.guest_count
    occupied = 0
    for timestamp in sorted(events):
        occupied += events[timestamp]
        if occupied > r.total_chairs:
            conflicts.append({"rule": "INSUFFICIENT_CHAIRS", "at_microseconds": timestamp})
            break
    slots = Counter()
    for arrival in arrivals:
        date = get_local_date_key(arrival.start_at, r.time_zone)
        minute = get_local_minute_of_day(arrival.start_at, r.time_zone)
        slots[(date, get_arrival_slot_bounds(minute, r)[0])] += 1
    for (date, minute), count in slots.items():
        if count > r.max_reservations_per_slot:
            conflicts.append({"rule": "SLOT_FULL", "date": date, "minute": minute})
    return tuple(conflicts)
