"""Entradas estrictas, semántica JavaScript de contacto y fronteras temporales."""

import json
import subprocess
from unittest.mock import patch

from django.db import OperationalError
from django.test import SimpleTestCase

from apps.reservations.api.serializers import ReservationCreateSerializer
from apps.reservations.models import Reservation
from apps.reservations.tests_persistence.support import DAY, small_configuration
from core.validators import normalize_phone, public_contact_errors

from .support import CONFIGURATION_URL, CREATE_URL, SLOTS_URL, TABLES_URL, PublicAPICase


class ContactSemanticsTests(SimpleTestCase):
    def test_unicode_lengths_spaces_and_normalization_match_javascript_reference(self):
        fixtures = [
            ["Ana", "+34 (600) 123-456", ""], [" A ", "+1234567", ""],
            ["😀", "+1234567", ""], ["😀" * 40, "+1234567", "😀" * 250],
            ["😀" * 41, "+1234567", ""], ["Ana", "+1234567", "😀" * 251],
            ["\ufeffA\ufeff", "+1234567", ""], ["\ufeffAna\ufeff", "+34\ufeff600123456", ""],
            ["\u0085A\u0085", "+1234567", ""], ["\u001cA\u001c", "+1234567", ""],
            ["Ana", "+34\u0085600123456", ""], ["Ana", "+34\u00a0600123456", ""],
            ["Ana", "+１２３４５６７", ""], ["Ana", "+١٢٣٤٥٦٧", ""],
            ["Ana", "+0234567", ""], ["Ana", "+123456", ""], ["Ana", "+1234567890123456", ""],
            ["e\u0301", "+1234567", "x" * 500], [" Ana ", "+1234567", "x" * 501],
        ]
        script = r"""
const values = JSON.parse(process.argv[1]);
process.stdout.write(JSON.stringify(values.map(([name, phone, notes]) => {
  const normalized = phone.replace(/[\s().-]/g, '');
  return {valid: name.trim().length >= 2 && name.trim().length <= 80 &&
    /^\+[1-9]\d{6,14}$/.test(normalized) && notes.length <= 500, normalized};
})));
"""
        result = subprocess.run(["node", "--eval", script, json.dumps(fixtures)], capture_output=True, text=True, timeout=15, check=True)
        for values, expected in zip(fixtures, json.loads(result.stdout)):
            with self.subTest(values=values):
                self.assertEqual(not public_contact_errors(*values), expected["valid"])
                self.assertEqual(normalize_phone(values[1]), expected["normalized"])


