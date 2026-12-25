#!/usr/bin/env python
"""Ejecuta comandos Django, con desarrollo como entorno local predeterminado."""

import os
import sys

from config.env import load_environment


def main():
    load_environment()
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.development")
    from django.core.management import execute_from_command_line

    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
