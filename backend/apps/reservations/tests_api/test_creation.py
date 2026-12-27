"""Altas HTTP, identidad de sesión, resultado original y atomicidad real."""

from dataclasses import replace
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import OperationalError, connection

from apps.reservations.models import IdempotencyRecord, Reservation, ReservationEvent, ResourceBlock, TableAllocation
from apps.reservations.services import cancel_reservation, reschedule_reservation, ReservationSelection
from apps.reservations.tests_persistence.support import DAY
from apps.tables.selectors import configuration_to_domain
from core.public_api import GUEST_SESSION_KEY

from .support import CONFIGURATION_URL, PublicAPICase


class PublicCreationTests(PublicAPICase):
    def test_guest_confirmation_is_committed_complete_and_public(self):
        previous_revision = self.restaurant.availability_revision
        response = self.post()
        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()
        self.assertEqual(set(data), {"id", "confirmation_code", "status", "guest_count", "starts_at", "ends_at",
                                     "duration_minutes", "local_date", "local_time", "time_zone", "start_utc_offset_seconds", "end_utc_offset_seconds", "table_ids", "zone", "configuration_id", "revision"})
        booking = Reservation.objects.get(pk=data["id"])
        self.assertEqual((booking.customer_user_id, booking.created_by_id, booking.origin), (None, None, "online"))
        self.assertEqual((data["status"], data["revision"], data["duration_minutes"]), ("confirmed", 1, 90))
        self.assertEqual(data["starts_at"], "2030-06-15T12:00:00+00:00")
        self.assertEqual(data["ends_at"], "2030-06-15T13:30:00+00:00")
        self.assertEqual(data["confirmation_code"], booking.public_code)
        self.assertEqual(data["table_ids"], list(booking.resource_block.allocations.order_by("position").values_list("table__engine_id", flat=True)))
        self.assertEqual(data["zone"], booking.assigned_zone)
        self.assertEqual(booking.normalized_phone, "+34600123456")
        self.assertEqual((booking.original_name, booking.original_phone), (self.payload()["name"], self.payload()["phone"]))
        self.assertEqual((booking.contact_name, booking.contact_phone, booking.notes), (booking.original_name, booking.original_phone, "Observación"))
        self.assertEqual(booking.events.count(), 1)
        self.assertEqual(IdempotencyRecord.objects.get().scope, f"session:{self.client.session[GUEST_SESSION_KEY]}")
        self.assertFalse(connection.in_atomic_block)
        self.restaurant.refresh_from_db()
        self.assertEqual(self.restaurant.availability_revision, previous_revision + 1)

    def test_authenticated_user_comes_only_from_django_session_and_can_correct_contact(self):
        user = get_user_model().objects.create_user(username="cliente", first_name="Perfil")
        client, csrf = self.new_client(user=user)
        response = self.post(self.payload(name="Contacto corregido"), client=client, csrf=csrf)
        self.assertEqual(response.status_code, 201, response.content)
        booking = Reservation.objects.get()
        self.assertEqual((booking.customer_user_id, booking.created_by_id), (user.pk, user.pk))
        self.assertEqual(booking.contact_name, "Contacto corregido")
        user.refresh_from_db()
        self.assertEqual(user.first_name, "Perfil")

    def test_staff_online_reservation_cannot_bypass_online_advance(self):
        client, csrf = self.new_client(user=self.staff)
        with patch("django.utils.timezone.now", return_value=self.create(time="14:00").starts_at - timedelta(minutes=15)):
            self.assert_error(self.post(self.payload(time="14:00"), client=client, csrf=csrf), 400, "INVALID_TIME")
        response = self.post(client=client, csrf=csrf)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(Reservation.objects.get(pk=response.json()["id"]).origin, "online")

    def test_all_forbidden_fields_are_rejected_for_guests_and_staff(self):
        staff_client, staff_csrf = self.new_client(user=self.staff)
        before = self.database_state()
        for field in ("customer_user", "customer_user_id", "created_by", "origin", "bypass_advance", "status",
                      "reference", "configuration", "assignment", "table_ids", "total_chairs", "is_staff"):
            for client, csrf in ((self.client, self.csrf), (staff_client, staff_csrf)):
                with self.subTest(field=field, authenticated=client is staff_client):
                    response = self.post(self.payload(**{field: 1}), client=client, csrf=csrf)
                    self.assert_error(response, 400, "INVALID_INPUT")
                    self.assertEqual(response.json()["error"]["fields"][field][0]["code"], "unknown")
        self.assertEqual(self.database_state(), before)

    def test_multitable_confirmation_preserves_domain_order(self):
        response = self.post(self.payload(guest_count=8, preference={"kind": "specific", "table_id": 2}))
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["table_ids"], [2, 1, 4])
        self.assertEqual((ResourceBlock.objects.count(), ReservationEvent.objects.count()), (1, 1))
        self.assertEqual(TableAllocation.objects.count(), 3)

    def test_same_idempotency_key_replays_exact_bytes_without_duplicate_rows(self):
        first = self.post(key="retry")
        second = self.post(key="retry")
        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertEqual(second.content, first.content)
        self.assertEqual((Reservation.objects.count(), IdempotencyRecord.objects.count(), ReservationEvent.objects.count()), (1, 1, 1))

    def test_idempotent_response_is_original_after_modification_and_configuration_change(self):
        payload = self.payload()
        first = self.post(payload, key="original")
        booking = Reservation.objects.get()
        reschedule_reservation(self.restaurant.pk, booking.pk, ReservationSelection(DAY, "15:00", 3), **self.command_kwargs())
        configuration = configuration_to_domain(self.restaurant.active_configuration)
        self.activate(replace(configuration, reservation=replace(configuration.reservation, duration_minutes=120)))
        replay = self.post(payload, key="original")
        self.assertEqual(replay.status_code, 201, replay.content)
        self.assertEqual(replay.content, first.content)
        booking.refresh_from_db()
        self.assertEqual((booking.revision, booking.local_time, booking.guest_count), (2, "15:00", 3))

    def test_cancelled_reservation_retry_still_returns_original_confirmation(self):
        first = self.post(key="original")
        booking = Reservation.objects.get()
        cancel_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs())
        self.assertEqual(self.post(key="original").content, first.content)
        booking.refresh_from_db()
        self.assertEqual(booking.status, "cancelled")

    def test_key_reused_with_different_content_is_conflict_and_does_not_change_state(self):
        self.assertEqual(self.post(key="reused").status_code, 201)
        before = self.database_state()
        self.assert_error(self.post(self.payload(guest_count=3), key="reused"), 409, "IDEMPOTENCY_KEY_REUSED")
        self.assertEqual(self.database_state(), before)

    def test_keys_are_isolated_between_server_sessions_not_headers(self):
        other_client, other_csrf = self.new_client()
        self.assertNotEqual(other_client.session[GUEST_SESSION_KEY], self.client.session[GUEST_SESSION_KEY])
        first = self.post(key="shared", HTTP_X_SESSION_ID="forged")
        second = self.post(key="shared", client=other_client, csrf=other_csrf, HTTP_X_SESSION_ID="forged")
        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertNotEqual(first.json()["id"], second.json()["id"])
        self.assertEqual(len(set(IdempotencyRecord.objects.values_list("scope", flat=True))), 2)

    def test_authenticated_idempotency_scope_is_shared_across_own_sessions(self):
        first_client, first_csrf = self.new_client(user=self.staff)
        second_client, second_csrf = self.new_client(user=self.staff)
        first = self.post(key="account", client=first_client, csrf=first_csrf)
        second = self.post(key="account", client=second_client, csrf=second_csrf)
        self.assertEqual(first.content, second.content)
        self.assertEqual(IdempotencyRecord.objects.get().scope, f"user:{self.staff.pk}")

    def test_configuration_changed_between_availability_and_creation_rejects_without_consuming_key(self):
        payload = self.payload()
        self.assertEqual(self.slots().status_code, 200)
        configuration = configuration_to_domain(self.restaurant.active_configuration)
        self.activate(replace(configuration, reservation=replace(configuration.reservation, duration_minutes=120)))
        before = self.database_state()
        self.assert_error(self.post(payload, key="changed"), 409, "CONFIGURATION_CHANGED")
        self.assertEqual(self.database_state(), before)
        payload["expected_configuration_id"] = self.restaurant.active_configuration_id
        self.assertEqual(self.post(payload, key="changed").status_code, 201)

    def test_failures_of_each_persistence_stage_leave_no_partial_rows(self):
        before = self.database_state()
        for manager, method in ((TableAllocation.objects, "bulk_create"), (ReservationEvent.objects, "create"),
                                 (IdempotencyRecord.objects, "create")):
            with self.subTest(stage=manager.model.__name__), patch.object(manager, method, side_effect=RuntimeError("private contact / SQL")):
                response = self.post(key="retry-rollback")
                self.assert_error(response, 500, "INTERNAL_ERROR")
                self.assertNotIn("private", response.content.decode())
            self.assertEqual(self.database_state(), before)
        self.assertEqual(self.post(key="retry-rollback").status_code, 201)

    def test_commit_failure_is_not_reported_as_confirmation(self):
        before = self.database_state()
        with patch.object(connection, "commit", side_effect=OperationalError("private database details")):
            response = self.post(key="commit-failure")
        self.assert_error(response, 503, "INFRASTRUCTURE_UNAVAILABLE")
        self.assertEqual(self.database_state(), before)
        self.assertEqual(self.post(key="commit-failure").status_code, 201)

    def test_request_atomic_setting_cannot_delay_commit_past_confirmation(self):
        with patch.dict(connection.settings_dict, {"ATOMIC_REQUESTS": True}):
            self.assertEqual(self.client.get(CONFIGURATION_URL).status_code, 200)
            response = self.post()
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(Reservation.objects.get(pk=response.json()["id"]).status, "confirmed")
        self.assertFalse(connection.in_atomic_block)
