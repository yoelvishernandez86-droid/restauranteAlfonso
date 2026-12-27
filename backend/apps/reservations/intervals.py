"""Frontera compartida entre los intervalos enteros del dominio y PostgreSQL."""

from datetime import datetime, timedelta, timezone

from core.exceptions import ServiceError

from .domain.dates import get_time_zone


_UTC_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def representable_utc_interval(interval):
    """Comprueba ambos extremos sin timestamps flotantes ni recortes de fecha."""
    try:
        return tuple(_UTC_EPOCH + timedelta(microseconds=instant) for instant in interval)
    except OverflowError as error:
        raise ServiceError("RESERVATION_INTERVAL_OUT_OF_RANGE") from error


def confirmed_utc_offsets(starts_at, ends_at, time_zone):
    """Presentación del intervalo confirmado con los datos IANA fijados del servidor.

    No vuelve a buscar disponibilidad ni calcula otra asignación. Los offsets
    pueden incluir segundos históricos y cambiar entre los extremos por DST.
    """
    zone = get_time_zone(time_zone)
    return {
        "start_utc_offset_seconds": starts_at.astimezone(zone).utcoffset() // timedelta(seconds=1),
        "end_utc_offset_seconds": ends_at.astimezone(zone).utcoffset() // timedelta(seconds=1),
    }
