"""Aísla la selección del entorno y las garantías de producción sin leer .env real."""

import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.test import SimpleTestCase

from config.env import load_environment


SETTINGS_PROBE = """
import importlib
import json
import os
from pathlib import Path
import sys
from unittest.mock import patch

import config.env

config.env.BASE_DIR = Path(sys.argv[1])
original_secret = os.environ.get("DJANGO_SECRET_KEY")
if sys.argv[2] == "manage":
    with patch("django.core.management.execute_from_command_line"):
        importlib.import_module("manage").main()
else:
    importlib.import_module(sys.argv[2])

from django.conf import settings

print(json.dumps({
    "module": settings.SETTINGS_MODULE,
    "debug": settings.DEBUG,
    "hosts": settings.ALLOWED_HOSTS,
    "engine": settings.DATABASES["default"]["ENGINE"],
    "sslmode": settings.DATABASES["default"]["OPTIONS"].get("sslmode"),
    "session_secure": settings.SESSION_COOKIE_SECURE,
    "csrf_secure": settings.CSRF_COOKIE_SECURE,
    "https_redirect": settings.SECURE_SSL_REDIRECT,
    "proxy_header": settings.SECURE_PROXY_SSL_HEADER,
    "process_secret_preserved": settings.SECRET_KEY == original_secret,
}))
"""


class SettingsSecurityTests(SimpleTestCase):
    def probe(
        self,
        entrypoint="config.settings.production",
        *,
        overrides=None,
        unset=(),
        env_file="",
    ):
        # Las conexiones nunca se abren en estas comprobaciones de configuración.
        environment = {
            key: value for key, value in os.environ.items()
            if not key.startswith(("DJANGO_", "POSTGRES_"))
        }
        environment.update({
            "DJANGO_SETTINGS_MODULE": "config.settings.production",
            "DJANGO_SECRET_KEY": "test-only-settings-key-0123456789-ABCDEFGHIJKLMNOPQRSTUVWXYZ",
            "DJANGO_ALLOWED_HOSTS": "restaurant.example.test",
            "POSTGRES_DB": "settings_probe",
            "POSTGRES_USER": "settings_probe",
            "POSTGRES_PASSWORD": "test-only-settings-password",
            "POSTGRES_HOST": "127.0.0.1",
            "POSTGRES_PORT": "5432",
        })
        environment.update(overrides or {})
        for key in unset:
            environment.pop(key, None)

        with TemporaryDirectory(prefix="alfonso-settings-") as temporary_dir:
            (Path(temporary_dir) / ".env").write_text(env_file, encoding="utf-8")
            return subprocess.run(
                [sys.executable, "-c", SETTINGS_PROBE, temporary_dir, entrypoint],
                cwd=Path(__file__).resolve().parents[2],
                env=environment,
                capture_output=True,
                text=True,
                timeout=20,
                check=False,
            )

    def test_production_defaults_require_https_and_postgresql(self):
        result = self.probe()

        self.assertEqual(result.returncode, 0, result.stderr)
        settings = json.loads(result.stdout)
        self.assertFalse(settings["debug"])
        self.assertEqual(settings["hosts"], ["restaurant.example.test"])
        self.assertEqual(settings["engine"], "django.db.backends.postgresql")
        self.assertEqual(settings["sslmode"], "require")
        self.assertTrue(settings["session_secure"])
        self.assertTrue(settings["csrf_secure"])
        self.assertTrue(settings["https_redirect"])
        self.assertIsNone(settings["proxy_header"])
        self.assertTrue(settings["process_secret_preserved"])

    def test_unsafe_production_configuration_fails_before_serving(self):
        cases = [
            ({"DJANGO_DEBUG": "True"}, (), "DJANGO_DEBUG"),
            ({}, ("DJANGO_SECRET_KEY",), "DJANGO_SECRET_KEY"),
            ({"DJANGO_ALLOWED_HOSTS": "*"}, (), "DJANGO_ALLOWED_HOSTS"),
            ({}, ("DJANGO_ALLOWED_HOSTS",), "DJANGO_ALLOWED_HOSTS"),
        ]
        for overrides, unset, variable in cases:
            with self.subTest(variable=variable, overrides=overrides):
                result = self.probe(overrides=overrides, unset=unset)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("ImproperlyConfigured", result.stderr)
                self.assertIn(variable, result.stderr)

    def test_deployment_entries_default_to_production(self):
        for entrypoint in ("config.asgi", "config.wsgi"):
            with self.subTest(entrypoint=entrypoint):
                result = self.probe(entrypoint, unset=("DJANGO_SETTINGS_MODULE",))

                self.assertEqual(result.returncode, 0, result.stderr)
                settings = json.loads(result.stdout)
                self.assertEqual(settings["module"], "config.settings.production")
                self.assertFalse(settings["debug"])

    def test_management_entry_defaults_to_development(self):
        result = self.probe("manage", unset=("DJANGO_SETTINGS_MODULE",))

        self.assertEqual(result.returncode, 0, result.stderr)
        settings = json.loads(result.stdout)
        self.assertEqual(settings["module"], "config.settings.development")
        self.assertTrue(settings["debug"])

    def test_explicit_environment_selection_wins_over_local_file(self):
        result = self.probe(
            "config.asgi",
            env_file="DJANGO_SETTINGS_MODULE=config.settings.development\n"
            "DJANGO_SECRET_KEY=test-only-file-key-that-must-not-replace-process\n",
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        settings = json.loads(result.stdout)
        self.assertEqual(settings["module"], "config.settings.production")
        self.assertTrue(settings["process_secret_preserved"])

    def test_dotenv_fills_missing_values_without_overriding_process(self):
        with TemporaryDirectory(prefix="alfonso-dotenv-") as temporary_dir:
            directory = Path(temporary_dir)
            (directory / ".env").write_text(
                "ALFONSO_TEST_SHARED=from-file\n"
                "ALFONSO_TEST_FILE_ONLY=from-file\n",
                encoding="utf-8",
            )
            with patch("config.env.BASE_DIR", directory):
                with patch.dict(
                    os.environ, {"ALFONSO_TEST_SHARED": "process"}, clear=True,
                ):
                    load_environment()

                    self.assertEqual(os.environ["ALFONSO_TEST_SHARED"], "process")
                    self.assertEqual(os.environ["ALFONSO_TEST_FILE_ONLY"], "from-file")
