"""Differential checks against the unchanged TypeScript reference engine.

These tests deliberately use the legacy (12:00 / zero advance) configuration.
Approved backend policy differences have their own domain tests. The shared
JSON is read in place, so changes to the original 17 scenarios affect both
engines. The Node oracle requires only Node 22.22.2, not npm dependencies.
"""

from collections.abc import Mapping
from dataclasses import fields, is_dataclass, replace
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import shutil
import subprocess
import unittest

from apps.reservations.domain.assignment import get_table_assignment_result
from apps.reservations.domain.availability import (
    get_assignment_result,
    get_available_tables,
    get_time_slots,
)
from apps.reservations.domain.configuration import (
    LEGACY_RESTAURANT_CONFIGURATION, validate_restaurant_configuration,
)
from apps.reservations.domain.dates import (
    get_local_date_key, get_local_minute_of_day, get_zoned_datetime_timestamp,
    local_datetime_to_instant,
)
from apps.reservations.domain.types import ExistingReservation, TablePreference


ROOT = Path(__file__).resolve().parents[4]
SCENARIOS = ROOT / "frontend/tests/assignmentScenarios.json"
ORACLE = Path(__file__).with_name("ts_reference.ts")
LEGACY = LEGACY_RESTAURANT_CONFIGURATION
TERRACE_MASKS = (0, 1, 2, 3, 7, 43, 173, 256, 512, 768, 1022, 1023)
INTERIOR_COUNTS = (0, 1, 2, 3, 4, 6, 8, 10)


def camel(name):
    return re.sub(r"_([a-z])", lambda match: match[1].upper(), name)


def wire(value):
    """Represent immutable Python contracts in the original TS JSON shape."""
    if is_dataclass(value):
        return {camel(field.name): wire(getattr(value, field.name))
                for field in fields(value)}
    if isinstance(value, Mapping):
        return {str(key): wire(item) for key, item in value.items()}
    if isinstance(value, (tuple, list)):
        return [wire(item) for item in value]
    return value


def configuration_wire(configuration):
    result = wire(configuration)
    # This independent field was approved for the backend only. For equivalence
    # its value equals openingTime, which is the TS first-reservation rule.
    result["reservation"].pop("firstReservationTime")
    return result


def preference(value):
    return TablePreference(value["kind"], value.get("tableId"))


def physical(case, configuration=LEGACY):
    return get_table_assignment_result(
        configuration=configuration,
        free_table_ids=case["freeTableIds"],
        guest_count=case["guestCount"],
        preference=preference(case["preference"]),
        occupied_chairs=case.get("occupiedChairs", 0),
    )


def oracle(request):
    node = shutil.which("node")
    if node is None:
        raise AssertionError(
            "Las pruebas de equivalencia requieren Node.js 22.22.2 en PATH; "
            "no se omite la comparación TypeScript/Python."
        )
    result = subprocess.run(
        [node, "--experimental-strip-types", str(ORACLE)],
        input=json.dumps(request), text=True, capture_output=True,
        cwd=ROOT, timeout=180, check=False,
    )
    if result.returncode:
        raise AssertionError(f"El motor de referencia falló: {result.stderr}")
    return json.loads(result.stdout)


def with_changes(chairs=None, *, reservation=None, assignment=None):
    tables = tuple(
        replace(table, normal_chair_count=(chairs or {}).get(
            table.id, table.normal_chair_count,
        )) for table in LEGACY.tables
    )
    return replace(
        LEGACY,
        tables=tables,
        reservation=replace(
            LEGACY.reservation,
            **{"total_chairs": sum(table.normal_chair_count for table in tables),
               **(reservation or {})},
        ),
        assignment=replace(LEGACY.assignment, **(assignment or {})),
    )


def existing_reservations(case, configuration):
    """Adapt only provided TS mocks to intervals of their configured duration.

    This adapter is test-only. Production does not reconstruct confirmed ends
    from the active configuration: ExistingReservation receives both instants.
    """
    reservations = []
    for booking in case.get("reservations", []):
        start = local_datetime_to_instant(
            booking["date"], booking["startTime"],
            configuration.reservation.time_zone,
        )
        if start is None:
            raise AssertionError(f"Invalid test fixture: {booking}")
        reservations.append(ExistingReservation(
            start_at=start,
            end_at=start + timedelta(
                minutes=configuration.reservation.duration_minutes,
            ),
            guest_count=booking["guestCount"],
            table_ids=tuple(booking["tableIds"]),
        ))
    return tuple(reservations)


