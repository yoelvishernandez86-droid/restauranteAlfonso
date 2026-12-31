"""Comandos internos: bloqueo, reloj único, motor puro, persistencia e historial."""

from dataclasses import asdict, dataclass
from datetime import date as civil_date
from datetime import timedelta
import hashlib
import json
import uuid

from django.utils import timezone
from django.http import Http404

from apps.tables.selectors import configuration_to_domain
from core.actors import idempotency_scope, require_permission, resolve_actor
from core.exceptions import ServiceError
from core.persistence import restaurant_transaction
from core.validators import normalize_phone

from .domain.availability import get_assignment_result
from .domain.dates import get_reservation_interval, is_integer
from .domain.types import AUTHORIZED_STAFF_POLICY, ONLINE_POLICY, TablePreference
from .models import IdempotencyRecord, NoShowCorrection, Reservation, ReservationEvent, ResourceBlock, TableAllocation
from .selectors import reservation_inputs
from .intervals import confirmed_utc_offsets, representable_utc_interval as _representable_utc_interval


ENGINE_VERSION = "python-2.4"


@dataclass(frozen=True)
class ReservationSelection:
    date: str
    time: str
    guest_count: int
    preference: TablePreference = TablePreference()


@dataclass(frozen=True)
class ReservationContact:
    name: str
    phone: str
    notes: str = ""


@dataclass(frozen=True)
class ReservationResult:
    """El resultado confirmado original, incluso si después cambia la reserva."""
    reservation_id: uuid.UUID
    snapshot: dict


def _validate_contact(contact):
    if not isinstance(contact, ReservationContact) or any(
        not isinstance(v, str) or not v.strip() or len(v) > limit
        for v, limit in ((contact.name, 160), (contact.phone, 80))
    ) or not isinstance(contact.notes, str):
        raise ServiceError("INVALID_CONTACT")


def _validate_selection(selection):
    if not isinstance(selection, ReservationSelection) or not isinstance(selection.preference, TablePreference):
        raise ServiceError("INVALID_SELECTION")
    preference = selection.preference
    if (preference.kind not in ("automatic", "specific")
        or (preference.kind == "automatic" and preference.table_id is not None)
        or (preference.kind == "specific" and (not is_integer(preference.table_id) or preference.table_id < 1))):
        raise ServiceError("INVALID_PREFERENCE")


def _normalized_phone(phone):
    # La API y las escrituras internas comparten exactamente la normalización.
    return normalize_phone(phone)


def _operation(restaurant, context, key, payload, *, staff=False):
    actor = resolve_actor(context)
    if staff:
        require_permission(actor, "reservations.operate_reservation")
    scope = idempotency_scope(context, actor)
    if not isinstance(key, str) or not key.strip() or len(key) > 128:
        raise ServiceError("INVALID_IDEMPOTENCY_KEY")
    content = json.dumps(payload, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False)
    fingerprint = hashlib.sha256(content.encode("utf-8")).hexdigest()
    record = IdempotencyRecord.objects.filter(restaurant=restaurant, scope=scope, key=key).first()
    if record is not None:
        if record.request_fingerprint != fingerprint:
            raise ServiceError("IDEMPOTENCY_KEY_REUSED")
        return actor, scope, fingerprint, ReservationResult(record.reservation_id, record.result)
    return actor, scope, fingerprint, None


