"""Valida cuerpos reales de APIClient/PostgreSQL con el dialecto OpenAPI 3.0."""

from copy import deepcopy
import json
from pathlib import Path

from django.core.cache import cache
from django.test import override_settings
from jsonschema.exceptions import ValidationError
from openapi_schema_validator import OAS30Validator, oas30_format_checker

from .support import CONFIGURATION_URL, CREATE_URL, PublicAPICase, UNLIMITED


DOCUMENT = json.loads((Path(__file__).resolve().parents[4] / "docs/reservation-api.openapi.json").read_text())


class OpenAPIResponsesTests(PublicAPICase):
    def assert_contract(self, response, path, method="get", document=DOCUMENT):
        schema = document["paths"][path][method]["responses"][str(response.status_code)]["content"]["application/json"]["schema"]
        OAS30Validator({**schema, "components": document["components"]}, format_checker=oas30_format_checker).validate(response.json())
        return response.json()

    def test_successful_assignment_with_explicit_null_matches_contract(self):
        response = self.tables()
        data = self.assert_contract(response, "/availability/tables/")
        self.assertIsNone(data["assignment_reason"])
        self.assertIsNotNone(data["requested_assignment"])
        # Regresión: el contrato previo rechazaba esta misma respuesta real.
        old = deepcopy(DOCUMENT)
        old["components"]["schemas"]["Tables"]["properties"]["assignment_reason"]["enum"].remove(None)
        with self.assertRaises(ValidationError):
            self.assert_contract(response, "/availability/tables/", document=old)

    def test_rejected_specific_assignment_and_null_requested_assignment(self):
        self.create(table=1)
        data = self.assert_contract(self.tables(preference="specific", table_id=1), "/availability/tables/")
        self.assertEqual(data["assignment_reason"], "REQUESTED_TABLE_UNAVAILABLE")
        self.assertIsNone(data["requested_assignment"])
        self.assertIsNotNone(data["automatic_assignment"])

    def test_both_assignments_can_be_null_without_leaving_the_contract(self):
        self.create(table=1)
        self.create(table=2)
        data = self.assert_contract(self.tables(), "/availability/tables/")
        self.assertEqual(data["assignment_reason"], "SLOT_FULL")
        self.assertIsNone(data["automatic_assignment"])
        self.assertIsNone(data["requested_assignment"])

    def test_persisted_configuration_and_slots_match_contract(self):
        self.assert_contract(self.client.get(CONFIGURATION_URL), "/restaurant/configuration/")
        self.assert_contract(self.slots(), "/availability/slots/")

    def test_committed_confirmation_matches_contract(self):
        response = self.post()
        self.assertEqual(response.status_code, 201)
        self.assert_contract(response, "/reservations/", "post")

    def test_real_validation_csrf_and_availability_errors_match_contract(self):
        self.assert_contract(self.slots(date="2030-02-30"), "/availability/slots/")
        self.assert_contract(self.post(self.payload(name="A")), "/reservations/", "post")
        csrf = self.client.post(CREATE_URL, self.payload(), format="json", HTTP_IDEMPOTENCY_KEY="no-csrf")
        self.assertEqual(csrf.status_code, 403)
        self.assert_contract(csrf, "/reservations/", "post")
        self.create(table=1)
        self.create(table=2)
        conflict = self.post()
        self.assertEqual(conflict.status_code, 409)
        self.assert_contract(conflict, "/reservations/", "post")

    def test_throttled_response_matches_contract(self):
        cache.clear()
        with override_settings(PUBLIC_API_THROTTLE_RATES={**UNLIMITED, "public_read": "1/min"}):
            self.assertEqual(self.slots().status_code, 200)
            response = self.slots()
            self.assertEqual(response.status_code, 429)
            self.assert_contract(response, "/availability/slots/")
