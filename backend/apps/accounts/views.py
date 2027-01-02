"""Fronteras HTTP estrictas, sesiones Django y errores sin enumeración de cuentas."""
from django.conf import settings
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.db import transaction
from django.middleware.csrf import get_token, rotate_token
from django.utils.crypto import salted_hmac
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from apps.reservations.api.serializers import EmptyQuerySerializer
from apps.reservations.api.views import validated
from core.actors import ActorContext
from core.public_api import PublicAPIError, PublicAPIView, PublicRateThrottle, initialize_guest_session
from . import services
from .models import InstitutionalDevice, User, normalize_email
from .permissions import IsCustomer, IsManager, manager_actor
from .serializers import (EmailChangeSerializer, EmailSerializer, LoginSerializer, PasswordChangeSerializer,
                          ProfileSerializer, RegisterSerializer, ResetSerializer, TokenSerializer)


class AuthThrottle(PublicRateThrottle):
    scope = "account_auth"


class IdentityThrottle(PublicRateThrottle):
    scope = "account_identity"

    def get_cache_key(self, request, view):
        value = request.data.get("email", "") if isinstance(request.data, dict) else ""
        identity = salted_hmac("account-throttle", normalize_email(value) if isinstance(value, str) else "").hexdigest()
        return self.cache_format % {"scope": self.scope, "ident": identity}


class RecoveryThrottle(AuthThrottle):
    scope = "account_recovery"


def session_data(request, *, manager=False):
    user = request.user
    allowed = user.is_authenticated and (user.identity_kind == User.Kind.MANAGER if manager else
        user.identity_kind == User.Kind.CUSTOMER and not user.is_staff and not user.is_superuser
        and not user.has_perm("reservations.operate_reservation") and user.email_verified_at is not None)
    return {"authenticated": bool(allowed), "csrf_token": get_token(request._request),
            "user": ({"id": user.pk, "name": user.get_full_name() or user.username,
                      "can_view_history": user.has_perm("reservations.view_reservation_history"),
                      "can_manage_configuration": user.has_perm("tables.manage_configuration"),
                      "can_manage_reviews": user.has_perm("reviews.manage_reviews")} if manager
                     else services.profile_data(user)) if allowed else None}


class SessionView(PublicAPIView):
    permission_classes = (AllowAny,)
    manager = False

    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        return Response(session_data(request, manager=self.manager))


class AuthView(PublicAPIView):
    permission_classes = (AllowAny,)
    throttle_classes = (AuthThrottle, IdentityThrottle)
    http_method_names = ["post", "options"]

    def values(self, request, serializer):
        validated(EmptyQuerySerializer, request.query_params)
        return validated(serializer, request.data)


class RegisterView(AuthView):
    def post(self, request):
        services.register(self.values(request, RegisterSerializer))
        return Response({"message": services.GENERIC_EMAIL_MESSAGE}, status=201)


class LoginView(AuthView):
    manager = False

    def post(self, request):
        values = self.values(request, LoginSerializer)
        user = authenticate(request=request._request, **values)
        if user is None:
            raise PublicAPIError("INVALID_CREDENTIALS", 403)
        if self.manager:
            if user.identity_kind != User.Kind.MANAGER:
                raise PublicAPIError("INVALID_CREDENTIALS", 403)
        elif (user.identity_kind != User.Kind.CUSTOMER or user.email_verified_at is None or user.is_staff
              or user.is_superuser or user.has_perm("reservations.operate_reservation")):
            raise PublicAPIError("INVALID_CREDENTIALS", 403)
        login(request._request, user)
        request.user = user
        if self.manager:
            request.session.set_expiry(settings.MANAGER_SESSION_AGE)
        return Response(session_data(request, manager=self.manager), status=201)


class LogoutView(AuthView):
    manager = False

    def post(self, request):
        self.values(request, EmptyQuerySerializer)
        device_id = request.session.get(services.DEVICE_SESSION_KEY)
        logout(request._request)
        rotate_token(request._request)
        if not self.manager and device_id:
            request.session[services.DEVICE_SESSION_KEY] = device_id
        request.user = request._request.user
        return Response(session_data(request, manager=self.manager), status=201)


