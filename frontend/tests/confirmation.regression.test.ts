/** Regresiones del paso 2.6: coherencia del recibo, condiciones históricas y DST. */
import assert from "node:assert/strict";
import { it } from "node:test";
import { adaptConfiguration, decodeConfirmation } from "../src/services/reservation-api.ts";
import { captureConfirmationConditions, confirmedReservation } from "../src/utils/confirmedReservation.ts";
import type { ConfirmationDTO, CreateReservationDTO } from "../src/types/reservation-api.type.ts";
import { DAY, configuration, confirmation, defaultResponse, harness, json, readyAtContact } from "./publicApiFixtures.ts";

const sent: CreateReservationDTO = { date: DAY, time: "13:00", guest_count: 2, preference: { kind: "automatic" }, name: "Ana", phone: "+34600123456", notes: "", expected_configuration_id: 1 };
const conditions = () => captureConfirmationConditions(adaptConfiguration(configuration));
const accept = (dto: ConfirmationDTO, request = sent) => confirmedReservation(decodeConfirmation(dto), request, conditions());

for (const [label, change] of [
  ["fecha diferente a la solicitada", { local_date: "2030-06-16" }],
  ["fecha civil inexistente", { local_date: "2030-02-30" }],
  ["hora diferente a la solicitada", { local_time: "13:30" }],
  ["hora mal formada", { local_time: "25:00" }],
  ["instante incompatible con fecha/hora local", { starts_at: "2030-06-16T12:00:00+00:00", ends_at: "2030-06-16T13:30:00+00:00" }],
  ["duración incoherente con el intervalo", { duration_minutes: 120 }],
  ["duración e intervalo distintos a las condiciones originales", { duration_minutes: 120, ends_at: "2030-06-15T14:00:00+00:00" }],
  ["mesa inexistente", { table_ids: [999] }],
  ["mesas duplicadas", { table_ids: [2, 2] }],
  ["zona incompatible con las mesas originales", { zone: "interior" }],
  ["zona horaria diferente a la original", { time_zone: "Europe/Madrid" }],
  ["offset incompatible con el inicio civil", { start_utc_offset_seconds: 0 }],
  ["offset fuera del rango representable", { end_utc_offset_seconds: 86400 }],
] as const) {
  it(`rechaza confirmaciones con ${label}`, () => assert.throws(() => accept({ ...confirmation, ...change, table_ids: "table_ids" in change ? [...change.table_ids] : confirmation.table_ids })));
}
it("resuelve identificadores internos a números visibles y rechaza el número como identificador", () => {
  const original = adaptConfiguration({ ...configuration, tables: configuration.tables.map(t => ({ ...t, id: t.id + 100, number: t.id + 20 })) });
  const captured = captureConfirmationConditions(original);
  const result = confirmedReservation(decodeConfirmation({ ...confirmation, table_ids: [102] }), sent, captured);
  assert.deepEqual(result.tables, [{ id: 102, number: 22, zone: "terraza" }]);
  assert.throws(() => confirmedReservation(decodeConfirmation({ ...confirmation, table_ids: [22] }), sent, captured));
});
it("admite asignación automática distinta a la consultada y exige la mesa específica solicitada", () => {
  assert.deepEqual(accept(confirmation).tableIds, [2]);
  assert.throws(() => accept(confirmation, { ...sent, preference: { kind: "specific", table_id: 1 } }));
  assert.deepEqual(accept(confirmation, { ...sent, preference: { kind: "specific", table_id: 2 } }).tableIds, [2]);
});
it("congela configuración, inventario y duración originales durante la confirmación", () => {
  const original = adaptConfiguration(configuration);
  const captured = captureConfirmationConditions(original);
  original.durationMinutes = 120; original.timeZone = "Europe/Madrid";
  original.tables[1].number = 999; original.tables[1].zone = "interior";
  const result = confirmedReservation(decodeConfirmation(confirmation), sent, captured);
  assert.equal(result.timeZone, "Atlantic/Canary"); assert.equal(result.durationMinutes, 90);
  assert.equal(result.tables[0].number, 2); assert.equal(result.tables[0].zone, "terraza");
  assert.equal(Object.isFrozen(captured.tables[0]), true);
});
it("una confirmación incoherente conserva cuerpo, clave, contacto y condiciones para el reintento", async () => {
  let posts = 0;
  const h = harness(call => call.options.method !== "POST" ? defaultResponse(call) : json(++posts === 1 ? { ...confirmation, local_time: "13:30" } : confirmation, 201));
  await readyAtContact(h.flow); const before = h.flow.getSnapshot().wizard.draft;
  await h.flow.submit(); assert.equal(h.flow.getSnapshot().submission, "uncertain");
  h.flow.dispatch({ type: "update-contact", field: "name", value: "Cambiar" });
  await h.flow.loadConfiguration(true); await h.flow.ensureAvailability(true);
  assert.deepEqual(h.flow.getSnapshot().wizard.draft, before);
  await h.flow.submit();
  const attempts = h.calls.filter(c => c.options.method === "POST");
  assert.equal(attempts[0].options.body, attempts[1].options.body);
  assert.deepEqual(attempts[0].options.headers, attempts[1].options.headers);
  assert.equal(h.keyCount(), 1); assert.equal(h.flow.getSnapshot().submission, "confirmed");
  assert.equal(h.calls.filter(c => c.path.includes("configuration")).length, 1);
});
it("un POST en vuelo conserva su configuración original aunque cambie el objeto de presentación", async () => {
  let resolve!: (response: Response) => void;
  const h = harness(call => call.options.method === "POST" ? new Promise<Response>(done => { resolve = done; }) : defaultResponse(call));
  await readyAtContact(h.flow);
  const pending = h.flow.submit();
  const current = h.flow.getSnapshot().configuration!;
  current.durationMinutes = 120; current.timeZone = "Europe/Madrid"; current.tables[1].number = 999;
  await h.flow.loadConfiguration(true);
  resolve(json(confirmation, 201)); await pending;
  const result = h.flow.getSnapshot().confirmation!;
  assert.equal(result.durationMinutes, 90); assert.equal(result.timeZone, "Atlantic/Canary");
  assert.equal(result.tables[0].number, 2);
  assert.equal(h.calls.filter(c => c.path.includes("configuration")).length, 1);
});
for (const [label, day, starts, ends, startOffset, endOffset, endTime] of [
  ["verano", "2031-03-30", "2031-03-30T00:30:00+00:00", "2031-03-30T02:00:00+00:00", 0, 3600, "03:00"],
  ["invierno", "2031-10-26", "2031-10-25T23:30:00+00:00", "2031-10-26T01:00:00+00:00", 3600, 0, "01:00"],
] as const) {
  it(`presenta intervalos que cruzan el cambio a horario de ${label} con offsets originales`, () => {
    const result = accept({ ...confirmation, local_date: day, local_time: "00:30", starts_at: starts, ends_at: ends, start_utc_offset_seconds: startOffset, end_utc_offset_seconds: endOffset }, { ...sent, date: day, time: "00:30" });
    assert.equal(result.endLocalTime, endTime); assert.equal(result.durationMinutes, 90);
  });
}
