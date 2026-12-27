/** Transporte y validación de contratos HTTP, independientes del motor histórico. */
import assert from "node:assert/strict";
import { it } from "node:test";
import { APIClient, ReservationAPIError, retryAfterSeconds } from "../src/services/api.ts";
import { decodeConfiguration, decodeTables, decodeSlots, decodeConfirmation } from "../src/services/reservation-api.ts";
import { addCalendarDays, serverDateKey, isCivilDate, formatReservationDate } from "../src/utils/publicReservationDate.ts";
import { configuration, slots, tables, confirmation, harness, json, failure } from "./publicApiFixtures.ts";

it("bootstrap compartido sin cuenta, también con llamadas concurrentes", async () => {
  const { flow, calls } = harness();
  const [a, b] = await Promise.all([flow.loadConfiguration(), flow.loadConfiguration()]);
  assert.equal(a, b); assert.equal(calls.length, 1);
  assert.equal(calls[0].options.credentials, "same-origin");
  assert.equal(calls[0].path, "/api/v1/restaurant/configuration/");
  assert.equal(a?.openingTime, "12:00"); assert.equal(a?.tables[0].normalChairCount, 3);
  assert.equal("reservation" in a!, false); assert.equal("assignment" in a!, false);
});
it("valida null y motivos de rechazo sin reconstruir configuración interna", () => {
  assert.equal(decodeTables(tables).assignment_reason, null);
  assert.equal(decodeTables({ ...tables, requested_assignment: null, automatic_assignment: null, assignment_reason: "SLOT_FULL" }).assignment_reason, "SLOT_FULL");
  for (const bad of [{ ...tables, assignment_reason: "UNKNOWN" }, { ...tables, requested_assignment: null }, { ...tables, guest_count: "2" }]) assert.throws(() => decodeTables(bad));
});
it("rechaza respuestas mal tipadas, intervalos inválidos y confirmaciones simuladas", () => {
  assert.throws(() => decodeConfiguration({ ...configuration, configuration_id: Number.MAX_SAFE_INTEGER + 1 }));
  assert.throws(() => decodeConfiguration({ ...configuration, time_zone: "Invalid/Zone" }));
  assert.throws(() => decodeConfiguration({ ...configuration, tables: [configuration.tables[0], configuration.tables[0]] }));
  assert.throws(() => decodeSlots({ ...slots, slots: [{ time: "24:00", status: "available" }] }));
  assert.throws(() => decodeSlots({ ...slots, slots: [{ time: "13:00", status: "available", reason: "RESERVATION_INTERVAL_OUT_OF_RANGE" }] }));
  assert.throws(() => decodeConfirmation({ ...confirmation, confirmation_code: "ALF-SIM-DEMO" }));
  assert.throws(() => decodeConfirmation({ ...confirmation, ends_at: confirmation.starts_at }));
  assert.throws(() => decodeConfirmation({ ...confirmation, starts_at: "2030-06-15T12:00:00" }));
});
it("rechaza errores HTTP ilegibles y un 200 que pretenda confirmar", async () => {
  for (const response of [new Response("<html>error</html>", { status: 503 }), json({ detail: "private SQL" }, 500), json(confirmation, 200)]) {
    const client = new APIClient(async () => response);
    await assert.rejects(client.request("reservations/", decodeConfirmation, { body: "{}", key: "same" }), (error: unknown) => error instanceof ReservationAPIError && error.kind === "protocol" && !error.message.includes("SQL"));
  }
});
it("usa el servidor para Retry-After y admite la cancelación de GET", async () => {
  assert.equal(retryAfterSeconds(new Headers({ "Retry-After": "5" })), 5);
  assert.equal(retryAfterSeconds(new Headers({ Date: "Sat, 15 Jun 2030 09:00:00 GMT", "Retry-After": "Sat, 15 Jun 2030 09:00:07 GMT" })), 7);
  const client = new APIClient(async (_input, options) => new Promise((_resolve, reject) => options!.signal!.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")))));
  const controller = new AbortController();
  const pending = client.request("availability/slots/", decodeSlots, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, (error: unknown) => error instanceof ReservationAPIError && error.kind === "cancelled");
});
it("no sustituye una avería por configuración o disponibilidad simulada", async () => {
  const { flow } = harness(() => failure("INFRASTRUCTURE_UNAVAILABLE", 503));
  await flow.loadConfiguration();
  assert.equal(flow.getSnapshot().configuration, null);
  assert.equal(flow.getSnapshot().configurationStatus, "error");
  assert.equal(flow.canConfirm(), false);
});
it("las fechas civiles y el día del servidor no dependen del reloj del dispositivo", () => {
  assert.equal(serverDateKey("2030-06-15T23:30:00+00:00", "Europe/Madrid"), "2030-06-16");
  assert.equal(serverDateKey("2030-06-15T09:00:00+00:00", "Atlantic/Canary"), "2030-06-15");
  assert.equal(addCalendarDays("2027-03-28", 1), "2027-03-29");
  assert.equal(addCalendarDays("2027-10-31", 1), "2027-11-01");
  assert.equal(addCalendarDays("9999-12-31", 1), null);
  assert.equal(addCalendarDays("0001-01-01", -1), null);
  assert.equal(isCivilDate("0000-01-01"), false); assert.equal(isCivilDate("2030-02-29"), false);
  assert.match(formatReservationDate("0001-01-01", "UTC"), /1/);
});
