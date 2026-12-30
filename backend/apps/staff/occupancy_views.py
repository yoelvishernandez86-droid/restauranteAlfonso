"""Plano y comandos físicos con la identidad institucional ya autorizada."""

from datetime import timedelta
from uuid import UUID

from django.http import Http404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from apps.accounts.models import InstitutionalDevice
from apps.accounts.services import DEVICE_SESSION_KEY
from apps.reservations import occupancy
from apps.reservations.api.serializers import EmptyQuerySerializer, StrictPositiveIntegerField, StrictSerializer
from apps.reservations.api.views import validated
from apps.reservations.domain.dates import get_local_date_key
from apps.reservations.domain.availability import get_resource_usage
from apps.reservations.selectors import _resource_input, resource_blocks
from apps.reservations.models import Occupancy
from apps.tables.selectors import configuration_to_domain, public_restaurant
from core.actors import ActorContext
from core.exceptions import ServiceError
from core.persistence import public_read_snapshot
from core.public_api import PublicAPIError, PublicAPIView, idempotency_key


class CanOperateOccupancy(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        if not user.is_authenticated or not user.has_perm("reservations.operate_reservation"):
            return False
        if user.identity_kind == "manager":
            return bool(getattr(request._request, "manager_access", False))
        try:
            device_id = UUID(str(request.session.get(DEVICE_SESSION_KEY)))
        except (ValueError, TypeError):
            return False
        return user.identity_kind == "institutional" and InstitutionalDevice.objects.filter(
            pk=device_id, user=user, revoked_at__isnull=True).exists()


class OccupancyCreate(StrictSerializer):
    table_ids = serializers.ListField(child=StrictPositiveIntegerField(), min_length=1, max_length=256, required=False)
    guest_count = StrictPositiveIntegerField(required=False)
    duration_minutes = StrictPositiveIntegerField(required=False, maximum=1440)
    expected_configuration_id = StrictPositiveIntegerField(maximum=2**63 - 1)
    reservation_id = serializers.UUIDField(required=False)
    expected_reservation_revision = StrictPositiveIntegerField(maximum=2**63 - 1, required=False)

    def validate(self, attrs):
        if bool(attrs.get("reservation_id")) != ("expected_reservation_revision" in attrs):
            raise serializers.ValidationError("La llegada requiere reserva y revisión juntas.")
        if not attrs.get("reservation_id") and ("table_ids" not in attrs or "guest_count" not in attrs):
            raise serializers.ValidationError("Selecciona mesas e indica los comensales.")
        if "table_ids" in attrs and len(set(attrs["table_ids"])) != len(attrs["table_ids"]):
            raise serializers.ValidationError("Las mesas no pueden repetirse.")
        return attrs


class OccupancyRelease(StrictSerializer):
    expected_revision = StrictPositiveIntegerField(maximum=2**63 - 1)


class ExplicitBoolean(serializers.BooleanField):
    def to_internal_value(self, value):
        if type(value) is not bool:
            self.fail("invalid", input=value)
        return value


class AwareDateTimeField(serializers.DateTimeField):
    def to_internal_value(self, value):
        try:
            if not isinstance(value, str) or timezone.datetime.fromisoformat(value).tzinfo is None:
                raise ValueError
        except ValueError as error:
            raise serializers.ValidationError("Indica un instante ISO con zona horaria.") from error
        return super().to_internal_value(value)


class OccupancyEdit(OccupancyRelease):
    expected_configuration_id = StrictPositiveIntegerField(maximum=2**63 - 1)
    table_ids = serializers.ListField(child=StrictPositiveIntegerField(), min_length=1, max_length=256, required=False)
    guest_count = StrictPositiveIntegerField(required=False)
    estimated_end_at = AwareDateTimeField(required=False)
    extend_minutes = StrictPositiveIntegerField(required=False, maximum=1440)
    confirm_conflicts = ExplicitBoolean(required=False, default=False)

    def validate(self, attrs):
        if "estimated_end_at" in attrs and "extend_minutes" in attrs:
            raise serializers.ValidationError("Indica un final estimado o una prolongación.")
        if "table_ids" in attrs and len(set(attrs["table_ids"])) != len(attrs["table_ids"]):
            raise serializers.ValidationError("Las mesas no pueden repetirse.")
        if not any(k in attrs for k in ("table_ids", "guest_count", "estimated_end_at", "extend_minutes")):
            raise serializers.ValidationError("Indica el cambio de ocupación.")
        return attrs


class OccupancyView(PublicAPIView):
    permission_classes = (CanOperateOccupancy,)

    def handle_exception(self, exc):
        if isinstance(exc, ServiceError) and exc.code.startswith("OCCUPANCY_"):
            exc = PublicAPIError(exc.code, 409, fields={"conflicts": [
                {"code": c["rule"], "message": c.get("reservation_id", "Sillas compartidas insuficientes para la estimación.")}
                for c in exc.conflicts]})
        return super().handle_exception(exc)


class FloorView(OccupancyView):
    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        with public_read_snapshot():
            restaurant = public_restaurant(with_configuration=True)
            reference = timezone.now()
            configuration = configuration_to_domain(restaurant.active_configuration)
            rows = list(restaurant.occupancies.filter(ended_at__isnull=True).select_related("resource_block").prefetch_related("resource_block__allocations__table"))
            current = [occupancy.snapshot(row, reference) for row in rows]
            reservations = []
            for booking in restaurant.reservations.filter(status="confirmed", ends_at__gt=reference,
                starts_at__lt=reference + timedelta(days=1)).select_related("resource_block").prefetch_related("resource_block__allocations__table").order_by("starts_at", "pk"):
                reservations.append({"id": str(booking.pk), "revision": booking.revision, "name": booking.contact_name,
                    "confirmation_code": booking.public_code, "guest_count": booking.guest_count,
                    "starts_at": booking.starts_at.isoformat(), "ends_at": booking.ends_at.isoformat(),
                    "table_ids": [a.table.engine_id for a in booking.resource_block.allocations.all()]})
            tables, alerts = [], []
            horizon = reference + timedelta(days=1)
            usage, _ = get_resource_usage(reference, horizon, tuple(_resource_input(b, reference)
                for b in resource_blocks(restaurant.pk, reference, horizon, reference)))
            shortage = usage > configuration.reservation.total_chairs
            if shortage:
                alerts.append({"rule": "INSUFFICIENT_CHAIRS"})
            for table in configuration.tables:
                owner = next((o for o in current if table.id in o["table_ids"]), None)
                upcoming = next((r for r in reservations if table.id in r["table_ids"]), None)
                near = upcoming and timezone.datetime.fromisoformat(upcoming["starts_at"]) <= reference + timedelta(minutes=configuration.reservation.duration_minutes)
                risk = owner and ((upcoming and (owner["overdue"] or timezone.datetime.fromisoformat(owner["estimated_end_at"]) > timezone.datetime.fromisoformat(upcoming["starts_at"]))) or shortage)
                if risk:
                    alerts.append({"rule": "RESERVATION_AT_RISK" if upcoming else "INSUFFICIENT_CHAIRS", "table_id": table.id, "occupancy_id": owner["id"], **({"reservation_id": upcoming["id"]} if upcoming else {})})
                tables.append({"id": table.id, "number": table.number, "zone": table.zone, "x": table.x, "y": table.y,
                    "normal_chair_count": table.normal_chair_count, "state": "risk" if risk else "occupied" if owner else "reserved" if near else "free",
                    "occupancy_id": owner["id"] if owner else None, "next_reservation_id": upcoming["id"] if upcoming else None})
            return Response({"configuration_id": restaurant.active_configuration_id, "availability_revision": restaurant.availability_revision,
                "calculated_at": reference.isoformat(), "time_zone": configuration.reservation.time_zone,
                "default_duration_minutes": configuration.reservation.duration_minutes,
                "tables": tables, "occupancies": current, "reservations": reservations, "alerts": alerts})


class OccupancyCreateView(OccupancyView):
    http_method_names = ["post", "options"]

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        result = occupancy.command(public_restaurant().pk, context=ActorContext(user=request.user), key=idempotency_key(request),
                                   **validated(OccupancyCreate, request.data))
        return Response(result, status=201)


class OccupancyCommandView(OccupancyView):
    http_method_names = ["post", "options"]

    def post(self, request, occupancy_id, action):
        if action not in ("edit", "release"):
            raise Http404
        validated(EmptyQuerySerializer, request.query_params)
        result = occupancy.command(public_restaurant().pk, context=ActorContext(user=request.user), key=idempotency_key(request),
            action=action, occupancy_id=occupancy_id, **validated(OccupancyEdit if action == "edit" else OccupancyRelease, request.data))
        return Response(result, status=201)


class OccupancyHistoryView(OccupancyView):
    def get(self, request, occupancy_id):
        validated(EmptyQuerySerializer, request.query_params)
        with public_read_snapshot():
            restaurant = public_restaurant(with_configuration=True)
            try:
                row = Occupancy.objects.get(pk=occupancy_id, restaurant=restaurant)
            except Occupancy.DoesNotExist as error:
                raise Http404 from error
            if row.ended_at and get_local_date_key(row.ended_at, restaurant.active_configuration.time_zone) < get_local_date_key(timezone.now(), restaurant.active_configuration.time_zone):
                if not request.user.has_perm("reservations.view_reservation_history"):
                    raise PublicAPIError("PERMISSION_DENIED", 403)
            return Response({"occupancy": occupancy.snapshot(row, timezone.now()), "events": [{
                "revision": event.revision, "event_type": event.event_type, "actor_id": event.actor_id,
                "occurred_at": event.occurred_at.isoformat(), "before": event.before, "after": event.after,
                "overrun_seconds": event.overrun_seconds, "conflicts": event.conflicts} for event in row.events.all()]})
