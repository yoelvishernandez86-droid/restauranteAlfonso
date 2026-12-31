"""Ocupación física: mismo bloqueo, recursos, capacidad e idempotencia que reservas."""

from datetime import datetime, timedelta

from django.http import Http404
from django.utils import timezone

from apps.tables.selectors import configuration_to_domain
from core.exceptions import ServiceError
from core.persistence import restaurant_transaction
from . import services
from .domain.assignment import _validate_assignment, get_table_assignment_result
from .domain.availability import get_resource_usage
from .domain.configuration import get_head_seats_limit
from .domain.dates import to_epoch_microseconds
from .domain.types import TablePreference
from .intervals import representable_utc_interval
from .models import IdempotencyRecord, Occupancy, OccupancyEvent, Reservation, ResourceBlock, TableAllocation
from .selectors import _resource_input, resource_blocks


def snapshot(occupancy, reference):
    return {"id": str(occupancy.pk), "revision": occupancy.revision, "configuration_id": occupancy.configuration_id,
            "reservation_id": str(occupancy.reservation_id) if occupancy.reservation_id else None,
            "guest_count": occupancy.guest_count, "zone": occupancy.zone,
            "table_ids": list(occupancy.resource_block.allocations.order_by("position").values_list("table__engine_id", flat=True)),
            "started_at": occupancy.started_at.isoformat(), "estimated_end_at": occupancy.estimated_end_at.isoformat(),
            "ended_at": occupancy.ended_at.isoformat() if occupancy.ended_at else None,
            "overdue": occupancy.ended_at is None and occupancy.estimated_end_at <= reference,
            "created_by_id": occupancy.created_by_id, "updated_at": occupancy.updated_at.isoformat()}


def _event(occupancy, actor, reference, event_type, before, conflicts=()):
    after = snapshot(occupancy, reference)
    seconds = max(0, int((reference - datetime.fromisoformat(before["estimated_end_at"])).total_seconds())) if before else 0
    OccupancyEvent.objects.create(occupancy=occupancy, actor=actor, occurred_at=reference, revision=occupancy.revision,
        event_type=event_type, before=before, after=after, conflicts=list(conflicts), overrun_seconds=seconds)
    return after


def _persist(occupancy, table_ids):
    end = occupancy.estimated_end_at if occupancy.ended_at is None else max(occupancy.started_at + timedelta(microseconds=1), occupancy.ended_at)
    block, created = ResourceBlock.objects.get_or_create(occupancy=occupancy, defaults={
        "restaurant_id": occupancy.restaurant_id, "starts_at": occupancy.started_at, "ends_at": end,
        "chair_count": occupancy.guest_count, "blocks_availability": occupancy.ended_at is None})
    if not created:
        block.allocations.all().delete()
        block.ends_at, block.chair_count, block.blocks_availability = end, occupancy.guest_count, occupancy.ended_at is None
        block.save()
    identities = dict(occupancy.restaurant.tables.filter(engine_id__in=table_ids).values_list("engine_id", "pk"))
    TableAllocation.objects.bulk_create([TableAllocation(block=block, table_id=identities[identity], position=index,
        starts_at=block.starts_at, ends_at=block.ends_at, blocks_availability=block.blocks_availability, is_physical=True)
        for index, identity in enumerate(table_ids)])
    occupancy.resource_block = block


def _configuration(restaurant, expected=None):
    if restaurant.active_configuration_id is None:
        raise ServiceError("RESTAURANT_NOT_INITIALIZED")
    if expected is not None and restaurant.active_configuration_id != expected:
        raise ServiceError("CONFIGURATION_CHANGED")
    return restaurant.active_configuration, configuration_to_domain(restaurant.active_configuration)


def _group(configuration, table_ids, guests, free_ids, chairs):
    if (type(guests) is not int or not 1 <= guests <= configuration.reservation.max_guests):
        raise ServiceError("INVALID_GUEST_COUNT")
    if (not isinstance(table_ids, (list, tuple)) or not table_ids or any(type(i) is not int or i < 1 for i in table_ids)
            or len(set(table_ids)) != len(table_ids)):
        raise ServiceError("INVALID_SELECTION")
    by_id = {t.id: t for t in configuration.tables}
    if any(i not in by_id for i in table_ids):
        raise ServiceError("INVALID_SELECTION")
    preference, zone = TablePreference("specific", table_ids[0]), by_id[table_ids[0]].zone
    assignment = _validate_assignment(configuration.tables, set(free_ids), guests, table_ids, zone, preference,
                                      False, chairs, configuration.reservation.total_chairs, configuration.assignment)
    if assignment is None and configuration.reservation.allow_indoor_head_seats_as_last_resort:
        allowed = get_table_assignment_result(free_table_ids=list(free_ids), guest_count=guests, preference=preference,
                                             configuration=configuration, occupied_chairs=chairs).assignment
        if allowed and allowed.is_exceptional:
            assignment = _validate_assignment(configuration.tables, set(free_ids), guests, table_ids, zone, preference,
                                              True, chairs, configuration.reservation.total_chairs, configuration.assignment)
    if assignment is None:
        raise ServiceError("INSUFFICIENT_CHAIRS" if chairs + guests > configuration.reservation.total_chairs else "NO_VALID_COMBINATION")
    return assignment


