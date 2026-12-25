"""Verifica el servidor y las migraciones sobre PostgreSQL real, sin SQLite."""

from importlib import import_module

from django.apps import apps
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.db.migrations.recorder import MigrationRecorder
from django.test import TestCase
from django.urls import resolve
from django.utils import timezone

from core.health import HealthView


class BootstrapTests(TestCase):
    def test_application_entries_and_health_route_are_operational(self):
        self.assertTrue(apps.ready)
        self.assertTrue(callable(import_module("config.asgi").application))
        self.assertTrue(callable(import_module("config.wsgi").application))
        self.assertIs(resolve("/api/health/").func.view_class, HealthView)
        self.assertTrue(timezone.is_aware(timezone.now()))
        self.assertEqual(str(timezone.get_default_timezone()), "Atlantic/Canary")

    def test_database_connection_is_postgresql(self):
        self.assertEqual(connection.vendor, "postgresql")
        with connection.cursor() as cursor:
            cursor.execute("SELECT current_database(), 1")
            database_name, result = cursor.fetchone()

        self.assertEqual(database_name, connection.settings_dict["NAME"])
        self.assertEqual(result, 1)

    def test_all_migrations_including_custom_user_have_been_applied(self):
        applied = MigrationRecorder(connection).applied_migrations()
        self.assertIn(("accounts", "0001_initial"), applied)
        self.assertIn(("core", "0001_enable_btree_gist"), applied)
        self.assertIn(("auth", "0012_alter_user_first_name_max_length"), applied)

        executor = MigrationExecutor(connection)
        executor.loader.check_consistent_history(connection)
        self.assertEqual(
            executor.migration_plan(executor.loader.graph.leaf_nodes()), [],
        )

    def test_btree_gist_is_available_and_installed(self):
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT name FROM pg_available_extensions WHERE name = %s",
                ["btree_gist"],
            )
            self.assertEqual(cursor.fetchone(), ("btree_gist",))
            cursor.execute(
                "SELECT extname FROM pg_extension WHERE extname = %s",
                ["btree_gist"],
            )
            self.assertEqual(cursor.fetchone(), ("btree_gist",))