def reservation_snapshot(reservation):
    """Fotografía de condiciones y proyección; solo para uso interno autorizado."""
    block = reservation.resource_block
    return {
        "id": str(reservation.pk), "public_code": reservation.public_code,
        "revision": reservation.revision, "status": reservation.status,
        "configuration_id": reservation.configuration_id, "engine_version": reservation.engine_version,
        "customer_user_id": reservation.customer_user_id, "created_by_id": reservation.created_by_id,
        "origin": reservation.origin, "guest_count": reservation.guest_count,
        "original_name": reservation.original_name, "original_phone": reservation.original_phone,
        "contact_name": reservation.contact_name, "contact_phone": reservation.contact_phone,
        "normalized_phone": reservation.normalized_phone, "notes": reservation.notes,
        "starts_at": reservation.starts_at.isoformat(), "ends_at": reservation.ends_at.isoformat(),
        "duration_minutes": reservation.duration_minutes,
        "local_date": reservation.local_date.isoformat(), "local_time": reservation.local_time,
        "time_zone": reservation.time_zone,
        # Se congelan en eventos/idempotencia: un cambio futuro de configuración
        # o datos IANA no debe reinterpretar los extremos de esta fotografía.
        **confirmed_utc_offsets(reservation.starts_at, reservation.ends_at, reservation.time_zone),
        "preference": {"kind": reservation.preference_kind, "table_id": reservation.preference_table_id},
        "assignment": {
            "table_ids": list(block.allocations.order_by("position").values_list("table__engine_id", flat=True)),
            "tables": [{"id": row.table.engine_id, "number": row.table.number, "zone": reservation.assigned_zone}
                       for row in block.allocations.select_related("table").order_by("position")],
            "zone": reservation.assigned_zone, "head_seats_used": reservation.head_seats_used,
            "is_exceptional": reservation.is_exceptional, "mode": reservation.assignment_mode,
        },
        "resource_block": {
            "starts_at": block.starts_at.isoformat(), "ends_at": block.ends_at.isoformat(),
            "chair_count": block.chair_count, "blocks_availability": block.blocks_availability,
        },
        "created_at": reservation.created_at.isoformat(), "updated_at": reservation.updated_at.isoformat(),
    }


def validate_reservation_projection(reservation):
    """Comprueba la única proyección operativa antes de cerrar cada comando."""
    block = ResourceBlock.objects.get(reservation=reservation)
    rows = list(block.allocations.select_related("table").order_by("position"))
    if (reservation.configuration.restaurant_id != reservation.restaurant_id
        or block.restaurant_id != reservation.restaurant_id
        or block.chair_count != reservation.guest_count or block.starts_at != reservation.starts_at
        or not block.starts_at < block.ends_at <= reservation.ends_at
        or not rows or [a.position for a in rows] != list(range(len(rows)))
        or any(a.table.restaurant_id != reservation.restaurant_id or a.starts_at != block.starts_at
               or a.ends_at != block.ends_at or a.blocks_availability != block.blocks_availability for a in rows)
        or set(a.table_id for a in rows) - set(reservation.configuration.inventory.values_list("table_id", flat=True))
        or (reservation.status == Reservation.Status.CONFIRMED
            and (not block.blocks_availability or block.ends_at != reservation.ends_at))
        or (reservation.status == Reservation.Status.ARRIVED
            and (block.blocks_availability or not reservation.__class__.objects.filter(pk=reservation.pk, occupancy__ended_at__isnull=True,
                                                                                     occupancy__isnull=False).exists()))
        or (reservation.status in (Reservation.Status.CANCELLED, Reservation.Status.NO_SHOW) and block.blocks_availability)):
        raise ServiceError("INCONSISTENT_RESOURCE_PROJECTION")


def record_reservation_event(reservation, *, actor, reference, event_type, before, reason=""):
    validate_reservation_projection(reservation)
    after = reservation_snapshot(reservation)
    ReservationEvent.objects.create(
        reservation=reservation, event_type=event_type, actor=actor, occurred_at=reference,
        previous_status=before.get("status", ""), new_status=reservation.status,
        reason=reason, revision=reservation.revision, before=before, after=after,
    )
    return after


def _finish(restaurant, reservation, *, actor, scope, key, fingerprint, reference, event_type, before, reason=""):
    after = record_reservation_event(reservation, actor=actor, reference=reference, event_type=event_type, before=before, reason=reason)
    restaurant.availability_revision += 1
    restaurant.save(update_fields=["availability_revision"])
    IdempotencyRecord.objects.create(
        restaurant=restaurant, scope=scope, key=key, request_fingerprint=fingerprint,
        reservation=reservation, result=after, created_at=reference,
    )
    return ReservationResult(reservation.pk, after)


