"""Recibos reales, contrato estricto y compatibilidad con fotografías anteriores."""
from copy import deepcopy
from unittest.mock import patch

from jsonschema.exceptions import ValidationError

from apps.reservations import services
from apps.reservations.api.serializers import ConfirmationSerializer
from apps.reservations.models import IdempotencyRecord, Reservation
from apps.reservations.tests_persistence.support import small_configuration

from . import test_openapi
from .support import PublicAPICase


class ConfirmationRegressionTests(PublicAPICase):
    assert_contract = test_openapi.OpenAPIResponsesTests.assert_contract
    def test_expanded_confirmation_requires_new_fields_and_still_rejects_unknown_properties(self):
        response = self.post()
        original = self.assert_contract(response, "/reservations/", "post")
        for field in ("local_date", "local_time", "time_zone", "start_utc_offset_seconds", "end_utc_offset_seconds"):
            data = deepcopy(original); del data[field]
            with self.subTest(field=field), patch.object(response, "json", return_value=data), self.assertRaises(ValidationError):
                self.assert_contract(response, "/reservations/", "post")
        for change in ({"start_utc_offset_seconds": 86400}, {"end_utc_offset_seconds": -86400},
                       {"local_date": "2030-02-30"}, {"local_time": "24:00"}, {"time_zone": ""}, {"extra": 1}):
            with self.subTest(change=change), patch.object(response, "json", return_value=original | change), self.assertRaises(ValidationError):
                self.assert_contract(response, "/reservations/", "post")
        self.assertFalse(test_openapi.DOCUMENT["components"]["schemas"]["Confirmation"]["additionalProperties"])

    def test_persisted_receipt_without_offsets_is_replayed_with_original_zone_and_no_configuration_lookup(self):
        real_snapshot = services.reservation_snapshot
        def historical(booking):
            return {key: value for key, value in real_snapshot(booking).items()
                    if key not in ("start_utc_offset_seconds", "end_utc_offset_seconds")}
        with patch.object(services, "reservation_snapshot", side_effect=historical):
            first = self.post(key="historical")
        self.assertEqual(first.status_code, 201, first.content)
        record = IdempotencyRecord.objects.get()
        self.assertNotIn("start_utc_offset_seconds", record.result)
        with patch("apps.reservations.services.configuration_to_domain", side_effect=AssertionError("No reinterpretar configuración")):
            replay = self.post(key="historical")
        self.assertEqual(replay.content, first.content)
        self.assertEqual(replay.json()["start_utc_offset_seconds"], 3600)
        self.assert_contract(replay, "/reservations/", "post")
        self.assertEqual(Reservation.objects.count(), 1)

    def test_frozen_offsets_are_not_recomputed_for_new_persisted_receipts(self):
        response = self.post(key="frozen")
        with patch("apps.reservations.api.serializers.confirmed_utc_offsets", side_effect=AssertionError("Offsets congelados")):
            self.assertEqual(ConfirmationSerializer(IdempotencyRecord.objects.get().result).data, response.json())

    def test_confirmations_cross_both_dst_changes_and_keep_absolute_duration(self):
        self.activate(small_configuration(opening_time="00:00", first_reservation_time="00:00", closing_time="04:00", latest_start_time="02:30"))
        for date, start_offset, end_offset in (("2031-03-30", 0, 3600), ("2031-10-26", 3600, 0)):
            response = self.post(self.payload(date=date, time="00:30"))
            self.assertEqual(response.status_code, 201, response.content)
            data = self.assert_contract(response, "/reservations/", "post")
            self.assertEqual((data["start_utc_offset_seconds"], data["end_utc_offset_seconds"]), (start_offset, end_offset))
            booking = Reservation.objects.get(pk=data["id"])
            self.assertEqual((booking.ends_at - booking.starts_at).total_seconds(), 90 * 60)
