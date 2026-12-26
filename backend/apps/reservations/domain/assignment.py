"""Deterministic physical allocation of one group within one restaurant zone.

This is the functional port of ``tableAssignmentEngine.ts``. Free tables and the
peak number of occupied chairs are supplied by the temporal domain. Coordinates
are descriptive only; the ordering of IDs is part of an allocation's contract.
"""

from functools import cmp_to_key
from itertools import combinations
from math import ceil, isfinite

from .configuration import (
    AssignmentConfiguration,
    RestaurantConfiguration,
    get_head_seats_limit,
    get_physical_table_capacity,
)
from .types import TableAssignment, TableAssignmentResult, TablePreference


def _is_integer(value: object) -> bool:
    # Match Number.isInteger, including integral floats but excluding booleans.
    return isinstance(value, (int, float)) and not isinstance(value, bool) and (
        isinstance(value, int) or (isfinite(value) and value.is_integer())
    )


def get_terrace_required_tables(
    guest_count: int, assignment_config: AssignmentConfiguration, max_guests: int,
) -> int:
    """Theoretical terrace minimum, before checking individual chair counts."""
    if not _is_integer(guest_count) or not 1 <= guest_count <= max_guests:
        raise ValueError("El número de comensales está fuera del rango permitido.")
    if guest_count <= assignment_config.single_table_capacity:
        return 1
    return max(2, ceil((guest_count - assignment_config.group_head_seats) /
                       assignment_config.seats_per_table))


def get_interior_required_tables(
    guest_count: int, assignment_config: AssignmentConfiguration, max_guests: int,
) -> int:
    """Theoretical conventional interior minimum, without any head seats."""
    if not _is_integer(guest_count) or not 1 <= guest_count <= max_guests:
        raise ValueError("El número de comensales está fuera del rango permitido.")
    return ceil(guest_count / assignment_config.seats_per_table)


def _index(values, value):
    try:
        return values.index(value)
    except ValueError:
        return -1


def _compare_table_ids(first, second):
    for left, right in zip(first, second):
        if left != right:
            return left - right
    return len(first) - len(second)


def _preferred_terrace_sequence(origin, required_tables, assignment_config):
    if origin == 2:
        sequences = assignment_config.terrace_origin_two_sequences
    elif origin is None or origin == 1:
        sequences = assignment_config.terrace_preferred_sequences
    else:
        return assignment_config.terrace_eight_person_preferences.get(origin)
    return sequences[required_tables - 1] if required_tables <= len(sequences) else None


def _candidate_rank(candidate, origin, required_tables, guest_count, config):
    if guest_count == 3:
        index = _index(config.terrace_three_person_priority, candidate[0])
        return index if index >= 0 else 100
    if guest_count <= 2:
        index = _index(config.terrace_small_table_priority, candidate[0])
        return index if index >= 0 else 100
    preferred = _preferred_terrace_sequence(origin, required_tables, config)
    if preferred is not None and tuple(preferred) == tuple(candidate):
        return 0
    if required_tables == 3:
        origin_pair = (2, 1) if origin == 2 else (1, 2)
        for index, table_id in enumerate(config.terrace_three_table_alternatives):
            if (*origin_pair, table_id) == tuple(candidate):
                return index + 1
    return 100