def temporal(case, configuration):
    options = {
        "configuration": configuration,
        "reference": datetime.fromisoformat(case["reference"]),
        "reservations": existing_reservations(case, configuration),
    }
    if case["operation"] == "slots":
        return get_time_slots(case["date"], case["guestCount"], **options)
    if case["operation"] == "tables":
        return get_available_tables(
            case["date"], case["time"], case["guestCount"], **options,
        )
    return get_assignment_result(
        case["date"], case["time"], case["guestCount"],
        preference(case["preference"]), **options,
    )


class SharedJsonScenariosTests(unittest.TestCase):
    def test_all_17_original_json_scenarios_exactly(self):
        scenarios = json.loads(SCENARIOS.read_text(encoding="utf8"))
        self.assertEqual(len(scenarios), 17)
        for scenario in scenarios:
            with self.subTest(scenario=scenario["name"]):
                result = wire(physical(scenario["input"]))
                if "reason" in scenario:
                    self.assertEqual(result, {
                        "assignment": None, "reason": scenario["reason"],
                    })
                    continue
                self.assertIsNone(result["reason"])
                expected = {
                    **scenario["expected"],
                    "guestCount": scenario["input"]["guestCount"],
                    "assignmentMode": scenario["input"]["preference"]["kind"],
                }
                self.assertEqual(result["assignment"], expected)


