"""CSRF incluso anónimo y límites configurables sin cabeceras proxy de confianza."""

from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APIClient

from apps.reservations.models import Reservation

from .support import CONFIGURATION_URL, CREATE_URL, PublicAPICase, UNLIMITED


class PublicSecurityTests(PublicAPICase):
    def test_authenticated_session_losing_its_user_cannot_replay_in_a_guest_scope(self):
        client, csrf = self.new_client(user=self.staff)
        self.assertEqual(self.post(key="authenticated-intent", client=client, csrf=csrf).status_code, 201)
        before = self.database_state()
        self.staff.is_active = False
        self.staff.save(update_fields=["is_active"])
        self.assert_error(self.post(key="authenticated-intent", client=client, csrf=csrf), 403, "SESSION_REQUIRED")
        self.assertEqual(self.database_state(), before)

    def test_new_guest_bootstrap_invalidates_token_of_a_lost_session_after_commit(self):
        self.assertEqual(self.post(key="original-session").status_code, 201)
        before = self.database_state()
        original_cookie = self.client.cookies["csrftoken"].value
        del self.client.cookies["sessionid"]
        response = self.client.get(CONFIGURATION_URL)
        self.assertEqual(response.status_code, 200)
        self.assertNotEqual(self.client.cookies["csrftoken"].value, original_cookie)
        # El POST conserva el token capturado antes de perder la sesión.
        self.assert_error(self.post(key="original-session"), 403, "CSRF_FAILED")
        self.assertEqual(self.database_state(), before)

    def test_anonymous_post_requires_csrf_even_with_a_valid_session(self):
        before = self.database_state()
        response = self.client.post(CREATE_URL, self.payload(), format="json", HTTP_IDEMPOTENCY_KEY="no-csrf")
        self.assert_error(response, 403, "CSRF_FAILED")
        self.assertEqual(self.database_state(), before)

    def test_authenticated_post_also_requires_csrf(self):
        client, _ = self.new_client(user=self.staff)
        self.assert_error(client.post(CREATE_URL, self.payload(), format="json", HTTP_IDEMPOTENCY_KEY="no-csrf"), 403, "CSRF_FAILED")

    def test_wrong_csrf_and_untrusted_origins_are_rejected(self):
        for headers in ({"HTTP_X_CSRFTOKEN": "x" * 32}, {"HTTP_X_CSRFTOKEN": self.csrf, "HTTP_ORIGIN": "https://evil.example"}):
            with self.subTest(headers=list(headers)):
                response = self.client.post(CREATE_URL, self.payload(), format="json", HTTP_IDEMPOTENCY_KEY="csrf", **headers)
                self.assert_error(response, 403, "CSRF_FAILED")
        self.assertEqual(Reservation.objects.count(), 0)

    def test_https_post_validates_origin_and_secure_referer(self):
        self.assert_error(self.post(secure=True), 403, "CSRF_FAILED")
        response = self.post(secure=True, HTTP_ORIGIN="https://testserver")
        self.assertEqual(response.status_code, 201, response.content)

    def test_valid_csrf_without_server_guest_session_cannot_choose_scope(self):
        client = APIClient(enforce_csrf_checks=True)
        client.cookies["csrftoken"] = self.client.cookies["csrftoken"].value
        response = self.post(client=client, HTTP_X_SESSION_ID="forged-scope")
        self.assert_error(response, 403, "SESSION_REQUIRED")
        self.assertEqual(Reservation.objects.count(), 0)

    def test_gets_are_public_and_global_permissions_stay_closed(self):
        from rest_framework.permissions import IsAuthenticated
        from rest_framework.settings import api_settings
        from core.public_api import PublicAPIView
        client = APIClient(enforce_csrf_checks=True)
        self.assertEqual(client.get(CONFIGURATION_URL).status_code, 200)
        self.assertEqual(self.slots().status_code, 200)
        self.assertEqual(self.tables().status_code, 200)
        self.assertEqual(api_settings.DEFAULT_PERMISSION_CLASSES, [IsAuthenticated])
        self.assertEqual(PublicAPIView.permission_classes, [IsAuthenticated])

    def test_read_rate_ignores_forged_forwarded_for(self):
        cache.clear()
        with override_settings(PUBLIC_API_THROTTLE_RATES={**UNLIMITED, "public_read": "1/min"}):
            self.assertEqual(self.client.get(CONFIGURATION_URL, HTTP_X_FORWARDED_FOR="1.2.3.4").status_code, 200)
            response = self.client.get(CONFIGURATION_URL, HTTP_X_FORWARDED_FOR="5.6.7.8")
            self.assert_error(response, 429, "RATE_LIMITED")
            self.assertGreaterEqual(int(response["Retry-After"]), 1)

    def test_creation_ip_limit_cannot_be_reset_by_new_session(self):
        other_client, other_csrf = self.new_client()
        cache.clear()
        with override_settings(PUBLIC_API_THROTTLE_RATES={**UNLIMITED, "reservation_create_ip": "1/min"}):
            self.assertEqual(self.post().status_code, 201)
            self.assert_error(self.post(client=other_client, csrf=other_csrf, HTTP_X_FORWARDED_FOR="8.8.8.8"), 429, "RATE_LIMITED")
        self.assertEqual(Reservation.objects.count(), 1)

    def test_guest_session_limit_survives_change_of_ip(self):
        cache.clear()
        with override_settings(PUBLIC_API_THROTTLE_RATES={**UNLIMITED, "reservation_create_actor": "1/min"}):
            self.assertEqual(self.post(REMOTE_ADDR="127.0.0.2").status_code, 201)
            self.assert_error(self.post(REMOTE_ADDR="127.0.0.3"), 429, "RATE_LIMITED")
        self.assertEqual(Reservation.objects.count(), 1)

    def test_authenticated_limit_applies_across_sessions(self):
        first, first_csrf = self.new_client(user=self.staff)
        second, second_csrf = self.new_client(user=self.staff)
        cache.clear()
        with override_settings(PUBLIC_API_THROTTLE_RATES={**UNLIMITED, "reservation_create_actor": "1/min"}):
            self.assertEqual(self.post(client=first, csrf=first_csrf).status_code, 201)
            self.assert_error(self.post(client=second, csrf=second_csrf), 429, "RATE_LIMITED")
        self.assertEqual(Reservation.objects.count(), 1)
