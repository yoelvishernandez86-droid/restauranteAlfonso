"""Regresiones de geometría compartidas con el cliente, sin tocar el motor."""

from dataclasses import replace
import json
from pathlib import Path

from django.test import SimpleTestCase

from apps.reservations.domain.configuration import DEFAULT_RESTAURANT_CONFIGURATION
from apps.reservations.domain.types import RestaurantTable
from .layout import table_layout_conflicts, table_plan_geometry


FIXTURES = Path(__file__).resolve().parents[3] / "frontend/tests"


class TableLayoutTests(SimpleTestCase):
    def test_mobile_and_desktop_geometry_matches_client_fixture(self):
        self.assertEqual(table_plan_geometry(), json.loads((FIXTURES / "tablePlan.fixture.json").read_text()))
        self.assertEqual(table_layout_conflicts(DEFAULT_RESTAURANT_CONFIGURATION.tables), ())

    def test_boundaries_zones_chair_overlaps_and_clipping_match_client(self):
        for scenario in json.loads((FIXTURES / "tableLayoutScenarios.json").read_text()):
            with self.subTest(scenario=scenario["name"]):
                self.assertEqual(list(table_layout_conflicts(tuple(RestaurantTable(**table) for table in scenario["tables"]))), scenario["conflicts"])

    def test_nonfinite_or_unrepresentable_coordinates_and_unknown_zones_are_rejected(self):
        table = DEFAULT_RESTAURANT_CONFIGURATION.tables[0]
        for changes in ({"x": float("nan")}, {"y": float("inf")}, {"x": 10**400}, {"x": True}, {"zone": "azotea"}):
            with self.subTest(changes=changes):
                self.assertEqual(table_layout_conflicts((replace(table, **changes),)), ({"rule": "TABLE_POSITION_INVALID", "table_id": table.id},))