class VerifyView(AuthView):
    def post(self, request):
        services.verify_email(**self.values(request, TokenSerializer))
        return Response({"message": "Correo verificado. Ya puedes iniciar sesión."}, status=201)


class RecoveryView(AuthView):
    throttle_classes = (RecoveryThrottle, IdentityThrottle)
    reset = True

    def post(self, request):
        values = self.values(request, EmailSerializer)
        services.send_account_email(values["email"], reset=self.reset)
        return Response({"message": services.GENERIC_EMAIL_MESSAGE}, status=201)


class ResetView(AuthView):
    def post(self, request):
        services.reset_password(self.values(request, ResetSerializer))
        rotate_token(request._request)
        return Response({"message": "Contraseña actualizada. Inicia sesión con tu nueva contraseña."}, status=201)


class ProfileView(PublicAPIView):
    permission_classes = (IsCustomer,)
    http_method_names = ["get", "post", "options"]

    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        return Response(services.profile_data(request.user))

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        return Response(services.update_profile(request.user, validated(ProfileSerializer, request.data)), status=201)


class EmailChangeView(ProfileView):
    http_method_names = ["post", "options"]
    throttle_classes = (RecoveryThrottle,)

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        services.request_email_change(request.user, validated(EmailChangeSerializer, request.data))
        return Response({"message": services.GENERIC_EMAIL_MESSAGE}, status=201)


class PasswordChangeView(ProfileView):
    http_method_names = ["post", "options"]
    throttle_classes = (AuthThrottle,)

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        serializer = PasswordChangeSerializer(data=request.data, context={"user": request.user})
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            user = User.objects.select_for_update().get(pk=request.user.pk, is_active=True)
            if not user.check_password(serializer.validated_data["current_password"]):
                raise PublicAPIError("INVALID_CREDENTIALS", 403)
            user.set_password(serializer.validated_data["password"])
            user.email_token_version += 1
            user.save(update_fields=["password", "email_token_version"])
        update_session_auth_hash(request._request, user)
        rotate_token(request._request)
        request.user = user
        return Response(session_data(request), status=201)


class ManagerSessionView(SessionView):
    manager = True


class ManagerLoginView(LoginView):
    manager = True


class ManagerLogoutView(LogoutView):
    manager = True


class DevicesView(PublicAPIView):
    permission_classes = (IsManager,)

    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        manager_actor(ActorContext(user=request.user), "accounts.manage_institutional_access")
        return Response({"devices": [{"id": str(d.pk), "label": d.label, "authorized_at": d.authorized_at.isoformat(),
            "revoked_at": d.revoked_at.isoformat() if d.revoked_at else None} for d in InstitutionalDevice.objects.order_by("authorized_at")]})


class RevokeDeviceView(DevicesView):
    http_method_names = ["post", "options"]

    def post(self, request, device_id):
        validated(EmptyQuerySerializer, request.query_params)
        validated(EmptyQuerySerializer, request.data)
        services.revoke_device(ActorContext(user=request.user), device_id)
        return Response({"message": "Acceso del dispositivo revocado."}, status=201)


class CustomersView(PublicAPIView):
    permission_classes = (IsManager,)

    def get(self, request):
        from apps.reservations.api.serializers import StrictPositiveIntegerField, StrictSerializer
        class Query(StrictSerializer):
            page = StrictPositiveIntegerField(query=True, required=False, default=1, maximum=1000000)
        values = validated(Query, request.query_params)
        manager_actor(ActorContext(user=request.user), "accounts.view_customer_accounts")
        start = (values["page"] - 1) * 25
        users = User.objects.filter(identity_kind=User.Kind.CUSTOMER, is_staff=False, is_superuser=False).exclude(
            user_permissions__codename="operate_reservation").order_by("pk")
        return Response({"customers": [services.profile_data(u) for u in users[start:start + 25]], "page": values["page"]})
