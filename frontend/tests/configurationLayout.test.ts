import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freeTablePosition, tableLayoutConflicts } from "../src/services/configurationLayout.ts";
import type { ConfigurationConflict, ConfigurationTable } from "../src/types/manager-configuration.type.ts";
import { managerConfiguration, tablePlan } from "./managerConfigurationFixtures.ts";

const scenarios: { name: string; tables: ConfigurationTable[]; conflicts: ConfigurationConflict[] }[] = JSON.parse(readFileSync(new URL("./tableLayoutScenarios.json", import.meta.url), "utf8"));
for (const scenario of scenarios) test(`distribución: ${scenario.name}`, () => {
  assert.deepEqual(tableLayoutConflicts(scenario.tables, tablePlan), scenario.conflicts);
});
test("el inventario aprobado cabe completo en móvil y escritorio", () => {
  assert.deepEqual(tableLayoutConflicts(managerConfiguration.tables, tablePlan), []);
});
test("las mesas nuevas y recuperadas parten de posiciones libres y visibles", () => {
  const tables = structuredClone(managerConfiguration.tables);
  for (let id = 21; id <= 24; id++) {
    const position = freeTablePosition(tables, "terraza", tablePlan);
    assert.ok(position); assert.notDeepEqual(position, { x: 0, y: 0 });
    tables.push({ id, number: id, zone: "terraza", normal_chair_count: 2, ...position });
    assert.deepEqual(tableLayoutConflicts(tables, tablePlan), []);
  }
});
test("no propone una mesa inválida si la zona no admite otra figura", () => {
  const plan = structuredClone(tablePlan);
  plan.zones.terraza = { left: 554, right: 644, top: 452, bottom: 548 };
  const table: ConfigurationTable = { id: 1, number: 1, zone: "terraza", normal_chair_count: 2, x: 600, y: 500 };
  assert.equal(freeTablePosition([table], "terraza", plan), null);
});
test("rechaza coordenadas no finitas en lugar de dibujarlas o activarlas", () => {
  for (const x of [NaN, Infinity, -Infinity]) assert.deepEqual(tableLayoutConflicts([{ ...managerConfiguration.tables[0], x }], tablePlan), [{ rule: "TABLE_POSITION_INVALID", table_id: 1 }]);
});