class PublicValidationTests(PublicAPICase):
    def test_contact_boundaries_and_original_technical_limits(self):
        valid = [("😀", "+1234567", ""), ("😀" * 40, "+123456789012345", "😀" * 250),
                 (" " * 78 + "Ana" + " " * 79, "+34 600 123 456", "")]
        for name, phone, notes in valid:
            with self.subTest(name=name):
                serializer = ReservationCreateSerializer(data=self.payload(name=name, phone=phone, notes=notes))
                self.assertTrue(serializer.is_valid(), serializer.errors)
        invalid = [dict(name=" A "), dict(name="😀" * 41), dict(name=" " * 158 + "Ana"),
                   dict(phone="+0234567"), dict(phone="+１２３４５６７"), dict(phone="+123456"),
                   dict(phone="+1234567890123456"), dict(phone="+1234567" + " " * 73),
                   dict(notes="😀" * 251), dict(name="A\x00B"), dict(name="\u0085\u0085"),
                   dict(phone="+34\u0085600123456"), dict(name="\ufeff \ufeff")]
        before = self.database_state()
        for values in invalid:
            with self.subTest(fields=list(values)):
                self.assert_error(self.post(self.payload(**values)), 400, "INVALID_INPUT")
        self.assertEqual(self.database_state(), before)
        response = self.client.post(CREATE_URL, json.dumps(self.payload(notes="\ud800")), content_type="application/json",
                                    HTTP_IDEMPOTENCY_KEY="surrogate", HTTP_X_CSRFTOKEN=self.csrf)
        self.assert_error(response, 400, "INVALID_INPUT")

    def test_original_unicode_contact_is_preserved_and_normalization_is_shared(self):
        payload = self.payload(name="\ufeff e\u0301 \ufeff", phone="+34\ufeff(600).123-456", notes="😀")
        self.assertEqual(self.post(payload).status_code, 201)
        booking = Reservation.objects.get()
        self.assertEqual((booking.original_name, booking.original_phone, booking.notes), (payload["name"], payload["phone"], "😀"))
        self.assertEqual(booking.normalized_phone, normalize_phone(payload["phone"]))

    def test_optional_notes_default_to_empty_string(self):
        payload = self.payload()
        payload.pop("notes")
        self.assertEqual(self.post(payload).status_code, 201)
        self.assertEqual(Reservation.objects.get().notes, "")

    def test_invalid_json_types_are_never_coerced(self):
        cases = [dict(guest_count=True), dict(guest_count="2"), dict(guest_count=2.0), dict(guest_count=None),
                 dict(name=123), dict(phone=34600123456), dict(notes=False), dict(date=20300615),
                 dict(time=13), dict(expected_configuration_id=True), dict(expected_configuration_id="1"),
                 dict(expected_configuration_id=2**63), dict(preference="automatic"),
                 dict(preference={"kind": "specific", "table_id": True}), dict(preference={"kind": "specific", "table_id": "1"})]
        before = self.database_state()
        for values in cases:
            with self.subTest(values=values):
                self.assertEqual(self.post(self.payload(**values)).status_code, 400)
        for body in ([], 2, None, "reservation"):
            response = self.client.post(CREATE_URL, json.dumps(body), content_type="application/json",
                                        HTTP_IDEMPOTENCY_KEY="typed", HTTP_X_CSRFTOKEN=self.csrf)
            self.assertEqual(response.status_code, 400)
        self.assertEqual(self.database_state(), before)

    def test_unknown_duplicate_and_ambiguous_query_parameters_are_rejected(self):
        cases = [
            (CONFIGURATION_URL + "?reference=2030-01-01", "INVALID_INPUT"),
            (SLOTS_URL + f"?date={DAY}&date={DAY}&guest_count=2", "INVALID_INPUT"),
            (SLOTS_URL + f"?date={DAY}&guest_count=2&guest_count=3", "INVALID_INPUT"),
            (SLOTS_URL + f"?date={DAY}&guest_count=2&origin=phone", "INVALID_INPUT"),
            (SLOTS_URL + f"?date={DAY}&guest_count=02", "INVALID_GUEST_COUNT"),
            (SLOTS_URL + f"?date={DAY}&guest_count=2.0", "INVALID_GUEST_COUNT"),
            (TABLES_URL + f"?date={DAY}&time=13:00&guest_count=2&preference=automatic&table_id=1", "INVALID_PREFERENCE"),
            (TABLES_URL + f"?date={DAY}&time=13:00&guest_count=2&preference=specific", "INVALID_PREFERENCE"),
            (TABLES_URL + f"?date={DAY}&time=13:00&guest_count=2&preference=automatic&time=13:30", "INVALID_INPUT"),
        ]
        for path, code in cases:
            with self.subTest(path=path):
                self.assert_error(self.client.get(path), 400, code)
        self.assert_error(self.client.post(CREATE_URL + "?origin=phone", self.payload(), format="json",
                                          HTTP_IDEMPOTENCY_KEY="query", HTTP_X_CSRFTOKEN=self.csrf), 400, "INVALID_INPUT")

    def test_unknown_nested_fields_and_duplicate_json_members_are_rejected(self):
        self.assert_error(self.post(self.payload(preference={"kind": "automatic", "assignment": [1]})), 400, "INVALID_INPUT")
        body = json.dumps(self.payload())
        duplicates = [body[:-1] + ', "guest_count": 2}', body.replace('"kind": "automatic"', '"kind": "specific", "table_id": 1, "table_id": 2')]
        for raw in duplicates + ['{"name": NaN}', '{', body + "x", body.replace('"guest_count": 2', '"guest_count": Infinity'),
                                 json.dumps({"\ud800": "unknown"})]:
            with self.subTest(raw=raw[:20]):
                response = self.client.post(CREATE_URL, raw, content_type="application/json",
                                            HTTP_IDEMPOTENCY_KEY="duplicate", HTTP_X_CSRFTOKEN=self.csrf)
                self.assert_error(response, 400, "INVALID_INPUT")

    def test_json_body_size_and_media_type_are_bounded(self):
        response = self.client.post(CREATE_URL, "x" * 16_385, content_type="application/json",
                                    HTTP_IDEMPOTENCY_KEY="large", HTTP_X_CSRFTOKEN=self.csrf)
        self.assert_error(response, 400, "INVALID_INPUT")
        response = self.client.post(CREATE_URL, "date=2030-06-15", content_type="application/x-www-form-urlencoded",
                                    HTTP_IDEMPOTENCY_KEY="form", HTTP_X_CSRFTOKEN=self.csrf)
        self.assert_error(response, 415, "UNSUPPORTED_MEDIA_TYPE")

    def test_idempotency_header_is_required_unique_and_bounded(self):
        for key in (None, "", "a,b", "a b", "á", "x" * 129):
            with self.subTest(key=key):
                headers = {} if key is None else {"HTTP_IDEMPOTENCY_KEY": key}
                response = self.client.post(CREATE_URL, self.payload(), format="json", HTTP_X_CSRFTOKEN=self.csrf, **headers)
                self.assert_error(response, 400, "INVALID_IDEMPOTENCY_KEY")
        self.assertEqual(Reservation.objects.count(), 0)

    def test_bad_dates_times_counts_and_missing_fields_are_invalid_not_empty_availability(self):
        for date in ("0000-01-01", "10000-01-01", "2030-02-29", "2030-6-15", "2030-06-15T00:00:00Z"):
            with self.subTest(date=date):
                self.assert_error(self.slots(date=date), 400, "INVALID_DATE")
                self.assert_error(self.post(self.payload(date=date)), 400, "INVALID_DATE")
        for time in ("13:0", "24:00", "13:00:00", "13:00Z", "13:10", "12:30"):
            with self.subTest(time=time):
                self.assert_error(self.tables(time=time), 400, "INVALID_TIME")
                self.assert_error(self.post(self.payload(time=time)), 400, "INVALID_TIME")
        for guests in (0, -1, 23, 2**40):
            self.assert_error(self.slots(guest_count=guests), 400, "INVALID_GUEST_COUNT")
            self.assert_error(self.post(self.payload(guest_count=guests)), 400, "INVALID_GUEST_COUNT")
        self.assert_error(self.client.get(SLOTS_URL), 400, "INVALID_INPUT")
        payload = self.payload()
        payload.pop("expected_configuration_id")
        self.assert_error(self.post(payload), 400, "INVALID_INPUT")

    def test_unrepresentable_extreme_intervals_are_never_offered_or_written(self):
        self.activate(small_configuration(time_zone="Pacific/Honolulu", first_reservation_time="12:00"))
        before = self.database_state()
        response = self.slots(date="9999-12-31")
        self.assertEqual(response.status_code, 200, response.content)
        slots = {slot["time"]: slot for slot in response.json()["slots"]}
        self.assertEqual(slots["12:00"]["status"], "available")
        self.assertEqual(slots["13:00"], {"time": "13:00", "status": "unavailable", "reason": "RESERVATION_INTERVAL_OUT_OF_RANGE"})
        for time in ("13:00", "14:00"):
            with self.subTest(time=time):
                self.assert_error(self.tables(date="9999-12-31", time=time), 400, "RESERVATION_INTERVAL_OUT_OF_RANGE")
                self.assert_error(self.post(self.payload(date="9999-12-31", time=time)), 400, "RESERVATION_INTERVAL_OUT_OF_RANGE")
        self.assertEqual(self.database_state(), before)
        self.assertEqual(self.post(self.payload(date="9999-12-31", time="12:00")).status_code, 201)

    def test_lower_utc_frontier_is_a_controlled_error(self):
        self.activate(small_configuration(time_zone="Asia/Tokyo", opening_time="00:00", first_reservation_time="00:00",
                                          closing_time="03:00", latest_start_time="01:30"))
        before = self.database_state()
        self.assert_error(self.tables(date="0001-01-01", time="00:00"), 400, "RESERVATION_INTERVAL_OUT_OF_RANGE")
        self.assert_error(self.post(self.payload(date="0001-01-01", time="00:00")), 400, "RESERVATION_INTERVAL_OUT_OF_RANGE")
        self.assertTrue(all(slot["status"] == "unavailable" for slot in self.slots(date="0001-01-01").json()["slots"]))
        self.assertEqual(self.database_state(), before)

    def test_infrastructure_and_unexpected_failures_do_not_leak_details_or_use_mock_data(self):
        for error, status, code in ((OperationalError("postgres private host / personal data"), 503, "INFRASTRUCTURE_UNAVAILABLE"),
                                    (RuntimeError("private contact / unexpected"), 500, "INTERNAL_ERROR")):
            with self.subTest(code=code), patch("apps.reservations.public_services.public_restaurant", side_effect=error):
                response = self.client.get(CONFIGURATION_URL)
                self.assert_error(response, status, code)
                self.assertNotIn("private", response.content.decode())
                self.assertNotIn("tables", response.json())
