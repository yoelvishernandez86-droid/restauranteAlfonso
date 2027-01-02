"""Validación, privacidad, permisos, límites e integridad en PostgreSQL real."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4
from xml.etree import ElementTree

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.core.exceptions import PermissionDenied
from django.db import connections
from django.test import SimpleTestCase, override_settings
from rest_framework import serializers
from rest_framework.test import APIClient

from apps.qrcodes.services import svg_qr
from apps.reservations.tests_api.support import PublicAPICase
from apps.reservations.tests_persistence.support import REFERENCE
from core.actors import ActorContext
from . import services
from .models import Review, ReviewQR
from .serializers import clean_text

PUBLIC = "/api/v1/reviews/"
MANAGER = "/api/v1/manager/reviews/"


class ReviewValidationTests(SimpleTestCase):
    def test_text_validation_trims_preserves_unicode_and_rejects_bad_types_and_controls(self):
        self.assertEqual(clean_text("  José  ", minimum=2, maximum=80), "José")
        self.assertEqual(clean_text(" Muy bien\r\nGracias 👏 ", minimum=5, maximum=2000, multiline=True), "Muy bien\nGracias 👏")
        for value in (None, True, 123, "", "a", "a\x00b", "a\nb", "a\ud800b", "x" * 81):
            with self.subTest(value=repr(value)), self.assertRaises(serializers.ValidationError):
                clean_text(value, minimum=2, maximum=80)

    def test_svg_is_a_real_local_qr_with_white_background_and_quiet_zone(self):
        payload = "https://alfonso.example/comentarios#token=prueba-firmada"
        svg = svg_qr(payload)
        root = ElementTree.fromstring(svg)
        self.assertEqual(root.tag, "{http://www.w3.org/2000/svg}svg")
        self.assertGreater(len(svg), 1000)
        self.assertTrue(root.findall(".//{http://www.w3.org/2000/svg}path"))
        self.assertNotIn(b"<script", svg)
        self.assertEqual(svg, svg_qr(payload))


class ReviewAPITests(PublicAPICase):
    def setUp(self):
        super().setUp()
        self.staff.user_permissions.add(Permission.objects.get(codename="manage_reviews"))
        self.manager, self.manager_csrf = self.manager_session(self.staff)
        self.guest, self.guest_csrf = self.review_session()
        self.qr = self.qr_command()["qr"]
        self.token = parse_qs(urlsplit(self.qr["url"]).fragment)["token"][0]

    def manager_session(self, user):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(user)
        client.cookies["alfonso_manager_sessionid"] = client.cookies["sessionid"].value
        del client.cookies["sessionid"]
        return client, client.get("/api/v1/manager/session/").json()["csrf_token"]

    def review_session(self):
        client = APIClient(enforce_csrf_checks=True)
        return client, client.get(PUBLIC + "session/").json()["csrf_token"]

    def manager_post(self, suffix, values, *, client=None, csrf=None):
        return (client or self.manager).post(MANAGER + suffix, values, format="json", HTTP_X_CSRFTOKEN=csrf or self.manager_csrf)

    def qr_command(self, revision=None, suffix="qr/"):
        response = self.manager_post(suffix, {"expected_revision": revision})
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def form(self, *, client=None, csrf=None, token=None):
        response = (client or self.guest).post(PUBLIC + "access/", {"token": token or self.token}, format="json", HTTP_X_CSRFTOKEN=csrf or self.guest_csrf)
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["form_token"]

    def send(self, form=None, *, client=None, csrf=None, **extra):
        values = {"form_token": form or self.form(), "name": " Nombre QR ", "comment": " Una visita excelente. ", "website": "", **extra}
        with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(seconds=3)):
            return (client or self.guest).post(PUBLIC, values, format="json", HTTP_X_CSRFTOKEN=csrf or self.guest_csrf)

    def received(self):
        response = self.send()
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def test_anonymous_submission_persists_only_name_comment_and_server_date_without_a_customer(self):
        users = get_user_model().objects.count()
        self.restaurant.refresh_from_db(); revision = self.restaurant.availability_revision
        receipt = self.received()
        row = Review.objects.get(pk=receipt["id"])
        self.assertEqual((row.name, row.comment, row.status, row.revision), ("Nombre QR", "Una visita excelente.", "new", 1))
        self.assertEqual(row.created_at, REFERENCE + timedelta(seconds=3))
        self.assertRegex(row.session_fingerprint, r"^[a-f0-9]{64}$")
        self.assertEqual(set(receipt), {"id", "received", "created_at"})
        self.assertEqual(get_user_model().objects.count(), users)
        self.restaurant.refresh_from_db(); self.assertEqual(self.restaurant.availability_revision, revision)
        self.assertFalse(hasattr(row, "customer_user_id"))

    def test_public_routes_never_list_comments_and_private_data_requires_private_manager_cookie(self):
        receipt = self.received()
        self.assertEqual(self.guest.get(PUBLIC).status_code, 405)
        self.assertEqual(self.guest.get(PUBLIC + receipt["id"] + "/").status_code, 404)
        for suffix in ("", "qr/", "qr/download/"):
            self.assert_error(self.guest.get(MANAGER + suffix), 403, "PERMISSION_DENIED")
        public_manager, _ = self.new_client(user=self.staff)
        self.assert_error(public_manager.get(MANAGER), 403, "PERMISSION_DENIED")
        response = self.manager.get(MANAGER)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["reviews"][0]["id"], receipt["id"])
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assertEqual(response["Referrer-Policy"], "no-referrer")

    def test_every_manager_route_requires_manager_kind_and_explicit_permission(self):
        receipt = self.received()
        for kind, permission in (("customer", True), ("institutional", True), ("manager", False)):
            user = get_user_model().objects.create_user(username=uuid4().hex, identity_kind=kind, is_staff=True)
            if permission:
                user.user_permissions.add(Permission.objects.get(codename="manage_reviews"))
            client, csrf = self.manager_session(user)
            for suffix in ("", "qr/", "qr/download/"):
                self.assert_error(client.get(MANAGER + suffix), 403, "PERMISSION_DENIED")
            for suffix, values in (("qr/", {"expected_revision": 1}), ("qr/revoke/", {"expected_revision": 1}),
                                   (receipt["id"] + "/", {"expected_revision": 1, "status": "read"})):
                self.assert_error(self.manager_post(suffix, values, client=client, csrf=csrf), 403, "PERMISSION_DENIED")
            with self.assertRaises(PermissionDenied):
                services.change_qr(ActorContext(user=user), 1)

    def test_manager_group_gets_review_permission_and_institutional_role_does_not(self):
        from importlib import import_module
        from django.apps import apps
        from django.db import connection
        # TransactionTestCase vacía los datos de migración entre métodos.
        with connection.schema_editor() as editor:
            import_module("apps.accounts.migrations.0002_staff_roles").create_roles(apps, editor)
            import_module("apps.reviews.migrations.0001_initial").grant_manager_permission(apps, editor)
        self.assertTrue(Group.objects.get(name="Encargado").permissions.filter(codename="manage_reviews").exists())
        self.assertFalse(Group.objects.get(name="Camarero").permissions.filter(codename="manage_reviews").exists())
        self.assertTrue(self.manager.get("/api/v1/manager/session/").json()["user"]["can_manage_reviews"])

    def test_csrf_and_origin_are_required_for_anonymous_and_manager_writes(self):
        form = self.form()
        for url, body, client in ((PUBLIC + "access/", {"token": self.token}, self.guest),
                                  (PUBLIC, {"form_token": form, "name": "Nombre", "comment": "Comentario"}, self.guest),
                                  (MANAGER + "qr/", {"expected_revision": 1}, self.manager),
                                  (MANAGER + "qr/revoke/", {"expected_revision": 1}, self.manager)):
            self.assert_error(client.post(url, body, format="json"), 403, "CSRF_FAILED")
        bad_origin = self.guest.post(PUBLIC + "access/", {"token": self.token}, format="json",
            HTTP_X_CSRFTOKEN=self.guest_csrf, HTTP_ORIGIN="https://untrusted.example")
        self.assert_error(bad_origin, 403, "CSRF_FAILED")
        self.assertEqual(Review.objects.count(), 0)
        self.assertEqual(ReviewQR.objects.get().revision, 1)

    def test_strict_validation_rejects_extra_fields_bad_types_lengths_and_honeypot(self):
        form = self.form()
        for extra in ({"email": "x@example.test"}, {"status": "read"}, {"name": True}, {"name": " "}, {"name": "x" * 81},
                      {"comment": 123}, {"comment": "poco"}, {"comment": "x" * 2001}, {"comment": "texto\x00"},
                      {"website": "https://spam.example"}):
            with self.subTest(extra=repr(extra)):
                self.assert_error(self.send(form, **extra), 400, "INVALID_INPUT")
        import json
        malformed = self.guest.post(PUBLIC, json.dumps({"form_token": form, "name": "Nombre", "comment": "texto\ud800"}),
            content_type="application/json", HTTP_X_CSRFTOKEN=self.guest_csrf)
        self.assert_error(malformed, 400, "INVALID_INPUT")
        self.assertFalse(Review.objects.exists())

    def test_signed_link_cannot_be_replaced_by_raw_nonce_or_tampered_values(self):
        for token in (ReviewQR.objects.get().nonce, self.token + "x", "invalid"):
            response = self.guest.post(PUBLIC + "access/", {"token": token}, format="json", HTTP_X_CSRFTOKEN=self.guest_csrf)
            self.assert_error(response, 404, "REVIEW_ACCESS_INVALID")
        self.assertFalse(Review.objects.exists())

    def test_server_wait_honeypot_and_persistent_cooldown_block_spam_without_affecting_replay(self):
        form = self.form()
        too_fast = self.guest.post(PUBLIC, {"form_token": form, "name": "Nombre", "comment": "Comentario"}, format="json", HTTP_X_CSRFTOKEN=self.guest_csrf)
        self.assert_error(too_fast, 429, "REVIEW_TOO_FAST")
        self.assertEqual(too_fast["Retry-After"], "2")
        first = self.send(form)
        self.assertEqual(first.status_code, 201, first.content)
        self.assertEqual(self.send(form).json(), first.json())
        self.assert_error(self.send(), 429, "REVIEW_COOLDOWN")
        self.assertEqual(Review.objects.count(), 1)

    def test_form_is_bound_to_guest_session_and_has_a_signed_expiry(self):
        form = self.form()
        other, csrf = self.review_session()
        self.assert_error(self.send(form, client=other, csrf=csrf), 403, "REVIEW_FORM_INVALID")
        with patch("django.core.signing.time.time", return_value=0):
            expired = self.form()
        self.assert_error(self.send(expired), 403, "REVIEW_FORM_INVALID")
        self.assertFalse(Review.objects.exists())

    def test_same_form_has_one_receipt_and_cannot_be_reused_with_different_content(self):
        form = self.form()
        first = self.send(form)
        self.assertEqual(first.status_code, 201, first.content)
        self.assertEqual(self.send(form).content, first.content)
        self.assert_error(self.send(form, comment="Un comentario diferente"), 409, "REVIEW_FORM_REUSED")
        self.assertEqual(Review.objects.count(), 1)

    def test_renewal_and_revocation_invalidate_old_links_and_open_forms_but_keep_comments(self):
        self.received()
        pending = self.form()
        rotated = self.qr_command(1)["qr"]
        self.assertNotEqual(rotated["url"], self.qr["url"])
        self.assertEqual(rotated["revision"], 2)
        old = self.guest.post(PUBLIC + "access/", {"token": self.token}, format="json", HTTP_X_CSRFTOKEN=self.guest_csrf)
        self.assert_error(old, 404, "REVIEW_ACCESS_INVALID")
        self.assert_error(self.send(pending), 404, "REVIEW_ACCESS_INVALID")
        revoked = self.qr_command(2, "qr/revoke/")["qr"]
        self.assertEqual((revoked["active"], revoked["url"], revoked["revision"]), (False, None, 3))
        self.assertEqual(self.manager.get(MANAGER + "qr/download/").status_code, 404)
        fresh = self.qr_command(3)["qr"]
        self.assertTrue(fresh["active"])
        self.assertNotEqual(fresh["url"], rotated["url"])
        self.assertEqual(Review.objects.count(), 1)

    def test_svg_download_is_authenticated_uncached_and_reflects_the_current_qr(self):
        response = self.manager.get(MANAGER + "qr/download/", HTTP_ACCEPT="image/svg+xml, application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Content-Type"], "image/svg+xml")
        self.assertIn("attachment", response["Content-Disposition"])
        self.assertEqual(response["Cache-Control"], "no-store")
        ElementTree.fromstring(response.content)
        self.assertEqual(response.content, svg_qr(self.qr["url"]))
        self.qr_command(1)
        self.assertNotEqual(self.manager.get(MANAGER + "qr/download/").content, response.content)

    def test_manager_reads_archives_restores_and_cannot_publish_or_replace_content(self):
        row = self.received()
        url = row["id"] + "/"
        original = Review.objects.get(pk=row["id"])
        for revision, status in ((1, "read"), (2, "archived"), (3, "new")):
            response = self.manager_post(url, {"expected_revision": revision, "status": status})
            self.assertEqual(response.status_code, 201, response.content)
            self.assertEqual((response.json()["status"], response.json()["revision"]), (status, revision + 1))
            self.assertEqual(self.manager.get(MANAGER, {"status": status}).json()["reviews"][0]["id"], row["id"])
        for values in ({"expected_revision": 4, "status": "published"}, {"expected_revision": 4, "status": "read", "comment": "Editado"}):
            self.assert_error(self.manager_post(url, values), 400, "INVALID_INPUT")
        current = Review.objects.get(pk=row["id"])
        self.assertEqual((current.name, current.comment, current.created_at), (original.name, original.comment, original.created_at))
        self.assertEqual(current.managed_by_id, self.staff.pk)

    def test_expected_revisions_protect_qr_and_comment_management(self):
        self.qr_command(1)
        self.assert_error(self.manager_post("qr/", {"expected_revision": 1}), 409, "REVIEW_QR_CHANGED")
        self.assert_error(self.manager_post("qr/revoke/", {"expected_revision": 1}), 409, "REVIEW_QR_CHANGED")
        self.assertEqual(ReviewQR.objects.get().revision, 2)
        token = services.qr_token(ReviewQR.objects.get())
        form = self.form(token=token)
        row = self.send(form).json()
        self.assertEqual(self.manager_post(row["id"] + "/", {"expected_revision": 1, "status": "read"}).status_code, 201)
        self.assert_error(self.manager_post(row["id"] + "/", {"expected_revision": 1, "status": "archived"}), 409, "REVIEW_CHANGED")

    def test_pagination_is_bounded_and_invalid_filters_are_rejected(self):
        from core.persistence import restaurant_transaction
        with restaurant_transaction(self.restaurant.pk):
            qr = ReviewQR.objects.get()
            for index in range(26):
                Review.objects.create(qr=qr, qr_revision=1, submission_id=uuid4(), session_fingerprint="f" * 64,
                    name=f"Cliente {index}", comment="Comentario de prueba", created_at=REFERENCE, updated_at=REFERENCE)
        first = self.manager.get(MANAGER, {"status": "all"}).json()
        second = self.manager.get(MANAGER, {"status": "all", "page": 2}).json()
        self.assertEqual((len(first["reviews"]), first["has_more"], len(second["reviews"]), second["has_more"]), (25, True, 1, False))
        self.assertFalse({row["id"] for row in first["reviews"]} & {row["id"] for row in second["reviews"]})
        for params in ({"page": "0"}, {"status": "published"}, {"token": self.token}):
            self.assert_error(self.manager.get(MANAGER, params), 400, "INVALID_INPUT")

    def test_real_ip_rate_limit_ignores_forwarded_headers_and_returns_retry_after(self):
        from django.conf import settings
        rates = {**settings.PUBLIC_API_THROTTLE_RATES, "reviews_create_ip": "1/hour", "reviews_create_session": None}
        form = self.form()
        with override_settings(PUBLIC_API_THROTTLE_RATES=rates):
            self.assertEqual(self.send(form).status_code, 201)
            other, csrf = self.review_session()
            second = self.form(client=other, csrf=csrf)
            with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(seconds=3)):
                response = other.post(PUBLIC, {"form_token": second, "name": "Otro nombre", "comment": "Otro comentario"}, format="json",
                    HTTP_X_CSRFTOKEN=csrf, HTTP_X_FORWARDED_FOR="203.0.113.1")
            self.assert_error(response, 429, "RATE_LIMITED")
            self.assertGreater(int(response["Retry-After"]), 0)
        self.assertEqual(Review.objects.count(), 1)

    def test_session_rate_and_access_rate_are_enforced(self):
        from django.conf import settings
        rates = {**settings.PUBLIC_API_THROTTLE_RATES, "reviews_create_session": "1/hour"}
        form = self.form()
        with override_settings(PUBLIC_API_THROTTLE_RATES=rates):
            self.assertEqual(self.send(form).status_code, 201)
            self.assert_error(self.send(form), 429, "RATE_LIMITED")
        rates["reviews_access"] = "1/min"
        with override_settings(PUBLIC_API_THROTTLE_RATES=rates):
            self.assertEqual(self.guest.get(PUBLIC + "session/").status_code, 200)
            self.assert_error(self.guest.get(PUBLIC + "session/"), 429, "RATE_LIMITED")

    def test_concurrent_retries_persist_only_one_comment_and_return_the_same_receipt(self):
        form = self.form()
        session = dict(self.guest.session)
        barrier = Barrier(2)
        def send_once(_):
            try:
                barrier.wait(timeout=10)
                return services.submit(session, form_token=form, name="Nombre", comment="Comentario concurrente")
            finally:
                connections.close_all()
        with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(seconds=3)), ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(send_once, range(2)))
        self.assertEqual(results[0], results[1])
        self.assertEqual(Review.objects.count(), 1)

    def test_business_writes_require_the_existing_transaction_service(self):
        with self.assertRaises(RuntimeError):
            ReviewQR.objects.update(active=False)

    def test_revocation_and_submission_share_the_same_transaction_lock(self):
        from core.public_api import PublicAPIError
        form, session = self.form(), dict(self.guest.session)
        barrier = Barrier(2)
        def act(action):
            try:
                barrier.wait(timeout=10)
                if action == "revoke":
                    return services.change_qr(ActorContext(user=self.staff), 1, revoke=True).active
                try:
                    return services.submit(session, form_token=form, name="Nombre", comment="Comentario concurrente")
                except PublicAPIError as error:
                    return error.public_code
            finally:
                connections.close_all()
        with patch("django.utils.timezone.now", return_value=REFERENCE + timedelta(seconds=3)), ThreadPoolExecutor(max_workers=2) as pool:
            revoked, submission = list(pool.map(act, ("revoke", "submit")))
        self.assertFalse(revoked)
        self.assertFalse(ReviewQR.objects.get().active)
        if isinstance(submission, dict):
            self.assertEqual(Review.objects.get().qr_revision, 1)
        else:
            self.assertEqual(submission, "REVIEW_ACCESS_INVALID")
            self.assertFalse(Review.objects.exists())
        self.assert_error(self.send(form), 404, "REVIEW_ACCESS_INVALID")

    def test_openapi_validates_real_public_and_manager_contracts(self):
        import json
        from pathlib import Path
        from openapi_schema_validator import OAS30Validator, oas30_format_checker
        document = json.loads((Path(__file__).resolve().parents[3] / "docs/reviews-api.openapi.json").read_text())
        def validate(schema, payload):
            OAS30Validator({**document["components"]["schemas"][schema], "components": document["components"]},
                format_checker=oas30_format_checker).validate(payload)
        validate("QRState", {"qr": None})
        validate("Session", self.guest.get(PUBLIC + "session/").json())
        access = self.guest.post(PUBLIC + "access/", {"token": self.token}, format="json", HTTP_X_CSRFTOKEN=self.guest_csrf)
        validate("Access", {"token": self.token}); validate("Form", access.json())
        values = {"form_token": access.json()["form_token"], "name": "Nombre QR", "comment": "Comentario de contrato", "website": ""}
        validate("Submission", values)
        receipt = self.send(values["form_token"], name=values["name"], comment=values["comment"]).json()
        validate("Receipt", receipt)
        validate("QRState", self.manager.get(MANAGER + "qr/").json())
        validate("ReviewPage", self.manager.get(MANAGER).json())
        managed = self.manager_post(receipt["id"] + "/", {"expected_revision": 1, "status": "read"})
        validate("Review", managed.json())
        validate("QRState", self.qr_command(1, "qr/revoke/"))