def _terrace_candidates(free_tables, guest_count, origin, config, max_guests):
    required_tables = get_terrace_required_tables(guest_count, config, max_guests)
    free_ids = {table.id for table in free_tables}
    by_id = {table.id: table for table in free_tables}
    candidates = {}  # Ordered, and intentionally keyed by sequence, not by set.

    def has_capacity(candidate):
        normal_seats = sum(min(by_id[table_id].normal_chair_count,
                               config.seats_per_table) if table_id in by_id else 0
                           for table_id in candidate)
        heads = get_head_seats_limit(len(candidate), config)
        return (guest_count <= get_physical_table_capacity(len(candidate), config)
                and guest_count <= normal_seats + heads
                and max(0, guest_count - normal_seats) <= heads)

    def add(candidate):
        candidate = tuple(candidate)
        if (len(candidate) != required_tables or len(candidate) != len(set(candidate))
                or not has_capacity(candidate)):
            return
        if not all(table_id in free_ids for table_id in candidate):
            return
        if origin is not None and origin not in candidate:
            return
        candidates.setdefault(candidate, candidate)

    if guest_count <= config.single_table_capacity:
        if origin is not None:
            add((origin,))
        else:
            priorities = (config.terrace_three_person_priority if guest_count == 3
                          else config.terrace_small_table_priority)
            for table_id in priorities:
                if table_id in free_ids:
                    add((table_id,))
    else:
        preferred = _preferred_terrace_sequence(origin, required_tables, config)
        if preferred is not None:
            add(preferred)
        if required_tables == 3 and origin in (1, 2):
            origin_pair = (2, 1) if origin == 2 else (1, 2)
            for alternative in config.terrace_three_table_alternatives:
                add((*origin_pair, alternative))
        for candidate in combinations([table.id for table in free_tables], required_tables):
            add(candidate)

    def compare(first, second):
        difference = (_candidate_rank(first, origin, required_tables, guest_count, config)
                      - _candidate_rank(second, origin, required_tables, guest_count, config))
        if difference:
            return difference
        if guest_count <= 3:
            priority = (config.terrace_three_person_priority if guest_count == 3
                        else config.terrace_small_table_priority)
            difference = _index(priority, first[0]) - _index(priority, second[0])
            if difference:
                return difference
        preferred = _preferred_terrace_sequence(origin, required_tables, config)
        if preferred is not None:
            # The original comparison uses every() against the sequence, preserving
            # its prefix semantics even for a differently sized configured sequence.
            def exact(candidate):
                return all(index < len(preferred) and value == preferred[index]
                           for index, value in enumerate(candidate))
            first_exact, second_exact = exact(first), exact(second)
            if first_exact != second_exact:
                return -1 if first_exact else 1
        def pair_count(candidate):
            return sum(first_id in candidate and second_id in candidate
                       for first_id, second_id in config.terrace_pair_tables)
        difference = pair_count(second) - pair_count(first)
        if difference:
            return difference
        if origin is not None:
            difference = _index(first, origin) - _index(second, origin)
            if difference:
                return difference
        difference = (max(first) - min(first)) - (max(second) - min(second))
        return difference or _compare_table_ids(first, second)

    ranked = sorted(candidates.values(), key=cmp_to_key(compare))
    if ranked:
        return ranked
    # The expanded branch deliberately has fewer tie breakers than the minimum
    # branch: candidateRank followed directly by numeric ID comparison.
    for table_count in range(required_tables + 1, len(free_tables) + 1):
        expanded = [candidate for candidate in
                    combinations([table.id for table in free_tables], table_count)
                    if (origin is None or origin in candidate) and has_capacity(candidate)]
        if expanded:
            def compare_expanded(first, second):
                difference = (_candidate_rank(first, origin, table_count, guest_count, config)
                              - _candidate_rank(second, origin, table_count, guest_count, config))
                return difference or _compare_table_ids(first, second)
            return sorted(expanded, key=cmp_to_key(compare_expanded))
    return ranked


def _interior_candidates(free_tables, table_count, origin, config):
    reverse = origin is not None and origin in config.interior_reverse_order_origins
    order = tuple(reversed(config.interior_table_order)) if reverse else config.interior_table_order
    available = {table.id for table in free_tables}
    free_ids = [table_id for table_id in order if table_id in available]
    order_index = {table_id: index for index, table_id in enumerate(order)}
    candidates = [candidate for candidate in combinations(free_ids, table_count)
                  if origin is None or origin in candidate]

    def compare(first, second):
        # Combinations already retain configured order; still mirror the explicit
        # sorted copy used by TypeScript to make this tie breaker unambiguous.
        first_sorted = sorted(first, key=order_index.get)
        second_sorted = sorted(second, key=order_index.get)
        def consecutive(candidate):
            return all(order_index[current] == order_index[previous] + 1
                       for previous, current in zip(candidate, candidate[1:]))
        first_consecutive = consecutive(first_sorted)
        second_consecutive = consecutive(second_sorted)
        if first_consecutive != second_consecutive:
            return -1 if first_consecutive else 1
        if origin is not None:
            difference = _index(first, origin) - _index(second, origin)
            if difference:
                return difference
        return _compare_table_ids(first_sorted, second_sorted)
    return sorted(candidates, key=cmp_to_key(compare))


def _validate_assignment(tables, free_ids, guest_count, table_ids, zone, preference,
                         exceptional, occupied_chairs, total_chairs, config):
    if not table_ids or len(table_ids) != len(set(table_ids)):
        return None
    if not all(table_id in free_ids for table_id in table_ids):
        return None
    by_id = {table.id: table for table in tables}
    assigned_tables = [by_id.get(table_id) for table_id in table_ids]
    if any(table is None or table.zone != zone for table in assigned_tables):
        return None
    if preference.kind == "specific":
        if preference.table_id not in table_ids:
            return None
        selected = by_id.get(preference.table_id)
        if selected is None or selected.zone != zone:
            return None
    normal_seats = sum(min(table.normal_chair_count, config.seats_per_table)
                       for table in assigned_tables)
    if zone == "interior" and not exceptional and guest_count > normal_seats:
        return None
    heads_used = 0 if zone == "interior" and not exceptional else max(0, guest_count - normal_seats)
    heads_limit = get_head_seats_limit(len(table_ids), config)
    if heads_used > heads_limit:
        return None
    if guest_count > get_physical_table_capacity(len(table_ids), config):
        return None
    if guest_count > normal_seats + heads_limit:
        return None
    if occupied_chairs + guest_count > total_chairs:
        return None
    if exceptional and zone != "interior":
        return None
    return TableAssignment(
        zone=zone, table_ids=tuple(table_ids), guest_count=guest_count,
        required_tables=len(table_ids), head_seats_used=heads_used,
        is_exceptional=exceptional, assignment_mode=preference.kind,
    )


