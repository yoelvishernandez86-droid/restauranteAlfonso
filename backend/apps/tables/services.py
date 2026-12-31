"""Creación y activación serializadas de versiones; nunca reescribe reservas."""

from dataclasses import fields

from django.db.models import Max
from django.utils import timezone

from apps.reservations.domain.compatibility import configuration_conflicts
from apps.reservations.domain.configuration import (
    DEFAULT_RESTAURANT_CONFIGURATION, ReservationConfiguration, assert_valid_configuration,
)
from apps.reservations.selectors import compatibility_inputs
from apps.accounts.permissions import manager_actor
from core.exceptions import ServiceError
from core.persistence import _initialization_transaction, restaurant_transaction

from .models import ConfigurationTable, Restaurant, RestaurantConfigurationVersion, RestaurantTable
from .layout import table_layout_conflicts
from .selectors import assignment_to_json, configuration_to_domain


_UNSET = object()


def _create_version(restaurant, configuration, actor, reference):
    assert_valid_configuration(configuration)
    # Las identidades retiradas también reservan su número para siempre.
    identities = {t.engine_id: t.number for t in restaurant.tables.all()}
    numbers = {number: identity for identity, number in identities.items()}
    if any((t.id in identities and identities[t.id] != t.number)
           or (t.number in numbers and numbers[t.number] != t.id) for t in configuration.tables):
        raise ServiceError("TABLE_IDENTITY_CHANGED")
    number = (restaurant.configurations.aggregate(value=Max("version"))["value"] or 0) + 1
    version = RestaurantConfigurationVersion.objects.create(
        restaurant=restaurant, version=number, created_by=actor, created_at=reference,
        base_configuration_id=restaurant.active_configuration_id,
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


def create_configuration_version(restaurant_id, configuration, *, context, expected_active_version_id=_UNSET):
    with restaurant_transaction(restaurant_id) as restaurant:
        actor = manager_actor(context, "tables.manage_configuration")
        if expected_active_version_id is not _UNSET and restaurant.active_configuration_id != expected_active_version_id:
            raise ServiceError("CONFIGURATION_CHANGED")
        return _create_version(restaurant, configuration, actor, timezone.now())


def _conflicts(restaurant, version, reference):
    from apps.reservations.occupancy import configuration_conflicts as occupancy_conflicts
    configuration = configuration_to_domain(version)
    return configuration_conflicts(
        configuration, *compatibility_inputs(restaurant.pk, configuration, reference),
    ) + table_layout_conflicts(configuration.tables) + occupancy_conflicts(restaurant, configuration)


def _version(restaurant, version_id):
    if type(version_id) is not int or not 1 <= version_id <= 2**63 - 1:
        raise ServiceError("CONFIGURATION_NOT_FOUND")
    try:
        return restaurant.configurations.get(pk=version_id)
    except RestaurantConfigurationVersion.DoesNotExist as error:
        raise ServiceError("CONFIGURATION_NOT_FOUND") from error


def _check_base(restaurant, version, expected_active_version_id):
    if (restaurant.active_configuration_id != expected_active_version_id
            or version.base_configuration_id != expected_active_version_id):
        raise ServiceError("CONFIGURATION_CHANGED")


def validate_configuration_version(restaurant_id, version_id, *, context, expected_active_version_id=_UNSET):
    """La vista previa se repite al activar, aunque no haya conflictos ahora."""
    with restaurant_transaction(restaurant_id) as restaurant:
        manager_actor(context, "tables.manage_configuration")
        version = _version(restaurant, version_id)
        if expected_active_version_id is not _UNSET:
            _check_base(restaurant, version, expected_active_version_id)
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
        actor = manager_actor(context, "tables.manage_configuration")
        version = _version(restaurant, version_id)
        if restaurant.active_configuration_id == version.pk:
            return version
        _check_base(restaurant, version, expected_active_version_id)
        return _activate(restaurant, version, actor, reason.strip(), timezone.now())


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
