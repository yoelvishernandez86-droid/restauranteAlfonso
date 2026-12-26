"""Calendario civil estricto e instantes absolutos, sin reloj ni zona del proceso.

La base IANA se lee siempre del wheel tzdata fijado en requirements. Los enteros
de la API ``get_zoned_datetime_timestamp`` son milisegundos Unix, como en TS;
internamente se calculan microsegundos enteros, sin timestamps float.
"""

from dataclasses import dataclass
from datetime import date as civil_date, datetime, timedelta, timezone
from functools import lru_cache
from importlib.resources import files
import math
import re
from typing import TYPE_CHECKING
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

if TYPE_CHECKING:
    from .configuration import ReservationConfiguration

_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}\Z")
_TIME = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]\Z")
_EPOCH_ORDINAL = civil_date(1970, 1, 1).toordinal()
_DAY_US = 86_400_000_000
_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def is_integer(value: object) -> bool:
    """Semántica Number.isInteger: excluye bool y acepta números como 2.0."""
    return type(value) is int or (
        type(value) is float and math.isfinite(value) and value.is_integer()
    )


def is_valid_reservation_date_key(value: object) -> bool:
    if not isinstance(value, str) or not _DATE.fullmatch(value):
        return False
    try:
        civil_date.fromisoformat(value)
    except ValueError:
        return False
    return True


def parse_reservation_time(value: object) -> int | None:
    """Minuto civil o None; no recorta, normaliza ni admite dígitos Unicode."""
    if not isinstance(value, str) or not _TIME.fullmatch(value):
        return None
    return int(value[:2]) * 60 + int(value[3:])


def format_time(minute: int) -> str:
    return f"{minute // 60:02d}:{minute % 60:02d}"


@lru_cache(maxsize=128)
def get_time_zone(name: str) -> ZoneInfo:
    """Ignora tzfiles del SO/TZPATH: Windows y Linux leen el mismo paquete."""
    if (not isinstance(name, str) or "\\" in name or ":" in name
            or any(p in ("", ".", "..") for p in name.split("/"))):
        raise ZoneInfoNotFoundError(str(name))
    try:
        resource = files("tzdata.zoneinfo").joinpath(*name.split("/"))
        with resource.open("rb") as source:
            return ZoneInfo.from_file(source, key=name)
    except (OSError, ValueError, ModuleNotFoundError) as error:
        raise ZoneInfoNotFoundError(name) from error


def _naive_microseconds(value: datetime) -> int:
    return (
        (value.toordinal() - _EPOCH_ORDINAL) * _DAY_US
        + (value.hour * 3600 + value.minute * 60 + value.second) * 1_000_000
        + value.microsecond
    )


def to_epoch_microseconds(value: datetime) -> int:
    """Convierte incluso si el UTC equivalente cae en el año 0 o 10000."""
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Se requiere un datetime consciente de zona horaria.")
    offset = value.utcoffset()
    return _naive_microseconds(value) - (
        offset.days * _DAY_US + offset.seconds * 1_000_000 + offset.microseconds
    )


@dataclass(frozen=True)
class _LocalFields:
    year: int
    month: int
    day: int
    hour: int
    minute: int
    second: int
    microsecond: int


def _datetime_fields(value: datetime) -> _LocalFields:
    return _LocalFields(value.year, value.month, value.day, value.hour,
                        value.minute, value.second, value.microsecond)


def _fields_from_calendar_microseconds(value: int) -> _LocalFields:
    days, remainder = divmod(value, _DAY_US)
    # El calendario gregoriano se repite cada 400 años. Esta descomposición
    # conserva los campos del año 0/10000 sin construir un datetime imposible.
    cycles, cycle_day = divmod(_EPOCH_ORDINAL + days - 1, 146097)
    day = civil_date.fromordinal(cycle_day + 1)
    seconds, microsecond = divmod(remainder, 1_000_000)
    hour, seconds = divmod(seconds, 3600)
    minute, second = divmod(seconds, 60)
    return _LocalFields(day.year + cycles * 400, day.month, day.day,
                        hour, minute, second, microsecond)


def _local_fields(timestamp_us: int, zone: ZoneInfo) -> _LocalFields:
    try:
        return _datetime_fields((_EPOCH + timedelta(microseconds=timestamp_us)).astimezone(zone))
    except OverflowError:
        # Los UTC vecinos a los extremos pueden quedar fuera de datetime. En el
        # inicio de IANA rige el primer offset histórico; en el extremo futuro
        # la regla POSIX se repite exactamente cada 400 años gregorianos.
        first_us = (1 - _EPOCH_ORDINAL) * _DAY_US
        if timestamp_us < first_us + 2 * _DAY_US:
            offset = datetime(1, 1, 2, 12, tzinfo=zone).utcoffset()
            local_us = timestamp_us + int(offset.total_seconds()) * 1_000_000
            return _fields_from_calendar_microseconds(local_us)
        cycle_us = 146097 * _DAY_US
        proxy = (_EPOCH + timedelta(microseconds=timestamp_us - cycle_us)).astimezone(zone)
        return _LocalFields(proxy.year + 400, proxy.month, proxy.day, proxy.hour,
                            proxy.minute, proxy.second, proxy.microsecond)


