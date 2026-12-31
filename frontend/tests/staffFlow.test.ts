/** Lectura incremental, autorización y reintentos operativos sin duplicar decisiones del motor. */
import assert from "node:assert/strict";
import { it } from "node:test";
import { APIClient } from "../src/services/api.ts";
import { StaffAPI, decodeAgenda, decodeStaffReceipt, decodeStaffSession } from "../src/services/staff-api.ts";
import { StaffFlow } from "../src/services/staffFlow.ts";
import { failure, json } from "./publicApiFixtures.ts";
import type { RequestCall } from "./publicApiFixtures.ts";
import { receipt, staffConditions, staffAgenda, staffCreate, staffReservation, staffSession } from "./staffFixtures.ts";
import type { StaffReceipt, StaffAction } from "../src/types/staff.type.ts";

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
it("la llegada conserva duración confirmada y reintenta la misma estimación física tras perder la respuesta", async () => {
  let attempts = 0;
  const h = harness(call => {
    if (!call.path.endsWith("/arrive/")) return defaults(call);
    if (++attempts === 1) throw new TypeError("lost arrival response");
    return json({ ...receipt(), status: "arrived", revision: 2 }, 201);
  });
  await ready(h.flow);
  assert.equal(await h.flow.save("arrive", { expected_revision: 1, duration_minutes: 25 }, staffReservation), false);
  assert.equal(h.flow.getSnapshot().submission, "uncertain");
  assert.equal(await h.flow.retry(), true);
  const posts = h.calls.filter(call => call.path.endsWith("/arrive/"));
  assert.equal(posts.length, 2);
  assert.deepEqual(JSON.parse(posts[0].options.body as string), { expected_revision: 1, duration_minutes: 25 });
  assert.equal(posts[0].options.body, posts[1].options.body);
  assert.equal((posts[0].options.headers as Record<string, string>)["Idempotency-Key"],
    (posts[1].options.headers as Record<string, string>)["Idempotency-Key"]);
  assert.equal(h.flow.getSnapshot().submission, "idle");
});
it("un conflicto idempotente permite retirar datos y comprobar/cerrar sesión sin liberar la intención", async () => {
  const h = harness(call => call.path.includes("/reservations/") ? failure("IDEMPOTENCY_KEY_REUSED") : defaults(call));
  await ready(h.flow);
  await h.flow.save("create", staffCreate, undefined, staffConditions);
  assert.equal(h.flow.getSnapshot().submission, "blocked");
  h.flow.hidePrivateData();
  assert.equal(h.flow.getSnapshot().agenda, null);
  assert.equal(h.flow.getSnapshot().session, null);
  assert.equal(h.flow.getSnapshot().recovery, true);
  await h.flow.loadSession(true);
  assert.equal(h.flow.getSnapshot().session?.user?.id, 8);
  assert.equal(h.flow.getSnapshot().submission, "blocked");
  await h.flow.retry();
  await h.flow.save("create", staffCreate, undefined, staffConditions);
  await h.flow.refresh();
  assert.equal(h.calls.filter(c => c.path.includes("/reservations/")).length, 1);
  assert.equal(h.keys(), 1);
  assert.match(h.flow.getSnapshot().error, /encargado/);
  await h.flow.logout();
  assert.equal(h.flow.getSnapshot().session?.authenticated, false);
  assert.equal(h.flow.hasUnresolved(), true);
});
it("ocultar un intento incierto conserva el reintento exacto al verificar al mismo empleado", async () => {
  let posts = 0;
  const h = harness(call => call.path.includes("/reservations/") && ++posts === 1 ? Promise.reject(new TypeError("lost response")) : defaults(call));
  await ready(h.flow); await h.flow.save("create", staffCreate, undefined, staffConditions);
  h.flow.hidePrivateData();
  await h.flow.retry(); assert.equal(posts, 1);
  await h.flow.loadSession(true); await h.flow.retry();
  const attempts = h.calls.filter(c => c.path.includes("/reservations/"));
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].options.body, attempts[1].options.body);
  assert.deepEqual(attempts[0].options.headers, attempts[1].options.headers);
  assert.equal(h.flow.hasUnresolved(), false);
});
it("los recibos exigen referencias opacas coherentes y ocultan al autor de las reservas online", () => {
  const registered = { ...receipt(), customer_registered: true, customer_reference: "a".repeat(64) };
  assert.equal(decodeStaffReceipt(registered).customer_reference, registered.customer_reference);
  for (const change of [{ customer_reference: null }, { customer_reference: 17 }, { customer_reference: "17" }, { customer_user_id: 17 }, { created_by_id: 17 }]) {
    assert.throws(() => decodeStaffReceipt({ ...registered, ...change }));
  }
  assert.throws(() => decodeStaffReceipt({ ...receipt(), customer_reference: "a".repeat(64) }));
  assert.throws(() => decodeAgenda({ ...staffAgenda, reservations: [{ ...staffReservation, created_by: { id: 17, name: "Cliente" } }] }));
});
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
  await Promise.all([h.flow.save("create", staffCreate, undefined, staffConditions), h.flow.save("create", staffCreate, undefined, staffConditions)]);
  const posts = h.calls.filter(c => c.options.method === "POST");
  assert.equal(posts.length, 1); assert.equal(h.keys(), 1);
  const body = JSON.parse(posts[0].options.body as string);
  assert.equal(body.origin, "phone"); assert.equal("created_by_id" in body, false); assert.equal("customer_user_id" in body, false);
  assert.equal((posts[0].options.headers as Record<string, string>)["X-CSRFToken"], staffSession.csrf_token);
});
it("la incertidumbre conserva cuerpo/clave/CSRF y bloquea otras reservas y cambios de día", async () => {
  let posts = 0;
  const h = harness(call => call.options.method === "POST" && ++posts === 1 ? Promise.reject(new TypeError("lost response")) : defaults(call));
  await ready(h.flow); await h.flow.save("create", staffCreate, undefined, staffConditions);
  assert.equal(h.flow.getSnapshot().submission, "uncertain");
  const count = h.calls.length;
  await h.flow.save("create", { ...staffCreate, name: "Otra" }, undefined, staffConditions);
  await h.flow.login("otro", "clave"); await h.flow.refresh(); h.flow.setDate("2030-06-16");
  assert.equal(h.calls.length, count);
  await h.flow.retry();
  const attempts = h.calls.filter(c => c.options.method === "POST");
  assert.equal(attempts[0].options.body, attempts[1].options.body); assert.deepEqual(attempts[0].options.headers, attempts[1].options.headers);
  assert.equal(h.keys(), 1); assert.equal(h.flow.hasPending(), false);
});
it("recibo incoherente no confirma ni consume una nueva intención", async () => {
  let posts = 0;
  const h = harness(call => call.options.method === "POST" && ++posts === 1 ? json({ ...receipt(), local_time: "13:30" }, 201) : defaults(call));
  await ready(h.flow); await h.flow.save("create", staffCreate, undefined, staffConditions);
  assert.equal(h.flow.getSnapshot().submission, "uncertain"); assert.equal(h.flow.getSnapshot().message, "");
  await h.flow.retry(); assert.equal(h.flow.getSnapshot().message, "Reserva registrada."); assert.equal(h.keys(), 1);
});
it("la pérdida de permisos retira los datos privados y permite comprobar la sesión sin repetir el POST", async () => {
  let posts = 0, revoked = false;
  const h = harness(call => {
    if (call.path.includes("/session/") && revoked) return json({ ...staffSession, authenticated: false, user: null });
    if (call.options.method === "POST") { if (++posts === 1) return Promise.reject(new TypeError("offline")); revoked = true; return failure("PERMISSION_DENIED", 403); }
    return defaults(call);
  });
  await ready(h.flow); await h.flow.save("create", staffCreate, undefined, staffConditions); await h.flow.retry();
  assert.equal(h.flow.getSnapshot().submission, "blocked");
  assert.equal(h.flow.getSnapshot().agenda, null); assert.equal(h.flow.getSnapshot().session, null);
  await h.flow.retry(); assert.equal(posts, 2);
  await h.flow.loadSession(true);
  assert.equal(h.flow.getSnapshot().session?.authenticated, false); assert.equal(h.flow.hasUnresolved(), true);
  assert.equal(posts, 2); assert.equal(h.keys(), 1); assert.equal(h.calls.filter(c => c.path.includes("session")).length, 2);
});

