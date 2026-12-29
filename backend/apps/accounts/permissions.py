from django.core.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission
from core.actors import resolve_actor
from .models import User


def customer_actor(context):
    user = resolve_actor(context)
    if (user is None or user.identity_kind != User.Kind.CUSTOMER or user.is_staff or user.is_superuser
            or user.has_perm("reservations.operate_reservation")):
        raise PermissionDenied
    return user


def manager_actor(context, permission):
    user = resolve_actor(context)
    if user is None or user.identity_kind != User.Kind.MANAGER or not user.has_perm(permission):
        raise PermissionDenied
    return user


class IsCustomer(BasePermission):
    def has_permission(self, request, view):
        from core.actors import ActorContext
        return bool(customer_actor(ActorContext(user=request.user)) and request.user.email_verified_at)


class IsManager(BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.identity_kind == User.Kind.MANAGER