def _assign(restaurant, selection, reference, *, policy, expected_configuration_id, exclude_id=None):
    if restaurant.active_configuration_id is None:
        raise ServiceError("RESTAURANT_NOT_INITIALIZED")
    if expected_configuration_id is not None and restaurant.active_configuration_id != expected_configuration_id:
        raise ServiceError("CONFIGURATION_CHANGED")
    version = restaurant.active_configuration
    configuration = configuration_to_domain(version)
    # El motor conserva su precedencia para entradas inválidas. Los recursos se
    # leen una vez conocida una ventana válida, siempre después del bloqueo.
    interval = get_reservation_interval(selection.date, selection.time, configuration.reservation)
    if interval is None:
        resources, arrivals = (), ()
    else:
        interval = _representable_utc_interval(interval)
        resources, arrivals = reservation_inputs(
            restaurant.pk, *interval, exclude_id=exclude_id, reference=reference,
        )
    result = get_assignment_result(
        selection.date, selection.time, selection.guest_count, selection.preference,
        configuration=configuration, reservations=resources, arrivals=arrivals,
        reference=reference, policy=policy,
    )
    if result.reason:
        raise ServiceError(result.reason)
    return version, configuration, result.assignment, interval


def _apply_assignment(reservation, version, configuration, assignment, interval, selection):
    reservation.configuration = version
    reservation.guest_count = selection.guest_count
    reservation.preference_kind = selection.preference.kind
    reservation.preference_table_id = selection.preference.table_id
    reservation.starts_at, reservation.ends_at = interval
    reservation.duration_minutes = configuration.reservation.duration_minutes
    reservation.local_date = civil_date.fromisoformat(selection.date)
    reservation.local_time = selection.time
    reservation.time_zone = configuration.reservation.time_zone
    reservation.engine_version = ENGINE_VERSION
    reservation.assigned_zone = assignment.zone
    reservation.head_seats_used = assignment.head_seats_used
    reservation.is_exceptional = assignment.is_exceptional
    reservation.assignment_mode = assignment.assignment_mode


def _persist_commitment(reservation, assignment):
    block, created = ResourceBlock.objects.get_or_create(
        reservation=reservation,
        defaults={"restaurant_id": reservation.restaurant_id, "starts_at": reservation.starts_at,
                  "ends_at": reservation.ends_at, "chair_count": reservation.guest_count},
    )
    if not created:
        block.allocations.all().delete()
        block.starts_at, block.ends_at = reservation.starts_at, reservation.ends_at
        block.chair_count, block.blocks_availability = reservation.guest_count, True
        block.save()
    identities = dict(reservation.restaurant.tables.filter(engine_id__in=assignment.table_ids).values_list("engine_id", "pk"))
    TableAllocation.objects.bulk_create([
        TableAllocation(block=block, table_id=identities[table_id], position=position,
                        starts_at=block.starts_at, ends_at=block.ends_at, blocks_availability=True)
        for position, table_id in enumerate(assignment.table_ids)
    ])
    # Evita devolver una relación OneToOne cacheada antes de la modificación.
    reservation.resource_block = block