def local_datetime_to_instant(date: str, time: str, time_zone: str) -> datetime | None:
    """Solo una correspondencia local → absoluto → local es reservable.

    Devuelve UTC cuando cabe en datetime; en los extremos conserva el datetime
    local consciente (el instante sigue siendo absoluto y calculable sin pérdida).
    """
    minute = parse_reservation_time(time)
    if not is_valid_reservation_date_key(date) or minute is None:
        return None
    try:
        zone = get_time_zone(time_zone)
        local = datetime.fromisoformat(f"{date}T{time}:00")
        matches: dict[int, datetime] = {}
        for fold in (0, 1):
            candidate = local.replace(tzinfo=zone, fold=fold)
            absolute = to_epoch_microseconds(candidate)
            try:
                if _local_fields(absolute, zone) == _datetime_fields(local):
                    matches[absolute] = candidate
            except (OverflowError, ValueError):
                continue
        if len(matches) != 1:
            return None
        absolute, candidate = next(iter(matches.items()))
        try:
            return _EPOCH + timedelta(microseconds=absolute)
        except OverflowError:
            return candidate
    except (ValueError, ZoneInfoNotFoundError):
        return None


def get_zoned_datetime_timestamp(date: str, time: str, time_zone: str) -> int | None:
    instant = local_datetime_to_instant(date, time, time_zone)
    return None if instant is None else to_epoch_microseconds(instant) // 1000


def get_local_date_key(reference: datetime, time_zone: str) -> str:
    local = _local_fields(to_epoch_microseconds(reference), get_time_zone(time_zone))
    return f"{local.year:04d}-{local.month:02d}-{local.day:02d}"


def get_local_minute_of_day(reference: datetime, time_zone: str) -> int:
    local = _local_fields(to_epoch_microseconds(reference), get_time_zone(time_zone))
    return local.hour * 60 + local.minute


def add_calendar_days(date: str, days: int) -> str:
    if not is_valid_reservation_date_key(date) or type(days) is not int:
        raise ValueError("Fecha civil o desplazamiento inválidos.")
    return (civil_date.fromisoformat(date) + timedelta(days=days)).isoformat()


def get_date_difference_in_days(start: str, end: str) -> int:
    if not is_valid_reservation_date_key(start) or not is_valid_reservation_date_key(end):
        raise ValueError("Fecha civil inválida.")
    return (civil_date.fromisoformat(end) - civil_date.fromisoformat(start)).days


def is_valid_guest_count(value: object, configuration: "ReservationConfiguration") -> bool:
    return is_integer(value) and 1 <= value <= configuration.max_guests


def get_configured_latest_start(configuration: "ReservationConfiguration") -> int | None:
    """Último punto de cuadrícula configurado, sin inferir duración civil.

    Este límite estructural no demuestra que una reserva quepa en una fecha.
    """
    opening = parse_reservation_time(configuration.opening_time)
    latest = parse_reservation_time(configuration.latest_start_time)
    closing = parse_reservation_time(configuration.closing_time)
    if (
        opening is None or latest is None or closing is None
        or not is_integer(configuration.slot_minutes) or configuration.slot_minutes <= 0
    ):
        return None
    effective = min(latest, closing)
    if effective < opening:
        return None
    return effective - (effective - opening) % int(configuration.slot_minutes)


def get_ordinary_latest_start(configuration: "ReservationConfiguration") -> int | None:
    """Última franja de un día sin transición, para validar el horario recurrente.

    Comprueba que la duración cabe en la ventana civil ordinaria. No limita
    los candidatos de una fecha concreta: esos usan inicio y cierre absolutos.
    """
    opening = parse_reservation_time(configuration.opening_time)
    closing = parse_reservation_time(configuration.closing_time)
    latest = get_configured_latest_start(configuration)
    if (
        opening is None or closing is None or latest is None
        or not is_integer(configuration.duration_minutes) or configuration.duration_minutes <= 0
    ):
        return None
    effective = min(latest, closing - int(configuration.duration_minutes))
    if effective < opening:
        return None
    return effective - (effective - opening) % int(configuration.slot_minutes)


def get_reservation_interval(
    date: str, time: str, configuration: "ReservationConfiguration",
) -> tuple[int, int] | None:
    """Intervalo absoluto candidato si respeta horario y cierre único del día.

    La duración conserva sus minutos absolutos incluso durante un cambio DST.
    Un cierre local ambiguo o inexistente impide reservar ese día: no se elige
    ningún fold ni se desplaza el cierre silenciosamente.
    """
    minute = parse_reservation_time(time)
    opening = parse_reservation_time(configuration.opening_time)
    first = parse_reservation_time(configuration.first_reservation_time)
    latest = get_configured_latest_start(configuration)
    if (
        minute is None or opening is None or first is None or latest is None
        or not max(opening, first) <= minute <= latest
        or (minute - opening) % int(configuration.slot_minutes) != 0
        or not is_integer(configuration.duration_minutes) or configuration.duration_minutes <= 0
    ):
        return None
    start = local_datetime_to_instant(date, time, configuration.time_zone)
    closing = local_datetime_to_instant(date, configuration.closing_time, configuration.time_zone)
    if start is None or closing is None:
        return None
    start_us = to_epoch_microseconds(start)
    end_us = start_us + int(configuration.duration_minutes) * 60_000_000
    return (start_us, end_us) if end_us <= to_epoch_microseconds(closing) else None


def get_effective_latest_start(configuration: "ReservationConfiguration", date: str) -> int | None:
    """Último inicio único de esa fecha cuyo final absoluto no supera el cierre."""
    opening = parse_reservation_time(configuration.opening_time)
    first = parse_reservation_time(configuration.first_reservation_time)
    latest = get_configured_latest_start(configuration)
    if opening is None or first is None or latest is None or not is_valid_reservation_date_key(date):
        return None
    for minute in range(latest, max(opening, first) - 1, -int(configuration.slot_minutes)):
        if get_reservation_interval(date, format_time(minute), configuration) is not None:
            return minute
    return None


def is_valid_reservation_time_value(
    value: object, configuration: "ReservationConfiguration", date: str,
) -> bool:
    """Validación fechada, con cuadrícula civil y duración/cierre absolutos."""
    return get_reservation_interval(date, value, configuration) is not None
