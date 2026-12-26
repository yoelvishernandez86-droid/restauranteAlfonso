"""Configuración central inmutable y validación estructural del restaurante."""

from dataclasses import dataclass, field, replace
import math
from types import MappingProxyType
from typing import Mapping, Sequence
from zoneinfo import ZoneInfoNotFoundError

from .dates import get_ordinary_latest_start, get_time_zone, is_integer, parse_reservation_time
from .types import RestaurantTable


@dataclass(frozen=True)
class ReservationConfiguration:
    time_zone: str = "Atlantic/Canary"
    opening_time: str = "12:00"
    first_reservation_time: str = "13:00"
    closing_time: str = "22:00"
    latest_start_time: str = "20:30"
    slot_minutes: int = 30
    duration_minutes: int = 90
    max_reservations_per_slot: int = 2
    max_guests: int = 22
    total_chairs: int = 42
    allow_indoor_head_seats_as_last_resort: bool = True
    minimum_advance_minutes: int = 60


_SEQUENCE = (1, 2, 4, 3, 6, 5, 8, 7, 9, 10)
_ORIGIN_TWO = (2, 1, 4, 3, 6, 5, 8, 7, 9, 10)
_EIGHT = {
    1: (1, 2, 4), 2: (2, 1, 4), 3: (3, 4, 2), 4: (4, 3, 2),
    5: (5, 6, 4), 6: (6, 5, 4), 7: (7, 8, 6), 8: (8, 7, 6),
    9: (9, 10, 8), 10: (10, 9, 6),
}


@dataclass(frozen=True)
class AssignmentConfiguration:
    terrace_three_table_alternatives: tuple[int, ...] = (4, 6, 8)
    terrace_three_person_priority: tuple[int, ...] = (9, 10, 1, 2, 3, 4, 5, 6, 7, 8)
    terrace_small_table_priority: tuple[int, ...] = tuple(range(1, 11))
    terrace_preferred_sequences: tuple[tuple[int, ...], ...] = tuple(_SEQUENCE[:i] for i in range(1, 11))
    terrace_origin_two_sequences: tuple[tuple[int, ...], ...] = tuple(_ORIGIN_TWO[:i] for i in range(1, 11))
    interior_table_order: tuple[int, ...] = tuple(range(11, 21))
    interior_reverse_order_origins: tuple[int, ...] = (16, 17, 18, 19, 20)
    terrace_pair_tables: tuple[tuple[int, ...], ...] = ((1, 2), (3, 4), (5, 6), (7, 8), (9, 10))
    terrace_eight_person_preferences: Mapping[int, tuple[int, ...]] = field(default_factory=lambda: dict(_EIGHT))
    seats_per_table: int = 2
    single_table_capacity: int = 3
    single_table_head_seats: int = 1
    group_head_seats: int = 2

    def __post_init__(self):
        for name in (
            "terrace_three_table_alternatives", "terrace_three_person_priority",
            "terrace_small_table_priority", "interior_table_order", "interior_reverse_order_origins",
        ):
            object.__setattr__(self, name, tuple(getattr(self, name)))
        for name in ("terrace_preferred_sequences", "terrace_origin_two_sequences", "terrace_pair_tables"):
            object.__setattr__(self, name, tuple(tuple(sequence) for sequence in getattr(self, name)))
        object.__setattr__(self, "terrace_eight_person_preferences", MappingProxyType({
            origin: tuple(sequence) for origin, sequence in self.terrace_eight_person_preferences.items()
        }))


_TERRACE_POSITIONS = ((824, 520), (720, 520), (824, 416), (720, 416), (824, 312),
                      (720, 312), (824, 208), (720, 208), (552, 208), (552, 312))
_INTERIOR_POSITIONS = ((352, 488), (352, 384), (352, 280), (352, 176), (352, 72),
                       (200, 72), (96, 176), (96, 280), (96, 384), (96, 488))
RESTAURANT_TABLES = tuple(
    RestaurantTable(i + 1, i + 1, "terraza", x, y, 3 if i >= 8 else 2)
    for i, (x, y) in enumerate(_TERRACE_POSITIONS)
) + tuple(
    RestaurantTable(i + 11, i + 11, "interior", x, y, 2)
    for i, (x, y) in enumerate(_INTERIOR_POSITIONS)
)