def _failure(reason):
    return TableAssignmentResult(assignment=None, reason=reason)


def get_table_assignment_result(
    *, free_table_ids: tuple[int, ...] | list[int], guest_count: int,
    preference: TablePreference, configuration: RestaurantConfiguration,
    occupied_chairs: int = 0,
) -> TableAssignmentResult:
    """Allocate without modifying inputs or reserving any resources.

    ``configuration`` is explicit. This physical entry point preserves the
    original defensive validation and its rejection precedence; the availability
    entry point adds the temporal and operational checks before invoking it.
    """
    tables = configuration.tables
    config = configuration.assignment
    reservation = configuration.reservation
    if (not isinstance(tables, (list, tuple))
            or not isinstance(free_table_ids, (list, tuple))
            or getattr(preference, "kind", None) not in ("automatic", "specific")):
        return _failure("REQUESTED_TABLE_UNAVAILABLE")
    if preference.kind == "specific" and (
            not _is_integer(preference.table_id) or preference.table_id < 1):
        return _failure("REQUESTED_TABLE_UNAVAILABLE")
    if any(not _is_integer(table_id) or table_id < 1 for table_id in free_table_ids):
        return _failure("NO_AVAILABLE_TABLES")
    if len(set(free_table_ids)) != len(free_table_ids):
        return _failure("NO_AVAILABLE_TABLES")
    if not _is_integer(occupied_chairs) or not 0 <= occupied_chairs <= reservation.total_chairs:
        return _failure("INSUFFICIENT_CHAIRS")
    if not _is_integer(guest_count) or not 1 <= guest_count <= reservation.max_guests:
        return _failure("INVALID_GUEST_COUNT")
    if occupied_chairs + guest_count > reservation.total_chairs:
        return _failure("INSUFFICIENT_CHAIRS")
    guest_count = int(guest_count)
    free = set(free_table_ids)
    by_id = {table.id: table for table in tables}
    if any(table_id not in by_id for table_id in free):
        return _failure("NO_AVAILABLE_TABLES")
    origin = preference.table_id if preference.kind == "specific" else None
    if not free:
        return _failure("REQUESTED_TABLE_UNAVAILABLE" if preference.kind == "specific"
                        else "NO_AVAILABLE_TABLES")
    selected = by_id.get(origin)
    if origin is not None and (selected is None or origin not in free):
        return _failure("REQUESTED_TABLE_UNAVAILABLE")
    free_terrace = [table for table in tables if table.zone == "terraza" and table.id in free]
    free_interior = [table for table in tables if table.zone == "interior" and table.id in free]

    def validate(candidate, zone, exceptional=False):
        return _validate_assignment(tables, free, guest_count, candidate, zone, preference,
                                    exceptional, occupied_chairs, reservation.total_chairs, config)

    def success(assignment):
        return TableAssignmentResult(assignment=assignment, reason=None)

    if preference.kind == "specific" and selected.zone == "terraza":
        candidates = _terrace_candidates(free_terrace, guest_count, origin, config, reservation.max_guests)
        if candidates:
            assignment = validate(candidates[0], "terraza")
            if assignment:
                return success(assignment)
        return _failure("REQUESTED_TABLE_UNAVAILABLE")
    if preference.kind == "automatic":
        candidates = _terrace_candidates(free_terrace, guest_count, None, config, reservation.max_guests)
        if candidates:
            assignment = validate(candidates[0], "terraza")
            if assignment:
                return success(assignment)

    interior_origin = origin if preference.kind == "specific" and selected.zone == "interior" else None
    conventional_required = get_interior_required_tables(guest_count, config, reservation.max_guests)
    for table_count in range(conventional_required, len(free_interior) + 1):
        for candidate in _interior_candidates(free_interior, table_count, interior_origin, config):
            assignment = validate(candidate, "interior")
            if assignment:
                return success(assignment)
    if interior_origin is not None:
        if _terrace_candidates(free_terrace, guest_count, None, config, reservation.max_guests):
            return _failure("INDOOR_EXCEPTION_NOT_ALLOWED")
    if reservation.allow_indoor_head_seats_as_last_resort:
        for table_count in range(1, len(free_interior) + 1):
            if guest_count > get_physical_table_capacity(table_count, config):
                continue
            for candidate in _interior_candidates(free_interior, table_count, interior_origin, config):
                assignment = validate(candidate, "interior", exceptional=True)
                if assignment and assignment.head_seats_used > 0:
                    return success(assignment)
    return _failure("REQUESTED_TABLE_UNAVAILABLE" if preference.kind == "specific"
                    else "NO_VALID_COMBINATION")
