/** Carreras de consultas, reconciliación y resultados inciertos del flujo compartido. */
import assert from "node:assert/strict";
import { it } from "node:test";
import { DAY, confirmation, configuration, tables, slots, defaultResponse, failure, harness, json, readyAtContact } from "./publicApiFixtures.ts";

it("confirma por HTTP con CSRF, UUID de intención y solo campos autorizados", async () => {
  const { flow, calls, keyCount } = harness(); await readyAtContact(flow);
  await Promise.all([flow.submit(), flow.submit()]);
  const posts = calls.filter(c => c.options.method === "POST");
  assert.equal(posts.length, 1); assert.equal(keyCount(), 1);
  assert.equal((posts[0].options.headers as Record<string, string>)["X-CSRFToken"], configuration.csrf_token);
  assert.equal((posts[0].options.headers as Record<string, string>)["Idempotency-Key"], "test-key-1");
  const body = JSON.parse(posts[0].options.body as string);
  assert.deepEqual(Object.keys(body), ["date", "time", "guest_count", "preference", "name", "phone", "notes", "expected_configuration_id"]);
  assert.equal(body.notes, "Contacto conservado"); assert.equal(body.name, " Ana García ");
  assert.equal(flow.getSnapshot().confirmation?.confirmationCode, confirmation.confirmation_code);
  // El servidor ha asignado mesa 2, aunque la consulta anterior proponía mesa 1.
  assert.deepEqual(flow.getSnapshot().confirmation?.tableIds, [2]);
});
it("un fallo tras commit conserva exactamente cuerpo/clave e impide editar o hacer otro intento", async () => {
  let posts = 0;
  const h = harness(call => call.options.method !== "POST" ? defaultResponse(call) : ++posts === 1 ? Promise.reject(new TypeError("connection lost after commit")) : json(confirmation, 201));
  await readyAtContact(h.flow); const before = h.flow.getSnapshot().wizard.draft;
  await h.flow.submit(); assert.equal(h.flow.getSnapshot().submission, "uncertain");
  h.flow.dispatch({ type: "update-contact", field: "name", value: "Otro nombre" }); h.flow.restart();
  await h.flow.loadConfiguration(true); await h.flow.ensureAvailability(true);
  assert.deepEqual(h.flow.getSnapshot().wizard.draft, before);
  assert.equal(h.calls.filter(c => c.path.includes("configuration")).length, 1);
  await h.flow.submit();
  const attempts = h.calls.filter(c => c.options.method === "POST");
  assert.equal(attempts[0].options.body, attempts[1].options.body); assert.deepEqual(attempts[0].options.headers, attempts[1].options.headers);
  assert.equal(h.keyCount(), 1); assert.equal(h.flow.getSnapshot().submission, "confirmed");
});
it("un timeout, 5xx o respuesta ilegible no crea una clave nueva", async () => {
  for (const result of [failure("INFRASTRUCTURE_UNAVAILABLE", 503), json({ invalid: true }, 201), new Response("broken", { status: 201 })]) {
    const h = harness(call => call.options.method === "POST" ? result : defaultResponse(call));
    await readyAtContact(h.flow); await h.flow.submit();
    assert.equal(h.flow.getSnapshot().submission, "uncertain"); assert.equal(h.keyCount(), 1); assert.equal(h.flow.getSnapshot().confirmation, null);
  }
});
it("la pérdida de sesión durante un intento incierto bloquea bootstrap y nueva reserva", async () => {
  let posts = 0;
  const h = harness(call => call.options.method !== "POST" ? defaultResponse(call) : ++posts === 1 ? Promise.reject(new TypeError("offline")) : failure("SESSION_REQUIRED", 403));
  await readyAtContact(h.flow); await h.flow.submit(); await h.flow.submit();
  assert.equal(h.flow.getSnapshot().submission, "blocked");
  await h.flow.loadConfiguration(true); h.flow.restart(); await h.flow.submit();
  assert.equal(h.calls.filter(c => c.path.includes("configuration")).length, 1); assert.equal(posts, 2); assert.equal(h.keyCount(), 1);
});
it("el conflicto de idempotencia no lanza automáticamente otra reserva", async () => {
  const h = harness(call => call.options.method === "POST" ? failure("IDEMPOTENCY_KEY_REUSED") : defaultResponse(call));
  await readyAtContact(h.flow); await h.flow.submit(); await h.flow.submit();
  assert.equal(h.flow.getSnapshot().submission, "blocked"); assert.equal(h.calls.filter(c => c.options.method === "POST").length, 1);
});
it("el mapeo de campos notes/observations y los conflictos conservan contacto", async () => {
  const h = harness(call => call.options.method === "POST" ? failure("INVALID_INPUT", 400, { notes: [{ code: "invalid", message: "Observaciones demasiado largas." }] }) : defaultResponse(call));
  await readyAtContact(h.flow); const contact = h.flow.getSnapshot().wizard.draft;
  await h.flow.submit(); assert.equal(h.flow.getSnapshot().submission, "rejected");
  assert.equal(h.flow.getSnapshot().wizard.errors.observations, "Observaciones demasiado largas.");
  assert.deepEqual(h.flow.getSnapshot().wizard.draft, contact);
});
it("Retry-After detiene incluso los reintentos manuales de resultado incierto", async () => {
  let posts = 0;
  const h = harness(call => call.options.method !== "POST" ? defaultResponse(call) : ++posts === 1 ? Promise.reject(new TypeError("offline")) : failure("RATE_LIMITED", 429, {}, { "Retry-After": "5" }));
  await readyAtContact(h.flow); await h.flow.submit(); await h.flow.submit();
  assert.equal(h.flow.waitSeconds(), 5); await h.flow.submit(); assert.equal(posts, 2);
  h.advance(5000); await h.flow.submit(); assert.equal(posts, 3); assert.equal(h.keyCount(), 1);
});
it("una hora retirada elimina hora y preferencia, conservando fecha/grupo/contacto", async () => {
  let full = false;
  const h = harness(call => call.path.includes("/slots/") && full ? json({ ...slots, slots: slots.slots.map(s => ({ ...s, status: "unavailable" })) }) : call.path.includes("/tables/") && full ? json({ ...tables, requested_assignment: null, automatic_assignment: null, assignment_reason: "SLOT_FULL" }) : defaultResponse(call));
  await readyAtContact(h.flow); full = true; await h.flow.ensureAvailability(true);
  const s = h.flow.getSnapshot(); assert.equal(s.wizard.step, 3); assert.equal(s.wizard.draft.time, null); assert.equal(s.wizard.draft.tablePreference, null);
  assert.equal(s.wizard.draft.date, DAY); assert.equal(s.wizard.draft.guestCount, 2); assert.equal(s.wizard.draft.observations, "Contacto conservado");
});
it("si solo falla la preferencia mantiene hora y no elige otra mesa silenciosamente", async () => {
  const h = harness(call => call.path.includes("/tables/") ? json({ ...tables, requested_assignment: null, assignment_reason: "REQUESTED_TABLE_UNAVAILABLE" }) : defaultResponse(call));
  await readyAtContact(h.flow);
  assert.equal(h.flow.getSnapshot().wizard.step, 4); assert.equal(h.flow.getSnapshot().wizard.draft.time, "13:00");
  assert.equal(h.flow.getSnapshot().wizard.draft.tablePreference, null); assert.equal(h.flow.getSnapshot().wizard.draft.name, " Ana García ");
});
it("cambios rápidos descartan respuestas antiguas aunque fetch ignore AbortController", async () => {
  const pending: { day: string; resolve: (response: Response) => void; signal: AbortSignal }[] = [];
  const h = harness(call => call.path.includes("/slots/") ? new Promise<Response>(resolve => pending.push({ day: new URL(call.path, "http://r").searchParams.get("date")!, resolve, signal: call.options.signal! })) : defaultResponse(call));
  await h.flow.loadConfiguration();
  const draft = { guestCount: 2, date: DAY, time: null, tablePreference: null, name: "Ana", phone: "+1234567", observations: "Conservar" };
  h.flow.dispatch({ type: "reconcile", step: 3, draft }); const first = h.flow.ensureAvailability();
  h.flow.dispatch({ type: "reconcile", draft: { ...draft, date: "2030-06-16", guestCount: 3 } }); const second = h.flow.ensureAvailability();
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve(json({ ...slots, date: "2030-06-16", guest_count: 3, availability_revision: 3 })); await second;
  pending[0].resolve(json(slots)); await first;
  assert.equal(h.flow.getSnapshot().availability.slots?.date, "2030-06-16");
  assert.equal(h.flow.getSnapshot().availability.slots?.guestCount, 3);
  assert.equal(h.flow.getSnapshot().availability.slots?.availabilityRevision, 3);
});
it("no permite regresiones de revisión ni bucles de consulta bajo snapshots incompatibles", async () => {
  let revision = 4;
  const h = harness(call => call.path.includes("/slots/") ? json({ ...slots, availability_revision: revision }) : call.path.includes("/tables/") ? json({ ...tables, availability_revision: revision }) : defaultResponse(call));
  await readyAtContact(h.flow); revision = 2;
  const before = h.calls.length; await h.flow.ensureAvailability(true);
  assert.equal(h.flow.getSnapshot().availability.status, "error"); assert.equal(h.flow.canConfirm(), false);
  assert.ok(h.calls.length - before <= 4);
});
it("una versión nueva se recupera y se valida sin mezclarla con la anterior", async () => {
  let version = 1;
  const h = harness(call => {
    if (call.path.includes("configuration")) return json({ ...configuration, configuration_id: version, availability_revision: version + 1, duration_minutes: version === 1 ? 90 : 120 });
    if (call.path.includes("/slots/")) return json({ ...slots, configuration_id: version, availability_revision: version + 1 });
    if (call.path.includes("/tables/")) return json({ ...tables, configuration_id: version, availability_revision: version + 1 });
    return defaultResponse(call);
  });
  await readyAtContact(h.flow); version = 2; await h.flow.ensureAvailability(true);
  assert.equal(h.flow.getSnapshot().configuration?.durationMinutes, 120);
  assert.equal(h.flow.getSnapshot().availability.tables?.configurationId, 2); assert.equal(h.flow.canConfirm(), true);
  assert.equal(h.flow.getSnapshot().wizard.draft.name, " Ana García ");
});