def configuration_conflicts(restaurant, configuration):
    conflicts = []
    by_id = {t.id: t for t in configuration.tables}
    rules, limits = configuration.assignment, configuration.reservation
    for occupancy in restaurant.occupancies.filter(ended_at__isnull=True).prefetch_related("resource_block__allocations__table"):
        ids = tuple(a.table.engine_id for a in occupancy.resource_block.allocations.all())
        assignment = _validate_assignment(configuration.tables, set(by_id), occupancy.guest_count, ids,
            occupancy.zone, TablePreference("specific", ids[0]), occupancy.is_exceptional, 0, limits.total_chairs, rules)
        normal = sum(min(by_id[i].normal_chair_count, rules.seats_per_table) for i in ids if i in by_id)
        if (assignment is None or occupancy.guest_count > limits.max_guests
            or occupancy.head_seats_used > get_head_seats_limit(len(ids), rules)
            or occupancy.guest_count - occupancy.head_seats_used > normal
            or (occupancy.is_exceptional and not limits.allow_indoor_head_seats_as_last_resort)):
            conflicts.append({"rule": "OCCUPANCY_INCOMPATIBLE", "occupancy_id": str(occupancy.pk)})
    return tuple(conflicts)


def _assignment(restaurant, configuration, table_ids, guests, reference, end, *, occupancy_id=None, reservation_id=None, acknowledge=False):
    representable_utc_interval((to_epoch_microseconds(reference), to_epoch_microseconds(end)))
    blocks = list(resource_blocks(restaurant.pk, reference, end, reference, exclude_id=reservation_id, exclude_occupancy_id=occupancy_id))
    physical = [b for b in blocks if b.occupancy_id]
    busy = {a.table.engine_id for b in physical for a in b.allocations.all()}
    if set(table_ids) & busy:
        raise ServiceError("OCCUPANCY_TABLE_OCCUPIED")
    chairs, _ = get_resource_usage(reference, end, tuple(_resource_input(b, reference) for b in physical))
    assignment = _group(configuration, table_ids, guests, {t.id for t in configuration.tables} - busy,
                        0 if acknowledge else chairs)
    conflicts = []
    for block in blocks:
        if block.reservation_id and set(table_ids) & {a.table.engine_id for a in block.allocations.all()}:
            conflicts.append({"rule": "RESERVATION_AT_RISK", "reservation_id": str(block.reservation_id)})
    peak, _ = get_resource_usage(reference, end, tuple(_resource_input(b, reference) for b in blocks))
    if peak + guests > configuration.reservation.total_chairs:
        conflicts.append({"rule": "INSUFFICIENT_CHAIRS"})
    if conflicts and not acknowledge:
        raise ServiceError("OCCUPANCY_CONFLICT", conflicts=conflicts)
    return assignment, conflicts


def _new(restaurant, actor, reference, configuration, version, table_ids, guests, end, reservation=None, acknowledge=False):
    if end <= reference:
        raise ServiceError("OCCUPANCY_ESTIMATE_REQUIRED")
    assignment, conflicts = _assignment(restaurant, configuration, table_ids, guests, reference, end,
                                       reservation_id=reservation.pk if reservation else None, acknowledge=acknowledge)
    if reservation:
        planned = reservation.resource_block
        planned.blocks_availability = False
        planned.save(update_fields=["blocks_availability"])
        planned.allocations.update(blocks_availability=False)
    occupancy = Occupancy.objects.create(restaurant=restaurant, configuration=version, reservation=reservation,
        guest_count=guests, zone=assignment.zone, head_seats_used=assignment.head_seats_used, is_exceptional=assignment.is_exceptional,
        started_at=reference, estimated_end_at=end, created_by=actor, created_at=reference, updated_at=reference)
    _persist(occupancy, table_ids)
    _event(occupancy, actor, reference, "arrived" if reservation else "occupied", {}, conflicts)
    return occupancy


def _estimated_end(reference, configuration, reservation=None, duration_minutes=None):
    if duration_minutes is None:
        return reservation.ends_at if reservation else reference + timedelta(minutes=configuration.reservation.duration_minutes)
    if type(duration_minutes) is not int or not 1 <= duration_minutes <= 1440:
        raise ServiceError("INVALID_INPUT")
    return reference + timedelta(minutes=duration_minutes)


def start_for_reservation(restaurant, reservation, actor, reference, *, duration_minutes=None):
    """También las llegadas de los endpoints anteriores crean ocupación física."""
    version, configuration = _configuration(restaurant)
    ids = list(reservation.resource_block.allocations.order_by("position").values_list("table__engine_id", flat=True))
    return _new(restaurant, actor, reference, configuration, version, ids, reservation.guest_count,
                _estimated_end(reference, configuration, reservation, duration_minutes), reservation)