@dataclass(frozen=True)
class RestaurantConfiguration:
    reservation: ReservationConfiguration = field(default_factory=ReservationConfiguration)
    tables: tuple[RestaurantTable, ...] = RESTAURANT_TABLES
    assignment: AssignmentConfiguration = field(default_factory=AssignmentConfiguration)

    def __post_init__(self):
        object.__setattr__(self, "tables", tuple(self.tables))


DEFAULT_RESTAURANT_CONFIGURATION = RestaurantConfiguration()
LEGACY_RESTAURANT_CONFIGURATION = replace(
    DEFAULT_RESTAURANT_CONFIGURATION,
    reservation=replace(DEFAULT_RESTAURANT_CONFIGURATION.reservation,
                        first_reservation_time="12:00", minimum_advance_minutes=0),
)


def create_restaurant_configuration(
    *, reservation: Mapping | None = None, tables: Sequence[RestaurantTable] | None = None,
    assignment: Mapping | None = None, base: RestaurantConfiguration = DEFAULT_RESTAURANT_CONFIGURATION,
) -> RestaurantConfiguration:
    """Combina overrides sin compartir colecciones mutables; valida antes de usar."""
    configuration = RestaurantConfiguration(
        reservation=replace(base.reservation, **(reservation or {})),
        tables=base.tables if tables is None else tuple(tables),
        assignment=replace(base.assignment, **(assignment or {})),
    )
    assert_valid_configuration(configuration)
    return configuration


def get_physical_table_capacity(table_count: int, assignment: AssignmentConfiguration) -> int:
    if not is_integer(table_count) or table_count < 1:
        raise ValueError("El número de mesas debe ser mayor que cero.")
    return int(assignment.single_table_capacity if table_count == 1 else
               table_count * assignment.seats_per_table + assignment.group_head_seats)


def get_head_seats_limit(table_count: int, assignment: AssignmentConfiguration) -> int:
    if not is_integer(table_count) or table_count < 1:
        raise ValueError("El número de mesas debe ser mayor que cero.")
    return int(assignment.single_table_head_seats if table_count == 1 else assignment.group_head_seats)


