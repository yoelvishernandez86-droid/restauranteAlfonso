"""Integración de identidades, CSRF, autogestión y concurrencia con PostgreSQL real."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from importlib import import_module
from threading import Barrier
from unittest.mock import patch
from urllib.parse import parse_qs
from uuid import uuid4

from django.apps import apps
from django.contrib.auth.models import Permission
from django.contrib.auth.tokens import default_token_generator
from django.core import mail
from django.db import IntegrityError, connection, connections, transaction
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.reservations import services as reservations
from apps.reservations.models import IdempotencyRecord, NoShowCorrection, Reservation, ReservationEvent
from apps.reservations.tests_api.support import PublicAPICase
from apps.reservations.tests_persistence.support import DAY, REFERENCE, small_configuration
from core.actors import ActorContext
from .models import InstitutionalDevice, User
from .services import DEVICE_SESSION_KEY, profile_data
from .tokens import email_verification_token

ROOT = "/api/v1/accounts/"
PASSWORD = "A-test-only-passphrase-283!"
OTHER_PASSWORD = "Another-test-passphrase-984!"


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
                   PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class AccountsIntegrationTests(PublicAPICase):
    def setUp(self):
        super().setUp()
        self.csrf = self.client.get(ROOT + "session/").json()["csrf_token"]

    def request(self, path, values, *, client=None, csrf=None, key=None, prefix=ROOT):
        return (client or self.client).post(prefix + path + "/", values, format="json",
            HTTP_X_CSRFTOKEN=csrf or self.csrf, HTTP_IDEMPOTENCY_KEY=key or uuid4().hex)

    def registration(self, **overrides):
        return {"full_name": "Carlos Pérez López", "mobile": "+34 600 123 456", "email": "Carlos@Example.Test",
                "password": PASSWORD, "password_confirmation": PASSWORD, **overrides}

    def customer(self, email="customer@example.test"):
        return User.objects.create_user(username=uuid4().hex, email=email, password=PASSWORD,
            first_name="Carlos", last_name="Pérez López", mobile="+34 600 123 456", email_verified_at=REFERENCE)

    def manager(self):
        user = User.objects.create_user(username="encargado-fase3", email="manager@example.test", password=PASSWORD, identity_kind="manager")
        user.user_permissions.add(*Permission.objects.filter(codename__in=["operate_reservation", "view_reservation_history",
            "manage_institutional_access", "view_customer_accounts", "correct_no_show"]))
        return user

    def email_token(self):
        fragment = mail.outbox[-1].body.split("#", 1)[1].split()[0]
        return {key: values[0] for key, values in parse_qs(fragment).items()}

    def sign_in(self, user=None):
        user = user or self.customer()
        response = self.request("login", {"email": user.email.upper(), "password": PASSWORD})
        self.assertEqual(response.status_code, 201, response.content)
        self.csrf = response.json()["csrf_token"]
        return user

    def booked(self, user=None, **kwargs):
        return self.create(context=ActorContext(user=user or self.customer()), **kwargs)

    def test_registration_verification_login_and_public_role_injection(self):
        bad = self.request("register", self.registration(identity_kind="manager"))
        self.assert_error(bad, 400, "INVALID_INPUT")
        response = self.request("register", self.registration())
        self.assertEqual(response.status_code, 201)
        user = User.objects.get(email="carlos@example.test")
        self.assertEqual(user.identity_kind, "customer")
        self.assertFalse(user.is_staff or user.is_superuser or user.user_permissions.exists() or user.groups.exists())
        self.assertTrue(user.check_password(PASSWORD))
        self.assertNotEqual(user.password, PASSWORD)
        self.assertEqual((user.get_full_name(), user.mobile), ("Carlos Pérez López", "+34 600 123 456"))
        self.assert_error(self.request("login", {"email": user.email, "password": PASSWORD}), 403, "INVALID_CREDENTIALS")
        token = self.email_token()
        self.assertEqual(self.request("verify-email", token).status_code, 201)
        self.assert_error(self.request("verify-email", token), 400, "TOKEN_INVALID")
        self.sign_in(user)
        self.assertEqual(self.client.get(ROOT + "profile/").json()["id"], user.pk)

    def test_duplicate_normalized_email_and_shared_mobile_are_not_shared_identity(self):
        self.request("register", self.registration())
        duplicate = self.request("register", self.registration(email=" CARLOS@EXAMPLE.TEST "))
        self.assertEqual(duplicate.status_code, 201)
        self.assertEqual(User.objects.filter(email="carlos@example.test").count(), 1)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(self.request("register", self.registration(email="different@example.test")).status_code, 201)
        self.assertEqual(User.objects.filter(mobile="+34 600 123 456").count(), 2)
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.create(username="db-duplicate", email="carlos@example.test")
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.filter(email="different@example.test").update(email=" CARLOS@EXAMPLE.TEST ")

    def test_password_validation_csrf_and_strict_requests(self):
        self.assert_error(self.request("register", self.registration(password_confirmation="incorrect")), 400, "INVALID_INPUT")
        self.assert_error(self.request("register", self.registration(password="123", password_confirmation="123")), 400, "INVALID_INPUT")
        response = self.client.post(ROOT + "register/", self.registration(), format="json")
        self.assert_error(response, 403, "CSRF_FAILED")
        self.assert_error(self.request("register", self.registration(mobile=1234)), 400, "INVALID_INPUT")
        self.assert_error(self.request("register", self.registration(customer_user_id=1)), 400, "INVALID_INPUT")

    def test_expired_email_token_and_resend_invalidate_old_links(self):
        self.request("register", self.registration())
        original = self.email_token()
        with patch.object(email_verification_token, "_now", return_value=email_verification_token._now() + timedelta(seconds=3601)):
            self.assert_error(self.request("verify-email", original), 400, "TOKEN_INVALID")
        self.request("resend-verification", {"email": "carlos@example.test"})
        self.assert_error(self.request("verify-email", original), 400, "TOKEN_INVALID")
        self.assertEqual(self.request("verify-email", self.email_token()).status_code, 201)

    def test_generic_login_recovery_and_limits(self):
        user = self.customer()
        wrong = self.request("login", {"email": user.email, "password": "wrong"})
        unknown = self.request("login", {"email": "unknown@example.test", "password": "wrong"})
        self.assertEqual(wrong.content, unknown.content)
        existing = self.request("password-reset", {"email": user.email})
        absent = self.request("password-reset", {"email": "unknown@example.test"})
        self.assertEqual(existing.content, absent.content)
        with override_settings(PUBLIC_API_THROTTLE_RATES={"account_auth": "1/min"}):
            self.assertEqual(self.request("login", {"email": "x@example.test", "password": "wrong"}).status_code, 403)
            self.assert_error(self.request("login", {"email": "y@example.test", "password": "wrong"}), 429, "RATE_LIMITED")

    def test_reset_expiration_reuse_and_invalidation_of_existing_sessions(self):
        user = self.sign_in()
        self.request("password-reset", {"email": user.email})
        token = self.email_token()
        body = {**token, "password": OTHER_PASSWORD, "password_confirmation": OTHER_PASSWORD}
        with patch.object(default_token_generator, "_now", return_value=default_token_generator._now() + timedelta(seconds=3601)):
            self.assert_error(self.request("password-reset/confirm", body), 400, "TOKEN_INVALID")
        self.assertEqual(self.request("password-reset/confirm", body).status_code, 201)
        fresh = self.client.get(ROOT + "session/").json()["csrf_token"]
        self.assert_error(self.request("password-reset/confirm", body, csrf=fresh), 400, "TOKEN_INVALID")
        self.assertFalse(self.client.get(ROOT + "session/").json()["authenticated"])
        user.refresh_from_db(); self.assertTrue(user.check_password(OTHER_PASSWORD))

    def test_profile_email_change_and_password_change_keep_contacts_and_sessions_separate(self):
        user = self.sign_in(); booking = self.booked(user)
        self.assertEqual(self.request("profile", {"full_name": "Carlos Nuevo", "mobile": "+34 611 222 333"}).status_code, 201)
        booking.refresh_from_db(); self.assertEqual(booking.contact_phone, "+34 600 123 456")
        self.assertEqual(self.request("email-change", {"email": "new@example.test", "current_password": PASSWORD}).status_code, 201)
        user.refresh_from_db(); self.assertEqual(user.email, "customer@example.test")
        self.assertEqual(self.request("verify-email", self.email_token()).status_code, 201)
        user.refresh_from_db(); self.assertEqual((user.email, user.pending_email), ("new@example.test", ""))
        change = self.request("password-change", {"current_password": PASSWORD, "password": OTHER_PASSWORD, "password_confirmation": OTHER_PASSWORD})
        self.assertEqual(change.status_code, 201, change.content)
        self.csrf = change.json()["csrf_token"]
        self.assertTrue(self.client.get(ROOT + "session/").json()["authenticated"])
        self.assertEqual(self.request("logout", {}).status_code, 201)
        self.assert_error(self.client.get(ROOT + "profile/"), 403, "PERMISSION_DENIED")

    def test_owned_creation_contact_snapshot_no_retrospective_link_and_arbitrary_owner_rejected(self):
        anonymous = self.create()
        user = self.sign_in()
        response = self.post(self.payload(name="María Pérez", phone="+34 622 333 444", time="15:00"), csrf=self.csrf)
        self.assertEqual(response.status_code, 201)
        booking = Reservation.objects.get(pk=response.json()["id"])
        self.assertEqual((booking.customer_user_id, booking.contact_name), (user.pk, "María Pérez"))
        user.refresh_from_db(); self.assertEqual((user.get_full_name(), user.mobile), ("Carlos Pérez López", "+34 600 123 456"))
        anonymous.refresh_from_db(); self.assertIsNone(anonymous.customer_user_id)
        self.assert_error(self.post(self.payload(customer_user_id=user.pk), csrf=self.csrf), 400, "INVALID_INPUT")
        self.assertEqual([r["id"] for r in self.client.get(ROOT + "reservations/").json()["reservations"]], [str(booking.pk)])

    def test_foreign_ids_codes_queries_and_mutations_never_expose_reservations(self):
        foreign = self.booked(); self.sign_in(self.customer("other@example.test"))
        for path in [f"reservations/{foreign.pk}/", f"reservations/{uuid4()}/", f"reservations/{foreign.public_code}/",
                     f"availability/slots/?date={DAY}&guest_count=2&reservation_id={foreign.pk}"]:
            response = self.client.get(ROOT + path)
            self.assertEqual(response.status_code, 404)
            self.assertNotIn(foreign.contact_phone.encode(), response.content)
        self.assert_error(self.request(f"reservations/{foreign.pk}/edit", self.payload(expected_revision=1)), 404, "NOT_FOUND")
        self.assert_error(self.request(f"reservations/{foreign.pk}/cancel", {"expected_revision": 1}), 404, "NOT_FOUND")

    def test_self_modification_excludes_own_resources_preserves_owner_and_profile(self):
        self.activate(small_configuration(max_reservations_per_slot=10))
        user = self.sign_in(); booking = self.booked(user, table=1)
        body = self.payload(name="María Pérez", phone="+34 622 333 444", expected_revision=1, preference={"kind": "specific", "table_id": 1})
        result = self.request(f"reservations/{booking.pk}/edit", body, key="edit-once")
        self.assertEqual(result.status_code, 201, result.content)
        replay = self.request(f"reservations/{booking.pk}/edit", body, key="edit-once")
        self.assertEqual(result.json()["revision"], replay.json()["revision"])
        booking.refresh_from_db(); user.refresh_from_db()
        self.assertEqual((booking.customer_user_id, booking.contact_name, booking.original_name), (user.pk, "María Pérez", " Nombre original "))
        self.assertEqual(user.get_full_name(), "Carlos Pérez López")
        self.assertEqual((booking.revision, booking.events.count()), (2, 2))

    def test_failed_edit_is_atomic_and_exact_original_hour_limit_is_inclusive(self):
        user = self.sign_in(); booking = self.booked(user)
        body = self.payload(time="15:00", expected_revision=1)
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(hours=1) + timedelta(microseconds=1)):
            self.assert_error(self.request(f"reservations/{booking.pk}/edit", body), 409, "CUSTOMER_EDIT_TOO_LATE")
        booking.refresh_from_db(); self.assertEqual((booking.local_time, booking.revision, booking.events.count()), ("13:00", 1, 1))
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(hours=1)):
            self.assertEqual(self.request(f"reservations/{booking.pk}/edit", body).status_code, 201)

    def test_new_start_must_also_respect_the_exact_advance_and_conflicts_rollback(self):
        user = self.sign_in(); booking = self.booked(user, time="15:00", table=1)
        self.create(time="13:00", table=2)
        before = reservations.reservation_snapshot(booking)
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(hours=2)):
            response = self.request(f"reservations/{booking.pk}/edit", self.payload(time="13:00", expected_revision=1))
            self.assertEqual(response.status_code, 400)
        booking.refresh_from_db(); self.assertEqual(reservations.reservation_snapshot(booking), before)
        conflict = self.request(f"reservations/{booking.pk}/edit", self.payload(time="13:00", expected_revision=1,
            preference={"kind": "specific", "table_id": 2}))
        self.assert_error(conflict, 409, "REQUESTED_TABLE_UNAVAILABLE")
        booking.refresh_from_db(); self.assertEqual(reservations.reservation_snapshot(booking), before)
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(hours=2)):
            valid = self.request(f"reservations/{booking.pk}/edit", self.payload(time="14:00", expected_revision=1))
            self.assertEqual(valid.status_code, 201, valid.content)

    def test_cancel_under_one_hour_until_exact_start_keeps_history_and_has_no_absence(self):
        user = self.sign_in(); booking = self.booked(user)
        body = {"expected_revision": 1}
        with patch("django.utils.timezone.now", return_value=booking.starts_at - timedelta(microseconds=1)):
            response = self.request(f"reservations/{booking.pk}/cancel", body, key="cancel-once")
            self.assertEqual(response.status_code, 201)
        with patch("django.utils.timezone.now", return_value=booking.starts_at):
            self.assertEqual(self.request(f"reservations/{booking.pk}/cancel", body, key="cancel-once").status_code, 201)
        booking.refresh_from_db(); self.assertEqual(booking.status, "cancelled")
        self.assertFalse(booking.resource_block.blocks_availability)
        self.assertEqual(profile_data(user)["no_show_count"], 0)
        self.assertEqual(self.client.get(ROOT + "reservations/?view=history").json()["reservations"][0]["id"], str(booking.pk))

    def test_cancel_at_start_and_incompatible_state_are_rejected(self):
        user = self.sign_in(); booking = self.booked(user)
        with patch("django.utils.timezone.now", return_value=booking.starts_at):
            self.assert_error(self.request(f"reservations/{booking.pk}/cancel", {"expected_revision": 1}), 409, "CUSTOMER_CANCEL_TOO_LATE")
        reservations.arrive_reservation(self.restaurant.pk, booking.pk, **self.command_kwargs())
        self.assert_error(self.request(f"reservations/{booking.pk}/cancel", {"expected_revision": 2}), 409, "INVALID_TRANSITION")
        self.assert_error(self.request(f"reservations/{booking.pk}/edit", self.payload(expected_revision=2)), 409, "INVALID_TRANSITION")

    def test_login_and_logout_cannot_rescope_an_uncertain_creation(self):
        body = self.payload(); original = self.post(body, key="uncertain-anonymous")
        self.assertEqual(original.status_code, 201)
        old_csrf = self.csrf; self.sign_in()
        self.assert_error(self.post(body, csrf=old_csrf, key="uncertain-anonymous"), 403, "CSRF_FAILED")
        auth_csrf = self.csrf
        self.assertEqual(self.request("logout", {}).status_code, 201)
        self.assert_error(self.post(body, csrf=auth_csrf, key="uncertain-anonymous"), 403, "CSRF_FAILED")
        self.assertEqual(Reservation.objects.count(), 1)

    def test_absence_derived_from_events_retries_anonymous_and_manager_correction(self):
        user = self.customer(); booking = self.booked(user); anonymous = self.create(table=2)
        self.assertEqual(profile_data(user)["no_show_count"], 0)
        kwargs = dict(context=self.context, expected_revision=1, idempotency_key="absence-once")
        with patch("django.utils.timezone.now", return_value=booking.starts_at):
            reservations.mark_no_show(self.restaurant.pk, booking.pk, **kwargs)
            reservations.mark_no_show(self.restaurant.pk, booking.pk, **kwargs)
            reservations.mark_no_show(self.restaurant.pk, anonymous.pk, **self.command_kwargs())
        self.assertEqual(profile_data(user)["no_show_count"], 1)
        manager = self.manager()
        kwargs = dict(context=ActorContext(user=manager), expected_revision=2, idempotency_key="correction-once", reason="Llegada registrada en otra mesa")
        first = reservations.correct_no_show(self.restaurant.pk, booking.pk, **kwargs)
        second = reservations.correct_no_show(self.restaurant.pk, booking.pk, **kwargs)
        self.assertEqual(first, second)
        self.assertEqual(profile_data(user)["no_show_count"], 0)
        booking.refresh_from_db(); self.assertEqual((booking.status, booking.revision), ("no_show", 3))
        self.assertFalse(booking.resource_block.blocks_availability)
        correction = NoShowCorrection.objects.get(absence_event__reservation=booking)
        self.assertEqual((correction.correction_event.actor_id, correction.correction_event.reason), (manager.pk, kwargs["reason"]))
        self.assertEqual(booking.events.count(), 3)
        with self.assertRaises(IntegrityError), transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("DELETE FROM reservations_noshowcorrection WHERE id = %s", [correction.pk])

    def test_only_manager_can_correct_and_justification_is_required(self):
        user = self.sign_in(); booking = self.booked(user)
        with patch("django.utils.timezone.now", return_value=booking.starts_at):
            reservations.mark_no_show(self.restaurant.pk, booking.pk, **self.command_kwargs())
        for actor in (self.staff, user):
            with self.assertRaises(Exception) as caught:
                reservations.correct_no_show(self.restaurant.pk, booking.pk, context=ActorContext(user=actor), expected_revision=2, idempotency_key=uuid4().hex, reason="Error")
            self.assertEqual(type(caught.exception).__name__, "PermissionDenied")
        with self.assertRaises(Exception) as caught:
            reservations.correct_no_show(self.restaurant.pk, booking.pk, context=ActorContext(user=self.manager()), expected_revision=2, idempotency_key=uuid4().hex, reason=" ")
        self.assertEqual(caught.exception.code, "REASON_REQUIRED")
        self.assertEqual(profile_data(user)["no_show_count"], 1)

    def test_institutional_authorization_revocation_separate_manager_session_and_stable_recovery(self):
        manager = self.manager(); tablet = APIClient(enforce_csrf_checks=True)
        initial = tablet.get("/api/v1/staff/session/").json()
        authorized = self.request("login", {"username": manager.email, "password": PASSWORD}, client=tablet, csrf=initial["csrf_token"], prefix="/api/v1/staff/")
        self.assertEqual(authorized.status_code, 201, authorized.content)
        staff_session = authorized.json(); technical_id = staff_session["user"]["id"]
        self.assertNotEqual(technical_id, manager.pk)
        self.assertFalse(staff_session["user"]["can_view_history"])
        technical = User.objects.get(pk=technical_id)
        self.assertEqual(technical.identity_kind, "institutional"); self.assertFalse(technical.has_usable_password())
        body = self.payload(origin="phone")
        first = self.request("reservations", body, client=tablet, csrf=staff_session["csrf_token"], key="device-uncertain", prefix="/api/v1/staff/")
        self.assertEqual(first.status_code, 201, first.content)
        manager_csrf = tablet.get("/api/v1/manager/session/").json()["csrf_token"]
        admin_login = self.request("login", {"email": manager.email, "password": PASSWORD}, client=tablet, csrf=manager_csrf, prefix="/api/v1/manager/")
        self.assertEqual(admin_login.status_code, 201, admin_login.content)
        self.assertEqual(tablet.get("/api/v1/staff/session/").json()["user"]["id"], technical_id)
        device = InstitutionalDevice.objects.get(user=technical)
        revoked = self.request(f"devices/{device.pk}/revoke", {}, client=tablet, csrf=admin_login.json()["csrf_token"], prefix="/api/v1/manager/")
        self.assertEqual(revoked.status_code, 201)
        self.assert_error(tablet.get("/api/v1/staff/agenda/"), 403, "PERMISSION_DENIED")
        self.assertFalse(tablet.get("/api/v1/accounts/session/").json()["authenticated"])
        csrf = tablet.get("/api/v1/staff/session/").json()["csrf_token"]
        restored = self.request("login", {"username": manager.email, "password": PASSWORD}, client=tablet, csrf=csrf, prefix="/api/v1/staff/")
        # La sesión que Django invalida debe conservar el vínculo de dispositivo.
        self.assertEqual(restored.status_code, 201, restored.content)
        self.assertEqual(restored.json()["user"]["id"], technical_id)
        replay = self.request("reservations", body, client=tablet, csrf=restored.json()["csrf_token"], key="device-uncertain", prefix="/api/v1/staff/")
        self.assertEqual(first.content, replay.content)
        self.assertEqual((InstitutionalDevice.objects.count(), Reservation.objects.count()), (1, 1))

    def test_customer_and_operational_credentials_cannot_authorize_or_enter_manager_session(self):
        customer = self.customer()
        for prefix, body in [("/api/v1/staff/", {"username": customer.username, "password": PASSWORD}),
                             ("/api/v1/manager/", {"email": customer.email, "password": PASSWORD})]:
            token = self.client.get(prefix + "session/").json()["csrf_token"]
            self.assert_error(self.request("login", body, csrf=token, prefix=prefix), 403, "INVALID_CREDENTIALS")
        self.assert_error(self.client.get("/api/v1/manager/devices/"), 403, "PERMISSION_DENIED")

    def test_concurrent_customer_cancel_and_staff_arrival_have_one_winner(self):
        user = self.customer(); booking = self.booked(user); barrier = Barrier(2)
        def act(customer):
            connections.close_all()
            try:
                barrier.wait(timeout=10)
                operation = reservations.cancel_reservation if customer else reservations.arrive_reservation
                return operation(self.restaurant.pk, booking.pk, expected_revision=1, context=ActorContext(user=user if customer else self.staff), idempotency_key=uuid4().hex, **({"customer": True} if customer else {})).snapshot["status"]
            except Exception as error:
                return getattr(error, "code", type(error).__name__)
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(act, [True, False]))
        self.assertEqual(outcomes.count("RESERVATION_CHANGED"), 1)
        self.assertEqual(sum(value in ("cancelled", "arrived") for value in outcomes), 1)
        booking.refresh_from_db(); reservations.validate_reservation_projection(booking)
        self.assertEqual((booking.revision, booking.events.count()), (2, 2))

    def test_phase2_upgrade_preserves_ids_owners_events_and_normalizes_email(self):
        from django.db.migrations.executor import MigrationExecutor
        user = self.customer(); booking = self.booked(user)
        original = (booking.pk, booking.customer_user_id, booking.created_by_id, booking.events.get().pk, booking.public_code)
        latest = MigrationExecutor(connection).loader.graph.leaf_nodes()
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([("accounts", "0002_staff_roles")])
            old_apps = executor.loader.project_state([("accounts", "0002_staff_roles")]).apps
            old_user = old_apps.get_model("accounts", "User")
            old_user.objects.filter(pk=user.pk).update(email=" CUSTOMER@EXAMPLE.TEST ")
            MigrationExecutor(connection).migrate(latest)
        finally:
            MigrationExecutor(connection).migrate(latest)
        user.refresh_from_db(); booking.refresh_from_db()
        self.assertEqual(user.email, "customer@example.test")
        self.assertEqual(original, (booking.pk, booking.customer_user_id, booking.created_by_id, booking.events.get().pk, booking.public_code))
        self.assertEqual(user.identity_kind, "customer")

    def test_upgrade_duplicate_emails_aborts_without_merging_historical_identities(self):
        from django.db.migrations.executor import MigrationExecutor
        first = self.customer("first@example.test"); second = self.customer("second@example.test")
        latest = MigrationExecutor(connection).loader.graph.leaf_nodes()
        try:
            executor = MigrationExecutor(connection); executor.migrate([("accounts", "0002_staff_roles")])
            old_user = executor.loader.project_state([("accounts", "0002_staff_roles")]).apps.get_model("accounts", "User")
            old_user.objects.filter(pk=second.pk).update(email=" FIRST@EXAMPLE.TEST ")
            with self.assertRaisesRegex(RuntimeError, "correos duplicados"):
                MigrationExecutor(connection).migrate(latest)
            self.assertTrue(old_user.objects.filter(pk__in=[first.pk, second.pk]).count() == 2)
            old_user.objects.filter(pk=second.pk).update(email="second@example.test")
        finally:
            MigrationExecutor(connection).migrate(latest)