class TypeScriptParityTests(unittest.TestCase):
    def test_legacy_configuration_is_the_typescript_configuration(self):
        self.assertEqual(configuration_wire(LEGACY), oracle({
            "operation": "configuration",
        }))

    def test_all_92928_original_matrix_results_and_order(self):
        expected = oracle({"operation": "matrix"})
        self.assertEqual(len(expected), 92_928)
        configurations = tuple(
            replace(LEGACY, reservation=replace(
                LEGACY.reservation,
                allow_indoor_head_seats_as_last_resort=allowed,
            )) for allowed in (False, True)
        )
        checked = 0
        for mask in TERRACE_MASKS:
            terrace = tuple(table for table in range(1, 11)
                            if mask & (1 << (table - 1)))
            for count in INTERIOR_COUNTS:
                free = terrace + tuple(range(11, 11 + count))
                for guests in range(1, 23):
                    for table_id in range(22):
                        selected = TablePreference(
                            "specific" if table_id else "automatic",
                            table_id if table_id else None,
                        )
                        for configuration in configurations:
                            actual = wire(get_table_assignment_result(
                                configuration=configuration,
                                free_table_ids=free,
                                guest_count=guests,
                                preference=selected,
                            ))
                            if actual != expected[checked]:
                                self.fail(
                                    f"matrix[{checked}]: mask={mask}, "
                                    f"interior={count}, guests={guests}, "
                                    f"preference={selected}, "
                                    f"exceptions={configuration.reservation.allow_indoor_head_seats_as_last_resort}; "
                                    f"Python={actual}; TS={expected[checked]}"
                                )
                            checked += 1
        self.assertEqual(checked, 92_928)

    def test_all_19_heterogeneous_table_regressions(self):
        # Port of every business case in tableAssignment.regression.test.ts.
        regressions = [
            ({11: 1}, [11, 12, 13], 4, 11, {}, {}, 0),
            ({11: 1, 12: 1, 13: 1}, [11, 12, 13], 3, None, {}, {}, 0),
            ({11: 1, 12: 1}, [11, 12, 13, 14], 6, None, {}, {}, 0),
            ({11: 1}, [11, 12, 13, 14], 4, None, {}, {}, 0),
            ({11: 1}, [11, 12, 13, 14], 4, 11, {}, {
                "interior_table_order": (14, 13, 12, 11, 15, 16, 17, 18, 19, 20),
            }, 0),
            ({16: 1}, [14, 15, 16, 17], 4, 16, {}, {}, 0),
            ({11: 1}, [11, 12, 13], 4, 11, {}, {}, 38),
            ({11: 1}, [1, 11], 4, 11, {}, {}, 0),
            ({11: 1}, [12, 13, 14], 4, 11, {}, {}, 0),
            ({11: 1}, [11, 12, 13], 7, None, {
                "allow_indoor_head_seats_as_last_resort": False,
            }, {}, 0),
            ({}, [11, 12], 5, None, {}, {}, 0),
            ({11: 1, 12: 1, 13: 1}, [11, 12, 13], 4, None, {
                "allow_indoor_head_seats_as_last_resort": False,
            }, {}, 0),
            ({}, [1, 2, 11, 12], 5, 11, {}, {}, 0),
            ({11: 1, 12: 1, 13: 1}, [11, 12, 13], 4, 11, {}, {}, 0),
            ({11: 1}, [11], 2, 11, {}, {}, 0),
            ({11: 1, 12: 1, 13: 1}, [11, 12, 13], 6, None, {}, {}, 0),
            ({11: 1, 12: 1, 13: 3}, [11, 12, 13], 5, 11, {}, {
                "seats_per_table": 3, "single_table_capacity": 4,
            }, 0),
            ({}, [1, 2, 4, 11, 12, 13], 8, None, {}, {}, 0),
            ({11: 1}, [11, 12, 13], 4, 11, {}, {}, 0),
        ]
        cases = []
        configurations = []
        for chairs, free, guests, table_id, reservation, assignment, occupied in regressions:
            configurations.append(with_changes(
                chairs, reservation=reservation, assignment=assignment,
            ))
            cases.append({
                "operation": "physical", "configurationIndex": len(cases),
                "guestCount": guests, "freeTableIds": free,
                "occupiedChairs": occupied,
                "preference": {"kind": "automatic"} if table_id is None else {
                    "kind": "specific", "tableId": table_id,
                },
            })
        expected = oracle({
            "cases": cases,
            "configurations": [configuration_wire(c) for c in configurations],
        })
        for index, (case, configuration) in enumerate(zip(cases, configurations)):
            with self.subTest(regression=index + 1):
                self.assertEqual(wire(physical(case, configuration)), expected[index])
                reordered = replace(configuration, tables=configuration.tables[::-1])
                # Final original regression also requires exact ordered stability.
                self.assertEqual(
                    wire(physical({**case, "freeTableIds": case["freeTableIds"][::-1]}, reordered)),
                    expected[index],
                )

    def test_alternative_priorities_capacities_and_input_orders(self):
        rules = LEGACY.assignment
        configurations = [
            with_changes(assignment={"terrace_three_person_priority": (
                1, 9, 10, 2, 3, 4, 5, 6, 7, 8,
            )}),
            with_changes(assignment={"terrace_small_table_priority": (
                2, 1, 3, 4, 5, 6, 7, 8, 9, 10,
            )}),
            with_changes(assignment={"terrace_preferred_sequences": tuple(
                (1, 2, 6) if index == 2 else sequence
                for index, sequence in enumerate(rules.terrace_preferred_sequences)
            )}),
            with_changes(assignment={"terrace_origin_two_sequences": tuple(
                (2, 1, 6) if index == 2 else sequence
                for index, sequence in enumerate(rules.terrace_origin_two_sequences)
            )}),
            with_changes(assignment={"terrace_eight_person_preferences": {
                **rules.terrace_eight_person_preferences, 5: (5, 7, 3),
            }}),
            with_changes(assignment={
                "terrace_three_table_alternatives": (6, 8, 4),
                "terrace_preferred_sequences": tuple(
                    (1, 2, 3) if index == 2 else sequence
                    for index, sequence in enumerate(rules.terrace_preferred_sequences)
                ),
            }),
            with_changes(assignment={"interior_table_order": (
                11, 13, 12, 14, 15, 16, 17, 18, 19, 20,
            )}),
            with_changes(assignment={"interior_reverse_order_origins": (12,)}),
            with_changes(assignment={"terrace_pair_tables": ((5, 6),)}),
            with_changes({1: 1, 2: 1, 3: 1, 11: 1, 12: 1, 13: 1}),
            with_changes({1: 1, 2: 1, 3: 3, 11: 1, 12: 1, 13: 3}, assignment={
                "seats_per_table": 3, "single_table_capacity": 4,
            }),
            with_changes(assignment={
                "single_table_capacity": 2, "single_table_head_seats": 0,
                "group_head_seats": 0,
            }, reservation={"max_guests": 20}),
        ]
        free_sets = [
            list(range(1, 21)), [1, 2, 3, 5, 6, 7, 8, 11, 12, 13],
            [1, 2, 3, 5, 7, 8, 9, 10], [3, 4, 5, 6, 11, 13, 14, 16],
            [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
        ]
        cases = []
        for index, configuration in enumerate(configurations):
            for free in free_sets:
                for guests in (1, 2, 3, 4, 5, 6, 7, 8, 11, 16, 20, 22):
                    for table_id in (None, 1, 2, 5, 11, 16, 20, 21):
                        cases.append({
                            "operation": "physical", "configurationIndex": index,
                            "freeTableIds": free[::-1] if guests % 2 else free,
                            "guestCount": guests,
                            "occupiedChairs": 0,
                            "preference": {"kind": "automatic"} if table_id is None else {
                                "kind": "specific", "tableId": table_id,
                            },
                        })
        expected = oracle({
            "cases": cases,
            "configurations": [configuration_wire(c) for c in configurations],
        })
        for index, case in enumerate(cases):
            actual = wire(physical(case, configurations[case["configurationIndex"]]))
            self.assertEqual(actual, expected[index], f"alternative case {index}: {case}")
        self.assertEqual(len(cases), 5_760)

    def test_temporal_business_rules_and_availability(self):
        configurations = [
            LEGACY,
            replace(LEGACY, reservation=replace(
                LEGACY.reservation,
                opening_time="12:15", first_reservation_time="12:15",
                closing_time="16:00", latest_start_time="15:45",
                duration_minutes=120, slot_minutes=45,
                minimum_advance_minutes=30,
            )),
            replace(LEGACY, reservation=replace(
                LEGACY.reservation, opening_time="00:00",
                first_reservation_time="00:00", latest_start_time="04:00",
                closing_time="06:00", duration_minutes=60,
                minimum_advance_minutes=60,
            )),
        ]
        day = "2026-07-15"

        def booking(time, guests, tables, date=day):
            return {"date": date, "startTime": time,
                    "guestCount": guests, "tableIds": tables}

        occupancy_sets = [
            [],
            [booking("14:00", 2, [1])],
            [booking("13:00", 22, list(range(1, 11))),
             booking("15:00", 22, list(range(11, 21)))],
            [booking("14:00", 2, [1]), booking("14:15", 2, [2])],
            [booking("14:00", 22, list(range(1, 11))),
             booking("14:30", 20, list(range(11, 21)))],
            [booking("14:00", 22, list(range(1, 11))),
             booking("14:00", 20, list(range(11, 21)))],
            [booking("14:00", 2, [1], "2026-07-14")],
        ]
        cases = []
        for reservations in occupancy_sets:
            for time in ("12:00", "13:00", "13:30", "14:00", "14:30", "15:30", "20:30", "21:00", "14:15", "4:00"):
                for guests in (0, 2, 8, 22, 23):
                    for selected in ({"kind": "automatic"}, {"kind": "specific", "tableId": 1}):
                        cases.append({
                            "operation": "availability", "configurationIndex": 0,
                            "date": day, "time": time, "guestCount": guests,
                            "preference": selected, "reservations": reservations,
                            "reference": "2026-07-14T08:00:00+00:00",
                        })
            cases.append({
                "operation": "slots", "configurationIndex": 0,
                "date": day, "guestCount": 2, "reservations": reservations,
                "reference": "2026-07-14T08:00:00+00:00",
            })
            cases.append({
                "operation": "tables", "configurationIndex": 0,
                "date": day, "time": "14:30", "guestCount": 8,
                "reservations": reservations,
                "reference": "2026-07-14T08:00:00+00:00",
            })
        for date in ("2026-02-29", "2026-7-15", "0000-01-01", "2026-07-14"):
            cases.append({
                "operation": "availability", "configurationIndex": 0,
                "date": date, "time": "14:00", "guestCount": 2,
                "preference": {"kind": "automatic"}, "reservations": [],
                "reference": "2026-07-15T08:00:00+00:00",
            })
        for reference in ("2026-07-15T12:59:59+00:00",
                          "2026-07-15T13:00:00+00:00",
                          "2026-07-15T13:00:59+00:00"):
            cases.append({
                "operation": "availability", "configurationIndex": 0,
                "date": day, "time": "14:00", "guestCount": 2,
                "preference": {"kind": "automatic"}, "reservations": [],
                "reference": reference,
            })
        for index, date, reference in (
            (1, day, "2026-07-15T10:00:00+00:00"),
            (2, "2026-03-29", "2026-03-28T08:00:00+00:00"),
            (2, "2026-10-25", "2026-10-24T08:00:00+00:00"),
            (2, "2026-03-29", "2026-03-29T00:30:01+00:00"),
            (2, "2026-10-25", "2026-10-25T00:30:01+00:00"),
        ):
            cases.append({
                "operation": "slots", "configurationIndex": index,
                "date": date, "guestCount": 2, "reservations": [],
                "reference": reference,
            })
            for time in ("00:00", "00:30", "01:00", "01:30", "02:00", "03:00", "12:15", "13:00", "13:45", "14:30"):
                cases.append({
                    "operation": "availability", "configurationIndex": index,
                    "date": date, "time": time, "guestCount": 2,
                    "preference": {"kind": "automatic"}, "reservations": [],
                    "reference": reference,
                })
        expected = oracle({
            "cases": cases,
            "configurations": [configuration_wire(c) for c in configurations],
        })
        for index, case in enumerate(cases):
            configuration = configurations[case["configurationIndex"]]
            actual = temporal(case, configuration)
            self.assertEqual(wire(actual), expected[index], f"temporal case {index}: {case}")
        self.assertEqual(len(cases), 776)

    def test_all_1320_original_map_and_service_checks(self):
        # Port of the frontend's permanent map/service integration test. The
        # display flag must mean a valid complete assignment including that ID.
        cases = []
        for occupied in ((), tuple(range(1, 11)), tuple(range(11, 21))):
            reservations = [] if not occupied else [{
                "date": "2026-03-29", "startTime": "12:00",
                "guestCount": 2, "tableIds": list(occupied),
            }]
            for guests in range(1, 23):
                base = {
                    "date": "2026-03-29", "time": "12:00",
                    "guestCount": guests, "reservations": reservations,
                    "reference": "2026-03-28T10:00:00+00:00",
                }
                cases.append({**base, "operation": "tables"})
                cases.extend({
                    **base, "operation": "availability",
                    "preference": {"kind": "specific", "tableId": table_id},
                } for table_id in range(1, 21))
        expected = oracle({"cases": cases})
        checked = 0
        table_flags = {}
        for index, case in enumerate(cases):
            actual = wire(temporal(case, LEGACY))
            self.assertEqual(actual, expected[index], f"map/service case {index}")
            if case["operation"] == "tables":
                table_flags = {item["id"]: item for item in actual}
                continue
            checked += 1
            selected = case["preference"]["tableId"]
            self.assertEqual(actual["assignment"] is not None, table_flags[selected]["available"])
            if actual["assignment"]:
                self.assertIn(selected, actual["assignment"]["tableIds"])
                self.assertEqual(actual["assignment"]["zone"], table_flags[selected]["zone"])
        self.assertEqual(checked, 1_320)

    def test_original_combined_configuration_and_dst_occupied_intervals(self):
        # Business parts of the TS combined-config and occupied DST regressions.
        # Mock confirmation/reconciliation remain frontend workflow tests.
        configurations = [
            replace(LEGACY, reservation=replace(
                LEGACY.reservation, opening_time="00:30",
                first_reservation_time="00:30", closing_time="05:00",
                latest_start_time="04:00", minimum_advance_minutes=60,
            )),
            replace(LEGACY, reservation=replace(
                LEGACY.reservation, opening_time="00:30",
                first_reservation_time="00:30", closing_time="04:00",
                latest_start_time="03:00",
            )),
            replace(LEGACY, reservation=replace(
                LEGACY.reservation, opening_time="13:00",
                first_reservation_time="13:00", closing_time="21:00",
                latest_start_time="20:30", duration_minutes=120,
                minimum_advance_minutes=180, max_reservations_per_slot=1,
                max_guests=6, total_chairs=6,
            ), assignment=replace(LEGACY.assignment, single_table_capacity=2)),
        ]
        cases = []
        for index, date, reference in (
            (0, "2026-03-29", "2026-03-29T00:30:00+00:00"),
            (1, "2026-10-25", "2026-10-24T23:30:00+00:00"),
        ):
            base = {
                "configurationIndex": index, "date": date,
                "guestCount": 2, "reference": reference,
                "reservations": [{
                    "date": date, "startTime": "00:30",
                    "guestCount": 2, "tableIds": [1],
                }],
            }
            cases.append({**base, "operation": "slots"})
            for time in ("01:00", "01:30", "02:00", "02:30", "03:00"):
                cases.append({**base, "operation": "tables", "time": time})
                cases.append({
                    **base, "operation": "availability", "time": time,
                    "preference": {"kind": "specific", "tableId": 1},
                })
        base = {
            "configurationIndex": 2, "date": "2026-03-28", "guestCount": 2,
            "reference": "2026-03-28T11:00:00+00:00", "reservations": [],
        }
        cases.append({**base, "operation": "slots"})
        for time, guests, reservations in (
            ("14:00", 2, [{"date": base["date"], "startTime": "14:00", "guestCount": 2, "tableIds": [1]}]),
            ("14:00", 3, [{"date": base["date"], "startTime": "13:00", "guestCount": 4, "tableIds": [1]}]),
            ("14:00", 3, []),
            ("18:30", 2, [{"date": base["date"], "startTime": "17:00", "guestCount": 2, "tableIds": [1]}]),
            ("19:00", 2, [{"date": base["date"], "startTime": "17:00", "guestCount": 2, "tableIds": [1]}]),
        ):
            cases.append({
                **base, "operation": "availability", "time": time,
                "guestCount": guests, "reservations": reservations,
                "preference": {"kind": "specific", "tableId": 1} if time != "14:00" else {"kind": "automatic"},
            })
        expected = oracle({
            "cases": cases,
            "configurations": [configuration_wire(c) for c in configurations],
        })
        for index, case in enumerate(cases):
            configuration = configurations[case["configurationIndex"]]
            self.assertEqual(wire(temporal(case, configuration)), expected[index],
                             f"combined/DST case {index}: {case}")
        self.assertEqual(len(cases), 28)


class DateTypeScriptParityTests(unittest.TestCase):
    def test_multiple_zone_instants_including_low_years_calendar_edges_and_dst(self):
        zones = (
            "UTC", "Atlantic/Canary", "Europe/Madrid", "Asia/Kolkata",
            "Pacific/Kiritimati", "Pacific/Honolulu", "America/Havana",
            "Etc/GMT-14", "Etc/GMT+12",
        )
        cases = []
        for date in ("0001-01-01", "0004-02-29", "0099-01-01", "0099-12-31",
                     "0100-01-01", "1900-01-01", "2000-02-29", "2026-07-15",
                     "9999-12-31"):
            for time in ("00:00", "12:00", "23:59"):
                cases.extend({"date": date, "time": time, "timeZone": zone}
                             for zone in zones)
        # Compare every minute of the shared-data gaps/folds, plus neighbors.
        # Havana's 2026 autumn change is deliberately tested separately below:
        # Node ICU 2025c and the already pinned Python IANA 2026f differ there.
        for date, hour, zone in (
            ("2026-03-29", 1, "Atlantic/Canary"),
            ("2026-10-25", 1, "Atlantic/Canary"),
            ("2026-03-29", 2, "Europe/Madrid"),
            ("2026-10-25", 2, "Europe/Madrid"),
            ("2026-03-08", 0, "America/Havana"),
            ("2025-11-02", 0, "America/Havana"),
        ):
            cases.extend({"date": date, "time": f"{hour:02d}:{minute:02d}",
                          "timeZone": zone} for minute in range(60))
            cases.append({"date": date, "time": f"{hour + 1:02d}:30", "timeZone": zone})
        cases.extend({"date": "2011-12-30", "time": time, "timeZone": "Pacific/Apia"}
                     for time in ("00:00", "12:00", "23:59"))
        for date in ("0000-01-01", "10000-01-01", "0100-02-29", "1900-02-29",
                     "2026-02-29", "2026-04-31", "99-01-01", "2026-1-01",
                     "2026-01-01\n", "２０２６-０１-０１"):
            cases.append({"date": date, "time": "12:00", "timeZone": "UTC"})
        for time in ("7:00", "19:0", "19:00:00", "24:00", "12:60", " 19:00",
                     "19:00\n", "１９:００"):
            cases.append({"date": "2026-01-01", "time": time, "timeZone": "UTC"})
        cases.append({"date": "2026-01-01", "time": "12:00", "timeZone": "Unknown/Zone"})
        expected = oracle({"operation": "dates", "cases": cases})
        for index, case in enumerate(cases):
            with self.subTest(case=case):
                self.assertEqual(get_zoned_datetime_timestamp(
                    case["date"], case["time"], case["timeZone"],
                ), expected["results"][index])
        self.assertEqual(len(cases), 631)

    def test_observed_date_and_minute_match_through_year_and_day_boundaries(self):
        cases = [
            {"reference": reference, "timeZone": zone}
            for reference in (
                "0001-01-01T00:00:00+00:00", "0099-12-31T23:59:00+00:00",
                "0100-01-01T00:00:00+00:00", "2026-01-01T00:30:45+00:00",
                "2026-07-01T23:30:00+00:00", "2026-03-29T01:00:00+00:00",
                "2026-10-25T01:00:00+00:00", "9999-12-31T23:59:00+00:00",
            )
            for zone in (
                "UTC", "Atlantic/Canary", "Europe/Madrid", "Asia/Kolkata",
                "Pacific/Kiritimati", "Pacific/Honolulu", "America/Havana",
                "Etc/GMT-14", "Etc/GMT+12",
            )
        ]
        expected = oracle({"operation": "dates", "cases": cases})
        for index, case in enumerate(cases):
            reference = datetime.fromisoformat(case["reference"])
            with self.subTest(case=case):
                self.assertEqual({
                    "dateKey": get_local_date_key(reference, case["timeZone"]),
                    "minuteOfDay": get_local_minute_of_day(reference, case["timeZone"]),
                }, expected["results"][index])
        self.assertEqual(len(cases), 72)

    def test_explicit_havana_data_difference_icu_2025c_against_iana_2026f(self):
        """An IANA data update is observable without changing any engine rule.

        IANA 2026f omits Cuba's autumn 2026 / spring 2027 transitions. The
        configured Canary zone is unaffected. Updating either runtime's data
        requires reviewing this explicitly documented differential fixture.
        Source: https://www.iana.org/time-zones/releases/2026f
        """
        import tzdata

        cases = [
            {"date": "2026-11-01", "time": "00:30", "timeZone": "America/Havana"},
            {"date": "2026-11-01", "time": "01:30", "timeZone": "America/Havana"},
            {"date": "2027-01-01", "time": "12:00", "timeZone": "America/Havana"},
        ]
        response = oracle({"operation": "dates", "cases": cases})
        self.assertEqual(response["runtime"]["tz"], "2025c", (
            "Cambió tzdb de Node/ICU: revisar la diferencia explícita Havana "
            "frente a IANA 2026f antes de actualizar la referencia."
        ))
        self.assertEqual(tzdata.__version__, "2026.6")
        self.assertEqual(tzdata.IANA_VERSION, "2026f")

        def epoch_ms(iso):
            delta = datetime.fromisoformat(iso) - datetime(1970, 1, 1, tzinfo=timezone.utc)
            return (delta.days * 86_400 + delta.seconds) * 1000

        self.assertEqual(response["results"], [
            None, epoch_ms("2026-11-01T06:30:00+00:00"),
            epoch_ms("2027-01-01T17:00:00+00:00"),
        ])
        self.assertEqual([
            get_zoned_datetime_timestamp(case["date"], case["time"], case["timeZone"])
            for case in cases
        ], [
            epoch_ms("2026-11-01T04:30:00+00:00"),
            epoch_ms("2026-11-01T05:30:00+00:00"),
            epoch_ms("2027-01-01T16:00:00+00:00"),
        ])


class AbsoluteClosingTypeScriptDifferencesTests(unittest.TestCase):
    """Explicit approved corrections to the historical TS wall-clock cutoff.

    These fixtures preserve both results, including structural rejections of
    unusable recurrences. They do not loosen or skip the migration equivalence
    tests above, nor modify the TypeScript reference.
    """

    def test_corrected_closing_results_are_explicit_differences(self):
        from apps.reservations.tests.test_closing_time import night_configuration

        spring = night_configuration()
        fall = night_configuration(close="02:00", latest="01:45")
        non_unique = night_configuration(close="01:30", latest="01:15", duration=30)
        first_late = replace(fall, reservation=replace(
            fall.reservation, first_reservation_time="00:45",
        ))
        longer = night_configuration(close="02:00", latest="01:45", duration=120)
        longer = replace(longer, reservation=replace(
            longer.reservation, opening_time="00:30", first_reservation_time="00:30",
        ))
        configurations = [spring, fall, non_unique, first_late, longer]
        definitions = (
            (0, "2027-03-28", "00:30", True, True, None),
            (0, "2027-03-28", "00:45", True, False, None),
            (1, "2027-10-31", "00:45", False, True, None),
            (1, "2027-10-31", "01:00", False, False, None),
            (2, "2027-03-28", "00:00", True, False, None),
            (2, "2027-10-31", "00:00", True, False, None),
            (3, "2027-10-31", "00:45", False, None, "firstReservationTime"),
            (4, "2027-10-31", "00:30", False, None, "durationOutsideOpeningHours"),
            (4, "2027-10-30", "00:30", False, None, "durationOutsideOpeningHours"),
        )
        cases = [{
            "operation": "availability", "configurationIndex": configuration_index,
            "date": date, "time": time, "guestCount": 2,
            "preference": {"kind": "automatic"}, "reservations": [],
            "reference": (datetime.fromisoformat(f"{date}T08:00:00+00:00")
                          - timedelta(days=1)).isoformat(),
        } for configuration_index, date, time, _, _, _ in definitions]
        original = oracle({
            "cases": cases,
            "configurations": [configuration_wire(c) for c in configurations],
        })
        accepted = {"assignment": {
            "zone": "terraza", "tableIds": [1], "guestCount": 2,
            "requiredTables": 1, "headSeatsUsed": 0,
            "isExceptional": False, "assignmentMode": "automatic",
        }, "reason": None}
        rejected = {"assignment": None, "reason": "INVALID_TIME"}
        for index, (case, definition) in enumerate(zip(cases, definitions)):
            _, _, _, ts_accepts, python_accepts, configuration_error = definition
            with self.subTest(case=case):
                self.assertEqual(original[index], accepted if ts_accepts else rejected)
                configuration = configurations[case["configurationIndex"]]
                if configuration_error is not None:
                    self.assertIn(configuration_error, validate_restaurant_configuration(configuration))
                    with self.assertRaisesRegex(ValueError, configuration_error):
                        temporal(case, configuration)
                else:
                    self.assertEqual(wire(temporal(case, configuration)),
                                     accepted if python_accepts else rejected)
        self.assertEqual(len(definitions), 9)
        self.assertEqual(sum(ts != py for _, _, _, ts, py, error in definitions if error is None), 4)
        self.assertEqual(sum(error is not None for *_, error in definitions), 3)

    def test_corrected_closing_slot_offers_preserve_the_old_reference(self):
        from apps.reservations.tests.test_closing_time import night_configuration

        configurations = [
            night_configuration(),
            night_configuration(close="02:00", latest="01:45"),
            night_configuration(close="01:30", latest="01:15", duration=30),
        ]
        cases = [{
            "operation": "slots", "configurationIndex": index,
            "date": date, "guestCount": 2, "reservations": [],
            "reference": (datetime.fromisoformat(f"{date}T08:00:00+00:00")
                          - timedelta(days=1)).isoformat(),
        } for index, date in (
            (0, "2027-03-28"), (1, "2027-10-31"),
            (2, "2027-03-28"), (2, "2027-10-31"),
        )]
        original = oracle({
            "cases": cases,
            "configurations": [configuration_wire(c) for c in configurations],
        })
        first_three = [{"time": time, "status": "available"}
                       for time in ("00:00", "00:15", "00:30")]
        first_four = first_three + [{"time": "00:45", "status": "available"}]
        self.assertEqual(original, [
            first_four + [{"time": time, "status": "unavailable"}
                          for time in ("01:00", "01:15", "01:30")],
            first_three,
            first_four + [{"time": "01:00", "status": "unavailable"}],
            first_four + [{"time": "01:00", "status": "unavailable"}],
        ])
        self.assertEqual([
            wire(temporal(case, configurations[case["configurationIndex"]]))
            for case in cases
        ], [first_three, first_four, [], []])
