from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from rest_framework import serializers
from apps.reservations.api.serializers import StrictSerializer, StrictStringField
from core.validators import public_contact_errors
from .models import User, normalize_email


class EmailField(StrictStringField):
    def __init__(self, **kwargs):
        super().__init__(max_length=254, **kwargs)

    def to_internal_value(self, data):
        value = normalize_email(super().to_internal_value(data))
        return serializers.EmailField().run_validation(value)


class ProfileSerializer(StrictSerializer):
    full_name = StrictStringField(max_length=80)
    mobile = StrictStringField(max_length=24)

    def validate(self, attrs):
        errors = public_contact_errors(attrs["full_name"], attrs["mobile"], "")
        if errors:
            raise serializers.ValidationError({{"name": "full_name", "phone": "mobile"}.get(k, k): v for k, v in errors.items()})
        return attrs


class PasswordPairSerializer(StrictSerializer):
    password = StrictStringField(max_length=1024, write_only=True)
    password_confirmation = StrictStringField(max_length=1024, write_only=True)

    def validate(self, attrs):
        if attrs["password"] != attrs["password_confirmation"]:
            raise serializers.ValidationError({"password_confirmation": ["Las contraseñas no coinciden."]})
        user = self.context.get("user") or User(email=attrs.get("email", ""), first_name=attrs.get("full_name", ""))
        try:
            validate_password(attrs["password"], user)
        except ValidationError as error:
            raise serializers.ValidationError({"password": error.messages}) from error
        return attrs


class RegisterSerializer(ProfileSerializer, PasswordPairSerializer):
    email = EmailField()

    def validate(self, attrs):
        return PasswordPairSerializer.validate(self, ProfileSerializer.validate(self, attrs))


class LoginSerializer(StrictSerializer):
    email = EmailField()
    password = StrictStringField(max_length=1024, write_only=True)


class EmailSerializer(StrictSerializer):
    email = EmailField()


class TokenSerializer(StrictSerializer):
    uid = StrictStringField(max_length=100)
    token = StrictStringField(max_length=160)


class ResetSerializer(TokenSerializer, PasswordPairSerializer):
    pass


class PasswordChangeSerializer(PasswordPairSerializer):
    current_password = StrictStringField(max_length=1024, write_only=True)


class EmailChangeSerializer(EmailSerializer):
    current_password = StrictStringField(max_length=1024, write_only=True)


class DeviceLabelSerializer(StrictSerializer):
    label = StrictStringField(max_length=80)
