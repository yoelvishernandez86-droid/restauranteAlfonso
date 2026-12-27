"""Clientes HTTP y fixtures persistidos; no se sustituye PostgreSQL por mocks."""

from uuid import uuid4

from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APIClient

from apps.reservations.models import IdempotencyRecord, Reservation, ReservationEvent, ResourceBlock, TableAllocation
from apps.reservations.tests_persistence.support import DAY, PersistenceCase
from apps.tables.models import Restaurant, RestaurantConfigurationVersion


CONFIGURATION_URL = "/api/v1/restaurant/configuration/"
SLOTS_URL = "/api/v1/availability/slots/"
TABLES_URL = "/api/v1/availability/tables/"
CREATE_URL = "/api/v1/reservations/"
UNLIMITED = {"public_read": None, "reservation_create_ip": None, "reservation_create_actor": None}


class PublicAPICase(PersistenceCase):
    def setUp(self):
        super().setUp()
        limits = override_settings(PUBLIC_API_THROTTLE_RATES=UNLIMITED)
        limits.enable()
        self.addCleanup(limits.disable)
        cache.clear()
        self.client, self.csrf = self.new_client()

    def new_client(self, *, user=None):
        client = APIClient(enforce_csrf_checks=True)
        if user is not None:
            client.force_login(user)
        response = client.get(CONFIGURATION_URL)
        self.assertEqual(response.status_code, 200, response.content)
        return client, response.json()["csrf_token"]

    def payload(self, **overrides):
        return {
            "date": DAY, "time": "13:00", "guest_count": 2,
            "preference": {"kind": "automatic"}, "name": " Nombre original ",
            "phone": "+34 (600) 123-456", "notes": "Observación",
            "expected_configuration_id": self.restaurant.active_configuration_id,
            **overrides,
        }

    def post(self, payload=None, *, key=None, client=None, csrf=None, **headers):
        return (client or self.client).post(
            CREATE_URL, payload if payload is not None else self.payload(), format="json",
            HTTP_X_CSRFTOKEN=csrf or self.csrf, HTTP_IDEMPOTENCY_KEY=key or uuid4().hex, **headers,
        )

    def tables(self, **overrides):
        return self.client.get(TABLES_URL, {
            "date": DAY, "time": "13:00", "guest_count": 2, "preference": "automatic", **overrides,
        })

    def slots(self, **overrides):
        return self.client.get(SLOTS_URL, {"date": DAY, "guest_count": 2, **overrides})

    def database_state(self):
        return {model._meta.label: list(model.objects.order_by("pk").values()) for model in (
            Restaurant, RestaurantConfigurationVersion, Reservation, ResourceBlock,
            TableAllocation, ReservationEvent, IdempotencyRecord,
        )}

    def assert_error(self, response, status, code):
        self.assertEqual(response.status_code, status, response.content)
        self.assertEqual(response.json()["error"]["code"], code)
        self.assertEqual(set(response.json()["error"]), {"code", "message", "fields"})
        self.assertEqual(response["Cache-Control"], "no-store")
