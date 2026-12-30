"""Reservas históricas y proyecciones operativas, escritas por servicios."""

import uuid

from django.conf import settings
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import DateTimeRangeField, RangeOperators
from django.db import models
from django.db.models import F, Q

from core.persistence import ServiceModel


class Reservation(ServiceModel):
    class Origin(models.TextChoices):
        ONLINE = "online", "Online"
        PHONE = "phone", "Telefónica"
        STAFF_MANUAL = "staff_manual", "Manual del personal"

    class Status(models.TextChoices):
        CONFIRMED = "confirmed", "Confirmada"
        ARRIVED = "arrived", "Llegada"
        COMPLETED = "completed", "Finalizada"
        CANCELLED = "cancelled", "Cancelada"
        NO_SHOW = "no_show", "Ausencia"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    public_code = models.CharField(max_length=40, unique=True)
    restaurant = models.ForeignKey("tables.Restaurant", on_delete=models.PROTECT, related_name="reservations")
    configuration = models.ForeignKey("tables.RestaurantConfigurationVersion", on_delete=models.PROTECT, related_name="reservations")
    customer_user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="customer_reservations")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="authored_reservations")
    origin = models.CharField(max_length=12, choices=Origin.choices)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.CONFIRMED)
    guest_count = models.PositiveIntegerField()
    preference_kind = models.CharField(max_length=9, choices=[("automatic", "Automática"), ("specific", "Mesa concreta")])
    preference_table_id = models.PositiveIntegerField(null=True)
    original_name = models.CharField(max_length=160)
    original_phone = models.CharField(max_length=80)
    contact_name = models.CharField(max_length=160)
    contact_phone = models.CharField(max_length=80)
    normalized_phone = models.CharField(max_length=80)
    notes = models.TextField(blank=True)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    duration_minutes = models.PositiveIntegerField()
    local_date = models.DateField()
    local_time = models.CharField(max_length=5)
    time_zone = models.CharField(max_length=100)
    engine_version = models.CharField(max_length=40)
    assigned_zone = models.CharField(max_length=10)
    head_seats_used = models.PositiveIntegerField()
    is_exceptional = models.BooleanField()
    assignment_mode = models.CharField(max_length=9)
    revision = models.PositiveBigIntegerField(default=1)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()

    class Meta:
        permissions = [
            ("operate_reservation", "Gestionar reservas y registrar altas del personal"),
            ("view_reservation_history", "Consultar el histórico general de reservas"),
            ("correct_no_show", "Corregir ausencias justificadas"),
        ]
        indexes = [
            models.Index(fields=["restaurant", "local_date", "local_time"], name="reservation_rest_local_day"),
            models.Index(fields=["restaurant", "starts_at", "status"], name="reservation_rest_start_state"),
            models.Index(fields=["customer_user", "starts_at"], name="reservation_customer_start"),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(ends_at__gt=F("starts_at")), name="reservation_interval_positive"),
            models.CheckConstraint(condition=Q(guest_count__gte=1) & Q(duration_minutes__gte=1) & Q(revision__gte=1), name="reservation_values_positive"),
            models.CheckConstraint(condition=Q(status__in=["confirmed", "arrived", "completed", "cancelled", "no_show"]), name="reservation_status_valid"),
            models.CheckConstraint(condition=Q(origin__in=["online", "phone", "staff_manual"]), name="reservation_origin_valid"),
            models.CheckConstraint(condition=Q(assigned_zone__in=["terraza", "interior"]), name="reservation_zone_valid"),
            models.CheckConstraint(condition=Q(assignment_mode__in=["automatic", "specific"]), name="reservation_mode_valid"),
            models.CheckConstraint(condition=(Q(preference_kind="automatic", preference_table_id__isnull=True) | Q(preference_kind="specific", preference_table_id__gte=1, preference_table_id__isnull=False)), name="reservation_preference_valid"),
            models.CheckConstraint(condition=Q(origin="online") | Q(created_by__isnull=False), name="staff_reservation_has_author"),
        ]


class ResourceBlock(ServiceModel):
    reservation = models.OneToOneField(Reservation, null=True, on_delete=models.PROTECT, related_name="resource_block")
    occupancy = models.OneToOneField("Occupancy", null=True, on_delete=models.PROTECT, related_name="resource_block")
    restaurant = models.ForeignKey("tables.Restaurant", on_delete=models.PROTECT, related_name="resource_blocks")
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    chair_count = models.PositiveIntegerField()
    blocks_availability = models.BooleanField(default=True)

    class Meta:
        indexes = [models.Index(fields=["restaurant", "starts_at", "ends_at"], name="resource_rest_interval")]
        constraints = [
            models.CheckConstraint(condition=(Q(reservation__isnull=False, occupancy__isnull=True) |
                                              Q(reservation__isnull=True, occupancy__isnull=False)), name="resource_one_owner"),
            models.CheckConstraint(condition=Q(ends_at__gt=F("starts_at")), name="resource_interval_positive"),
            models.CheckConstraint(condition=Q(chair_count__gte=1), name="resource_chairs_positive"),
        ]


