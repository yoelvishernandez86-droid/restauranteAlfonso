"""Vistas públicas delgadas: contratos HTTP, sesión y casos de uso de aplicación."""

from django.middleware.csrf import get_token
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from core.public_api import (
    CreationActorThrottle, CreationIPThrottle, PublicAPIView,
    idempotency_key, initialize_guest_session, public_actor,
)

from .. import public_services
from ..domain.types import TablePreference
from ..services import ReservationContact, ReservationSelection
from .serializers import (
    ConfirmationSerializer, EmptyQuerySerializer, ReservationCreateSerializer,
    SlotsQuerySerializer, TablesQuerySerializer,
)


def validated(serializer_class, data):
    serializer = serializer_class(data=data)
    serializer.is_valid(raise_exception=True)
    return serializer.validated_data


class ConfigurationView(PublicAPIView):
    permission_classes = (AllowAny,)

    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        result = public_services.public_configuration()
        initialize_guest_session(request)
        result["csrf_token"] = get_token(request._request)
        return Response(result)


class SlotsView(PublicAPIView):
    permission_classes = (AllowAny,)

    def get(self, request):
        return Response(public_services.public_slots(**validated(SlotsQuerySerializer, request.query_params)))


class TablesView(PublicAPIView):
    permission_classes = (AllowAny,)

    def get(self, request):
        values = validated(TablesQuerySerializer, request.query_params)
        values["preference"] = TablePreference(values["preference"], values.pop("table_id", None))
        return Response(public_services.public_tables(**values))


class ReservationCreateView(PublicAPIView):
    permission_classes = (AllowAny,)
    http_method_names = ["post", "options"]
    throttle_classes = (CreationIPThrottle, CreationActorThrottle)

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        key, context = idempotency_key(request), public_actor(request)
        values = validated(ReservationCreateSerializer, request.data)
        selection = ReservationSelection(
            values["date"], values["time"], values["guest_count"], TablePreference(**values["preference"]),
        )
        contact = ReservationContact(values["name"], values["phone"], values["notes"])
        result = public_services.confirm_public_reservation(
            selection, contact, context=context, idempotency_key=key,
            expected_configuration_id=values["expected_configuration_id"],
        )
        return Response(ConfirmationSerializer(result.snapshot).data, status=201)
