"""Conversión explícita del esquema persistido a configuración pura validada."""

from dataclasses import fields
import re

from apps.reservations.domain.configuration import (
    AssignmentConfiguration, ReservationConfiguration, RestaurantConfiguration,
    assert_valid_configuration,
)
from apps.reservations.domain.types import RestaurantTable
from core.exceptions import ServiceError

from .models import Restaurant


def public_restaurant(*, with_configuration=False):
    """La identidad estable nunca procede de un parámetro del navegador."""
    queryset = Restaurant.objects.only("pk")
    if with_configuration:
        queryset = Restaurant.objects.select_related("active_configuration")
    try:
        restaurant = queryset.get(slug="alfonso")
    except Restaurant.DoesNotExist as error:
        raise ServiceError("RESTAURANT_NOT_INITIALIZED") from error
    if with_configuration and restaurant.active_configuration_id is None:
        raise ServiceError("RESTAURANT_NOT_INITIALIZED")
    return restaurant


def assignment_to_json(assignment):
    result = {}
    for field in fields(AssignmentConfiguration):
        value = getattr(assignment, field.name)
        if field.name == "terrace_eight_person_preferences":
            value = {str(k): list(v) for k, v in value.items()}
        elif isinstance(value, tuple):
            value = [list(v) if isinstance(v, tuple) else v for v in value]
        result[field.name] = value
    return result


def assignment_from_json(payload):
    expected = {f.name for f in fields(AssignmentConfiguration)}
    if not isinstance(payload, dict) or set(payload) != expected:
        raise ValueError("El esquema de assignment_rules debe ser completo y conocido.")
    values = dict(payload)
    scalar = {"seats_per_table", "single_table_capacity", "single_table_head_seats", "group_head_seats"}
    nested = {"terrace_preferred_sequences", "terrace_origin_two_sequences", "terrace_pair_tables"}

    def integer_list(value):
        return isinstance(value, list) and all(type(i) is int for i in value)

    for name in expected - {"terrace_eight_person_preferences"}:
        value = values[name]
        valid = (type(value) is int if name in scalar else
                 isinstance(value, list) and all(integer_list(v) for v in value) if name in nested else
                 integer_list(value))
        if not valid:
            raise ValueError(f"Tipo no válido en assignment_rules.{name}.")
    mapping = values["terrace_eight_person_preferences"]
    if not isinstance(mapping, dict) or any(
        not isinstance(k, str) or re.fullmatch(r"[1-9][0-9]*", k) is None or not integer_list(v)
        for k, v in mapping.items()
    ):
        raise ValueError("Mapa de preferencias no válido.")
    values["terrace_eight_person_preferences"] = {int(k): tuple(v) for k, v in mapping.items()}
    return AssignmentConfiguration(**values)


def configuration_to_domain(version):
    if version.rules_schema_version != 1:
        raise ValueError("Versión de esquema de reglas no soportada.")
    inventory = list(version.inventory.select_related("table").order_by("position"))
    if any(row.table.restaurant_id != version.restaurant_id for row in inventory):
        raise ValueError("La mesa y la versión deben pertenecer al mismo restaurante.")
    configuration = RestaurantConfiguration(
        reservation=ReservationConfiguration(**{
            f.name: getattr(version, f.name) for f in fields(ReservationConfiguration)
        }),
        tables=tuple(RestaurantTable(
            id=row.table.engine_id, number=row.table.number, zone=row.zone,
            x=row.x, y=row.y, normal_chair_count=row.normal_chair_count,
        ) for row in inventory),
        assignment=assignment_from_json(version.assignment_rules),
    )
    assert_valid_configuration(configuration)
    return configuration
