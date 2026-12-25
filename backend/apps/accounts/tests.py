"""Comprueba la identidad configurada contra el esquema PostgreSQL migrado."""

from django.apps import apps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import TestCase

from .models import User


class UserModelTests(TestCase):
    def test_custom_model_is_the_active_identity(self):
        self.assertEqual(settings.AUTH_USER_MODEL, "accounts.User")
        self.assertIs(get_user_model(), User)
        self.assertIs(apps.get_model("accounts", "User"), User)

    def test_regular_user_is_persisted_without_administrative_permissions(self):
        user = get_user_model().objects.create_user(
            username="cliente-prueba",
            email="cliente@example.test",
            password="test-only-user-password",
        )

        user.refresh_from_db()

        self.assertTrue(user.check_password("test-only-user-password"))
        self.assertNotEqual(user.password, "test-only-user-password")
        self.assertTrue(user.is_active)
        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)
        self.assertFalse(user.groups.exists())
        self.assertFalse(user.user_permissions.exists())

    def test_standard_superuser_manager_remains_available(self):
        user = get_user_model().objects.create_superuser(
            username="admin-prueba",
            email="admin@example.test",
            password="test-only-admin-password",
        )

        user.refresh_from_db()

        self.assertTrue(user.is_staff)
        self.assertTrue(user.is_superuser)
