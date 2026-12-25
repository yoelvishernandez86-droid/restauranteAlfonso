"""Entrada ASGI; el despliegue usa producción salvo selección explícita."""

import os

from django.core.asgi import get_asgi_application

from config.env import load_environment

load_environment()
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.production")
application = get_asgi_application()
