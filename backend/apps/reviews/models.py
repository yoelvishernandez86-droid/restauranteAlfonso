import secrets
import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.db.models.functions import Length, Trim
from django.db.models.lookups import LessThanOrEqual

from core.persistence import ServiceModel


def new_qr_nonce():
    return secrets.token_urlsafe(32)


class ReviewQR(ServiceModel):
    restaurant = models.OneToOneField("tables.Restaurant", on_delete=models.PROTECT, related_name="review_qr")
    # La URL requiere además una firma Django; este valor solo no concede acceso.
    nonce = models.CharField(max_length=43, unique=True, default=new_qr_nonce, editable=False)
    active = models.BooleanField(default=True)
    revision = models.PositiveBigIntegerField(default=1)
    updated_at = models.DateTimeField()
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)

    class Meta:
        default_permissions = ()
        constraints = [models.CheckConstraint(condition=Q(revision__gte=1), name="review_qr_revision_positive")]


class Review(ServiceModel):
    class Status(models.TextChoices):
        NEW = "new", "Nuevo"
        READ = "read", "Leído"
        ARCHIVED = "archived", "Archivado"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    qr = models.ForeignKey(ReviewQR, on_delete=models.PROTECT, related_name="reviews")
    qr_revision = models.PositiveBigIntegerField()
    submission_id = models.UUIDField(unique=True, editable=False)
    session_fingerprint = models.CharField(max_length=64, editable=False)
    name = models.CharField(max_length=80)
    comment = models.TextField(max_length=2000)
    created_at = models.DateTimeField()
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.NEW)
    revision = models.PositiveBigIntegerField(default=1)
    updated_at = models.DateTimeField()
    managed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT)

    class Meta:
        default_permissions = ()
        permissions = [("manage_reviews", "Gestionar QR y comentarios privados")]
        indexes = [
            models.Index(fields=["qr", "status", "-created_at", "-id"], name="review_qr_status_created"),
            models.Index(fields=["session_fingerprint", "-created_at"], name="review_session_created"),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(status__in=["new", "read", "archived"]), name="review_status_valid"),
            models.CheckConstraint(condition=~Q(name="") & Q(name=Trim("name")), name="review_name_trimmed"),
            models.CheckConstraint(condition=~Q(comment="") & Q(comment=Trim("comment")), name="review_comment_trimmed"),
            models.CheckConstraint(condition=LessThanOrEqual(Length("comment"), 2000), name="review_comment_max_length"),
            models.CheckConstraint(condition=Q(revision__gte=1) & Q(qr_revision__gte=1), name="review_revisions_positive"),
        ]