it("un timeout real del transporte conserva la clave y el cuerpo para recuperar el intento", async () => {
  let posts = 0;
  const h = harness(call => {
    if (call.options.method !== "POST") return defaultResponse(call);
    if (++posts === 2) return json(confirmation, 201);
    return new Promise((_resolve, reject) => call.options.signal!.addEventListener("abort", () => reject(new DOMException("timeout", "AbortError"))));
  });
  h.api.transport.timeout = 5;
  await readyAtContact(h.flow); await h.flow.submit();
  assert.equal(h.flow.getSnapshot().submission, "uncertain");
  await h.flow.submit(); assert.equal(h.flow.getSnapshot().submission, "confirmed");
  assert.equal(h.keyCount(), 1);
  const attempts = h.calls.filter(c => c.options.method === "POST"); assert.equal(attempts[0].options.body, attempts[1].options.body);
});

it("una hora rechazada con 400 se reconcilia sin convertirla en una avería ni perder contacto", async () => {
  const h = harness(call => call.path.includes("/tables/") ? failure("INVALID_TIME", 400) : defaultResponse(call));
  await readyAtContact(h.flow);
  const state = h.flow.getSnapshot();
  assert.equal(state.wizard.step, 3); assert.equal(state.wizard.draft.time, null); assert.equal(state.wizard.draft.tablePreference, null);
  assert.equal(state.wizard.draft.name, " Ana García "); assert.equal(state.availability.status, "ready");
});

it("snapshots compuestos con revisiones diferentes no se mezclan ni generan un bucle", async () => {
  const h = harness(call => call.path.includes("/tables/") ? json({ ...tables, availability_revision: 3 }) : defaultResponse(call));
  await readyAtContact(h.flow);
  assert.equal(h.flow.getSnapshot().availability.status, "error"); assert.equal(h.flow.canConfirm(), false);
  assert.equal(h.calls.filter(c => c.path.includes("/slots/") || c.path.includes("/tables/")).length, 4);
});
