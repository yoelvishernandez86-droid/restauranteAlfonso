"""Formas HTTP estrictas; la validación de reglas pertenece al motor existente."""

import math

from rest_framework import serializers

from apps.reservations.api.serializers import (
    CivilTimeField, StrictPositiveIntegerField, StrictSerializer, StrictStringField,
)
from apps.reservations.domain.configuration import ReservationConfiguration, RestaurantConfiguration
from apps.reservations.domain.types import RestaurantTable

from .selectors import assignment_from_json


class NonnegativeIntegerField(StrictPositiveIntegerField):
    def to_internal_value(self, data):
        return 0 if type(data) is int and data == 0 else super().to_internal_value(data)


class BooleanField(serializers.BooleanField):
    def to_internal_value(self, data):
        if type(data) is not bool:
            self.fail("invalid", input=data)
        return data


class CoordinateField(serializers.FloatField):
    def to_internal_value(self, data):
        if type(data) not in (int, float):
            self.fail("invalid")
        try:
            value = float(data)
        except OverflowError:
            self.fail("invalid")
        if not math.isfinite(value):
            self.fail("invalid")
        return value


class ReservationSettingsSerializer(StrictSerializer):
    time_zone = StrictStringField(max_length=100)
    opening_time = CivilTimeField()
    first_reservation_time = CivilTimeField()
    closing_time = CivilTimeField()
    latest_start_time = CivilTimeField()
    slot_minutes = StrictPositiveIntegerField()
    duration_minutes = StrictPositiveIntegerField()
    minimum_advance_minutes = NonnegativeIntegerField()
    max_reservations_per_slot = StrictPositiveIntegerField()
    max_guests = StrictPositiveIntegerField()
    total_chairs = StrictPositiveIntegerField()
    allow_indoor_head_seats_as_last_resort = BooleanField()


class TableSerializer(StrictSerializer):
    id = StrictPositiveIntegerField()
    number = StrictPositiveIntegerField()
    zone = serializers.ChoiceField(choices=["terraza", "interior"])
    normal_chair_count = StrictPositiveIntegerField()
    x = CoordinateField()
    y = CoordinateField()


class AssignmentSettingsSerializer(StrictSerializer):
    terrace_three_table_alternatives = serializers.ListField(child=StrictPositiveIntegerField())
    terrace_three_person_priority = serializers.ListField(child=StrictPositiveIntegerField())
    terrace_small_table_priority = serializers.ListField(child=StrictPositiveIntegerField())
    interior_table_order = serializers.ListField(child=StrictPositiveIntegerField())
    interior_reverse_order_origins = serializers.ListField(child=StrictPositiveIntegerField())
    terrace_preferred_sequences = serializers.ListField(child=serializers.ListField(child=StrictPositiveIntegerField()))
    terrace_origin_two_sequences = serializers.ListField(child=serializers.ListField(child=StrictPositiveIntegerField()))
    terrace_pair_tables = serializers.ListField(child=serializers.ListField(child=StrictPositiveIntegerField()))
    terrace_eight_person_preferences = serializers.DictField(child=serializers.ListField(child=StrictPositiveIntegerField()))
    seats_per_table = StrictPositiveIntegerField()
    single_table_capacity = StrictPositiveIntegerField()
    single_table_head_seats = NonnegativeIntegerField()
    group_head_seats = NonnegativeIntegerField()


class ConfigurationSerializer(StrictSerializer):
    reservation = ReservationSettingsSerializer()
    tables = TableSerializer(many=True, allow_empty=False)
    assignment = AssignmentSettingsSerializer()

    def validate_assignment(self, value):
        try:
            return assignment_from_json(value)
        except ValueError as error:
            raise serializers.ValidationError(str(error)) from error

    @staticmethod
    def to_domain(value):
        return RestaurantConfiguration(
            reservation=ReservationConfiguration(**value["reservation"]),
            tables=tuple(RestaurantTable(**table) for table in value["tables"]),
            assignment=value["assignment"],
        )


class ExpectedVersionSerializer(StrictSerializer):
    expected_active_version_id = StrictPositiveIntegerField(maximum=2**63 - 1)


class PrepareSerializer(ExpectedVersionSerializer):
    configuration = ConfigurationSerializer()


class ActivateSerializer(ExpectedVersionSerializer):
    confirmed = BooleanField()
    reason = StrictStringField(max_length=500)

    def validate_confirmed(self, value):
        if value is not True:
            raise serializers.ValidationError("Debes confirmar explícitamente la activación.")
        return value

    def validate_reason(self, value):
        if not value.strip():
            raise serializers.ValidationError("Indica el motivo de la activación.")
        return value.strip()


class HistoryQuerySerializer(StrictSerializer):
    page = StrictPositiveIntegerField(query=True, required=False, default=1, maximum=1000000)
