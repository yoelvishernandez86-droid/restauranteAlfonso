import { test } from "node:test";
import assert from "node:assert/strict";
import { APIClient } from "../src/services/api.ts";
import { OccupancyAPI, decodeFloor } from "../src/services/occupancy-api.ts";
import { OccupancyFlow } from "../src/services/occupancyFlow.ts";
import { floorFixture, occupancyFixture, withOccupancy } from "./occupancyFixtures.ts";
import { staffSession } from "./staffFixtures.ts";
import { json, failure } from "./publicApiFixtures.ts";

const values = { table_ids: [1], guest_count: 2, expected_configuration_id: 1 };
function client(handler: (path: string, options: RequestInit) => Response | Promise<Response>) {
  return new OccupancyAPI(new APIClient((async (input, options) => handler(String(input), options!)) as typeof fetch));
}
test("consulta institucional y ocupación real usan cookies, CSRF y una clave de idempotencia", async () => {
  const calls: { path: string; options: RequestInit }[] = [];
  const flow = new OccupancyFlow(client((path, options) => { calls.push({ path, options }); return path.endsWith("floor/") ? json(floorFixture) : json(occupancyFixture, 201); }));
  flow.bindSession(staffSession); await flow.load(); assert.equal(await flow.save("", values), true);
  const write = calls.find(c => c.options.method === "POST")!;
  assert.equal(write.path, "/api/v1/staff/occupancies/"); assert.equal(write.options.credentials, "same-origin");
  assert.equal((write.options.headers as Record<string, string>)["X-CSRFToken"], staffSession.csrf_token);
  assert.ok((write.options.headers as Record<string, string>)["Idempotency-Key"]);
  assert.equal(JSON.stringify(JSON.parse(write.options.body as string)), JSON.stringify(values));
});
test("respuesta perdida mantiene cuerpo y clave, bloquea otra ocupación y recupera el recibo original", async () => {
  const writes: RequestInit[] = [];
  const flow = new OccupancyFlow(client((path, options) => {
    if (path.endsWith("floor/")) return json(withOccupancy());
    writes.push(options); if (writes.length === 1) throw new Error("offline"); return json(occupancyFixture, 201);
  }));
  flow.bindSession(staffSession);
  assert.equal(await flow.save("", values), false); assert.equal(flow.hasPending(), true);
  assert.equal(await flow.save("", { ...values, table_ids: [2] }), false);
  assert.equal(await flow.retry(), true); assert.equal(flow.hasPending(), false);
  assert.equal(writes.length, 2); assert.equal(writes[0].body, writes[1].body);
  assert.equal((writes[0].headers as Record<string, string>)["Idempotency-Key"], (writes[1].headers as Record<string, string>)["Idempotency-Key"]);
});
test("perder sesión oculta datos y solo la misma identidad institucional puede recuperar el intento", async () => {
  let attempts = 0;
  const flow = new OccupancyFlow(client((path, options) => {
    if (options.method === "GET") return json(path.endsWith("floor/") ? floorFixture : {});
    if (++attempts === 1) throw new Error("offline"); return json(occupancyFixture, 201);
  }));
  flow.bindSession(staffSession); await flow.load(); await flow.save("", values);
  flow.bindSession(null); assert.equal(flow.getSnapshot().floor, null); assert.equal(await flow.retry(), false);
  flow.bindSession({ ...staffSession, user: { ...staffSession.user!, id: 9 } });
  assert.equal(await flow.retry(), false); assert.equal(attempts, 1);
  flow.bindSession({ ...staffSession, csrf_token: "b".repeat(64) }); assert.equal(await flow.retry(), true);
});
test("conflicto definitivo no inventa éxito ni conserva una solicitud que fue rechazada", async () => {
  const flow = new OccupancyFlow(client(() => failure("OCCUPANCY_CONFLICT", 409)));
  flow.bindSession(staffSession); assert.equal(await flow.save("", values), false);
  assert.equal(flow.hasPending(), false); assert.equal(flow.getSnapshot().code, "OCCUPANCY_CONFLICT");
});
test("un recibo manipulado queda incierto y no permite crear otra ocupación", async () => {
  const flow = new OccupancyFlow(client(() => json({ ...occupancyFixture, table_ids: [2] }, 201)));
  flow.bindSession(staffSession); assert.equal(await flow.save("", values), false); assert.equal(flow.hasPending(), true);
});
test("un 409 después de perder una respuesta conserva la misma intención", async () => {
  let attempts = 0;
  const flow = new OccupancyFlow(client(() => { if (++attempts === 1) throw new Error("offline"); return failure("OCCUPANCY_CHANGED", 409); }));
  flow.bindSession(staffSession); await flow.save("", values); await flow.retry(); assert.equal(flow.hasPending(), true);
});
test("el contrato rechaza mesas dobles, proyecciones inconsistentes y ocupaciones liberadas en el plano", () => {
  assert.throws(() => decodeFloor({ ...floorFixture, tables: [...floorFixture.tables, floorFixture.tables[0]] }));
  assert.throws(() => decodeFloor({ ...floorFixture, occupancies: [occupancyFixture] }));
  assert.throws(() => decodeFloor(withOccupancy({ ...occupancyFixture, ended_at: "2030-06-15T10:00:00Z" })));
});
test("una lectura de la identidad anterior no restaura el plano tras perder sesión", async () => {
  let finish: (r: Response) => void = () => {};
  const flow = new OccupancyFlow(client(() => new Promise(resolve => { finish = resolve; })));
  flow.bindSession(staffSession); const read = flow.load(); flow.bindSession(null); finish(json(floorFixture)); await read;
  assert.equal(flow.getSnapshot().floor, null);
});
