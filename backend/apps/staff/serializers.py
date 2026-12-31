"""Entradas estrictas de personal. No acepta autores, identidades ni asignaciones."""
from rest_framework import serializers

from apps.reservations.api.serializers import (
    CivilDateField, ReservationCreateSerializer, SlotsQuerySerializer, StrictPositiveIntegerField,
    StrictSerializer, StrictStringField, TablesQuerySerializer,
)


class LoginSerializer(StrictSerializer):
    username = StrictStringField(max_length=150)
    password = StrictStringField(max_length=1024, write_only=True)


class AgendaQuerySerializer(StrictSerializer):
    date = CivilDateField(required=False)
    known_date = CivilDateField(required=False)
    known_revision = StrictPositiveIntegerField(query=True, maximum=2**63 - 1, required=False)

    def validate(self, attrs):
        if ("known_date" in attrs) != ("known_revision" in attrs):
            raise serializers.ValidationError("known_date y known_revision deben enviarse juntos.")
        return attrs


class StaffCreateSerializer(ReservationCreateSerializer):
    origin = serializers.ChoiceField(choices=["phone", "staff_manual"])


class StaffEditSerializer(ReservationCreateSerializer):
    expected_revision = StrictPositiveIntegerField(maximum=2**63 - 1)


class TransitionSerializer(StrictSerializer):
    expected_revision = StrictPositiveIntegerField(maximum=2**63 - 1)
    reason = StrictStringField(allow_blank=True, max_length=500, default="", required=False)


class ArrivalSerializer(TransitionSerializer):
    duration_minutes = StrictPositiveIntegerField(required=False, maximum=1440)


class StaffSlotsQuerySerializer(SlotsQuerySerializer):
    reservation_id = serializers.UUIDField(required=False)


class StaffTablesQuerySerializer(TablesQuerySerializer):
    reservation_id = serializers.UUIDField(required=False)