class TableAllocation(ServiceModel):
    block = models.ForeignKey(ResourceBlock, on_delete=models.PROTECT, related_name="allocations")
    table = models.ForeignKey("tables.RestaurantTable", on_delete=models.PROTECT, related_name="allocations")
    position = models.PositiveIntegerField()
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    blocks_availability = models.BooleanField(default=True)
    is_physical = models.BooleanField(default=False)

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["block", "table"], name="allocation_table_unique"),
            models.UniqueConstraint(fields=["block", "position"], name="allocation_position_unique"),
            models.CheckConstraint(condition=Q(ends_at__gt=F("starts_at")), name="allocation_interval_positive"),
            ExclusionConstraint(
                name="allocation_active_table_no_overlap",
                expressions=[
                    ("table", RangeOperators.EQUAL),
                    (models.Func("starts_at", "ends_at", models.Value("[)"), function="TSTZRANGE", output_field=DateTimeRangeField()), RangeOperators.OVERLAPS),
                ],
                condition=Q(blocks_availability=True, is_physical=False),
            ),
            models.UniqueConstraint(fields=["table"], condition=Q(blocks_availability=True, is_physical=True),
                                    name="table_one_active_occupancy"),
        ]


class ReservationEvent(ServiceModel):
    reservation = models.ForeignKey(Reservation, on_delete=models.PROTECT, related_name="events")
    event_type = models.CharField(max_length=30)
    previous_status = models.CharField(max_length=10, blank=True)
    new_status = models.CharField(max_length=10)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="reservation_events")
    occurred_at = models.DateTimeField()
    reason = models.TextField(blank=True)
    operation_id = models.UUIDField(default=uuid.uuid4, unique=True)
    revision = models.PositiveBigIntegerField()
    before = models.JSONField(default=dict)
    after = models.JSONField()

    class Meta:
        ordering = ["revision"]
        indexes = [models.Index(fields=["reservation", "occurred_at"], name="event_reservation_time")]
        constraints = [
            models.UniqueConstraint(fields=["reservation", "revision"], name="event_revision_unique"),
            models.CheckConstraint(condition=Q(revision__gte=1), name="event_revision_positive"),
        ]


class IdempotencyRecord(ServiceModel):
    restaurant = models.ForeignKey("tables.Restaurant", on_delete=models.PROTECT)
    scope = models.CharField(max_length=100)
    key = models.CharField(max_length=128)
    request_fingerprint = models.CharField(max_length=64)
    reservation = models.ForeignKey(Reservation, null=True, on_delete=models.PROTECT, related_name="idempotency_records")
    occupancy = models.ForeignKey("Occupancy", null=True, on_delete=models.PROTECT, related_name="idempotency_records")
    result = models.JSONField()
    created_at = models.DateTimeField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["restaurant", "scope", "key"], name="idempotency_scope_key_unique"),
            models.CheckConstraint(condition=(Q(reservation__isnull=False, occupancy__isnull=True) |
                                              Q(reservation__isnull=True, occupancy__isnull=False)), name="idempotency_one_owner"),
        ]


class NoShowCorrection(ServiceModel):
    absence_event = models.OneToOneField(ReservationEvent, on_delete=models.PROTECT, related_name="absence_correction")
    correction_event = models.OneToOneField(ReservationEvent, on_delete=models.PROTECT, related_name="corrected_absence")


class Occupancy(ServiceModel):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    restaurant = models.ForeignKey("tables.Restaurant", on_delete=models.PROTECT, related_name="occupancies")
    configuration = models.ForeignKey("tables.RestaurantConfigurationVersion", on_delete=models.PROTECT, related_name="occupancies")
    reservation = models.OneToOneField(Reservation, null=True, on_delete=models.PROTECT, related_name="occupancy")
    guest_count = models.PositiveIntegerField()
    zone = models.CharField(max_length=10, choices=[("terraza", "Terraza"), ("interior", "Interior")])
    head_seats_used = models.PositiveIntegerField(default=0)
    is_exceptional = models.BooleanField(default=False)
    started_at = models.DateTimeField()
    estimated_end_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="occupancies")
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()
    revision = models.PositiveBigIntegerField(default=1)

    class Meta:
        indexes = [models.Index(fields=["restaurant", "ended_at"], name="occupancy_rest_active")]
        constraints = [
            models.CheckConstraint(condition=Q(guest_count__gte=1, revision__gte=1), name="occupancy_values_positive"),
            models.CheckConstraint(condition=Q(estimated_end_at__gt=F("started_at")), name="occupancy_estimate_positive"),
            models.CheckConstraint(condition=Q(ended_at__isnull=True) | Q(ended_at__gte=F("started_at")), name="occupancy_actual_end_valid"),
            models.CheckConstraint(condition=Q(zone__in=["terraza", "interior"]), name="occupancy_zone_valid"),
        ]


class OccupancyEvent(ServiceModel):
    occupancy = models.ForeignKey(Occupancy, on_delete=models.PROTECT, related_name="events")
    event_type = models.CharField(max_length=30)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT)
    occurred_at = models.DateTimeField()
    revision = models.PositiveBigIntegerField()
    operation_id = models.UUIDField(default=uuid.uuid4, unique=True)
    before = models.JSONField(default=dict)
    after = models.JSONField()
    overrun_seconds = models.PositiveIntegerField(default=0)
    conflicts = models.JSONField(default=list)

    class Meta:
        ordering = ["revision"]
        constraints = [models.UniqueConstraint(fields=["occupancy", "revision"], name="occupancy_event_revision_unique")]
