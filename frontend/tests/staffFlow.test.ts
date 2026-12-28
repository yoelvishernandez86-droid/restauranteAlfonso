/** Lectura incremental, autorización y reintentos operativos sin duplicar decisiones del motor. */
import assert from "node:assert/strict";
import { it } from "node:test";
import { APIClient } from "../src/services/api.ts";
import { StaffAPI, decodeAgenda, decodeStaffSession } from "../src/services/staff-api.ts";
import { StaffFlow } from "../src/services/staffFlow.ts";
import { failure, json } from "./publicApiFixtures.ts";
import type { RequestCall } from "./publicApiFixtures.ts";
import { receipt, staffAgenda, staffCreate, staffReservation, staffSession } from "./staffFixtures.ts";

function harness(handler?: (call: RequestCall) => Response | Promise<Response>) {
  let now = 0, keys = 0;
  const calls: RequestCall[] = [];
  const api = new StaffAPI(new APIClient(async (input, options) => {
    const call = { path: String(input), options: options ?? {} }; calls.push(call);
    return handler ? handler(call) : defaults(call);
  }));
  const flow = new StaffFlow(api, () => now, () => `staff-key-${++keys}`);
  return { flow, calls, keys: () => keys, advance: (ms: number) => { now += ms; } };
}
function defaults(call: RequestCall) {
  if (call.path.includes("/session/") || call.path.includes("/login/")) return json(staffSession, call.options.method === "POST" ? 201 : 200);
  if (call.path.includes("/logout/")) return json({ ...staffSession, authenticated: false, user: null }, 201);
  if (call.path.includes("/agenda/")) return json(staffAgenda);
  return json({ ...receipt(), origin: "phone", created_by_id: 8 }, 201);
}
async function ready(flow: StaffFlow) { await flow.loadSession(); await flow.refresh(); }
it("comparte el acceso y la lectura de la agenda en vuelo, conserva solo datos autorizados", async () => {
  const h = harness(); await Promise.all([h.flow.loadSession(), h.flow.loadSession()]);
  await Promise.all([h.flow.refresh(), h.flow.refresh()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.flow.getSnapshot().agenda?.reservations[0].tables[0].number, 22);
  assert.equal(h.calls[0].options.credentials, "same-origin");
});
it("las revisiones sin cambios conservan filas y fecha del servidor; medianoche cambia el día", async () => {
  let reads = 0;
  const h = harness(call => !call.path.includes("/agenda/") ? defaults(call) : json(++reads === 1 ? staffAgenda : reads === 2 ? { ...staffAgenda, unchanged: true, reservations: [] } : { ...staffAgenda, today: "2030-06-16", date: "2030-06-16", reservations: [] }));
  await ready(h.flow); const before = h.flow.getSnapshot().agenda!.reservations;
  await h.flow.refresh(); assert.equal(h.flow.getSnapshot().agenda!.reservations, before);
  assert.match(h.calls.at(-1)!.path, /known_revision=2/); assert.match(h.calls.at(-1)!.path, /known_date=2030-06-15/);
  await h.flow.refresh(); assert.equal(h.flow.getSnapshot().agenda!.date, "2030-06-16");
});
it("nuevas reservas públicas reemplazan el snapshot al aumentar la revisión", async () => {
  let revision = 2;
  const h = harness(call => call.path.includes("/agenda/") ? json({ ...staffAgenda, availability_revision: revision, reservations: revision === 2 ? [] : [staffReservation] }) : defaults(call));
  await ready(h.flow); assert.equal(h.flow.getSnapshot().agenda!.reservations.length, 0);
  revision++; await h.flow.refresh(); assert.equal(h.flow.getSnapshot().agenda!.reservations.length, 1);
});
it("doble pulsación de alta envía un único cuerpo, autor de sesión y clave", async () => {
  const h = harness(); await ready(h.flow);
  await Promise.all([h.flow.save("create", staffCreate), h.flow.save("create", staffCreate)]);
  const posts = h.calls.filter(c => c.options.method === "POST");
  assert.equal(posts.length, 1); assert.equal(h.keys(), 1);
  const body = JSON.parse(posts[0].options.body as string);
  assert.equal(body.origin, "phone"); assert.equal("created_by_id" in body, false); assert.equal("customer_user_id" in body, false);
  assert.equal((posts[0].options.headers as Record<string, string>)["X-CSRFToken"], staffSession.csrf_token);
});
it("la incertidumbre conserva cuerpo/clave/CSRF y bloquea otra operación, sesión y cambio de día", async () => {
  let posts = 0;
  const h = harness(call => call.options.method === "POST" && ++posts === 1 ? Promise.reject(new TypeError("lost response")) : defaults(call));
  await ready(h.flow); await h.flow.save("create", staffCreate);
  assert.equal(h.flow.getSnapshot().submission, "uncertain");
  const count = h.calls.length;
  await h.flow.save("create", { ...staffCreate, name: "Otra" });
  await h.flow.login("otro", "clave"); await h.flow.logout(); await h.flow.loadSession(); await h.flow.refresh(); h.flow.setDate("2030-06-16");
  assert.equal(h.calls.length, count);
  await h.flow.retry();
  const attempts = h.calls.filter(c => c.options.method === "POST");
  assert.equal(attempts[0].options.body, attempts[1].options.body); assert.deepEqual(attempts[0].options.headers, attempts[1].options.headers);
  assert.equal(h.keys(), 1); assert.equal(h.flow.hasPending(), false);
});
it("recibo incoherente no confirma ni consume una nueva intención", async () => {
  let posts = 0;
  const h = harness(call => call.options.method === "POST" && ++posts === 1 ? json({ ...receipt(), local_time: "13:30" }, 201) : defaults(call));
  await ready(h.flow); await h.flow.save("create", staffCreate);
  assert.equal(h.flow.getSnapshot().submission, "uncertain"); assert.equal(h.flow.getSnapshot().message, "");
  await h.flow.retry(); assert.equal(h.flow.getSnapshot().message, "Reserva registrada."); assert.equal(h.keys(), 1);
});
it("sesión perdida tras un resultado incierto bloquea el reintento sin hacer bootstrap", async () => {
  let posts = 0;
  const h = harness(call => call.options.method === "POST" ? ++posts === 1 ? Promise.reject(new TypeError("offline")) : failure("PERMISSION_DENIED", 403) : defaults(call));
  await ready(h.flow); await h.flow.save("create", staffCreate); await h.flow.retry();
  assert.equal(h.flow.getSnapshot().submission, "blocked"); await h.flow.loadSession(); await h.flow.retry();
  assert.equal(posts, 2); assert.equal(h.keys(), 1); assert.equal(h.calls.filter(c => c.path.includes("session")).length, 1);
});
it("rechazos de disponibilidad y revisión actualizan agenda sin repetir la operación automáticamente", async () => {
  for (const code of ["REQUESTED_TABLE_UNAVAILABLE", "RESERVATION_CHANGED", "INVALID_TRANSITION"]) {
    const h = harness(call => call.options.method === "POST" ? failure(code) : defaults(call));
    await ready(h.flow); await h.flow.save("create", staffCreate);
    assert.equal(h.flow.hasPending(), false); assert.equal(h.calls.filter(c => c.options.method === "POST").length, 1);
    assert.equal(h.flow.getSnapshot().agenda!.reservations[0].id, staffReservation.id); assert.ok(h.flow.getSnapshot().error.length);
  }
});
it("llegada y finalización usan acciones y revisiones independientes", async () => {
  let row = { ...staffReservation };
  const h = harness(call => {
    if (call.path.includes("/agenda/")) return json({ ...staffAgenda, reservations: [row], availability_revision: row.revision + 1 });
    if (call.options.method === "POST") { row = { ...row, revision: row.revision + 1, status: call.path.includes("arrive") ? "arrived" : "completed" }; return json(receipt(row), 201); }
    return defaults(call);
  });
  await ready(h.flow); await h.flow.save("arrive", { expected_revision: 1 }, row);
  assert.equal(h.flow.getSnapshot().agenda!.reservations[0].status, "arrived");
  await h.flow.save("complete", { expected_revision: 2 }, row);
  assert.equal(h.flow.getSnapshot().agenda!.reservations[0].status, "completed");
  assert.equal(h.keys(), 2);
});
it("respuestas antiguas y revisiones inferiores no reemplazan la agenda reciente", async () => {
  let revision = 4;
  const h = harness(call => call.path.includes("/agenda/") ? json({ ...staffAgenda, availability_revision: revision }) : defaults(call));
  await ready(h.flow); revision = 2; await h.flow.refresh();
  assert.equal(h.flow.getSnapshot().agenda!.availability_revision, 4); assert.ok(h.flow.getSnapshot().error.length);
});
it("el cambio de fecha descarta lecturas anteriores aunque el transporte ignore abort", async () => {
  const pending: ((response: Response) => void)[] = [];
  const h = harness(call => call.path.includes("/agenda/") ? new Promise<Response>(resolve => pending.push(resolve)) : defaults(call));
  await h.flow.loadSession(); const first = h.flow.refresh();
  h.flow.setDate("2030-06-16"); const second = h.flow.refresh();
  pending[1](json({ ...staffAgenda, date: "2030-06-16", reservations: [], availability_revision: 3 })); await second;
  pending[0](json(staffAgenda)); await first;
  assert.equal(h.flow.getSnapshot().agenda!.date, "2030-06-16");
});
it("denegación de acceso y salida borran los datos personales del store", async () => {
  const h = harness(); await ready(h.flow); await h.flow.logout();
  assert.equal(h.flow.getSnapshot().agenda, null); assert.equal(h.flow.getSnapshot().session!.user, null);
  let denied = false;
  const other = harness(call => denied && call.path.includes("/agenda/") ? failure("PERMISSION_DENIED", 403) : defaults(call));
  await ready(other.flow); denied = true; await other.flow.refresh();
  assert.equal(other.flow.getSnapshot().agenda, null); assert.equal(other.flow.getSnapshot().session, null);
});
it("Retry-After se respeta en las operaciones inciertas y las lecturas", async () => {
  let posts = 0;
  const h = harness(call => call.options.method === "POST" ? ++posts === 1 ? Promise.reject(new TypeError("offline")) : failure("RATE_LIMITED", 429, {}, { "Retry-After": "5" }) : defaults(call));
  await ready(h.flow); await h.flow.save("create", staffCreate); await h.flow.retry();
  assert.equal(h.flow.waitSeconds(), 5); await h.flow.retry(); assert.equal(posts, 2);
  h.advance(5000); await h.flow.retry(); assert.equal(posts, 3); assert.equal(h.keys(), 1);
});
it("rechaza contratos operativos con datos inválidos y sin inventar reservas", () => {
  assert.throws(() => decodeStaffSession({ ...staffSession, authenticated: false }));
  assert.throws(() => decodeAgenda({ ...staffAgenda, unchanged: true }));
  assert.throws(() => decodeAgenda({ ...staffAgenda, reservations: [{ ...staffReservation, tables: [{ id: 101, number: 22, zone: "interior" }] }] }));
  assert.throws(() => decodeAgenda({ ...staffAgenda, reservations: [{ ...staffReservation, starts_at: staffReservation.ends_at }] }));
});
it("un acceso con respuesta perdida recupera la sesión Django sin reutilizar un CSRF antiguo", async () => {
  let sessions = 0;
  const h = harness(call => call.path.includes("/session/") ? json(++sessions === 1 ? { ...staffSession, authenticated: false, user: null } : staffSession) : call.path.includes("/login/") ? Promise.reject(new TypeError("lost login response")) : defaults(call));
  await h.flow.loadSession(); await h.flow.login("personal", "test-password");
  assert.equal(h.flow.getSnapshot().sessionStatus, "error");
  assert.equal(h.flow.getSnapshot().session, null);
  await h.flow.loadSession(); assert.equal(h.flow.getSnapshot().session?.authenticated, true);
});
it("salir borra los datos personales incluso si se pierde la respuesta del servidor", async () => {
  const h = harness(call => call.path.includes("/logout/") ? Promise.reject(new TypeError("offline")) : defaults(call));
  await ready(h.flow); await h.flow.logout();
  assert.equal(h.flow.getSnapshot().agenda, null); assert.equal(h.flow.getSnapshot().session, null);
  assert.equal(h.flow.getSnapshot().sessionStatus, "error");
});
it("mantiene bloqueadas las acciones hasta terminar la lectura posterior a una escritura", async () => {
  let reads = 0, release!: (response: Response) => void;
  const h = harness(call => call.path.includes("/agenda/") && ++reads > 1 ? new Promise<Response>(resolve => { release = resolve; }) : defaults(call));
  await ready(h.flow);
  const saved = h.flow.save("create", staffCreate);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.flow.hasPending(), true); assert.equal(h.flow.getSnapshot().submission, "submitting");
  const duplicate = h.flow.save("create", { ...staffCreate, name: "Nueva solicitud" });
  assert.equal(h.keys(), 1);
  release(json(staffAgenda)); await Promise.all([saved, duplicate]);
  assert.equal(h.flow.hasPending(), false); assert.equal(h.flow.getSnapshot().submission, "idle");
});
