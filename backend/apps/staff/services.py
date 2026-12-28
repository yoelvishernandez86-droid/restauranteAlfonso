"""Adaptación autorizada al motor y a los comandos transaccionales existentes."""
from django.db import connection
from django.http import Http404
from django.utils import timezone
from django.utils.crypto import salted_hmac

from apps.reservations import public_services, services
from apps.reservations.api.serializers import ConfirmationSerializer
from apps.reservations.intervals import confirmed_utc_offsets
from apps.reservations.domain.dates import get_local_date_key
from apps.reservations.domain.types import AUTHORIZED_STAFF_POLICY
from apps.reservations.models import IdempotencyRecord, Reservation
from apps.tables.selectors import public_restaurant
from core.actors import require_permission
from core.permissions import staff_actor
from core.persistence import public_read_snapshot, restaurant_transaction


def _check_day(actor, day, restaurant):
    today = get_local_date_key(timezone.now(), restaurant.active_configuration.time_zone)
    if str(day) < today:
        require_permission(actor, "reservations.view_reservation_history")


def _booking(restaurant, reservation_id, actor, *, replay=False):
    try:
        booking = restaurant.reservations.get(pk=reservation_id)
    except Reservation.DoesNotExist as error:
        raise Http404 from error
    if not replay:
        _check_day(actor, booking.local_date, restaurant)
    return booking


def agenda(context, *, date=None, known_date=None, known_revision=None):
    actor = staff_actor(context)
    with public_read_snapshot():
        restaurant = public_restaurant(with_configuration=True)
        reference = timezone.now()
        zone = restaurant.active_configuration.time_zone
        today = get_local_date_key(reference, zone)
        day = date or today
        if day < today:
            require_permission(actor, "reservations.view_reservation_history")
        unchanged = known_date == day and known_revision == restaurant.availability_revision
        rows = []
        if not unchanged:
            bookings = restaurant.reservations.filter(local_date=day).select_related(
                "resource_block", "created_by",
            ).prefetch_related("resource_block__allocations__table").order_by("local_time", "created_at", "pk")
            rows = [booking_data(booking) for booking in bookings]
        return {
            "date": day, "today": today, "time_zone": zone, "configuration_id": restaurant.active_configuration_id,
            "availability_revision": restaurant.availability_revision, "calculated_at": reference.isoformat(),
            "unchanged": unchanged, "reservations": rows,
        }


def customer_reference(reservation_id, customer_user_id):
    """Referencia no correlacionable entre reservas, también para snapshots antiguos."""
    if customer_user_id is None:
        return None
    return salted_hmac("staff.reservation.customer", f"{reservation_id}:{customer_user_id}", algorithm="sha256").hexdigest()


def booking_data(booking):
    """Lista de datos necesarios para el servicio; sin originales, teléfonos normalizados ni eventos."""
    return {
        "id": str(booking.pk), "confirmation_code": booking.public_code, "revision": booking.revision,
        "status": booking.status, "guest_count": booking.guest_count,
        "name": booking.contact_name, "phone": booking.contact_phone, "notes": booking.notes,
        "local_date": booking.local_date.isoformat(), "local_time": booking.local_time, "time_zone": booking.time_zone,
        "starts_at": booking.starts_at.isoformat(), "ends_at": booking.ends_at.isoformat(),
        "duration_minutes": booking.duration_minutes, "zone": booking.assigned_zone,
        **confirmed_utc_offsets(booking.starts_at, booking.ends_at, booking.time_zone),
        "tables": [{"id": row.table.engine_id, "number": row.table.number, "zone": booking.assigned_zone}
                   for row in booking.resource_block.allocations.all()],
        "origin": booking.origin, "customer_registered": booking.customer_user_id is not None,
        "customer_reference": customer_reference(booking.pk, booking.customer_user_id),
        "created_by_id": None if booking.origin == Reservation.Origin.ONLINE else booking.created_by_id,
        "created_by": None if booking.created_by_id is None or booking.origin == Reservation.Origin.ONLINE else {
            "id": booking.created_by_id, "name": booking.created_by.get_full_name() or booking.created_by.username,
        },
        "preference": {"kind": booking.preference_kind, "table_id": booking.preference_table_id},
        "configuration_id": booking.configuration_id,
    }


