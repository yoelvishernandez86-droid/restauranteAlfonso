"""Sesión Django y endpoints de personal cerrados por defecto, con CSRF real."""
from django.contrib.auth import authenticate, login, logout
from django.middleware.csrf import get_token, rotate_token
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from apps.reservations.api.serializers import EmptyQuerySerializer
from apps.reservations.api.views import validated
from apps.reservations.domain.types import TablePreference
from core.actors import ActorContext
from core.permissions import CanOperateReservations
from core.public_api import PublicAPIError, PublicAPIView, PublicRateThrottle, idempotency_key

from . import services
from .serializers import (
    AgendaQuerySerializer, ArrivalSerializer, LoginSerializer, StaffCreateSerializer, StaffEditSerializer,
    StaffSlotsQuerySerializer, StaffTablesQuerySerializer, TransitionSerializer,
)
from apps.accounts import services as account_services


def session_data(request):
    user = request.user
    permitted = user.is_authenticated and user.has_perm("reservations.operate_reservation")
    return {"authenticated": bool(permitted), "csrf_token": get_token(request._request), "user": {
        "id": user.pk, "name": user.get_full_name() or user.username,
        "can_view_history": user.has_perm("reservations.view_reservation_history"),
        "can_manage_configuration": user.has_perm("tables.manage_configuration"),
        "can_manage_reviews": user.identity_kind == "manager" and user.has_perm("reviews.manage_reviews"),
    } if permitted else None}


class SessionView(PublicAPIView):
    permission_classes = (AllowAny,)

    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        return Response(session_data(request))


class LoginThrottle(PublicRateThrottle):
    scope = "staff_login"


class LoginView(PublicAPIView):
    permission_classes = (AllowAny,)
    throttle_classes = (LoginThrottle,)
    http_method_names = ["post", "options"]

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        values = validated(LoginSerializer, request.data)
        identity = values.pop("username")
        user = authenticate(request=request._request, **({"email": identity} if "@" in identity else {"username": identity}), **values)
        if (user is None or user.identity_kind != "manager"
                or not user.has_perm("accounts.manage_institutional_access")):
            raise PublicAPIError("INVALID_CREDENTIALS", 403)
        device = account_services.authorize_device(request, user)
        login(request._request, device.user, backend="django.contrib.auth.backends.ModelBackend")
        request.session[account_services.DEVICE_SESSION_KEY] = str(device.pk)
        request.user = device.user
        return Response(session_data(request), status=201)


class StaffView(PublicAPIView):
    permission_classes = (CanOperateReservations,)


class LogoutView(PublicAPIView):
    # Cerrar la sesión propia no requiere conservar permisos operativos. CSRF
    # sigue siendo obligatorio, incluso si Django ya considera anónima la sesión.
    permission_classes = (AllowAny,)
    http_method_names = ["post", "options"]

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        validated(EmptyQuerySerializer, request.data)
        device_id = request.session.get(account_services.DEVICE_SESSION_KEY)
        logout(request._request)
        rotate_token(request._request)
        if device_id:
            request.session[account_services.DEVICE_SESSION_KEY] = device_id
        request.user = request._request.user
        return Response(session_data(request), status=201)


class AgendaView(StaffView):
    def get(self, request):
        return Response(services.agenda(ActorContext(user=request.user), **validated(AgendaQuerySerializer, request.query_params)))


class SlotsView(StaffView):
    def get(self, request):
        return Response(services.availability(ActorContext(user=request.user), **validated(StaffSlotsQuerySerializer, request.query_params)))


class TablesView(StaffView):
    def get(self, request):
        values = validated(StaffTablesQuerySerializer, request.query_params)
        values["preference"] = TablePreference(values["preference"], values.pop("table_id", None))
        return Response(services.availability(ActorContext(user=request.user), tables=True, **values))


class CreateView(StaffView):
    http_method_names = ["post", "options"]

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        values = validated(StaffCreateSerializer, request.data)
        result = services.command(ActorContext(user=request.user), key=idempotency_key(request), values=values)
        return Response(result, status=201)


class EditView(StaffView):
    http_method_names = ["post", "options"]

    def post(self, request, reservation_id):
        validated(EmptyQuerySerializer, request.query_params)
        values = validated(StaffEditSerializer, request.data)
        result = services.command(ActorContext(user=request.user), key=idempotency_key(request), values=values,
                                  action="edit", reservation_id=reservation_id)
        return Response(result, status=201)


class TransitionView(StaffView):
    http_method_names = ["post", "options"]

    def post(self, request, reservation_id, action):
        if action not in ("arrive", "complete", "no-show", "cancel"):
            raise PublicAPIError("NOT_FOUND", 404)
        validated(EmptyQuerySerializer, request.query_params)
        result = services.command(ActorContext(user=request.user), key=idempotency_key(request),
                                  values=validated(ArrivalSerializer if action == "arrive" else TransitionSerializer, request.data),
                                  action=action, reservation_id=reservation_id)
        return Response(result, status=201)
