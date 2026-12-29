"""Producción exige secretos y hosts explícitos y asume terminación HTTPS."""

import os

from django.core.exceptions import ImproperlyConfigured

from .base import *  # noqa: F403

if env_bool("DJANGO_DEBUG", default=False):  # noqa: F405
    raise ImproperlyConfigured("DJANGO_DEBUG debe ser False en producción.")
DEBUG = False

if not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS:  # noqa: F405
    raise ImproperlyConfigured("Define DJANGO_ALLOWED_HOSTS sin '*' en producción.")
if (
    len(SECRET_KEY) < 50  # noqa: F405
    or len(set(SECRET_KEY)) < 5  # noqa: F405
    or SECRET_KEY.lower().startswith(("django-insecure-", "change-me", "changeme"))  # noqa: F405
):
    raise ImproperlyConfigured("DJANGO_SECRET_KEY no es válida para producción.")

SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
SECURE_SSL_REDIRECT = True
SECURE_HSTS_SECONDS = 31536000
# Extender HSTS a subdominios o solicitar preload requiere decisión del despliegue.
SECURE_HSTS_INCLUDE_SUBDOMAINS = env_bool("DJANGO_HSTS_INCLUDE_SUBDOMAINS", default=False)  # noqa: F405
SECURE_HSTS_PRELOAD = env_bool("DJANGO_HSTS_PRELOAD", default=False)  # noqa: F405
# La confianza en cabeceras de un proxy requiere configurar ese proxy explícitamente.
SECURE_PROXY_SSL_HEADER = None
EMAIL_BACKEND = os.environ.get("DJANGO_EMAIL_BACKEND", "django.core.mail.backends.smtp.EmailBackend")

DATABASES["default"]["CONN_MAX_AGE"] = 60  # noqa: F405
DATABASES["default"]["CONN_HEALTH_CHECKS"] = True  # noqa: F405
DATABASES["default"]["OPTIONS"]["sslmode"] = os.environ.get(  # noqa: F405
    "POSTGRES_SSLMODE", "require"
)
