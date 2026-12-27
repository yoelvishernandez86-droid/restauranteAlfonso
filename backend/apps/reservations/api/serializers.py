"""Validación de formas/tipos; las decisiones de disponibilidad siguen en el motor."""

from collections.abc import Mapping
from datetime import datetime
import re

from rest_framework import serializers

from core.validators import public_contact_errors

from ..domain.dates import is_valid_reservation_date_key, parse_reservation_time
from ..intervals import confirmed_utc_offsets


class StrictSerializer(serializers.Serializer):
    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            raise serializers.ValidationError({"non_field_errors": ["Se requiere un objeto."]})
        errors = {key: [serializers.ErrorDetail("Campo desconocido.", code="unknown")]
                  for key in data if key not in self.fields}
        if hasattr(data, "getlist"):
            for key in data:
                if len(data.getlist(key)) != 1:
                    errors[key] = [serializers.ErrorDetail("El parámetro no puede repetirse.", code="duplicate")]
        if errors:
            raise serializers.ValidationError(errors)
        return super().to_internal_value(data)


class StrictStringField(serializers.CharField):
    def __init__(self, **kwargs):
        super().__init__(trim_whitespace=False, **kwargs)

    def to_internal_value(self, data):
        if not isinstance(data, str):
            self.fail("invalid")
        return super().to_internal_value(data)


class StrictPositiveIntegerField(serializers.Field):
    def __init__(self, *, query=False, invalid_code="invalid", maximum=2**31 - 1, **kwargs):
        self.query, self.invalid_code, self.maximum = query, invalid_code, maximum
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        if self.query and isinstance(data, str) and re.fullmatch(r"[1-9][0-9]{0,18}", data):
            data = int(data)
        if type(data) is not int or not 1 <= data <= self.maximum:
            raise serializers.ValidationError("Se requiere un entero positivo dentro de rango.", code=self.invalid_code)
        return data


class CivilDateField(StrictStringField):
    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        if not is_valid_reservation_date_key(value):
            raise serializers.ValidationError("Usa una fecha civil válida YYYY-MM-DD (años 0001–9999).", code="INVALID_DATE")
        return value


class CivilTimeField(StrictStringField):
    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        if parse_reservation_time(value) is None:
            raise serializers.ValidationError("Usa una hora civil HH:mm.", code="INVALID_TIME")
        return value


class EmptyQuerySerializer(StrictSerializer):
    pass


class SlotsQuerySerializer(StrictSerializer):
    date = CivilDateField()
    guest_count = StrictPositiveIntegerField(query=True, invalid_code="INVALID_GUEST_COUNT")


def _validate_preference(kind, table_id):
    if kind not in ("automatic", "specific") or (kind == "specific") != (table_id is not None):
        raise serializers.ValidationError({"preference": [serializers.ErrorDetail(
            "automatic no admite table_id; specific requiere table_id.", code="INVALID_PREFERENCE",
        )]})


class TablesQuerySerializer(SlotsQuerySerializer):
    time = CivilTimeField()
    preference = StrictStringField()
    table_id = StrictPositiveIntegerField(query=True, required=False, invalid_code="INVALID_PREFERENCE")

    def validate(self, attrs):
        _validate_preference(attrs["preference"], attrs.get("table_id"))
        return attrs


class PreferenceSerializer(StrictSerializer):
    kind = StrictStringField()
    table_id = StrictPositiveIntegerField(required=False, invalid_code="INVALID_PREFERENCE")

    def validate(self, attrs):
        _validate_preference(attrs["kind"], attrs.get("table_id"))
        return attrs


class ReservationCreateSerializer(StrictSerializer):
    date = CivilDateField()
    time = CivilTimeField()
    guest_count = StrictPositiveIntegerField(invalid_code="INVALID_GUEST_COUNT")
    preference = PreferenceSerializer()
    name = StrictStringField(allow_blank=True)
    phone = StrictStringField(allow_blank=True)
    notes = StrictStringField(allow_blank=True, required=False, default="")
    expected_configuration_id = StrictPositiveIntegerField(maximum=2**63 - 1)

    def validate(self, attrs):
        errors = public_contact_errors(attrs["name"], attrs["phone"], attrs["notes"])
        if errors:
            raise serializers.ValidationError(errors)
        return attrs


class ConfirmationSerializer(serializers.Serializer):
    """Lista autorizada sobre la fotografía original; no accede al ORM."""
    id = serializers.UUIDField()
    confirmation_code = serializers.CharField(source="public_code")
    status = serializers.CharField()
    guest_count = serializers.IntegerField()
    starts_at = serializers.CharField()
    ends_at = serializers.CharField()
    duration_minutes = serializers.IntegerField()
    local_date = serializers.CharField()
    local_time = serializers.CharField()
    time_zone = serializers.CharField()
    start_utc_offset_seconds = serializers.IntegerField()
    end_utc_offset_seconds = serializers.IntegerField()
    table_ids = serializers.ListField(child=serializers.IntegerField(), source="assignment.table_ids")
    zone = serializers.CharField(source="assignment.zone")
    configuration_id = serializers.IntegerField()
    revision = serializers.IntegerField()

    def to_representation(self, instance):
        if not {"start_utc_offset_seconds", "end_utc_offset_seconds"} <= instance.keys():
            # Compatibilidad de fotografías anteriores a la ampliación. Usa su
            # zona original y tzdata fijado, sin consultar reserva/configuración.
            instance = {**instance, **confirmed_utc_offsets(
                datetime.fromisoformat(instance["starts_at"]),
                datetime.fromisoformat(instance["ends_at"]), instance["time_zone"],
            )}
        return super().to_representation(instance)
