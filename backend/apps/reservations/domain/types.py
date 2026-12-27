"""Contratos inmutables del dominio; no son entidades ORM ni entrada HTTP."""

from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from .dates import is_integer, to_epoch_microseconds

ReservationZone = Literal["terraza", "interior"]
AssignmentReason = Literal[
    "INVALID_GUEST_COUNT", "INVALID_DATE", "INVALID_TIME", "SLOT_FULL",
    "INSUFFICIENT_CHAIRS", "REQUESTED_TABLE_UNAVAILABLE", "NO_AVAILABLE_TABLES",
    "INDOOR_EXCEPTION_NOT_ALLOWED", "NO_VALID_COMBINATION",
]


@dataclass(frozen=True)
class RestaurantTable:
    id: int
    number: int
    zone: ReservationZone
    x: float
    y: float
    normal_chair_count: int


@dataclass(frozen=True)
class TablePreference:
    """El motor físico conserva los códigos de rechazo de preferencias inválidas."""
    kind: Literal["automatic", "specific"] = "automatic"
    table_id: int | None = None


@dataclass(frozen=True)
class TableAssignment:
    zone: ReservationZone
    table_ids: tuple[int, ...]
    guest_count: int
    required_tables: int
    head_seats_used: int
    is_exceptional: bool
    assignment_mode: Literal["automatic", "specific"]

    def __post_init__(self):
        object.__setattr__(self, "table_ids", tuple(self.table_ids))


@dataclass(frozen=True)
class TableAssignmentResult:
    assignment: TableAssignment | None = None
    reason: AssignmentReason | None = None

    def __post_init__(self):
        if (self.assignment is None) == (self.reason is None):
            raise ValueError("El resultado debe contener una asignación o un rechazo.")


@dataclass(frozen=True)
class ExistingReservation:
    """Compromiso activo proporcionado por el servidor, con su intervalo propio.

    No se revalida contra el horario/duración/prioridades de una versión nueva.
    Los futuros adaptadores seleccionarán estados/recursos activos sin duplicar
    compromisos. Se incluyen todas las fechas que intersecten la consulta.
    """
    start_at: datetime
    end_at: datetime
    guest_count: int
    table_ids: tuple[int, ...]

    def __post_init__(self):
        start = to_epoch_microseconds(self.start_at)
        end = to_epoch_microseconds(self.end_at)
        if end <= start:
            raise ValueError("La ocupación debe tener un intervalo absoluto positivo.")
        if not is_integer(self.guest_count) or self.guest_count < 1:
            raise ValueError("La ocupación debe tener comensales enteros positivos.")
        ids = tuple(self.table_ids)
        if not ids or any(not is_integer(i) or i < 1 for i in ids) or len(set(ids)) != len(ids):
            raise ValueError("La ocupación requiere IDs positivos sin duplicados.")
        object.__setattr__(self, "table_ids", ids)


@dataclass(frozen=True)
class ExistingArrival:
    """Una llegada por reserva, independiente de su compromiso físico vigente."""
    start_at: datetime

    def __post_init__(self):
        to_epoch_microseconds(self.start_at)


@dataclass(frozen=True)
class ReservationPolicy:
    """Política efectiva del servidor, nunca campo de la solicitud del cliente.

    El servicio de aplicación resolverá permisos antes de elegir la excepción.
    Este tipo no autentica actores y no se debe construir deserializando HTTP.
    """
    bypass_minimum_advance: bool = False

    def __post_init__(self):
        if type(self.bypass_minimum_advance) is not bool:
            raise ValueError("La política efectiva debe usar un booleano.")


ONLINE_POLICY = ReservationPolicy()
AUTHORIZED_STAFF_POLICY = ReservationPolicy(bypass_minimum_advance=True)


@dataclass(frozen=True)
class TableAvailability(RestaurantTable):
    available: bool


@dataclass(frozen=True)
class TimeSlotAvailability:
    time: str
    status: Literal["available", "unavailable"]


@dataclass(frozen=True)
class ReservationAvailability:
    tables: tuple[TableAvailability, ...]
    assignment_reason: AssignmentReason | None
    automatic_assignment: TableAssignment | None
    requested_assignment: TableAssignment | None
