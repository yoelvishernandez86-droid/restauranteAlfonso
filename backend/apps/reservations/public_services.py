"""Casos de uso públicos: snapshots de lectura y adaptación al único comando de alta."""

from dataclasses import asdict

from django.db import connection
from django.utils import timezone

from apps.tables.selectors import configuration_to_domain, public_restaurant
from core.exceptions import ServiceError
from core.persistence import public_read_snapshot

from . import services
from .domain.availability import get_reservation_availability, get_time_slots
from .domain.dates import get_reservation_interval, is_valid_guest_count
from .domain.types import ONLINE_POLICY
from .intervals import representable_utc_interval
from .selectors import reservation_inputs


def _server_reference():
    return timezone.now()


def _configuration_snapshot():
    restaurant = public_restaurant(with_configuration=True)
    configuration = configuration_to_domain(restaurant.active_configuration)
    reference = _server_reference()
    metadata = {
        "configuration_id": restaurant.active_configuration_id,
        "availability_revision": restaurant.availability_revision,
        "calculated_at": reference.isoformat(),
    }
    return restaurant, configuration, reference, metadata


def public_configuration():
    with public_read_snapshot():
        _, configuration, _, result = _configuration_snapshot()
        r = configuration.reservation
        # Lista pública explícita: ni prioridades internas, ni autores/historial.
        result.update({name: getattr(r, name) for name in (
            "time_zone", "opening_time", "closing_time", "first_reservation_time",
            "latest_start_time", "duration_minutes", "slot_minutes", "minimum_advance_minutes",
            "max_guests", "total_chairs", "max_reservations_per_slot",
        )})
        result["min_guests"] = 1
        result["tables"] = [asdict(table) for table in configuration.tables]
        return result


def _validate_guests(guest_count, configuration):
    if not is_valid_guest_count(guest_count, configuration.reservation):
        raise ServiceError("INVALID_GUEST_COUNT")


def public_slots(date, guest_count, *, policy=ONLINE_POLICY, exclude_id=None):
    with public_read_snapshot():
        restaurant, configuration, reference, result = _configuration_snapshot()
        _validate_guests(guest_count, configuration)
        arguments = dict(configuration=configuration, reference=reference, policy=policy)
        candidates = get_time_slots(date, guest_count, reservations=(), arrivals=(), **arguments)
        intervals, out_of_range = [], set()
        for slot in candidates:
            interval = get_reservation_interval(date, slot.time, configuration.reservation)
            if interval is None:
                continue
            try:
                intervals.append(representable_utc_interval(interval))
            except ServiceError as error:
                if error.code != "RESERVATION_INTERVAL_OUT_OF_RANGE":
                    raise
                out_of_range.add(slot.time)
        resources, arrivals = (), ()
        if intervals:
            resources, arrivals = reservation_inputs(
                restaurant.pk, min(i[0] for i in intervals), max(i[1] for i in intervals), exclude_id=exclude_id, reference=reference,
            )
        slots = get_time_slots(date, guest_count, reservations=resources, arrivals=arrivals, **arguments)
        result.update(date=date, guest_count=guest_count, slots=[
            {"time": slot.time, "status": "unavailable", "reason": "RESERVATION_INTERVAL_OUT_OF_RANGE"}
            if slot.time in out_of_range else asdict(slot) for slot in slots
        ])
        return result


def public_tables(date, time, guest_count, preference, *, policy=ONLINE_POLICY, exclude_id=None):
    with public_read_snapshot():
        restaurant, configuration, reference, result = _configuration_snapshot()
        _validate_guests(guest_count, configuration)
        interval = get_reservation_interval(date, time, configuration.reservation)
        if interval is None:
            raise ServiceError("INVALID_TIME")
        starts_at, ends_at = representable_utc_interval(interval)
        resources, arrivals = reservation_inputs(restaurant.pk, starts_at, ends_at, exclude_id=exclude_id, reference=reference)
        availability = get_reservation_availability(
            date, time, guest_count, preference, configuration=configuration,
            reservations=resources, arrivals=arrivals, reference=reference, policy=policy,
        )
        result.update(date=date, time=time, guest_count=guest_count, **asdict(availability))
        return result


def confirm_public_reservation(selection, contact, *, context, idempotency_key, expected_configuration_id):
    if connection.in_atomic_block:
        raise RuntimeError("La respuesta pública debe esperar el commit real del comando.")
    restaurant = public_restaurant()
    # Origen online y titularidad de sesión: no se aceptan opciones operativas.
    return services.create_reservation(
        restaurant.pk, selection, contact, context=context, idempotency_key=idempotency_key,
        expected_configuration_id=expected_configuration_id,
    )
