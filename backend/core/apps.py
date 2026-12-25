"""Aplicación de infraestructura común, sin entidades de reservas."""

from django.apps import AppConfig


class CoreConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "core"
    verbose_name = "Infraestructura"
