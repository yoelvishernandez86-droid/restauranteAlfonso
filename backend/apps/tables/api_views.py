"""API privada del encargado; adapta los servicios de tables sin replicar reglas."""

from dataclasses import asdict

from django.utils import timezone
from rest_framework import serializers
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from apps.accounts.permissions import manager_actor
from apps.reservations.api.serializers import EmptyQuerySerializer
from apps.reservations.api.views import validated
from core.actors import ActorContext
from core.exceptions import ServiceError
from core.persistence import public_read_snapshot, restaurant_transaction
from core.public_api import PublicAPIError, PublicAPIView

from . import services
from .api_serializers import (
    ActivateSerializer, ConfigurationSerializer, ExpectedVersionSerializer, HistoryQuerySerializer, PrepareSerializer,
)
from .selectors import assignment_to_json, configuration_to_domain, public_restaurant
from .layout import table_plan_geometry


class CanManageConfiguration(BasePermission):
    def has_permission(self, request, view):
        return bool(manager_actor(ActorContext(user=request.user), "tables.manage_configuration"))


def configuration_data(configuration):
    return {"reservation": asdict(configuration.reservation),
            "tables": [asdict(table) for table in configuration.tables],
            "assignment": assignment_to_json(configuration.assignment)}


def changes_between(before, after):
    """Diferencia entre fotografías inmutables, sin reinterpretar reglas."""
    changes = []
    for section in ("reservation", "assignment"):
        for field, value in after[section].items():
            old = before[section].get(field)
            if old != value:
                changes.append({"path": f"{section}.{field}", "before": old, "after": value})
    old_tables = {t["id"]: t for t in before["tables"]}
    new_tables = {t["id"]: t for t in after["tables"]}
    for identity in sorted(old_tables.keys() | new_tables.keys()):
        old, new = old_tables.get(identity), new_tables.get(identity)
        if old != new:
            changes.append({"path": f"tables.{identity}", "before": old, "after": new})
    old_order, new_order = list(old_tables), list(new_tables)
    if old_order != new_order:
        changes.append({"path": "tables.order", "before": old_order, "after": new_order})
    return changes


def author_data(user):
    return {"id": user.pk, "name": user.get_full_name() or user.username} if user else None


def version_data(version, active_id):
    configuration = configuration_data(configuration_to_domain(version))
    base = configuration_data(configuration_to_domain(version.base_configuration)) if version.base_configuration_id else None
    return {"id": version.pk, "version": version.version, "base_configuration_id": version.base_configuration_id,
            "active_configuration_id": active_id,
            "status": "active" if version.pk == active_id else "superseded" if version.activated_at else "draft",
            "created_at": version.created_at.isoformat(), "created_by": author_data(version.created_by),
            "activated_at": version.activated_at.isoformat() if version.activated_at else None,
            "activated_by": author_data(version.activated_by), "activation_reason": version.activation_reason,
            "configuration": configuration, "changes": changes_between(base, configuration) if base else []}


class ConfigurationAPIView(PublicAPIView):
    permission_classes = (CanManageConfiguration,)

    def handle_exception(self, exc):
        if isinstance(exc, ServiceError):
            if exc.code == "CONFIGURATION_NOT_FOUND":
                exc = PublicAPIError("NOT_FOUND", 404)
            elif exc.code in {"CONFIGURATION_INCOMPATIBLE", "CONFIGURATION_ALREADY_ACTIVATED", "TABLE_IDENTITY_CHANGED"}:
                exc = PublicAPIError(exc.code, 409, fields={"conflicts": [
                    {"code": item["rule"], "message": str(item)} for item in exc.conflicts
                ]})
        return super().handle_exception(exc)


class ConfigurationListView(ConfigurationAPIView):
    http_method_names = ["get", "post", "head", "options"]

    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        with public_read_snapshot():
            restaurant = public_restaurant(with_configuration=True)
            active = version_data(restaurant.active_configuration, restaurant.active_configuration_id)
            identities = list(restaurant.tables.order_by("engine_id").values("engine_id", "number"))
        return Response({"active": active, "table_identities": identities, "table_plan": table_plan_geometry()})

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        values = validated(PrepareSerializer, request.data)
        try:
            version = services.create_configuration_version(public_restaurant().pk,
                ConfigurationSerializer.to_domain(values["configuration"]), context=ActorContext(user=request.user),
                expected_active_version_id=values["expected_active_version_id"])
        except ServiceError:
            raise
        except ValueError as error:
            raise serializers.ValidationError({"configuration": [str(error)]}) from error
        return Response(version_data(version, values["expected_active_version_id"]), status=201)


class ConfigurationDetailView(ConfigurationAPIView):
    def get(self, request, version_id):
        validated(EmptyQuerySerializer, request.query_params)
        with public_read_snapshot():
            restaurant = public_restaurant(with_configuration=True)
            data = version_data(services._version(restaurant, version_id), restaurant.active_configuration_id)
        return Response(data)


class ConfigurationHistoryView(ConfigurationAPIView):
    def get(self, request):
        values = validated(HistoryQuerySerializer, request.query_params)
        with public_read_snapshot():
            restaurant = public_restaurant(with_configuration=True)
            start = (values["page"] - 1) * 25
            versions = restaurant.configurations.select_related("created_by", "activated_by", "base_configuration").order_by("-version")
            data = [version_data(version, restaurant.active_configuration_id) for version in versions[start:start + 26]]
        return Response({"versions": data[:25], "has_more": len(data) > 25, "page": values["page"]})


class ConfigurationValidateView(ConfigurationAPIView):
    http_method_names = ["post", "options"]

    def post(self, request, version_id):
        validated(EmptyQuerySerializer, request.query_params)
        values = validated(ExpectedVersionSerializer, request.data)
        with restaurant_transaction(public_restaurant().pk) as restaurant:
            conflicts = services.validate_configuration_version(restaurant.pk, version_id,
                context=ActorContext(user=request.user), **values)
            result = {"version_id": version_id, "active_version_id": restaurant.active_configuration_id,
                      "compatible": not conflicts, "conflicts": conflicts, "checked_at": timezone.now().isoformat()}
        return Response(result, status=201)


class ConfigurationActivateView(ConfigurationAPIView):
    http_method_names = ["post", "options"]

    def post(self, request, version_id):
        validated(EmptyQuerySerializer, request.query_params)
        values = validated(ActivateSerializer, request.data)
        values.pop("confirmed")
        with restaurant_transaction(public_restaurant().pk) as restaurant:
            version = services.activate_configuration_version(restaurant.pk, version_id,
                context=ActorContext(user=request.user), **values)
            result = version_data(version, version.pk)
        return Response(result, status=201)
