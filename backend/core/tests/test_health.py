"""Prueba disponibilidad, caída segura y política cerrada de la API."""

from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import InterfaceError, OperationalError
from django.test import TestCase, override_settings
from django.urls import path
from rest_framework.response import Response
from rest_framework.views import APIView


class ProtectedProbeView(APIView):
    """Vista exclusiva de pruebas que hereda la política global de DRF."""

    def get(self, request):
        return Response({"status": "authenticated"})


urlpatterns = [path("protected/", ProtectedProbeView.as_view())]


class HealthTests(TestCase):
    def test_anonymous_get_checks_real_database_and_does_not_cache_result(self):
        response = self.client.get("/api/health/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "database": "ok"})
        self.assertEqual(response["Cache-Control"], "no-store")

    def test_database_failures_return_service_unavailable_without_details(self):
        for error_type in (OperationalError, InterfaceError):
            with self.subTest(error_type=error_type.__name__):
                with patch(
                    "core.health.connection.cursor",
                    side_effect=error_type("private-database-host-and-password"),
                ):
                    response = self.client.get("/api/health/")

                self.assertEqual(response.status_code, 503)
                self.assertEqual(
                    response.json(),
                    {"status": "unavailable", "database": "unavailable"},
                )
                self.assertNotContains(
                    response, "private-database-host-and-password", status_code=503,
                )
                self.assertEqual(response["Cache-Control"], "no-store")

    def test_a_non_postgresql_backend_is_not_reported_as_healthy(self):
        with patch("core.health.connection.vendor", "sqlite"):
            response = self.client.get("/api/health/")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(
            response.json(), {"status": "unavailable", "database": "unavailable"},
        )

    def test_health_is_read_only(self):
        response = self.client.post("/api/health/", {"anything": "ignored"})

        self.assertEqual(response.status_code, 405)
        self.assertEqual(set(response["Allow"].split(", ")), {"GET", "HEAD", "OPTIONS"})

    def test_head_is_supported_without_a_response_body(self):
        response = self.client.head("/api/health/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b"")
        self.assertEqual(response["Cache-Control"], "no-store")


@override_settings(ROOT_URLCONF=__name__)
class DefaultApiPermissionsTests(TestCase):
    def test_anonymous_request_is_denied_by_default(self):
        response = self.client.get("/protected/")

        self.assertEqual(response.status_code, 403)

    def test_django_session_authenticates_the_custom_user(self):
        user = get_user_model().objects.create_user(
            username="session-probe", password="test-only-session-password",
        )
        self.client.force_login(user)

        response = self.client.get("/protected/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "authenticated"})
