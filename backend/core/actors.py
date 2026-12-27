"""Contexto interno: identidad autenticada y sesión emitida por el servidor."""

from dataclasses import dataclass
from uuid import UUID

from django.contrib.auth import get_user_model
from django.core.exceptions import PermissionDenied


@dataclass(frozen=True)
class ActorContext:
    user: object | None = None
    session_id: UUID | None = None


def resolve_actor(context):
    if not isinstance(context, ActorContext):
        raise PermissionDenied("Se requiere contexto del servidor.")
    if context.user is None:
        return None
    if not getattr(context.user, "is_authenticated", False) or context.user.pk is None:
        raise PermissionDenied("Identidad no autenticada.")
    actor = get_user_model().objects.get(pk=context.user.pk)
    if not actor.is_active:
        raise PermissionDenied("Identidad inactiva.")
    return actor


def require_permission(actor, permission):
    # is_staff no concede permisos operativos ni la excepción de antelación.
    if actor is None or not actor.has_perm(permission):
        raise PermissionDenied("La operación requiere un permiso explícito.")


def idempotency_scope(context, actor):
    if actor is not None:
        return f"user:{actor.pk}"
    if not isinstance(context.session_id, UUID):
        raise PermissionDenied("La reserva anónima requiere una sesión del servidor.")
    return f"session:{context.session_id}"