it("rechazos de disponibilidad y revisión actualizan agenda sin repetir la operación automáticamente", async () => {
  for (const code of ["REQUESTED_TABLE_UNAVAILABLE", "RESERVATION_CHANGED", "INVALID_TRANSITION"]) {
    const h = harness(call => call.options.method === "POST" ? failure(code) : defaults(call));
    await ready(h.flow); await h.flow.save("create", staffCreate, undefined, staffConditions);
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
  await ready(h.flow); await h.flow.save("create", staffCreate, undefined, staffConditions); await h.flow.retry();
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
  const saved = h.flow.save("create", staffCreate, undefined, staffConditions);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.flow.hasPending(), true); assert.equal(h.flow.getSnapshot().submission, "submitting");
  const duplicate = h.flow.save("create", { ...staffCreate, name: "Nueva solicitud" }, undefined, staffConditions);
  assert.equal(h.keys(), 1);
  release(json(staffAgenda)); await Promise.all([saved, duplicate]);
  assert.equal(h.flow.hasPending(), false); assert.equal(h.flow.getSnapshot().submission, "idle");
});
const createdReceipt = (): StaffReceipt => ({ ...receipt(), origin: "phone", created_by_id: staffSession.user!.id });
for (const [label, change] of [
  ["mesa inexistente", { tables: [{ id: 999, number: 22, zone: "terraza" }] }],
  ["número visible incorrecto", { tables: [{ id: 101, number: 999, zone: "terraza" }] }],
  ["zona ajena al inventario", { zone: "interior", tables: [{ id: 101, number: 22, zone: "interior" }] }],
] as const) {
  it(`un recibo con ${label} queda incierto y reintenta exactamente la misma intención`, async () => {
    let posts = 0;
    const h = harness(call => call.options.method === "POST" ? json(++posts === 1 ? { ...createdReceipt(), ...change } : createdReceipt(), 201) : defaults(call));
    await ready(h.flow); await h.flow.save("create", staffCreate, undefined, staffConditions);
    assert.equal(h.flow.getSnapshot().submission, "uncertain"); assert.equal(h.flow.getSnapshot().message, "");
    await h.flow.retry();
    const attempts = h.calls.filter(c => c.options.method === "POST");
    assert.equal(attempts[0].options.body, attempts[1].options.body); assert.deepEqual(attempts[0].options.headers, attempts[1].options.headers);
    assert.equal(h.keys(), 1); assert.equal(h.flow.hasUnresolved(), false);
  });
}
it("admite una asignación automática alternativa válida con ID y número originales diferentes", async () => {
  const h = harness(call => call.options.method === "POST" ? json({ ...createdReceipt(), tables: [{ id: 102, number: 23, zone: "terraza" }] }, 201) : defaults(call));
  await ready(h.flow); await h.flow.save("create", staffCreate, undefined, staffConditions);
  assert.equal(h.flow.getSnapshot().message, "Reserva registrada."); assert.equal(h.flow.hasPending(), false);
});
it("congela condiciones e inventario durante el POST del personal", async () => {
  let release!: (response: Response) => void;
  const h = harness(call => call.options.method === "POST" ? new Promise<Response>(resolve => { release = resolve; }) : defaults(call));
  await ready(h.flow); const configuration = structuredClone(staffConditions);
  const saving = h.flow.save("create", staffCreate, undefined, configuration);
  configuration.tables[0].number = 999; configuration.tables[0].zone = "interior";
  configuration.durationMinutes = 120; configuration.timeZone = "Europe/Madrid";
  release(json(createdReceipt(), 201)); await saving;
  assert.equal(h.flow.getSnapshot().message, "Reserva registrada.");
});
for (const action of ["arrive", "complete", "cancel", "no-show"] as const) {
  it(`${action} rechaza cambios de fecha, asignación, comensales, contacto, titular o condiciones`, async () => {
    const original = { ...structuredClone(staffReservation), customer_registered: true, customer_reference: "a".repeat(64), ...(action === "complete" ? { status: "arrived" as const, revision: 2 } : {}) };
    const status = { arrive: "arrived", complete: "completed", cancel: "cancelled", "no-show": "no_show" }[action] as StaffReceipt["status"];
    const valid = { ...receipt(original), status, revision: original.revision + 1 };
    const corruptions: Partial<StaffReceipt>[] = [
      { local_date: "2030-06-16" }, { local_time: "13:30" }, { guest_count: 3 },
      { name: "Otro cliente" }, { phone: "+34600777888" }, { notes: "Otra nota" },
      { customer_reference: "b".repeat(64) }, { origin: "phone" }, { configuration_id: 9 },
      { created_by_id: 999 },
      { tables: [{ id: 102, number: 23, zone: "terraza" }] },
      { starts_at: "2030-06-15T12:30:00+00:00", ends_at: "2030-06-15T14:00:00+00:00" },
      { preference: { kind: "specific", table_id: 101 } },
    ];
    for (const change of corruptions) {
      const h = harness(call => call.options.method === "POST" ? json({ ...valid, ...change }, 201) : defaults(call));
      await ready(h.flow); await h.flow.save(action as StaffAction, { expected_revision: original.revision }, original);
      assert.equal(h.flow.getSnapshot().submission, "uncertain", JSON.stringify(change));
      assert.equal(h.flow.getSnapshot().message, ""); assert.equal(h.flow.hasPending(), true);
    }
  });
}
it("recupera un intento tras revocación y logout solo con la misma identidad y cuerpo/clave originales", async () => {
  let authorized = true, actor = 8, posts = 0, logout = 0, token = staffSession.csrf_token;
  const session = () => ({ ...staffSession, csrf_token: token, authenticated: authorized, user: authorized ? { ...staffSession.user!, id: actor } : null });
  const h = harness(call => {
    if (call.path.includes("/session/")) return json(session());
    if (call.path.includes("/login/")) { actor = JSON.parse(call.options.body as string).username === "otro" ? 9 : 8; authorized = true; token = "b".repeat(64); return json(session(), 201); }
    if (call.path.includes("/logout/")) { logout++; authorized = false; token = "c".repeat(64); return json(session(), 201); }
    if (call.options.method === "POST") { posts++; if (posts === 1) return Promise.reject(new TypeError("lost commit response")); return authorized ? json(createdReceipt(), 201) : failure("PERMISSION_DENIED", 403); }
    return defaults(call);
  });
  await ready(h.flow); await h.flow.save("create", staffCreate, undefined, staffConditions);
  authorized = false; await h.flow.retry();
  assert.equal(h.flow.getSnapshot().agenda, null); assert.equal(h.flow.getSnapshot().session, null);
  assert.equal(h.flow.getSnapshot().recovery, true);
  await h.flow.loadSession(true); await h.flow.login("otro", "password");
  assert.equal(h.flow.getSnapshot().session?.authenticated, false);
  await h.flow.retry(); await h.flow.save("create", staffCreate, undefined, staffConditions); assert.equal(posts, 2);
  await h.flow.logout(); assert.equal(logout, 1); assert.equal(h.flow.hasUnresolved(), true);
  await h.flow.login("original", "password");
  assert.equal(h.flow.getSnapshot().submission, "uncertain"); assert.equal(posts, 2);
  await h.flow.retry(); assert.equal(posts, 3); assert.equal(h.flow.getSnapshot().message, "Reserva registrada.");
  const attempts = h.calls.filter(c => c.path.includes("/staff/reservations/"));
  assert.ok(attempts.every(c => c.options.body === attempts[0].options.body));
  assert.ok(attempts.every(c => (c.options.headers as Record<string, string>)["Idempotency-Key"] === "staff-key-1"));
  assert.equal((attempts[2].options.headers as Record<string, string>)["X-CSRFToken"], "b".repeat(64));
});
