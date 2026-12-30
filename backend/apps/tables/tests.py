"""API privada, auditoría y carreras PostgreSQL con conexiones independientes."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core.exceptions import PermissionDenied
from django.db import connections
from rest_framework.test import APIClient

from apps.reservations.models import Reservation, ReservationEvent, ResourceBlock, TableAllocation
from apps.reservations.tests_api.support import PublicAPICase
from apps.reservations.tests_api.test_openapi import DOCUMENT
from apps.reservations.tests_persistence.support import small_configuration
from core.actors import ActorContext

from .api_views import configuration_data
from .models import Restaurant, RestaurantConfigurationVersion, RestaurantTable
from .selectors import configuration_to_domain
from .services import create_configuration_version


ROOT = "/api/v1/manager/configurations/"


class ManagerConfigurationTests(PublicAPICase):
    def setUp(self):
        super().setUp()
        self.manager_client, self.manager_csrf = self.manager_session(self.staff)
        self.active_id = self.restaurant.active_configuration_id
        self.configuration = configuration_data(configuration_to_domain(self.restaurant.active_configuration))

    def manager_session(self, user):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(user)
        client.cookies["alfonso_manager_sessionid"] = client.cookies["sessionid"].value
        del client.cookies["sessionid"]
        token = client.get("/api/v1/manager/session/").json()["csrf_token"]
        return client, token

    def command(self, suffix="", data=None, *, client=None, csrf=None):
        return (client or self.manager_client).post(ROOT + suffix, data, format="json",
            HTTP_X_CSRFTOKEN=csrf or self.manager_csrf)

    def prepare(self, configuration=None, **extra):
        return self.command(data={"expected_active_version_id": self.active_id,
                                  "configuration": configuration or self.configuration, **extra})

    def prepared(self, configuration=None):
        response = self.prepare(configuration)
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def activate(self, version_id, **extra):
        return self.command(f"{version_id}/activate/", {"expected_active_version_id": self.active_id,
            "confirmed": True, "reason": "Ajuste de servicio aprobado", **extra})

    def validate(self, version_id):
        return self.command(f"{version_id}/validate/", {"expected_active_version_id": self.active_id})

    def booking_state(self):
        return {model._meta.label: list(model.objects.order_by("pk").values()) for model in
                (Reservation, ReservationEvent, ResourceBlock, TableAllocation)}

    def test_all_endpoints_require_private_manager_identity_and_explicit_permission(self):
        version = self.prepared()["id"]
        paths = [("get", "", None), ("get", "history/", None), ("get", f"{version}/", None),
                 ("post", "", {"configuration": self.configuration, "expected_active_version_id": self.active_id}),
                 ("post", f"{version}/validate/", {"expected_active_version_id": self.active_id}),
                 ("post", f"{version}/activate/", {"expected_active_version_id": self.active_id, "confirmed": True, "reason": "Prueba"})]
        for kind, permission in [("customer", True), ("institutional", True), ("manager", False)]:
            user = get_user_model().objects.create_user(username=uuid4().hex, identity_kind=kind, is_staff=True)
            if permission:
                user.user_permissions.add(Permission.objects.get(codename="manage_configuration"))
            client, csrf = self.manager_session(user)
            for method, suffix, values in paths:
                with self.subTest(kind=kind, method=method, path=suffix):
                    response = client.get(ROOT + suffix) if method == "get" else self.command(suffix, values, client=client, csrf=csrf)
                    self.assert_error(response, 403, "PERMISSION_DENIED")
            with self.assertRaises(PermissionDenied):
                create_configuration_version(self.restaurant.pk, small_configuration(), context=ActorContext(user=user))
        self.assert_error(self.client.get(ROOT), 403, "PERMISSION_DENIED")
        # Una sesión normal de encargado tampoco sustituye su cookie privada.
        public, _ = self.new_client(user=self.staff)
        self.assert_error(public.get(ROOT), 403, "PERMISSION_DENIED")
        self.assertEqual(RestaurantConfigurationVersion.objects.count(), 2)

    def test_csrf_required_for_prepare_validate_and_activate(self):
        version = self.prepared()["id"]
        for suffix, data in [("", {"configuration": self.configuration, "expected_active_version_id": self.active_id}),
                             (f"{version}/validate/", {"expected_active_version_id": self.active_id}),
                             (f"{version}/activate/", {"expected_active_version_id": self.active_id, "confirmed": True, "reason": "Prueba"})]:
            response = self.manager_client.post(ROOT + suffix, data, format="json")
            self.assert_error(response, 403, "CSRF_FAILED")
        self.assertEqual(RestaurantConfigurationVersion.objects.count(), 2)

    def test_strict_shapes_and_engine_validation_leave_no_partial_version_or_identity(self):
        cases = []
        for section, key, value in [("reservation", "slot_minutes", 0), ("reservation", "max_guests", True),
                                    ("reservation", "minimum_advance_minutes", "60"), ("reservation", "closing_time", "11:00"),
                                    ("reservation", "allow_indoor_head_seats_as_last_resort", "true"),
                                    ("reservation", "time_zone", "Inventada/Zona"), ("assignment", "terrace_pair_tables", [[999, 1]]),
                                    ("assignment", "seats_per_table", 2**31), ("assignment", "group_head_seats", True),
                                    ("assignment", "unknown", [])]:
            data = deepcopy(self.configuration)
            data[section][key] = value
            cases.append(data)
        data = deepcopy(self.configuration)
        data["tables"][0]["zone"] = "azotea"
        cases.append(data)
        data = deepcopy(self.configuration)
        data["tables"].append(data["tables"][0])
        cases.append(data)
        data = deepcopy(self.configuration)
        data["reservation"]["weekdays"] = [1]
        cases.append(data)
        data = deepcopy(self.configuration)
        data["tables"][0]["x"] = 10**400
        cases.append(data)
        for data in cases:
            with self.subTest(data=data):
                self.assert_error(self.prepare(data), 400, "INVALID_INPUT")
        self.assertEqual(RestaurantConfigurationVersion.objects.count(), 1)
        self.assertEqual(RestaurantTable.objects.count(), 20)
        self.assert_error(self.manager_client.get(ROOT, {"unknown": 1}), 400, "INVALID_INPUT")

    def test_prepare_is_audited_but_does_not_change_active_configuration(self):
        data = deepcopy(self.configuration)
        data["reservation"]["duration_minutes"] = 120
        revision = self.restaurant.availability_revision
        version = self.prepared(data)
        self.assertEqual((version["status"], version["base_configuration_id"], version["created_by"]["id"]), ("draft", self.active_id, self.staff.pk))
        self.assertEqual(version["changes"], [{"path": "reservation.duration_minutes", "before": 90, "after": 120}])
        self.assertIsNone(version["activated_at"])
        self.restaurant.refresh_from_db()
        self.assertEqual((self.restaurant.active_configuration_id, self.restaurant.availability_revision), (self.active_id, revision))
        active = self.manager_client.get(ROOT).json()
        self.assertEqual(active["active"]["id"], self.active_id)
        self.assertEqual(len(active["table_identities"]), 20)

    def test_explicit_confirmation_and_nonblank_reason_required_even_for_replays(self):
        version = self.prepared()["id"]
        for extra in ({"confirmed": False}, {"confirmed": "true"}, {"reason": "  "}, {"reason": "x" * 501}):
            self.assert_error(self.activate(version, **extra), 400, "INVALID_INPUT")
        for missing in ("confirmed", "reason", "expected_active_version_id"):
            data = {"confirmed": True, "reason": "Prueba", "expected_active_version_id": self.active_id}
            del data[missing]
            self.assert_error(self.command(f"{version}/activate/", data), 400, "INVALID_INPUT")
        self.restaurant.refresh_from_db()
        self.assertEqual(self.restaurant.active_configuration_id, self.active_id)

    def test_activation_preserves_reservations_and_records_author_time_reason_changes_once(self):
        booking = self.create()
        before = self.booking_state()
        data = deepcopy(self.configuration)
        data["reservation"]["duration_minutes"] = 120
        version = self.prepared(data)
        self.assertTrue(self.validate(version["id"]).json()["compatible"])
        revision = Restaurant.objects.get(pk=self.restaurant.pk).availability_revision
        first = self.activate(version["id"], reason="  Ampliar duración  ")
        self.assertEqual(first.status_code, 201, first.content)
        result = first.json()
        self.assertEqual(result["status"], "active")
        self.assertEqual(result["activated_by"]["id"], self.staff.pk)
        self.assertEqual(result["activation_reason"], "Ampliar duración")
        self.assertTrue(result["activated_at"])
        self.assertEqual(result["changes"], version["changes"])
        self.assertEqual(self.booking_state(), before)
        replay = self.activate(version["id"], reason="Otro motivo").json()
        self.assertEqual(replay, result)
        self.restaurant.refresh_from_db()
        self.assertEqual(self.restaurant.availability_revision, revision + 1)
        old = self.manager_client.get(ROOT + f"{self.active_id}/").json()
        self.assertEqual(old["status"], "superseded")
        booking.refresh_from_db()
        self.assertEqual((booking.configuration_id, booking.duration_minutes), (self.active_id, 90))

    def test_conflicts_explain_existing_reservations_and_activation_rolls_back(self):
        booking = self.create(time="13:30", table=1)
        data = deepcopy(self.configuration)
        data["reservation"]["first_reservation_time"] = "14:00"
        version = self.prepared(data)
        before = self.database_state()
        result = self.validate(version["id"]).json()
        self.assertFalse(result["compatible"])
        self.assertIn({"reservation": str(booking.pk), "rule": "SCHEDULE_INCOMPATIBLE"}, result["conflicts"])
        self.assert_error(self.activate(version["id"]), 409, "CONFIGURATION_INCOMPATIBLE")
        self.assertEqual(self.database_state(), before)

    def test_activation_rechecks_reservations_created_after_successful_validation(self):
        data = deepcopy(self.configuration)
        data["reservation"]["max_reservations_per_slot"] = 1
        version = self.prepared(data)["id"]
        self.assertTrue(self.validate(version).json()["compatible"])
        self.create(table=1)
        self.create(table=2)
        before = self.booking_state()
        response = self.activate(version)
        self.assert_error(response, 409, "CONFIGURATION_INCOMPATIBLE")
        self.assertIn("SLOT_FULL", {row["code"] for row in response.json()["error"]["fields"]["conflicts"]})
        self.assertEqual(self.booking_state(), before)

    def test_stale_preparation_and_stale_draft_cannot_bypass_base_version_check(self):
        first, stale = self.prepared()["id"], self.prepared()["id"]
        self.assertEqual(self.activate(first).status_code, 201)
        self.assert_error(self.prepare(), 409, "CONFIGURATION_CHANGED")
        self.assert_error(self.validate(stale), 409, "CONFIGURATION_CHANGED")
        self.assert_error(self.activate(stale), 409, "CONFIGURATION_CHANGED")
        self.assert_error(self.activate(stale, expected_active_version_id=first), 409, "CONFIGURATION_CHANGED")
        self.assert_error(self.command(f"{stale}/validate/", {"expected_active_version_id": first}), 409, "CONFIGURATION_CHANGED")

    def test_recovery_distinguishes_never_activated_obsolete_draft_without_audit_writes(self):
        self.create(table=1)
        pending, other = self.prepared(), self.prepared()
        self.assertEqual(self.activate(other["id"]).status_code, 201)
        before, bookings = self.database_state(), self.booking_state()
        response = self.manager_client.get(ROOT + f"{pending['id']}/").json()
        self.assertEqual(response["status"], "draft")
        self.assertIsNone(response["activated_at"])
        self.assertEqual(response["active_configuration_id"], other["id"])
        self.assertEqual(response["base_configuration_id"], self.active_id)
        self.assertEqual(response["created_by"], pending["created_by"])
        self.assertEqual(response["created_at"], pending["created_at"])
        self.assertEqual(response["changes"], pending["changes"])
        self.assert_error(self.activate(pending["id"]), 409, "CONFIGURATION_CHANGED")
        self.assertEqual(self.database_state(), before)
        self.assertEqual(self.booking_state(), bookings)
        history = self.manager_client.get(ROOT + "history/").json()
        self.assertEqual(next(v for v in history["versions"] if v["id"] == pending["id"]), response)

    def test_recovery_preserves_original_activation_audit_after_it_was_superseded(self):
        first = self.prepared()["id"]
        activated = self.activate(first).json()
        self.active_id = first
        second = self.prepared()["id"]
        self.assertEqual(self.activate(second).status_code, 201)
        before = self.database_state()
        result = self.manager_client.get(ROOT + f"{first}/").json()
        self.assertEqual(result["status"], "superseded")
        self.assertEqual(result["active_configuration_id"], second)
        for field in ("activated_at", "activated_by", "activation_reason", "created_at", "changes", "configuration"):
            self.assertEqual(result[field], activated[field])
        self.assertEqual(self.database_state(), before)

    def test_layout_conflicts_block_validation_and_direct_activation_without_changing_reservations(self):
        self.create(table=1)
        bookings = self.booking_state()
        for changes, rule in [({"x": 0, "y": 0}, "TABLE_NOT_VISIBLE"), ({"x": 890}, "TABLE_OUTSIDE_ZONE"),
                              ({"x": 720, "y": 520}, "TABLE_OVERLAP"), ({"x": 352, "y": 488}, "TABLE_OUTSIDE_ZONE")]:
            with self.subTest(changes=changes):
                data = deepcopy(self.configuration)
                data["tables"][0].update(changes)
                version = self.prepared(data)["id"]
                before = self.database_state()
                validation = self.validate(version).json()
                self.assertFalse(validation["compatible"])
                self.assertIn(rule, {c["rule"] for c in validation["conflicts"]})
                self.assertIn(1, {c.get("table_id") for c in validation["conflicts"]})
                self.assert_error(self.activate(version), 409, "CONFIGURATION_INCOMPATIBLE")
                self.assertEqual(self.database_state(), before)
                self.assertEqual(self.booking_state(), bookings)

    def test_valid_table_position_change_keeps_assignment_rules_and_reservations(self):
        self.create(table=1)
        before = self.booking_state()
        data = deepcopy(self.configuration)
        data["tables"][0].update(x=830, y=520)
        version = self.prepared(data)["id"]
        self.assertTrue(self.validate(version).json()["compatible"])
        result = self.activate(version)
        self.assertEqual(result.status_code, 201, result.content)
        self.assertEqual(result.json()["configuration"]["assignment"], self.configuration["assignment"])
        self.assertEqual(self.booking_state(), before)

    def test_historical_table_identity_cannot_be_renumbered_or_recycled(self):
        self.active_id = self.restaurant.active_configuration_id = super().activate(small_configuration()).pk
        data = configuration_data(small_configuration())
        data["tables"][0]["number"] = 100
        self.assert_error(self.prepare(data), 409, "TABLE_IDENTITY_CHANGED")
        data = configuration_data(small_configuration(ids=(1, 21)))
        data["tables"][1]["number"] = 2
        self.assert_error(self.prepare(data), 409, "TABLE_IDENTITY_CHANGED")
        self.assertEqual(RestaurantTable.objects.count(), 20)

    def test_inventory_add_remove_and_restore_preserve_physical_and_historical_identity(self):
        booking = self.create(table=1)
        before = self.booking_state()
        candidate = self.prepared(configuration_data(small_configuration(ids=(1, 21))))
        self.assertEqual(self.activate(candidate["id"]).status_code, 201)
        self.assertEqual(RestaurantTable.objects.count(), 21)
        original_table = RestaurantTable.objects.get(restaurant=self.restaurant, engine_id=2)
        self.active_id = candidate["id"]
        restored = self.prepared(configuration_data(small_configuration(ids=(1, 2))))
        self.assertEqual(self.activate(restored["id"]).status_code, 201)
        self.assertEqual(RestaurantTable.objects.get(restaurant=self.restaurant, engine_id=2).pk, original_table.pk)
        self.assertEqual(RestaurantTable.objects.count(), 21)
        self.assertEqual(self.booking_state(), before)
        booking.refresh_from_db()
        self.assertEqual(booking.configuration_id, self.restaurant.active_configuration_id)

    def test_unknown_versions_are_not_found_and_history_retains_snapshots_and_diffs(self):
        self.assert_error(self.manager_client.get(ROOT + "999999/"), 404, "NOT_FOUND")
        self.assert_error(self.manager_client.get(ROOT + f"{10**50}/"), 404, "NOT_FOUND")
        self.assert_error(self.validate(999999), 404, "NOT_FOUND")
        self.assert_error(self.activate(999999), 404, "NOT_FOUND")
        version = self.prepared()
        self.activate(version["id"])
        history = self.manager_client.get(ROOT + "history/").json()
        self.assertEqual([v["status"] for v in history["versions"]], ["active", "superseded"])
        self.assertEqual(history["versions"][0]["configuration"], version["configuration"])
        self.assertEqual(history["versions"][0]["created_by"]["id"], self.staff.pk)
        self.assertEqual(history["versions"][0]["activation_reason"], "Ajuste de servicio aprobado")
        self.assertEqual(self.manager_client.get(ROOT + "history/?page=2").json()["versions"], [])
        self.assert_error(self.manager_client.get(ROOT + "history/?page=0"), 400, "INVALID_INPUT")

    def test_responses_match_openapi_including_conflicts_and_audit(self):
        from openapi_schema_validator import OAS30Validator, oas30_format_checker

        def contract(response, path, method="get", request=None):
            operation = DOCUMENT["paths"]["/manager/configurations/" + path][method]
            schema = operation["responses"][str(response.status_code)]["content"]["application/json"]["schema"]
            OAS30Validator({**schema, "components": DOCUMENT["components"]}, format_checker=oas30_format_checker).validate(response.json())
            if request:
                schema = operation["requestBody"]["content"]["application/json"]["schema"]
                OAS30Validator({**schema, "components": DOCUMENT["components"]}).validate(request)
            return response.json()

        contract(self.manager_client.get(ROOT), "")
        version = contract(self.prepare(), "", "post", {"configuration": self.configuration, "expected_active_version_id": self.active_id})["id"]
        contract(self.manager_client.get(ROOT + f"{version}/"), "{version_id}/")
        contract(self.validate(version), "{version_id}/validate/", "post")
        contract(self.activate(version), "{version_id}/activate/", "post")
        contract(self.manager_client.get(ROOT + "history/"), "history/")
        self.active_id = version
        data = deepcopy(self.configuration)
        data["reservation"]["first_reservation_time"] = "14:00"
        candidate = self.prepared(data)["id"]
        self.create(time="13:30")
        contract(self.validate(candidate), "{version_id}/validate/", "post")
        contract(self.activate(candidate), "{version_id}/activate/", "post")

    def race(self, *commands):
        barrier = Barrier(len(commands))

        def run(command):
            connections.close_all()
            try:
                client = APIClient(enforce_csrf_checks=True)
                client.cookies = deepcopy(self.manager_client.cookies)
                with connections["default"].cursor() as cursor:
                    cursor.execute("SET lock_timeout = '10s'")
                    cursor.execute("SELECT pg_backend_pid()")
                    pid = cursor.fetchone()[0]
                barrier.wait(timeout=10)
                response = command(client)
                return response.status_code, response.json(), pid
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=len(commands)) as pool:
            results = list(pool.map(run, commands))
        self.assertEqual(len({result[2] for result in results}), len(commands))
        return results

    def test_concurrent_activations_have_one_winner_without_overwriting_other_version(self):
        versions = [self.prepared()["id"], self.prepared()["id"]]
        revision = self.restaurant.availability_revision
        commands = [lambda client, version=version: self.command(f"{version}/activate/", {
            "expected_active_version_id": self.active_id, "confirmed": True, "reason": f"Activación {version}"}, client=client) for version in versions]
        results = self.race(*commands)
        self.assertCountEqual([row[0] for row in results], [201, 409])
        self.assertEqual(next(row[1] for row in results if row[0] == 409)["error"]["code"], "CONFIGURATION_CHANGED")
        self.restaurant.refresh_from_db()
        self.assertEqual(self.restaurant.availability_revision, revision + 1)
        self.assertEqual(RestaurantConfigurationVersion.objects.filter(activated_at__isnull=False).count(), 2)

    def test_concurrent_replays_of_same_activation_increment_revision_once(self):
        version = self.prepared()["id"]
        revision = self.restaurant.availability_revision
        data = {"expected_active_version_id": self.active_id, "confirmed": True, "reason": "Una sola activación"}
        command = lambda client: self.command(f"{version}/activate/", data, client=client)
        results = self.race(command, command)
        self.assertEqual([row[0] for row in results], [201, 201])
        self.assertEqual(results[0][1], results[1][1])
        self.restaurant.refresh_from_db()
        self.assertEqual(self.restaurant.availability_revision, revision + 1)