def validate_restaurant_configuration(configuration: RestaurantConfiguration) -> tuple[str, ...]:
    """Diagnósticos TS conservados; amplía las comprobaciones del esquema aprobado."""
    r, tables, a = configuration.reservation, configuration.tables, configuration.assignment
    errors: list[str] = []
    if len({t.id for t in tables}) != len(tables):
        errors.append("uniqueTableIds")
    if len({t.number for t in tables}) != len(tables):
        errors.append("uniqueTableNumbers")
    for t in tables:
        if not is_integer(t.normal_chair_count) or t.normal_chair_count < 1:
            errors.append(f"table{t.id}ChairCount")
    if not is_integer(r.total_chairs) or r.total_chairs < 1:
        errors.append("totalChairs")
    elif all(is_integer(t.normal_chair_count) for t in tables) and sum(t.normal_chair_count for t in tables) < r.total_chairs:
        errors.append("totalChairs")
    if not tables or any(
        not is_integer(t.id) or t.id < 1 or t.zone not in ("terraza", "interior")
        or type(t.x) not in (int, float) or not math.isfinite(t.x)
        or type(t.y) not in (int, float) or not math.isfinite(t.y)
        or not is_integer(t.number) or t.number < 1
        for t in tables
    ):
        errors.append("tables")
    terrace = {t.id for t in tables if t.zone == "terraza"}
    interior = {t.id for t in tables if t.zone == "interior"}

    def valid_sequence(sequence, ids):
        return all(is_integer(i) and i in ids for i in sequence) and len(set(sequence)) == len(sequence)

    for pair in a.terrace_pair_tables:
        if len(pair) != 2 or not valid_sequence(pair, terrace):
            errors.append("terracePairReference")
    if not valid_sequence(a.interior_table_order, interior) or len(a.interior_table_order) != len(interior):
        errors.append("interiorTableOrder")
    if not valid_sequence(a.interior_reverse_order_origins, interior):
        errors.append("interiorReverseOrderOrigins")
    for sequence in (*a.terrace_preferred_sequences, *a.terrace_origin_two_sequences):
        if not valid_sequence(sequence, terrace):
            errors.append("terraceSequence")
    for origin, sequence in a.terrace_eight_person_preferences.items():
        if not is_integer(origin) or origin not in terrace or not valid_sequence(sequence, terrace):
            errors.append("provisionalTerraceSequence")
    if len(set(a.terrace_three_table_alternatives)) != len(a.terrace_three_table_alternatives):
        errors.append("terraceThreeTableAlternativesDuplicate")
    if any(not is_integer(i) or i not in terrace for i in a.terrace_three_table_alternatives):
        errors.append("terraceThreeTableAlternativesReference")
    for priority in (a.terrace_three_person_priority, a.terrace_small_table_priority):
        if not valid_sequence(priority, terrace):
            errors.append("terracePriorityReference")
    if any(not is_integer(v) or v <= 0 for v in (r.slot_minutes, r.duration_minutes)) or (
        not is_integer(r.minimum_advance_minutes) or r.minimum_advance_minutes < 0
    ):
        errors.append("reservationIntervals")
    for value, key in ((r.max_reservations_per_slot, "maxReservationsPerSlot"), (r.max_guests, "maxGuests")):
        if not is_integer(value) or value <= 0:
            errors.append(key)
    if type(r.allow_indoor_head_seats_as_last_resort) is not bool:
        errors.append("allowIndoorHeadSeatsAsLastResort")
    try:
        get_time_zone(r.time_zone)
    except (ZoneInfoNotFoundError, TypeError):
        errors.append("timeZone")
    times = (r.opening_time, r.latest_start_time, r.closing_time, r.first_reservation_time)
    if any(parse_reservation_time(t) is None for t in times):
        errors.append("reservationTimeFormat")
    opening, latest, closing, first = (parse_reservation_time(t) for t in times)
    if opening is None or closing is None or opening >= closing:
        errors.append("openingClosing")
    if latest is None or closing is None or latest > closing:
        errors.append("latestStartClosing")
    if latest is not None and opening is not None and latest < opening:
        errors.append("latestStartOpening")
    # El horario recurrente debe admitir al menos una franja en un día ordinario.
    # La disponibilidad fechada se calcula aparte con intervalos absolutos.
    if opening is not None and closing is not None and is_integer(r.duration_minutes) and r.duration_minutes > closing - opening:
        errors.append("durationOutsideOpeningHours")
    ordinary_latest = get_ordinary_latest_start(r)
    if first is None or opening is None or ordinary_latest is None or not opening <= first <= ordinary_latest:
        errors.append("firstReservationTime")
    capacity_valid = not (
        any(not is_integer(v) or v <= 0 for v in (a.seats_per_table, a.single_table_capacity))
        or any(not is_integer(v) or v < 0 for v in (a.single_table_head_seats, a.group_head_seats))
    )
    if not capacity_valid or a.single_table_capacity > a.seats_per_table + a.single_table_head_seats:
        errors.append("assignmentCapacity")
    if capacity_valid and all(is_integer(t.normal_chair_count) for t in tables) and is_integer(r.max_guests) and is_integer(r.total_chairs):
        def maximum_zone_capacity(zone):
            zone_tables = [t for t in tables if t.zone == zone]
            if not zone_tables:
                return 0
            normal = sum(min(t.normal_chair_count, a.seats_per_table) for t in zone_tables)
            heads = 0 if zone == "interior" and not r.allow_indoor_head_seats_as_last_resort else get_head_seats_limit(len(zone_tables), a)
            return min(normal + heads, get_physical_table_capacity(len(zone_tables), a))
        if r.max_guests > min(r.total_chairs, max(maximum_zone_capacity("terraza"), maximum_zone_capacity("interior"))):
            errors.append("maxGuestsExceedsPhysicalCapacity")
    return tuple(errors)


def assert_valid_configuration(configuration: RestaurantConfiguration) -> None:
    errors = validate_restaurant_configuration(configuration)
    if errors:
        raise ValueError(f"Configuración del restaurante no válida: {', '.join(errors)}")
