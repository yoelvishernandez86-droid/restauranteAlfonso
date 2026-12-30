"""Identidades estables y fotografías históricas; las escribe tables.services."""

from django.conf import settings
from django.db import models
from django.db.models import Q

from core.persistence import ServiceModel


class Restaurant(ServiceModel):
    slug = models.SlugField(unique=True)
    name = models.CharField(max_length=160)
    active_configuration = models.ForeignKey(
        "RestaurantConfigurationVersion", null=True, blank=True,
        on_delete=models.PROTECT, related_name="active_restaurants",
    )
    availability_revision = models.PositiveBigIntegerField(default=1)

    class Meta:
        constraints = [models.CheckConstraint(
            condition=Q(availability_revision__gte=1), name="restaurant_revision_positive",
        )]


class RestaurantConfigurationVersion(ServiceModel):
    restaurant = models.ForeignKey(Restaurant, on_delete=models.PROTECT, related_name="configurations")
    base_configuration = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="prepared_versions",
    )
    version = models.PositiveIntegerField()
    rules_schema_version = models.PositiveIntegerField(default=1)
    time_zone = models.CharField(max_length=100)
    opening_time = models.CharField(max_length=5)
    first_reservation_time = models.CharField(max_length=5)
    closing_time = models.CharField(max_length=5)
    latest_start_time = models.CharField(max_length=5)
    slot_minutes = models.PositiveIntegerField()
    duration_minutes = models.PositiveIntegerField()
    max_reservations_per_slot = models.PositiveIntegerField()
    max_guests = models.PositiveIntegerField()
    total_chairs = models.PositiveIntegerField()
    allow_indoor_head_seats_as_last_resort = models.BooleanField()
    minimum_advance_minutes = models.PositiveIntegerField()
    assignment_rules = models.JSONField()
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="configuration_versions",
    )
    created_at = models.DateTimeField()
    activated_at = models.DateTimeField(null=True)
    activated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="activated_configurations",
    )
    activation_reason = models.TextField(blank=True)

    class Meta:
        permissions = [("manage_configuration", "Crear y activar configuraciones del restaurante")]
        constraints = [
            models.UniqueConstraint(fields=["restaurant", "version"], name="configuration_version_unique"),
            *[models.CheckConstraint(condition=Q(**{f"{name}__gte": 1}), name=f"config_{name}_positive")
              for name in ("version", "rules_schema_version", "slot_minutes", "duration_minutes",
                           "max_reservations_per_slot", "max_guests", "total_chairs")],
        ]


class RestaurantTable(ServiceModel):
    restaurant = models.ForeignKey(Restaurant, on_delete=models.PROTECT, related_name="tables")
    engine_id = models.PositiveIntegerField()
    number = models.PositiveIntegerField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["restaurant", "engine_id"], name="physical_table_id_unique"),
            models.UniqueConstraint(fields=["restaurant", "number"], name="physical_table_number_unique"),
            models.CheckConstraint(condition=Q(engine_id__gte=1) & Q(number__gte=1), name="table_identity_positive"),
        ]


class ConfigurationTable(ServiceModel):
    configuration = models.ForeignKey(RestaurantConfigurationVersion, on_delete=models.PROTECT, related_name="inventory")
    table = models.ForeignKey(RestaurantTable, on_delete=models.PROTECT, related_name="versions")
    position = models.PositiveIntegerField()
    zone = models.CharField(max_length=10, choices=[("terraza", "Terraza"), ("interior", "Interior")])
    x = models.FloatField()
    y = models.FloatField()
    normal_chair_count = models.PositiveIntegerField()

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["configuration", "table"], name="configuration_table_unique"),
            models.UniqueConstraint(fields=["configuration", "position"], name="configuration_position_unique"),
            models.CheckConstraint(condition=Q(normal_chair_count__gte=1), name="table_chairs_positive"),
            models.CheckConstraint(condition=Q(zone__in=["terraza", "interior"]), name="configuration_zone_valid"),
        ]
