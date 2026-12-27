"""Frontera compartida entre los intervalos enteros del dominio y PostgreSQL."""

from datetime import datetime, timedelta, timezone

from core.exceptions import ServiceError


_UTC_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def representable_utc_interval(interval):
    """Comprueba ambos extremos sin timestamps flotantes ni recortes de fecha."""
    try:
        return tuple(_UTC_EPOCH + timedelta(microseconds=instant) for instant in interval)
    except OverflowError as error:
        raise ServiceError("RESERVATION_INTERVAL_OUT_OF_RANGE") from error
