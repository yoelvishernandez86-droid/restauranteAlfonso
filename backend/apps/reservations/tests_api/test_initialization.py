"""Restaurante sin inicializar: respuesta pública controlada y sin datos mock."""

from django.core.cache import cache
from django.test import TransactionTestCase, override_settings
from rest_framework.test import APIClient

from apps.tables.models import Restaurant
from core.persistence import _initialization_transaction

from .support import CONFIGURATION_URL, SLOTS_URL, UNLIMITED


@override_settings(PUBLIC_API_THROTTLE_RATES=UNLIMITED)
class PublicInitializationTests(TransactionTestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient(enforce_csrf_checks=True)

    def assert_unavailable(self):
        for path in (CONFIGURATION_URL, SLOTS_URL + "?date=2030-06-15&guest_count=2"):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json()["error"]["code"], "RESTAURANT_NOT_INITIALIZED")
            self.assertNotIn("tables", response.json())

    def test_absent_restaurant_is_not_replaced_by_defaults(self):
        self.assert_unavailable()

    def test_restaurant_without_active_configuration_is_not_replaced_by_defaults(self):
        with _initialization_transaction():
            Restaurant.objects.create(slug="alfonso", name="Alfonso")
        self.assert_unavailable()
