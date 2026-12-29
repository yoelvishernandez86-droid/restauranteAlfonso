"""Identidades Django estables; los contactos de reservas son fotografías propias."""

import uuid
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower, Trim


def normalize_email(value):
    return value.strip().lower()


class User(AbstractUser):
    class Kind(models.TextChoices):
        CUSTOMER = "customer", "Cliente"
        INSTITUTIONAL = "institutional", "Acceso institucional"
        MANAGER = "manager", "Encargado"

    identity_kind = models.CharField(max_length=16, choices=Kind.choices, default=Kind.CUSTOMER)
    mobile = models.CharField(max_length=24, blank=True)
    email_verified_at = models.DateTimeField(null=True, blank=True)
    email_token_version = models.PositiveBigIntegerField(default=0)
    pending_email = models.EmailField(blank=True)

    class Meta(AbstractUser.Meta):
        permissions = [
            ("manage_institutional_access", "Autorizar y revocar dispositivos del restaurante"),
            ("view_customer_accounts", "Consultar cuentas de clientes"),
        ]
        constraints = [
            models.UniqueConstraint(Lower(Trim("email")), condition=~Q(email=""), name="account_email_normalized_unique"),
            models.CheckConstraint(condition=Q(email=Lower(Trim("email"))), name="account_email_normalized"),
            models.CheckConstraint(condition=Q(identity_kind__in=["customer", "institutional", "manager"]), name="account_kind_valid"),
        ]

    def save(self, *args, **kwargs):
        self.email = normalize_email(self.email)
        self.pending_email = normalize_email(self.pending_email)
        return super().save(*args, **kwargs)


class InstitutionalDevice(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(User, on_delete=models.PROTECT, related_name="institutional_device")
    label = models.CharField(max_length=80, default="Tablet del restaurante")
    authorized_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="authorized_devices")
    authorized_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)


class DeviceAccessEvent(models.Model):
    device = models.ForeignKey(InstitutionalDevice, on_delete=models.PROTECT, related_name="events")
    actor = models.ForeignKey(User, on_delete=models.PROTECT)
    action = models.CharField(max_length=16, choices=[("authorized", "Autorizado"), ("revoked", "Revocado")])
    occurred_at = models.DateTimeField()