def create_reservation(restaurant_id, selection, contact, *, context, idempotency_key,
                       origin=Reservation.Origin.ONLINE, customer_user=None, expected_configuration_id=None):
    _validate_selection(selection)
    _validate_contact(contact)
    if origin not in Reservation.Origin.values:
        raise ServiceError("INVALID_ORIGIN")
    payload = {"operation": "create", "selection": asdict(selection), "contact": asdict(contact),
               "origin": origin, "customer_user_id": getattr(customer_user, "pk", None),
               "expected_configuration_id": expected_configuration_id}
    with restaurant_transaction(restaurant_id) as restaurant:
        actor, scope, fingerprint, replay = _operation(
            restaurant, context, idempotency_key, payload, staff=origin != Reservation.Origin.ONLINE,
        )
        if replay:
            return replay
        if origin == Reservation.Origin.ONLINE:
            if customer_user is not None and (actor is None or customer_user.pk != actor.pk):
                raise ServiceError("INVALID_CUSTOMER_IDENTITY")
            owner = actor if (actor is not None and actor.identity_kind == "customer" and not actor.is_staff
                              and not actor.is_superuser and not actor.has_perm("reservations.operate_reservation")) else None
            policy = ONLINE_POLICY
        else:
            # La vinculación es explícita en este contrato interno; su verificación
            # corresponde al futuro flujo autorizado, nunca a nombre/teléfono.
            if customer_user is not None and (customer_user.pk is None or not customer_user.is_active):
                raise ServiceError("INVALID_CUSTOMER_IDENTITY")
            owner, policy = customer_user, AUTHORIZED_STAFF_POLICY
        reference = timezone.now()
        version, configuration, assignment, interval = _assign(
            restaurant, selection, reference, policy=policy, expected_configuration_id=expected_configuration_id,
        )
        reservation = Reservation(
            public_code=f"ALF-{uuid.uuid4().hex.upper()}", restaurant=restaurant,
            customer_user=owner, created_by=actor, origin=origin,
            original_name=contact.name, original_phone=contact.phone,
            contact_name=contact.name, contact_phone=contact.phone,
            normalized_phone=_normalized_phone(contact.phone), notes=contact.notes,
            created_at=reference, updated_at=reference,
        )
        _apply_assignment(reservation, version, configuration, assignment, interval, selection)
        reservation.save()
        _persist_commitment(reservation, assignment)
        return _finish(restaurant, reservation, actor=actor, scope=scope, key=idempotency_key,
                       fingerprint=fingerprint, reference=reference, event_type="created", before={})


def _existing(restaurant, reservation_id, expected_revision):
    reservation = restaurant.reservations.select_related("configuration", "resource_block").get(pk=reservation_id)
    if not is_integer(expected_revision) or expected_revision != reservation.revision:
        raise ServiceError("RESERVATION_CHANGED")
    validate_reservation_projection(reservation)
    return reservation


def _edit(restaurant_id, reservation_id, selection, *, expected_revision, context, idempotency_key,
          expected_configuration_id, reactivate, reason, contact=None, customer=False):
    _validate_selection(selection)
    if contact is not None:
        _validate_contact(contact)
    if not isinstance(reason, str) or (reactivate and not reason.strip()):
        raise ServiceError("REASON_REQUIRED")
    payload = {"operation": "reactivate" if reactivate else "reschedule", "id": str(reservation_id),
               "selection": asdict(selection), "expected_revision": expected_revision,
               "expected_configuration_id": expected_configuration_id, "reason": reason}
    if contact is not None:
        payload["contact"] = asdict(contact)
    with restaurant_transaction(restaurant_id) as restaurant:
        if customer:
            _customer_booking(restaurant, context, reservation_id)
        actor, scope, fingerprint, replay = _operation(restaurant, context, idempotency_key, payload, staff=not customer)
        if replay:
            return replay
        reservation = _existing(restaurant, reservation_id, expected_revision)
        allowed = (Reservation.Status.CANCELLED, Reservation.Status.NO_SHOW) if reactivate else (Reservation.Status.CONFIRMED,)
        if reservation.status not in allowed:
            raise ServiceError("INVALID_TRANSITION")
        before = reservation_snapshot(reservation)
        reference = timezone.now()
        if customer and reservation.starts_at - reference < timedelta(hours=1):
            raise ServiceError("CUSTOMER_EDIT_TOO_LATE")
        if reactivate and reservation.status == Reservation.Status.NO_SHOW:
            from apps.accounts.permissions import manager_actor
            manager_actor(context, "reservations.correct_no_show")
        version, configuration, assignment, interval = _assign(
            restaurant, selection, reference, policy=ONLINE_POLICY if customer else AUTHORIZED_STAFF_POLICY,
            expected_configuration_id=expected_configuration_id, exclude_id=reservation.pk,
        )
        if customer and interval[0] - reference < timedelta(hours=1):
            raise ServiceError("CUSTOMER_EDIT_TOO_LATE")
        _apply_assignment(reservation, version, configuration, assignment, interval, selection)
        if contact is not None:
            reservation.contact_name, reservation.contact_phone = contact.name, contact.phone
            reservation.normalized_phone, reservation.notes = _normalized_phone(contact.phone), contact.notes
        reservation.status = Reservation.Status.CONFIRMED
        reservation.revision += 1
        reservation.updated_at = reference
        reservation.save()
        _persist_commitment(reservation, assignment)
        result = _finish(restaurant, reservation, actor=actor, scope=scope, key=idempotency_key,
                       fingerprint=fingerprint, reference=reference,
                       event_type="reactivated" if reactivate else "rescheduled", before=before, reason=reason)
        if reactivate and before["status"] == Reservation.Status.NO_SHOW:
            _record_absence_correction(reservation)
        return result


