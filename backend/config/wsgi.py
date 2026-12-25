"""Entrada WSGI compatible con Waitress, sin depender de runserver."""

import os

from django.core.wsgi import get_wsgi_application

from config.env import load_environment

load_environment()
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.production")
application = get_wsgi_application()
