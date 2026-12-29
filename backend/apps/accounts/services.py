"""Cuentas, correo y dispositivos usando exclusivamente autenticación Django."""
from uuid import uuid4
from urllib.parse import urlencode

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.contrib.auth.tokens import default_token_generator
from django.contrib.auth.password_validation import validate_password
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode

from apps.tables.selectors import public_restaurant
from core.actors import ActorContext
from core.persistence import restaurant_transaction
from core.public_api import PublicAPIError
from .models import DeviceAccessEvent, InstitutionalDevice, User
from .permissions import manager_actor
from .tokens import email_verification_token


GENERIC_EMAIL_MESSAGE = "Si la dirección corresponde a una cuenta válida, recibirás un correo con los siguientes pasos."


def profile_data(user):
    from apps.reservations.models import Reservation
    return {"id": user.pk, "full_name": user.get_full_name(), "email": user.email,
            "mobile": user.mobile, "pending_email": user.pending_email,
            "email_verified": user.email_verified_at is not None,
            "no_show_count": Reservation.objects.filter(customer_user=user, status="no_show",
                events__event_type="no_show", events__absence_correction__isnull=True).distinct().count()}


def _mail_link(user, *, reset=False):
    generator = default_token_generator if reset else email_verification_token
    fragment = urlencode({"uid": urlsafe_base64_encode(force_bytes(user.pk)), "token": generator.make_token(user)})
    path = "restablecer" if reset else "verificar"
    link = f"{settings.ACCOUNT_FRONTEND_ORIGIN}/mi-cuenta/{path}#{fragment}"
    recipient = user.email if reset else user.pending_email or user.email
    subject = "Recupera tu contraseña" if reset else "Verifica tu correo electrónico"
    body = f"{subject} en Restaurante Alfonso.\n\n{link}\n\nEste enlace caduca en una hora y solo puede utilizarse una vez.\nSi no lo solicitaste, puedes ignorar este mensaje."
    transaction.on_commit(lambda: send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [recipient]))


def set_name(user, full_name):
    user.first_name, _, user.last_name = full_name.strip().partition(" ")


def register(values):
    try:
        with transaction.atomic():
            if User.objects.filter(email=values["email"]).exists():
                return
            user = User(username=f"customer-{uuid4().hex}", email=values["email"], mobile=values["mobile"])
            set_name(user, values["full_name"])
            user.set_password(values["password"])
            user.save()
            _mail_link(user)
    except IntegrityError:
        # La restricción PostgreSQL resuelve también registros concurrentes.
        return


def send_account_email(email, *, reset=False):
    with transaction.atomic():
        user = User.objects.select_for_update().filter(email=email, identity_kind=User.Kind.CUSTOMER,
                                                      is_active=True, is_staff=False, is_superuser=False).first()
        if user is None or user.has_perm("reservations.operate_reservation"):
            return
        if reset and user.email_verified_at is None:
            return
        if not reset and user.email_verified_at is not None and not user.pending_email:
            return
        if not reset:
            user.email_token_version += 1
            user.save(update_fields=["email_token_version"])
        _mail_link(user, reset=reset)


def _token_user(uid):
    try:
        pk = int(urlsafe_base64_decode(uid).decode())
        if not 1 <= pk <= 2**63 - 1:
            raise ValueError
        return User.objects.select_for_update().get(pk=pk, identity_kind=User.Kind.CUSTOMER, is_active=True,
                                                   is_staff=False, is_superuser=False)
    except (ValueError, UnicodeError, OverflowError, User.DoesNotExist) as error:
        raise PublicAPIError("TOKEN_INVALID", 400) from error


def verify_email(uid, token):
    try:
        with transaction.atomic():
            user = _token_user(uid)
            if user.has_perm("reservations.operate_reservation") or not email_verification_token.check_token(user, token):
                raise PublicAPIError("TOKEN_INVALID", 400)
            if user.pending_email:
                user.email, user.pending_email = user.pending_email, ""
            user.email_verified_at = timezone.now()
            user.email_token_version += 1
            user.save(update_fields=["email", "pending_email", "email_verified_at", "email_token_version"])
    except IntegrityError as error:
        raise PublicAPIError("TOKEN_INVALID", 400) from error


