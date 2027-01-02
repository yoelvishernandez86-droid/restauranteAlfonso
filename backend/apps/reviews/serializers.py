import unicodedata

from rest_framework import serializers

from apps.reservations.api.serializers import StrictPositiveIntegerField, StrictSerializer, StrictStringField


def clean_text(value, *, minimum, maximum, multiline=False):
    if not isinstance(value, str):
        raise serializers.ValidationError("Se requiere texto.")
    value = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    try:
        value.encode("utf-8")
    except UnicodeError as error:
        raise serializers.ValidationError("El texto contiene caracteres no válidos.") from error
    if not minimum <= len(value) <= maximum or any(
        unicodedata.category(char) == "Cc" and not (multiline and char in "\n\t") for char in value
    ):
        raise serializers.ValidationError(f"Escribe entre {minimum} y {maximum} caracteres válidos.")
    return value


class AccessSerializer(StrictSerializer):
    token = StrictStringField(max_length=256)


class SubmissionSerializer(StrictSerializer):
    form_token = StrictStringField(max_length=1024)
    name = StrictStringField(max_length=80)
    comment = StrictStringField(max_length=2000)
    website = StrictStringField(required=False, allow_blank=True, max_length=0)

    def validate_name(self, value):
        return clean_text(value, minimum=2, maximum=80)

    def validate_comment(self, value):
        return clean_text(value, minimum=5, maximum=2000, multiline=True)


class QRCommandSerializer(StrictSerializer):
    expected_revision = StrictPositiveIntegerField(allow_null=True)


class ReviewQuerySerializer(StrictSerializer):
    page = StrictPositiveIntegerField(query=True, maximum=100000, required=False, default=1)
    status = serializers.ChoiceField(choices=["all", "new", "read", "archived"], default="new")


class ManageSerializer(StrictSerializer):
    expected_revision = StrictPositiveIntegerField()
    status = serializers.ChoiceField(choices=["new", "read", "archived"])