def reschedule_reservation(restaurant_id, reservation_id, selection, *, expected_revision, context,
                           idempotency_key, expected_configuration_id=None, reason="", contact=None, customer=False):
    return _edit(restaurant_id, reservation_id, selection, expected_revision=expected_revision,
                 context=context, idempotency_key=idempotency_key, expected_configuration_id=expected_configuration_id,
                 reactivate=False, reason=reason, contact=contact, customer=customer)


def reactivate_reservation(restaurant_id, reservation_id, selection, *, expected_revision, context,
                           idempotency_key, expected_configuration_id=None, reason):
    return _edit(restaurant_id, reservation_id, selection, expected_revision=expected_revision,
                 context=context, idempotency_key=idempotency_key, expected_configuration_id=expected_configuration_id,
                 reactivate=True, reason=reason)


def update_reservation_contact(restaurant_id, reservation_id, contact, *, expected_revision, context, idempotency_key, reason=""):
    _validate_contact(contact)
    payload = {"operation": "contact", "id": str(reservation_id), "contact": asdict(contact),
               "expected_revision": expected_revision, "reason": reason}
    with restaurant_transaction(restaurant_id) as restaurant:
        actor, scope, fingerprint, replay = _operation(restaurant, context, idempotency_key, payload, staff=True)
        if replay:
            return replay
        reservation = _existing(restaurant, reservation_id, expected_revision)
        before = reservation_snapshot(reservation)
        reference = timezone.now()
        reservation.contact_name, reservation.contact_phone = contact.name, contact.phone
        reservation.normalized_phone, reservation.notes = _normalized_phone(contact.phone), contact.notes
        reservation.revision += 1
        reservation.updated_at = reference
        reservation.save()
        return _finish(restaurant, reservation, actor=actor, scope=scope, key=idempotency_key,
                       fingerprint=fingerprint, reference=reference, event_type="contact_updated", before=before, reason=reason)


def _transition(restaurant_id, reservation_id, target, *, expected_revision, context, idempotency_key, reason="", customer=False,
                duration_minutes=None):
    transitions = {
        Reservation.Status.ARRIVED: (Reservation.Status.CONFIRMED,),
        Reservation.Status.COMPLETED: (Reservation.Status.ARRIVED,),
        Reservation.Status.CANCELLED: (Reservation.Status.CONFIRMED,),
        Reservation.Status.NO_SHOW: (Reservation.Status.CONFIRMED,),
    }
    payload = {"operation": target, "id": str(reservation_id), "expected_revision": expected_revision, "reason": reason}
    if duration_minutes is not None:
        if target != Reservation.Status.ARRIVED:
            raise ServiceError("INVALID_INPUT")
        payload["duration_minutes"] = duration_minutes
    with restaurant_transaction(restaurant_id) as restaurant:
        if customer:
            if target != Reservation.Status.CANCELLED:
                raise Http404
            _customer_booking(restaurant, context, reservation_id)
        actor, scope, fingerprint, replay = _operation(restaurant, context, idempotency_key, payload, staff=not customer)
        if replay:
            return replay
        reservation = _existing(restaurant, reservation_id, expected_revision)
        if reservation.status not in transitions[target]:
            raise ServiceError("INVALID_TRANSITION")
        before = reservation_snapshot(reservation)
        reference = timezone.now()
        if customer and reference >= reservation.starts_at:
            raise ServiceError("CUSTOMER_CANCEL_TOO_LATE")
        if target == Reservation.Status.NO_SHOW and reference < reservation.starts_at:
            raise ServiceError("RESERVATION_NOT_STARTED")
        block = reservation.resource_block
        if target == Reservation.Status.ARRIVED:
            from .occupancy import start_for_reservation
            start_for_reservation(restaurant, reservation, actor, reference, duration_minutes=duration_minutes)
            block.refresh_from_db()
        elif target == Reservation.Status.COMPLETED:
            from .occupancy import release_for_reservation
            release_for_reservation(reservation, actor, reference)
            block.refresh_from_db()
        if target in (Reservation.Status.CANCELLED, Reservation.Status.NO_SHOW):
            block.blocks_availability = False
        block.save()
        block.allocations.update(ends_at=block.ends_at, blocks_availability=block.blocks_availability)
        reservation.status = target
        reservation.updated_at = reference
        reservation.revision += 1
        reservation.save()
        return _finish(restaurant, reservation, actor=actor, scope=scope, key=idempotency_key,
                       fingerprint=fingerprint, reference=reference, event_type=target, before=before, reason=reason)