def reset_password(values):
    with transaction.atomic():
        user = _token_user(values["uid"])
        if (user.email_verified_at is None or user.has_perm("reservations.operate_reservation")
                or not default_token_generator.check_token(user, values["token"])):
            raise PublicAPIError("TOKEN_INVALID", 400)
        from django.core.exceptions import ValidationError
        from rest_framework.exceptions import ValidationError as APIValidationError
        try:
            validate_password(values["password"], user)
        except ValidationError as error:
            raise APIValidationError({"password": error.messages}) from error
        user.set_password(values["password"])
        user.email_token_version += 1
        user.save(update_fields=["password", "email_token_version"])


def update_profile(user, values):
    with transaction.atomic():
        user = User.objects.select_for_update().get(pk=user.pk, is_active=True, identity_kind=User.Kind.CUSTOMER)
        set_name(user, values["full_name"])
        user.mobile = values["mobile"]
        user.save(update_fields=["first_name", "last_name", "mobile"])
        return profile_data(user)


def request_email_change(user, values):
    with transaction.atomic():
        user = User.objects.select_for_update().get(pk=user.pk, is_active=True, identity_kind=User.Kind.CUSTOMER)
        if not user.check_password(values["current_password"]):
            raise PublicAPIError("INVALID_CREDENTIALS", 403)
        if values["email"] == user.email or User.objects.filter(email=values["email"]).exists():
            return
        user.pending_email = values["email"]
        user.email_token_version += 1
        user.save(update_fields=["pending_email", "email_token_version"])
        _mail_link(user)


DEVICE_SESSION_KEY = "institutional_device_id"


def authorize_device(request, manager):
    """El encargado autoriza, pero nunca inicia su sesión personal en /staff/."""
    with restaurant_transaction(public_restaurant().pk):
        manager = manager_actor(ActorContext(user=manager), "accounts.manage_institutional_access")
        device_id = request.session.get(DEVICE_SESSION_KEY)
        device = InstitutionalDevice.objects.select_for_update().filter(pk=device_id).first() if device_id else None
        if device is None:
            user = User(username=f"device-{uuid4().hex}", identity_kind=User.Kind.INSTITUTIONAL,
                        first_name="Tablet del restaurante")
            user.set_unusable_password()
            user.save()
            device = InstitutionalDevice(user=user, authorized_by=manager, authorized_at=timezone.now())
        else:
            user = User.objects.select_for_update().get(pk=device.user_id)
            user.set_unusable_password()  # Invalida sesiones antiguas sin cambiar user:ID.
            user.is_active = True
            user.save(update_fields=["password", "is_active"])
        user.user_permissions.set(Permission.objects.filter(content_type__app_label="reservations", codename="operate_reservation"))
        device.authorized_by, device.authorized_at, device.revoked_at = manager, timezone.now(), None
        device.save()
        DeviceAccessEvent.objects.create(device=device, actor=manager, action="authorized", occurred_at=timezone.now())
    return device


def revoke_device(context, device_id):
    with restaurant_transaction(public_restaurant().pk):
        actor = manager_actor(context, "accounts.manage_institutional_access")
        from django.shortcuts import get_object_or_404
        device = get_object_or_404(InstitutionalDevice.objects.select_for_update(), pk=device_id)
        if device.revoked_at is None:
            device.revoked_at = timezone.now()
            device.save(update_fields=["revoked_at"])
            user = User.objects.select_for_update().get(pk=device.user_id)
            user.is_active = False
            user.set_unusable_password()
            user.save(update_fields=["is_active", "password"])
            DeviceAccessEvent.objects.create(device=device, actor=actor, action="revoked", occurred_at=timezone.now())