def receipt(snapshot, *, restaurant_id):
    # La respuesta idempotente se construye SOLO desde la fotografía confirmada.
    # Nunca se relee una reserva que otro empleado pueda haber cambiado después.
    tables = snapshot["assignment"].get("tables")
    if tables is None:
        # Fotografías internas anteriores al panel: las identidades/números son
        # inmutables y protegidos en SQL. Conserva IDs, orden y zona ORIGINALES.
        from apps.tables.models import RestaurantTable
        ids = snapshot["assignment"]["table_ids"]
        numbers = dict(RestaurantTable.objects.filter(restaurant_id=restaurant_id, engine_id__in=ids).values_list("engine_id", "number"))
        tables = [{"id": table_id, "number": numbers[table_id], "zone": snapshot["assignment"]["zone"]} for table_id in ids]
    confirmation = dict(ConfirmationSerializer(snapshot).data)
    del confirmation["table_ids"]
    return {**confirmation,
            "name": snapshot["contact_name"], "phone": snapshot["contact_phone"], "notes": snapshot["notes"],
            "origin": snapshot["origin"],
            "created_by_id": None if snapshot["origin"] == Reservation.Origin.ONLINE else snapshot["created_by_id"],
            "customer_registered": snapshot["customer_user_id"] is not None,
            "customer_reference": customer_reference(snapshot["id"], snapshot["customer_user_id"]),
            "preference": {"kind": snapshot["preference"]["kind"], "table_id": snapshot["preference"]["table_id"]},
            "tables": [{"id": row["id"], "number": row["number"], "zone": row["zone"]}
                       for row in tables], "zone": snapshot["assignment"]["zone"],
            "configuration_id": snapshot["configuration_id"]}


def availability(context, *, tables=False, reservation_id=None, **values):
    actor = staff_actor(context)
    restaurant = public_restaurant(with_configuration=True)
    if reservation_id is not None:
        _booking(restaurant, reservation_id, actor)
    query = public_services.public_tables if tables else public_services.public_slots
    return query(**values, policy=AUTHORIZED_STAFF_POLICY, exclude_id=reservation_id)


def command(context, *, key, values, action="create", reservation_id=None):
    staff_actor(context)
    if connection.in_atomic_block:
        raise RuntimeError("La respuesta operativa debe esperar el commit real.")
    restaurant = public_restaurant()
    # El ámbito, la visibilidad del objeto y la escritura comparten el bloqueo.
    with restaurant_transaction(restaurant.pk) as locked:
        actor = staff_actor(context)
        if reservation_id is not None:
            # Un reintento propio tras medianoche recupera únicamente su recibo,
            # sin conceder una consulta del histórico ni otra operación. El
            # comando central vuelve a comprobar huella, permiso y ámbito.
            replay = IdempotencyRecord.objects.filter(restaurant=locked, scope=f"user:{actor.pk}", key=key,
                                                      reservation_id=reservation_id).exists()
            _booking(locked, reservation_id, actor, replay=replay)
        kwargs = {"context": context, "idempotency_key": key}
        if action in ("create", "edit"):
            selection = services.ReservationSelection(values["date"], values["time"], values["guest_count"],
                                                      services.TablePreference(**values["preference"]))
            contact = services.ReservationContact(values["name"], values["phone"], values["notes"])
            kwargs["expected_configuration_id"] = values["expected_configuration_id"]
            if action == "create":
                result = services.create_reservation(locked.pk, selection, contact, origin=values["origin"], **kwargs)
            else:
                result = services.reschedule_reservation(locked.pk, reservation_id, selection, contact=contact,
                                                        expected_revision=values["expected_revision"], **kwargs)
        else:
            operation = {"arrive": services.arrive_reservation, "complete": services.complete_reservation,
                         "no-show": services.mark_no_show, "cancel": services.cancel_reservation}[action]
            result = operation(locked.pk, reservation_id, **values, **kwargs)
        response = receipt(result.snapshot, restaurant_id=locked.pk)
    return response
