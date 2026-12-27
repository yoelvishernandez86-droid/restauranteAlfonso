"""Creación y activación serializadas de versiones; nunca reescribe reservas."""

from dataclasses import fields

from django.db.models import Max
from django.utils import timezone

from apps.reservations.domain.compatibility import configuration_conflicts
from apps.reservations.domain.configuration import (
    DEFAULT_RESTAURANT_CONFIGURATION, ReservationConfiguration, assert_valid_configuration,
)
from apps.reservations.selectors import compatibility_inputs
from core.actors import require_permission, resolve_actor
from core.exceptions import ServiceError
from core.persistence import _initialization_transaction, restaurant_transaction

from .models import ConfigurationTable, Restaurant, RestaurantConfigurationVersion, RestaurantTable
from .selectors import assignment_to_json, configuration_to_domain


def _create_version(restaurant, configuration, actor, reference):
    assert_valid_configuration(configuration)
    number = (restaurant.configurations.aggregate(value=Max("version"))["value"] or 0) + 1
    version = RestaurantConfigurationVersion.objects.create(
        restaurant=restaurant, version=number, created_by=actor, created_at=reference,
        assignment_rules=assignment_to_json(configuration.assignment),
        **{f.name: getattr(configuration.reservation, f.name) for f in fields(ReservationConfiguration)},
    )
    for position, table in enumerate(configuration.tables):
        identity, _ = RestaurantTable.objects.get_or_create(
            restaurant=restaurant, engine_id=table.id, defaults={"number": table.number},
        )
        if identity.number != table.number:
            raise ServiceError("TABLE_IDENTITY_CHANGED")
        ConfigurationTable.objects.create(
            configuration=version, table=identity, position=position, zone=table.zone,
            x=table.x, y=table.y, normal_chair_count=table.normal_chair_count,
        )
    configuration_to_domain(version)
    return version


def create_configuration_version(restaurant_id, configuration, *, context):
    with restaurant_transaction(restaurant_id) as restaurant:
        actor = resolve_actor(context)
        require_permission(actor, "tables.manage_configuration")
        return _create_version(restaurant, configuration, actor, timezone.now())


def _conflicts(restaurant, version, reference):
    configuration = configuration_to_domain(version)
    return configuration_conflicts(
        configuration, *compatibility_inputs(restaurant.pk, configuration, reference),
    )


def validate_configuration_version(restaurant_id, version_id, *, context):
    """La vista previa se repite al activar, aunque no haya conflictos ahora."""
    with restaurant_transaction(restaurant_id) as restaurant:
        actor = resolve_actor(context)
        require_permission(actor, "tables.manage_configuration")
        version = restaurant.configurations.get(pk=version_id)
        return _conflicts(restaurant, version, timezone.now())


def _activate(restaurant, version, actor, reason, reference):
    conflicts = _conflicts(restaurant, version, reference)
    if conflicts:
        raise ServiceError("CONFIGURATION_INCOMPATIBLE", conflicts=conflicts)
    if version.activated_at is not None:
        raise ServiceError("CONFIGURATION_ALREADY_ACTIVATED")
    version.activated_at = reference
    version.activated_by = actor
    version.activation_reason = reason
    version.save(update_fields=["activated_at", "activated_by", "activation_reason"])
    restaurant.active_configuration = version
    restaurant.availability_revision += 1
    restaurant.save(update_fields=["active_configuration", "availability_revision"])
    return version


def activate_configuration_version(restaurant_id, version_id, *, expected_active_version_id, context, reason):
    if not isinstance(reason, str) or not reason.strip():
        raise ValueError("La activación requiere un motivo.")
    with restaurant_transaction(restaurant_id) as restaurant:
        actor = resolve_actor(context)
        require_permission(actor, "tables.manage_configuration")
        version = restaurant.configurations.get(pk=version_id)
        if restaurant.active_configuration_id == version.pk:
            return version
        if restaurant.active_configuration_id != expected_active_version_id:
            raise ServiceError("CONFIGURATION_CHANGED")
        return _activate(restaurant, version, actor, reason, timezone.now())


def initialize_restaurant():
    """Inicialización explícita e idempotente; no importa ocupaciones mock."""
    with _initialization_transaction():
        restaurant, _ = Restaurant.objects.get_or_create(slug="alfonso", defaults={"name": "Restaurante Alfonso"})
        with restaurant_transaction(restaurant.pk) as locked:
            if locked.active_configuration_id is None:
                reference = timezone.now()
                version = _create_version(locked, DEFAULT_RESTAURANT_CONFIGURATION, None, reference)
                _activate(locked, version, None, "Configuración inicial aprobada: paso 2.4", reference)
            return locked
