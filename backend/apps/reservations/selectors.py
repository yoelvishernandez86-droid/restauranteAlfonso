"""Lecturas de compromisos físicos y llegadas contadas una vez por reserva."""

from datetime import datetime, timedelta, timezone
from django.db.models import Q
from django.utils import timezone as django_timezone

from .domain.availability import get_arrival_slot_bounds
from .domain.compatibility import ConfirmedConditions
from .domain.dates import get_local_date_key, get_local_minute_of_day, local_datetime_to_instant
from .domain.types import ExistingArrival, ExistingReservation, TableAssignment, TablePreference
from .models import Reservation, ResourceBlock


ARRIVAL_STATUSES = (Reservation.Status.CONFIRMED, Reservation.Status.ARRIVED, Reservation.Status.COMPLETED)


def effective_resource_end(block, reference):
    if block.occupancy_id and block.occupancy.ended_at is None and block.ends_at <= reference:
        configuration = block.restaurant.active_configuration
        closing = local_datetime_to_instant(get_local_date_key(reference, configuration.time_zone),
                                           configuration.closing_time, configuration.time_zone)
        # La presencia sigue activa; su proyección incierta alcanza solo el
        # servicio actual y se vuelve a evaluar con la siguiente lectura.
        return max(reference + timedelta(microseconds=1), closing or reference)
    return block.ends_at


def _resource_input(block, reference):
    return ExistingReservation(
        block.starts_at, effective_resource_end(block, reference), block.chair_count,
        tuple(row.table.engine_id for row in block.allocations.all()),
    )


def resource_blocks(restaurant_id, starts_at, ends_at, reference, *, exclude_id=None, exclude_occupancy_id=None):
    blocks = ResourceBlock.objects.filter(
        restaurant_id=restaurant_id, blocks_availability=True,
        starts_at__lt=ends_at,
    ).filter(Q(ends_at__gt=starts_at) | Q(occupancy__isnull=False, occupancy__ended_at__isnull=True,
                                       ends_at__lte=reference)).select_related("occupancy", "restaurant__active_configuration").prefetch_related("allocations__table")
    if exclude_id is not None:
        blocks = blocks.exclude(Q(reservation_id=exclude_id) | Q(occupancy__reservation_id=exclude_id))
    if exclude_occupancy_id is not None:
        blocks = blocks.exclude(occupancy_id=exclude_occupancy_id)
    return tuple(block for block in blocks if effective_resource_end(block, reference) > starts_at)


def reservation_inputs(restaurant_id, starts_at, ends_at, *, exclude_id=None, reference=None):
    reference = reference or django_timezone.now()
    blocks = resource_blocks(restaurant_id, starts_at, ends_at, reference, exclude_id=exclude_id)
    # Un margen absoluto de 48h incluye el día civil completo de cualquier zona
    # IANA, sin depender de la zona o versión de tzdata del servidor PostgreSQL.
    try:
        lower = starts_at - timedelta(days=2)
    except OverflowError:
        lower = datetime.min.replace(tzinfo=timezone.utc)
    try:
        upper = starts_at + timedelta(days=2)
    except OverflowError:
        upper = datetime.max.replace(tzinfo=timezone.utc)
    arrivals = Reservation.objects.filter(
        restaurant_id=restaurant_id, status__in=ARRIVAL_STATUSES,
        starts_at__gte=lower, starts_at__lte=upper,
    ).exclude(pk=exclude_id).values_list("starts_at", flat=True)
    return tuple(_resource_input(b, reference) for b in blocks), tuple(ExistingArrival(a) for a in arrivals)


def saved_assignment(reservation):
    return TableAssignment(
        zone=reservation.assigned_zone,
        table_ids=tuple(row.table.engine_id for row in reservation.resource_block.allocations.all()),
        guest_count=reservation.guest_count,
        required_tables=reservation.resource_block.allocations.count(),
        head_seats_used=reservation.head_seats_used,
        is_exceptional=reservation.is_exceptional,
        assignment_mode=reservation.assignment_mode,
    )


def compatibility_inputs(restaurant_id, configuration, reference):
    reservations = Reservation.objects.filter(
        restaurant_id=restaurant_id, status__in=[Reservation.Status.CONFIRMED, Reservation.Status.ARRIVED],
        ends_at__gt=reference,
    ).exclude(occupancy__isnull=False).select_related("resource_block").prefetch_related("resource_block__allocations__table")
    conditions = tuple(ConfirmedConditions(
        str(r.pk), r.starts_at, r.ends_at, r.local_date.isoformat(), r.local_time,
        saved_assignment(r), TablePreference(r.preference_kind, r.preference_table_id),
    ) for r in reservations)
    blocks = resource_blocks(restaurant_id, reference, datetime.max.replace(tzinfo=timezone.utc), reference)
    resources = tuple(ExistingReservation(
        max(reference, b.starts_at), effective_resource_end(b, reference), b.chair_count,
        tuple(row.table.engine_id for row in b.allocations.all()),
    ) for b in blocks)
    r = configuration.reservation
    today = get_local_date_key(reference, r.time_zone)
    minute = get_local_minute_of_day(reference, r.time_zone)
    arrivals = []
    # El histórico terminado no puede pertenecer a una franja actual/futura.
    # Margen absoluto conservador para días largos y cambios de offset IANA;
    # la comprobación civil exacta se mantiene después, en la zona candidata.
    try:
        earliest = reference - timedelta(days=3)
    except OverflowError:
        earliest = datetime.min.replace(tzinfo=timezone.utc)
    for start in Reservation.objects.filter(
        restaurant_id=restaurant_id, status__in=ARRIVAL_STATUSES,
        starts_at__gte=earliest,
    ).values_list("starts_at", flat=True):
        day = get_local_date_key(start, r.time_zone)
        arrival_minute = get_local_minute_of_day(start, r.time_zone)
        if day > today or (day == today and get_arrival_slot_bounds(arrival_minute, r)[1] > minute):
            arrivals.append(ExistingArrival(start))
    return conditions, resources, tuple(arrivals)
