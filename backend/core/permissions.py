"""Permisos de negocio sobre la identidad Django, independientes de is_staff."""

from rest_framework.permissions import BasePermission

from .actors import require_permission, resolve_actor


def staff_actor(context):
    actor = resolve_actor(context)
    require_permission(actor, "reservations.operate_reservation")
    return actor


class CanOperateReservations(BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.has_perm("reservations.operate_reservation")
