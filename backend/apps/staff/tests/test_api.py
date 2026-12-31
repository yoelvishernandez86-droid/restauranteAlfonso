"""Operativa HTTP con sesión/CSRF y PostgreSQL real, sin autenticación alternativa."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from importlib import import_module
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

from django.apps import apps
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.cache import cache
from django.db import connection, connections
from django.test import override_settings
from rest_framework.test import APIClient
from openapi_schema_validator import OAS30Validator, oas30_format_checker

from apps.accounts.models import InstitutionalDevice
from apps.accounts.services import DEVICE_SESSION_KEY
from apps.reservations.models import IdempotencyRecord, Reservation, ReservationEvent
from apps.reservations.services import reservation_snapshot, validate_reservation_projection
from apps.reservations.tests_api.support import PublicAPICase, UNLIMITED
from apps.reservations.tests_api.test_openapi import DOCUMENT
from apps.reservations.tests_persistence.support import DAY, REFERENCE, small_configuration


ROOT = "/api/v1/staff/"


class StaffAPITests(PublicAPICase):
    def setUp(self):
        super().setUp()
        # TransactionTestCase vacía grupos; aplica el mismo inicializador idempotente.
        import_module("apps.accounts.migrations.0002_staff_roles").create_roles(apps, connection.schema_editor())
        import_module("apps.accounts.migrations.0003_deviceaccessevent_institutionaldevice_and_more").manager_permissions(apps, connection.schema_editor())
        self.waiter = get_user_model().objects.create_user(username="tablet-institucional", identity_kind="institutional")
        self.waiter.groups.add(Group.objects.get(name="Camarero"))
        self.manager = get_user_model().objects.create_user(username="encargado", email="encargado@example.test", identity_kind="manager", password="test-only-manager-password")
        self.manager.groups.add(Group.objects.get(name="Encargado"))
        self.operator, self.token = self.new_client(user=self.waiter)
        self.device = InstitutionalDevice.objects.create(user=self.waiter, authorized_by=self.manager, authorized_at=REFERENCE)
        session = self.operator.session
        session[DEVICE_SESSION_KEY] = str(self.device.pk)
        session.save()

    def operate(self, path, body, *, key=None, client=None, token=None):
        return (client or self.operator).post(ROOT + path, body, format="json",
                                            HTTP_X_CSRFTOKEN=token or self.token,
                                            HTTP_IDEMPOTENCY_KEY=key or uuid4().hex)

    def staff_create(self, **overrides):
        return self.operate("reservations/", self.payload(**({"origin": "phone"} | overrides)))

    def action(self, booking, action, revision=1, **kwargs):
        return self.operate(f"reservations/{booking.pk}/{action}/", {"expected_revision": revision}, **kwargs)

    def test_staff_session_login_csrf_rotation_logout_and_generic_credentials(self):
        client = APIClient(enforce_csrf_checks=True)
        initial = client.get(ROOT + "session/").json()
        self.assertEqual((initial["authenticated"], initial["user"]), (False, None))
        missing = client.post(ROOT + "login/", {"username": "encargado", "password": "test-only-manager-password"}, format="json")
        self.assert_error(missing, 403, "CSRF_FAILED")
        for username, password in (("encargado", "incorrecta"), ("inexistente", "incorrecta")):
            self.assert_error(self.operate("login/", {"username": username, "password": password}, client=client,
                                           token=initial["csrf_token"]), 403, "INVALID_CREDENTIALS")
        response = self.operate("login/", {"username": "encargado", "password": "test-only-manager-password"}, client=client, token=initial["csrf_token"])
        self.assertEqual(response.status_code, 201, response.content)
        session = response.json()
        self.assertTrue(session["authenticated"])
        self.assertFalse(session["user"]["can_view_history"])
        self.assertNotEqual(session["csrf_token"], initial["csrf_token"])
        self.assertTrue(client.cookies["sessionid"]["httponly"])
        self.assert_error(self.operate("logout/", {}, client=client, token=initial["csrf_token"]), 403, "CSRF_FAILED")
        self.assertFalse(self.operate("logout/", {}, client=client, token=session["csrf_token"]).json()["authenticated"])
        self.assert_error(client.get(ROOT + "agenda/"), 403, "PERMISSION_DENIED")

    def test_login_is_rate_limited_without_exposing_identity(self):
        cache.clear()
        initial = self.client.get(ROOT + "session/").json()
        with override_settings(PUBLIC_API_THROTTLE_RATES={**UNLIMITED, "staff_login": "1/min"}):
            first = self.operate("login/", {"username": "no", "password": "bad"}, client=self.client, token=initial["csrf_token"])
            self.assertEqual(first.status_code, 403)
            self.assert_error(self.operate("login/", {"username": "no", "password": "bad"}, client=self.client,
                                           token=initial["csrf_token"]), 429, "RATE_LIMITED")

    def test_guests_customers_and_is_staff_alone_cannot_read_or_write_personal_data(self):
        booking = self.create()
        customer = get_user_model().objects.create_user(username="cliente")
        administrative = get_user_model().objects.create_user(username="sin-permisos", is_staff=True)
        customer_client, customer_csrf = self.new_client(user=customer)
        admin_client, admin_csrf = self.new_client(user=administrative)
        before = self.database_state()
        for client, token in ((self.client, self.csrf), (customer_client, customer_csrf), (admin_client, admin_csrf)):
            for path in ("agenda/", f"agenda/?date={DAY}", f"availability/slots/?date={DAY}&guest_count=2"):
                response = client.get(ROOT + path)
                self.assert_error(response, 403, "PERMISSION_DENIED")
                self.assertNotIn(booking.contact_phone.encode(), response.content)
            for action in ("arrive", "complete", "no-show", "cancel", "edit"):
                self.assert_error(self.action(booking, action, client=client, token=token), 403, "PERMISSION_DENIED")
            self.assert_error(self.operate("reservations/", self.payload(origin="phone"), client=client, token=token), 403, "PERMISSION_DENIED")
        self.assertEqual(self.database_state(), before)
        self.assertEqual(self.client.get("/api/v1/reservations/").status_code, 405)

    def test_agenda_is_today_sorted_and_contains_visible_numbers_contact_notes_and_status(self):
        late = self.create(time="14:00", table=2)
        early = self.create(table=1)
        data = self.operator.get(ROOT + "agenda/").json()
        self.assertEqual((data["date"], data["today"]), (DAY, DAY))
        self.assertEqual([row["id"] for row in data["reservations"]], [str(early.pk), str(late.pk)])
        row = data["reservations"][0]
        self.assertEqual((row["name"], row["phone"], row["notes"], row["guest_count"]),
                         (early.contact_name, early.contact_phone, early.notes, 2))
        self.assertEqual(row["tables"], [{"id": 1, "number": 1, "zone": "terraza"}])
        self.assertNotIn("original_phone", row)
        self.assertNotIn("normalized_phone", row)
        self.assertIsNone(row["customer_reference"])
        self.assertNotIn("customer_user_id", row)
        self.assertEqual(self.operator.get(ROOT + "agenda/")["Cache-Control"], "no-store")

    def test_internal_identifiers_are_distinct_from_visible_numbers(self):
        from dataclasses import replace
        # La identidad existente es inmutable; usa otras identidades para la nueva versión.
        config = small_configuration(ids=(101, 102))
        config = replace(config, tables=tuple(replace(table, number=table.id + 100) for table in config.tables))
        self.activate(config)
        result = self.staff_create(preference={"kind": "specific", "table_id": 101})
        self.assertEqual(result.status_code, 201, result.content)
        self.assertEqual(result.json()["tables"], [{"id": 101, "number": 201, "zone": "terraza"}])
        self.assertEqual(self.operator.get(ROOT + "agenda/").json()["reservations"][0]["tables"][0]["number"], 201)

    def test_revision_polling_detects_new_public_reservations_without_returning_unchanged_rows(self):
        first = self.operator.get(ROOT + "agenda/").json()
        params = {"known_date": first["date"], "known_revision": first["availability_revision"]}
        unchanged = self.operator.get(ROOT + "agenda/", params).json()
        self.assertTrue(unchanged["unchanged"])
        self.assertEqual(unchanged["reservations"], [])
        self.assertEqual(self.post().status_code, 201)
        changed = self.operator.get(ROOT + "agenda/", params).json()
        self.assertFalse(changed["unchanged"])
        self.assertEqual(len(changed["reservations"]), 1)
        with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(days=1)):
            tomorrow = self.operator.get(ROOT + "agenda/", {"known_date": changed["date"], "known_revision": changed["availability_revision"]}).json()
        self.assertFalse(tomorrow["unchanged"])
        self.assertEqual(tomorrow["date"], "2030-06-16")

    def test_staff_creation_records_channel_and_author_without_customer_account(self):
        for origin, time in (("phone", "13:00"), ("staff_manual", "15:00")):
            response = self.staff_create(origin=origin, time=time)
            self.assertEqual(response.status_code, 201, response.content)
            booking = Reservation.objects.get(pk=response.json()["id"])
            self.assertEqual((booking.origin, booking.created_by_id, booking.customer_user_id), (origin, self.waiter.pk, None))
            self.assertEqual(booking.events.get().actor_id, self.waiter.pk)
            validate_reservation_projection(booking)

    def test_staff_cannot_forge_identity_status_or_bypass_other_engine_rules(self):
        for field in ("customer_user_id", "customer_reference", "created_by_id", "status", "reference", "bypass_advance", "table_ids"):
            self.assert_error(self.staff_create(**{field: 1}), 400, "INVALID_INPUT")
        self.assert_error(self.staff_create(origin="online"), 400, "INVALID_INPUT")
        self.staff_create(preference={"kind": "specific", "table_id": 1})
        self.assert_error(self.staff_create(preference={"kind": "specific", "table_id": 1}), 409, "REQUESTED_TABLE_UNAVAILABLE")
        self.assertEqual(Reservation.objects.count(), 1)

    def test_staff_availability_and_creation_share_only_the_approved_advance_exception(self):
        with patch("django.utils.timezone.now", return_value=REFERENCE.replace(hour=11, minute=45)):
            public = self.slots().json()
            internal = self.operator.get(ROOT + f"availability/slots/?date={DAY}&guest_count=2").json()
            self.assertEqual(next(row["status"] for row in public["slots"] if row["time"] == "13:00"), "unavailable")
            self.assertEqual(next(row["status"] for row in internal["slots"] if row["time"] == "13:00"), "available")
            self.assertEqual(self.staff_create().status_code, 201)
        self.assert_error(self.staff_create(time="22:00"), 400, "INVALID_TIME")

    def test_arrival_and_completion_are_distinct_and_terminal_records_stay_in_agenda(self):
        booking = self.create()
        self.assert_error(self.action(booking, "complete"), 409, "INVALID_TRANSITION")
        arrived = self.action(booking, "arrive", key="arrival")
        self.assertEqual(arrived.json()["status"], "arrived")
        booking.refresh_from_db()
        self.assertFalse(booking.resource_block.blocks_availability)
        self.assertTrue(booking.occupancy.resource_block.blocks_availability)
        with patch("django.utils.timezone.now", return_value=booking.starts_at + timedelta(minutes=30)):
            self.assertEqual(self.action(booking, "complete", revision=2).json()["status"], "completed")
        booking.refresh_from_db()
        self.assertEqual(booking.resource_block.ends_at, booking.ends_at)
        self.assertEqual(booking.occupancy.ended_at, booking.starts_at + timedelta(minutes=30))
        self.assertFalse(booking.occupancy.resource_block.blocks_availability)
        self.assertEqual(self.action(booking, "arrive", key="arrival").content, arrived.content)
        self.assert_error(self.action(booking, "arrive", revision=3), 409, "INVALID_TRANSITION")
        self.assertEqual(self.operator.get(ROOT + "agenda/").json()["reservations"][0]["status"], "completed")
        self.assertEqual(booking.events.count(), 3)

    def test_anonymous_and_registered_no_shows_keep_ownership_without_penalties(self):
        customer = get_user_model().objects.create_user(username="titular")
        customer_client, csrf = self.new_client(user=customer)
        registered = self.post(client=customer_client, csrf=csrf).json()
        anonymous = self.create(table=2)
        before = list(get_user_model().objects.order_by("pk").values())
        self.assert_error(self.action(anonymous, "no-show"), 409, "RESERVATION_NOT_STARTED")
        with patch("django.utils.timezone.now", return_value=anonymous.starts_at):
            for booking in (anonymous, Reservation.objects.get(pk=registered["id"])):
                self.assertEqual(self.action(booking, "no-show").json()["status"], "no_show")
                booking.refresh_from_db()
                self.assertFalse(booking.resource_block.blocks_availability)
        self.assertEqual(list(get_user_model().objects.order_by("pk").values()), before)
        self.assertEqual(Reservation.objects.get(pk=registered["id"]).customer_user_id, customer.pk)
        self.assertIsNone(Reservation.objects.get(pk=anonymous.pk).customer_user_id)
        self.assertEqual(len(self.operator.get(ROOT + "agenda/").json()["reservations"]), 2)

    def test_cancel_is_idempotent_and_preserves_history(self):
        booking = self.create()
        first = self.action(booking, "cancel", key="cancel")
        self.assertEqual(first.status_code, 201)
        self.assertEqual(first.content, self.action(booking, "cancel", key="cancel").content)
        booking.refresh_from_db()
        self.assertEqual(booking.status, "cancelled")
        self.assertEqual(booking.events.count(), 2)
        self.assertEqual(Reservation.objects.count(), 1)
        self.assertFalse(booking.resource_block.blocks_availability)

    def test_edit_is_atomic_revalidates_and_keeps_original_contact_and_owner(self):
        self.activate(small_configuration(max_reservations_per_slot=10))
        self.create(table=1)
        booking = self.create(table=2)
        before = reservation_snapshot(booking)
        body = self.payload(name="Contacto corregido", notes="Nueva nota", preference={"kind": "specific", "table_id": 1}, expected_revision=1)
        self.assert_error(self.operate(f"reservations/{booking.pk}/edit/", body), 409, "REQUESTED_TABLE_UNAVAILABLE")
        booking.refresh_from_db()
        self.assertEqual(reservation_snapshot(booking), before)
        body["time"] = "15:00"
        result = self.operate(f"reservations/{booking.pk}/edit/", body, key="edit")
        self.assertEqual(result.status_code, 201, result.content)
        self.assertEqual(result.content, self.operate(f"reservations/{booking.pk}/edit/", body, key="edit").content)
        booking.refresh_from_db()
        self.assertEqual((booking.contact_name, booking.notes, booking.local_time, booking.revision), ("Contacto corregido", "Nueva nota", "15:00", 2))
        self.assertEqual((booking.original_name, booking.original_phone, booking.customer_user_id), (before["original_name"], before["original_phone"], before["customer_user_id"]))
        self.assertEqual(booking.events.count(), 2)
        validate_reservation_projection(booking)

    def test_edit_failure_after_assignment_rolls_back_contact_projection_and_revision(self):
        booking = self.create()
        before = self.database_state()
        with patch.object(ReservationEvent.objects, "create", side_effect=RuntimeError("failure")):
            response = self.operate(f"reservations/{booking.pk}/edit/", self.payload(time="15:00", name="Otro", expected_revision=1))
        self.assert_error(response, 500, "INTERNAL_ERROR")
        self.assertEqual(self.database_state(), before)

    def test_edit_availability_excludes_own_resources_and_arrival(self):
        self.activate(small_configuration(max_reservations_per_slot=1))
        booking = self.create(table=1)
        result = self.operator.get(ROOT + "availability/tables/", {"date": DAY, "time": "13:00", "guest_count": 2,
                                  "preference": "specific", "table_id": 1, "reservation_id": str(booking.pk)})
        self.assertEqual(result.status_code, 200, result.content)
        self.assertIsNone(result.json()["assignment_reason"])

    def test_manager_has_superior_history_and_configuration_permissions(self):
        booking = self.create()
        manager, token = self.new_client(user=self.manager)
        self.assertFalse(self.waiter.has_perm("tables.manage_configuration"))
        self.assertTrue(manager.get(ROOT + "session/").json()["user"]["can_manage_configuration"])
        with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(days=1)):
            self.assert_error(self.operator.get(ROOT + "agenda/", {"date": DAY}), 403, "PERMISSION_DENIED")
            self.assert_error(self.action(booking, "cancel"), 403, "PERMISSION_DENIED")
            self.assertEqual(manager.get(ROOT + "agenda/", {"date": DAY}).json()["reservations"][0]["id"], str(booking.pk))
            self.assertEqual(self.action(booking, "cancel", client=manager, token=token).status_code, 201)

    def test_permissions_are_rechecked_after_revocation_and_unknown_objects_return_404(self):
        self.assert_error(self.operate(f"reservations/{uuid4()}/cancel/", {"expected_revision": 1}), 404, "NOT_FOUND")
        self.waiter.groups.clear()
        self.assert_error(self.operator.get(ROOT + "agenda/"), 403, "PERMISSION_DENIED")
        self.assert_error(self.staff_create(), 403, "PERMISSION_DENIED")

    def test_strict_inputs_csrf_and_revision_conflicts(self):
        booking = self.create()
        self.assert_error(self.operator.get(ROOT + "agenda/?date=2030-06-15&date=2030-06-16"), 400, "INVALID_INPUT")
        self.assert_error(self.operator.get(ROOT + "agenda/?known_revision=1"), 400, "INVALID_INPUT")
        self.assert_error(self.operator.get(ROOT + "agenda/?customer_user_id=1"), 400, "INVALID_INPUT")
        missing = self.operator.post(ROOT + f"reservations/{booking.pk}/arrive/", {"expected_revision": 1}, format="json", HTTP_IDEMPOTENCY_KEY="no-csrf")
        self.assert_error(missing, 403, "CSRF_FAILED")
        self.assertEqual(self.action(booking, "arrive").status_code, 201)
        self.assert_error(self.action(booking, "cancel"), 409, "RESERVATION_CHANGED")

    def test_concurrent_staff_and_public_creation_share_same_engine_and_lock(self):
        self.activate(small_configuration(max_reservations_per_slot=10))
        barrier = Barrier(2)
        def create(staff):
            connections.close_all()
            try:
                client, token = self.new_client(user=self.waiter if staff else None)
                barrier.wait(timeout=10)
                payload = self.payload(preference={"kind": "specific", "table_id": 1})
                response = self.operate("reservations/", payload | {"origin": "phone"}, client=client, token=token) if staff else self.post(payload, client=client, csrf=token)
                return response.status_code
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(create, [True, False]))
        self.assertCountEqual(results, [201, 409])
        self.assertEqual(Reservation.objects.count(), 1)
        validate_reservation_projection(Reservation.objects.get())

    def test_concurrent_transitions_do_not_duplicate_or_overwrite(self):
        booking = self.create()
        barrier = Barrier(2)
        def act(action):
            connections.close_all()
            try:
                client, token = self.new_client(user=self.waiter)
                barrier.wait(timeout=10)
                return self.action(booking, action, client=client, token=token).status_code
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(act, ["arrive", "cancel"]))
        self.assertCountEqual(results, [201, 409])
        booking.refresh_from_db()
        self.assertEqual((booking.revision, booking.events.count(), IdempotencyRecord.objects.count()), (2, 2, 2))

    def test_staff_duplicate_creation_replays_exact_bytes_and_does_not_duplicate_history(self):
        body = self.payload(origin="phone")
        first = self.operate("reservations/", body, key="staff-create")
        self.assertEqual(first.status_code, 201)
        self.assertEqual(self.operate("reservations/", body, key="staff-create").content, first.content)
        self.assert_error(self.operate("reservations/", body | {"guest_count": 3}, key="staff-create"), 409, "IDEMPOTENCY_KEY_REUSED")
        self.assertEqual((Reservation.objects.count(), ReservationEvent.objects.count()), (1, 1))

    def test_own_idempotent_receipt_can_be_recovered_after_midnight_without_history_access(self):
        booking = self.create()
        first = self.action(booking, "cancel", key="midnight")
        with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(days=1)):
            self.assertEqual(self.action(booking, "cancel", key="midnight").content, first.content)
            self.assert_error(self.action(booking, "cancel", revision=2), 403, "PERMISSION_DENIED")
            self.assert_error(self.operator.get(ROOT + "agenda/", {"date": DAY}), 403, "PERMISSION_DENIED")
        self.assertEqual(booking.events.count(), 2)

    def test_concurrent_combined_edits_preserve_a_complete_winning_request(self):
        booking = self.create()
        barrier = Barrier(2)
        def edit(pair):
            connections.close_all()
            try:
                client, token = self.new_client(user=self.waiter)
                barrier.wait(timeout=10)
                return self.operate(f"reservations/{booking.pk}/edit/", self.payload(name=pair[0], time=pair[1], expected_revision=1), client=client, token=token).status_code
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(edit, [("Contacto Uno", "15:00"), ("Contacto Dos", "16:00")]))
        self.assertCountEqual(results, [201, 409])
        booking.refresh_from_db()
        self.assertIn((booking.contact_name, booking.local_time), [("Contacto Uno", "15:00"), ("Contacto Dos", "16:00")])
        self.assertEqual((booking.revision, booking.events.count()), (2, 2))
        validate_reservation_projection(booking)

    def test_staff_receipts_persisted_before_visible_numbers_keep_original_tables(self):
        from apps.reservations import services
        original = services.reservation_snapshot
        def historical(booking):
            data = original(booking)
            del data["assignment"]["tables"]
            return data
        body = self.payload(origin="phone", preference={"kind": "specific", "table_id": 1})
        with patch.object(services, "reservation_snapshot", side_effect=historical):
            first = self.operate("reservations/", body, key="before-panel")
        self.assertEqual(first.status_code, 201, first.content)
        booking = Reservation.objects.get(pk=first.json()["id"])
        changed = self.operate(f"reservations/{booking.pk}/edit/", self.payload(time="15:00", preference={"kind": "specific", "table_id": 2}, expected_revision=1))
        self.assertEqual(changed.status_code, 201, changed.content)
        replay = self.operate("reservations/", body, key="before-panel")
        self.assertEqual(first.content, replay.content)
        self.assertEqual(replay.json()["tables"][0]["id"], 1)

    def test_registered_customer_reference_is_private_and_does_not_expose_profile(self):
        customer = get_user_model().objects.create_user(username="cuenta-privada", first_name="Perfil privado")
        client, token = self.new_client(user=customer)
        self.assertEqual(self.post(client=client, csrf=token).status_code, 201)
        response = self.operator.get(ROOT + "agenda/")
        row = response.json()["reservations"][0]
        self.assertTrue(row["customer_registered"])
        self.assertIsNone(row["created_by"])
        self.assertRegex(row["customer_reference"], r"^[a-f0-9]{64}$")
        self.assertNotIn("customer_user_id", row)
        self.assertIsNone(row["created_by_id"])
        self.assertNotIn("cuenta-privada", response.content.decode())
        self.assertNotIn("Perfil privado", response.content.decode())
        self.assert_error(self.client.get(ROOT + "agenda/"), 403, "PERMISSION_DENIED")

    def test_revoked_employee_can_check_session_and_logout_with_csrf(self):
        booking = self.create()
        committed = self.action(booking, "arrive", key="revoked-arrival")
        self.assertEqual(committed.status_code, 201)
        self.waiter.groups.clear()
        self.assert_error(self.action(booking, "arrive", key="revoked-arrival"), 403, "PERMISSION_DENIED")
        session = self.operator.get(ROOT + "session/").json()
        self.assertFalse(session["authenticated"])
        self.assertIsNone(session["user"])
        missing = self.operator.post(ROOT + "logout/", {}, format="json")
        self.assert_error(missing, 403, "CSRF_FAILED")
        logged_out = self.operate("logout/", {}, token=session["csrf_token"])
        self.assertEqual(logged_out.status_code, 201)
        self.assertFalse(logged_out.json()["authenticated"])
        self.assertNotIn("_auth_user_id", self.operator.session)
        booking.refresh_from_db()
        self.assertEqual((booking.status, booking.revision, booking.events.count()), ("arrived", 2, 2))

    def test_expired_session_cannot_replay_or_create_and_preserves_committed_operation(self):
        body = self.payload(origin="phone")
        confirmed = self.operate("reservations/", body, key="expired-session")
        self.assertEqual(confirmed.status_code, 201)
        before = self.database_state()
        session = self.operator.session
        session.set_expiry(REFERENCE - timedelta(seconds=1))
        session.save()
        self.assert_error(self.operate("reservations/", body, key="expired-session"), 403, "PERMISSION_DENIED")
        self.assert_error(self.operate("reservations/", body, key="new-session-intent"), 403, "PERMISSION_DENIED")
        self.assertFalse(self.operator.get(ROOT + "session/").json()["authenticated"])
        self.assertEqual(self.database_state(), before)

    def test_customer_references_are_reservation_scoped_and_preserved_in_receipts(self):
        customer = get_user_model().objects.create_user(username="cliente-privado")
        client, token = self.new_client(user=customer)
        ids = [self.post(self.payload(time=time), client=client, csrf=token).json()["id"] for time in ("13:00", "15:00")]
        rows = self.operator.get(ROOT + "agenda/").json()["reservations"]
        self.assertEqual(len(rows), 2)
        self.assertNotEqual(rows[0]["customer_reference"], rows[1]["customer_reference"])
        for row in rows:
            OAS30Validator({**DOCUMENT["components"]["schemas"]["StaffReservation"], "components": DOCUMENT["components"]}, format_checker=oas30_format_checker).validate(row)
            self.assertNotIn("customer_user_id", row)
            self.assertRegex(row["customer_reference"], r"^[a-f0-9]{64}$")
            self.assertTrue(row["customer_registered"])
            self.assertIsNone(row["created_by_id"])
            self.assertIsNone(row["created_by"])
            booking = Reservation.objects.get(pk=row["id"])
            self.assertEqual((booking.customer_user_id, booking.created_by_id), (customer.pk, customer.pk))
            first = self.action(booking, "arrive", key=f"reference-{booking.pk}")
            self.assertEqual(first.status_code, 201)
            OAS30Validator({**DOCUMENT["components"]["schemas"]["StaffReceipt"], "components": DOCUMENT["components"]}, format_checker=oas30_format_checker).validate(first.json())
            self.assertEqual(first.json()["customer_reference"], row["customer_reference"])
            self.assertIsNone(first.json()["created_by_id"])
            self.assertNotIn("customer_user_id", first.json())
            self.assertEqual(first.content, self.action(booking, "arrive", key=f"reference-{booking.pk}").content)
            self.assertEqual(self.action(booking, "complete", revision=2).status_code, 201)
        self.assertCountEqual([row["id"] for row in rows], ids)

    def test_legacy_persisted_snapshot_is_minimized_without_reading_current_customer(self):
        from copy import deepcopy
        from apps.staff.services import receipt
        customer = get_user_model().objects.create_user(username="titular-historico")
        client, token = self.new_client(user=customer)
        def legacy_snapshot(reservation):
            data = reservation_snapshot(reservation)
            data["assignment"].pop("tables")
            data.pop("start_utc_offset_seconds")
            data.pop("end_utc_offset_seconds")
            return data
        with patch("apps.reservations.services.reservation_snapshot", side_effect=legacy_snapshot):
            confirmed = self.post(client=client, csrf=token, key="legacy-registered")
        self.assertEqual(confirmed.status_code, 201)
        booking = Reservation.objects.get(pk=confirmed.json()["id"])
        self.assertEqual(confirmed.content, self.post(client=client, csrf=token, key="legacy-registered").content)
        snapshot = deepcopy(booking.idempotency_records.get().result)
        original = deepcopy(snapshot)
        response = receipt(snapshot, restaurant_id=self.restaurant.pk)
        expected = self.operator.get(ROOT + "agenda/").json()["reservations"][0]
        self.assertEqual(response["customer_reference"], expected["customer_reference"])
        self.assertIsNone(response["created_by_id"])
        self.assertNotIn("customer_user_id", response)
        self.assertEqual(response["tables"], expected["tables"])
        self.assertEqual(snapshot, original)
        arrived = self.action(booking, "arrive", key="legacy-arrival")
        self.assertEqual(arrived.json()["customer_reference"], response["customer_reference"])
        self.assertEqual(arrived.content, self.action(booking, "arrive", key="legacy-arrival").content)
        booking.refresh_from_db()
        self.assertEqual((booking.customer_user_id, booking.created_by_id), (customer.pk, customer.pk))

    def test_reauthorization_replays_same_device_scope_but_manager_does_not_recover_receipt(self):
        body = self.payload(origin="phone", preference={"kind": "specific", "table_id": 1})
        first = self.operate("reservations/", body, key="reauth")
        booking = Reservation.objects.get(pk=first.json()["id"])
        self.waiter.groups.clear()
        self.assert_error(self.operate("reservations/", body, key="reauth"), 403, "PERMISSION_DENIED")
        self.waiter.groups.add(Group.objects.get(name="Camarero"))
        client = self.operator
        self.operate("logout/", {}, client=client)
        token = client.get(ROOT + "session/").json()["csrf_token"]
        login = self.operate("login/", {"username": "encargado", "password": "test-only-manager-password"}, client=client, token=token).json()
        replay = self.operate("reservations/", body, key="reauth", client=client, token=login["csrf_token"])
        self.assertEqual(first.content, replay.content)
        manager, csrf = self.new_client(user=self.manager)
        other = self.operate("reservations/", body, key="reauth", client=manager, token=csrf)
        self.assert_error(other, 409, "REQUESTED_TABLE_UNAVAILABLE")
        self.assertEqual((Reservation.objects.count(), booking.events.count()), (1, 1))

    def test_table_availability_tracks_new_commit_and_excludes_own_resources(self):
        self.activate(small_configuration(max_reservations_per_slot=10))
        query = {"date": DAY, "time": "13:00", "guest_count": 2, "preference": "specific", "table_id": 1}
        before = self.operator.get(ROOT + "availability/tables/", query).json()
        self.assertIsNotNone(before["requested_assignment"])
        booking = self.create(table=1)
        busy = self.operator.get(ROOT + "availability/tables/", query).json()
        self.assertGreater(busy["availability_revision"], before["availability_revision"])
        self.assertFalse(next(t["available"] for t in busy["tables"] if t["id"] == 1))
        own = self.operator.get(ROOT + "availability/tables/", query | {"reservation_id": str(booking.pk)}).json()
        self.assertIsNotNone(own["requested_assignment"])
        self.assertTrue(next(t["available"] for t in own["tables"] if t["id"] == 1))

    def test_all_staff_responses_match_strict_openapi(self):
        def contract(response, path, method="get"):
            self.assertIn(response.status_code, (200, 201, 400, 403, 404), response.content)
            schema = DOCUMENT["paths"]["/staff/" + path][method]["responses"][str(response.status_code)]["content"]["application/json"]["schema"]
            OAS30Validator({**schema, "components": DOCUMENT["components"]}, format_checker=oas30_format_checker).validate(response.json())
            return response.json()
        contract(self.client.get(ROOT + "session/"), "session/")
        contract(self.operator.get(ROOT + "session/"), "session/")
        contract(self.operator.get(ROOT + "agenda/"), "agenda/")
        contract(self.operator.get(ROOT + f"availability/slots/?date={DAY}&guest_count=2"), "availability/slots/")
        contract(self.operator.get(ROOT + f"availability/tables/?date={DAY}&time=13:00&guest_count=2&preference=automatic"), "availability/tables/")
        created = contract(self.staff_create(), "reservations/", "post")
        booking = Reservation.objects.get(pk=created["id"])
        contract(self.operate(f"reservations/{booking.pk}/edit/", self.payload(time="13:30", expected_revision=1)), "reservations/{reservation_id}/edit/", "post")
        contract(self.action(booking, "arrive", revision=2), "reservations/{reservation_id}/arrive/", "post")
        contract(self.action(booking, "complete", revision=3), "reservations/{reservation_id}/complete/", "post")
        cancelled = Reservation.objects.get(pk=self.staff_create(time="15:00").json()["id"])
        contract(self.action(cancelled, "cancel"), "reservations/{reservation_id}/cancel/", "post")
        missing = Reservation.objects.get(pk=self.staff_create(time="16:00").json()["id"])
        with patch("django.utils.timezone.now", return_value=missing.starts_at):
            contract(self.action(missing, "no-show"), "reservations/{reservation_id}/no-show/", "post")
        contract(self.operator.get(ROOT + "agenda/"), "agenda/")
        contract(self.operator.get(ROOT + "agenda/?unknown=1"), "agenda/")
        contract(self.client.get(ROOT + "agenda/"), "agenda/")
        session = self.client.get(ROOT + "session/").json()
        logged_in = contract(self.operate("login/", {"username": "encargado", "password": "test-only-manager-password"}, client=self.client, token=session["csrf_token"]), "login/", "post")
        contract(self.operate("logout/", {}, client=self.client, token=logged_in["csrf_token"]), "logout/", "post")