def arrive_reservation(restaurant_id, reservation_id, **kwargs):
    return _transition(restaurant_id, reservation_id, Reservation.Status.ARRIVED, **kwargs)


def complete_reservation(restaurant_id, reservation_id, **kwargs):
    return _transition(restaurant_id, reservation_id, Reservation.Status.COMPLETED, **kwargs)


def cancel_reservation(restaurant_id, reservation_id, **kwargs):
    return _transition(restaurant_id, reservation_id, Reservation.Status.CANCELLED, **kwargs)


def mark_no_show(restaurant_id, reservation_id, **kwargs):
    return _transition(restaurant_id, reservation_id, Reservation.Status.NO_SHOW, **kwargs)


def _customer_booking(restaurant, context, reservation_id):
    from apps.accounts.permissions import customer_actor
    actor = customer_actor(context)
    if not restaurant.reservations.filter(pk=reservation_id, customer_user=actor).exists():
        raise Http404
    return actor


def _record_absence_correction(reservation):
    absence = reservation.events.filter(event_type="no_show").order_by("-revision").first()
    if absence is not None and not NoShowCorrection.objects.filter(absence_event=absence).exists():
        NoShowCorrection.objects.create(absence_event=absence, correction_event=reservation.events.get(revision=reservation.revision))


def correct_no_show(restaurant_id, reservation_id, *, expected_revision, context, idempotency_key, reason):
    from apps.accounts.permissions import manager_actor
    if not isinstance(reason, str) or not reason.strip() or len(reason) > 500:
        raise ServiceError("REASON_REQUIRED")
    payload = {"operation": "correct_no_show", "id": str(reservation_id), "expected_revision": expected_revision, "reason": reason}
    with restaurant_transaction(restaurant_id) as restaurant:
        manager_actor(context, "reservations.correct_no_show")
        actor, scope, fingerprint, replay = _operation(restaurant, context, idempotency_key, payload, staff=True)
        if replay:
            return replay
        reservation = _existing(restaurant, reservation_id, expected_revision)
        absence = reservation.events.filter(event_type="no_show").order_by("-revision").first()
        if (reservation.status != Reservation.Status.NO_SHOW or absence is None
                or NoShowCorrection.objects.filter(absence_event=absence).exists()):
            raise ServiceError("INVALID_TRANSITION")
        before, reference = reservation_snapshot(reservation), timezone.now()
        reservation.revision += 1
        reservation.updated_at = reference
        reservation.save(update_fields=["revision", "updated_at"])
        result = _finish(restaurant, reservation, actor=actor, scope=scope, key=idempotency_key, fingerprint=fingerprint,
                         reference=reference, event_type="no_show_corrected", before=before, reason=reason)
        _record_absence_correction(reservation)
        return result