def _booking_transition(booking, actor, reference, target, before=None):
    before = before or services.reservation_snapshot(booking)
    booking.status, booking.updated_at = target, reference
    booking.revision += 1
    booking.save(update_fields=["status", "updated_at", "revision"])
    services.record_reservation_event(booking, actor=actor, reference=reference, event_type=target, before=before)


def _release(occupancy, actor, reference):
    before = snapshot(occupancy, reference)
    occupancy.ended_at, occupancy.updated_at = reference, reference
    occupancy.revision += 1
    occupancy.save(update_fields=["ended_at", "updated_at", "revision"])
    _persist(occupancy, before["table_ids"])
    return _event(occupancy, actor, reference, "released", before)


def release_for_reservation(reservation, actor, reference):
    occupancy = Occupancy.objects.filter(reservation=reservation, ended_at__isnull=True).first()
    if occupancy:
        _release(occupancy, actor, reference)


def command(restaurant_id, *, context, key, action="create", occupancy_id=None, **values):
    payload = {"operation": f"occupancy_{action}", "id": str(occupancy_id) if occupancy_id else None,
               **{k: v.isoformat() if isinstance(v, datetime) else str(v) if k == "reservation_id" else v for k, v in values.items()}}
    with restaurant_transaction(restaurant_id) as restaurant:
        actor, scope, fingerprint, replay = services._operation(restaurant, context, key, payload, staff=True)
        if replay:
            return replay.snapshot
        reference = timezone.now()
        version, configuration = _configuration(restaurant, values.get("expected_configuration_id"))
        if action == "create":
            reservation = None
            if values.get("reservation_id"):
                try:
                    reservation = restaurant.reservations.select_related("resource_block").get(pk=values["reservation_id"])
                except Reservation.DoesNotExist as error:
                    raise Http404 from error
                if reservation.revision != values.get("expected_reservation_revision"):
                    raise ServiceError("RESERVATION_CHANGED")
                if reservation.status != Reservation.Status.CONFIRMED or Occupancy.objects.filter(reservation=reservation).exists():
                    raise ServiceError("INVALID_TRANSITION")
            guests = values.get("guest_count", reservation.guest_count if reservation else None)
            ids = values.get("table_ids")
            if ids is None and reservation:
                ids = list(reservation.resource_block.allocations.order_by("position").values_list("table__engine_id", flat=True))
            end = _estimated_end(reference, configuration, reservation, values.get("duration_minutes"))
            booking_before = services.reservation_snapshot(reservation) if reservation else None
            occupancy = _new(restaurant, actor, reference, configuration, version, ids or [], guests,
                             end, reservation)
            if reservation:
                _booking_transition(reservation, actor, reference, Reservation.Status.ARRIVED, booking_before)
            result = snapshot(occupancy, reference)
        else:
            try:
                occupancy = restaurant.occupancies.select_related("resource_block", "reservation").get(pk=occupancy_id)
            except Occupancy.DoesNotExist as error:
                raise Http404 from error
            if occupancy.revision != values.get("expected_revision"):
                raise ServiceError("OCCUPANCY_CHANGED")
            if occupancy.ended_at is not None:
                raise ServiceError("INVALID_TRANSITION")
            if action == "release":
                result = _release(occupancy, actor, reference)
                if occupancy.reservation_id:
                    _booking_transition(occupancy.reservation, actor, reference, Reservation.Status.COMPLETED)
            elif action == "edit":
                before = snapshot(occupancy, reference)
                end = values.get("estimated_end_at", occupancy.estimated_end_at)
                if "extend_minutes" in values:
                    end = max(reference, end) + timedelta(minutes=values["extend_minutes"])
                if end <= reference:
                    raise ServiceError("OCCUPANCY_ESTIMATE_REQUIRED")
                ids, guests = values.get("table_ids", before["table_ids"]), values.get("guest_count", occupancy.guest_count)
                acknowledge = (values.get("confirm_conflicts") is True
                               and set(ids).issubset(before["table_ids"]) and guests <= occupancy.guest_count)
                assignment, conflicts = _assignment(restaurant, configuration, ids, guests, reference, end,
                    occupancy_id=occupancy.pk, acknowledge=acknowledge)
                occupancy.guest_count, occupancy.configuration = guests, version
                occupancy.zone, occupancy.head_seats_used, occupancy.is_exceptional = assignment.zone, assignment.head_seats_used, assignment.is_exceptional
                occupancy.estimated_end_at, occupancy.updated_at = end, reference
                occupancy.revision += 1
                occupancy.save()
                _persist(occupancy, ids)
                result = _event(occupancy, actor, reference, "updated", before, conflicts)
            else:
                raise ServiceError("INVALID_INPUT")
        restaurant.availability_revision += 1
        restaurant.save(update_fields=["availability_revision"])
        IdempotencyRecord.objects.create(restaurant=restaurant, scope=scope, key=key, request_fingerprint=fingerprint,
                                        occupancy=occupancy, result=result, created_at=reference)
        return result
