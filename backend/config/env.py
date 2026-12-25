"""Carga el entorno local sin sobrescribir variables proporcionadas al proceso."""

import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent


def load_environment():
    # Ruta fija: ejecutar desde otra carpeta no carga un .env ajeno al backend.
    load_dotenv(BASE_DIR / ".env", override=False)


def required_env(name):
    value = os.environ.get(name, "")
    if not value.strip():
        raise ImproperlyConfigured(f"Falta configurar la variable {name}.")
    return value


def env_bool(name, default=False):
    value = os.environ.get(name)
    if value is None:
        return default
    normalized = value.strip().lower()
    if normalized in {"true", "1", "yes"}:
        return True
    if normalized in {"false", "0", "no"}:
        return False
    raise ImproperlyConfigured(f"{name} debe ser un booleano válido.")


def env_list(name, default=""):
    return [item.strip() for item in os.environ.get(name, default).split(",") if item.strip()]


def postgres_port():
    try:
        value = int(os.environ.get("POSTGRES_PORT", "5432"))
    except ValueError as exc:
        raise ImproperlyConfigured("POSTGRES_PORT debe ser un puerto válido.") from exc
    if not 1 <= value <= 65535:
        raise ImproperlyConfigured("POSTGRES_PORT debe estar entre 1 y 65535.")
    return value
