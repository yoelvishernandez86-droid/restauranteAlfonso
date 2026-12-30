import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { AccountFlow } from "../src/services/accountFlow.ts";
import { AccountAPI } from "../src/services/account-api.ts";
import { APIClient } from "../src/services/api.ts";
import { reservationFlow } from "../src/services/reservationFlow.ts";
import { defaultResponse, failure, harness, json, readyAtContact } from "./publicApiFixtures.ts";
import type { RequestCall } from "./publicApiFixtures.ts";

const profile = { id: 8, full_name: "Carlos Pérez", email: "carlos@example.test", mobile: "+34 600 123 456", pending_email: "", email_verified: true, no_show_count: 0 };
const csrf = "a".repeat(64), renewedCsrf = "b".repeat(64);
async function reservation(t: TestContext, handler = defaultResponse) {
  const original = reservationFlow.api;
  const http = harness(handler);
  reservationFlow.restart(); reservationFlow.syncCustomerContact(null);
  reservationFlow.api = http.api;
  t.after(() => { reservationFlow.restart(); reservationFlow.syncCustomerContact(null); reservationFlow.api = original; });
  await reservationFlow.loadConfiguration(true);
  await readyAtContact(reservationFlow);
  return http.calls;
}

for (const failureKind of ["connection", "http", "protocol"] as const) test(`fallo de revalidación ${failureKind}: retira contacto privado, observaciones y comprobante`, async t => {
  await reservation(t);
  let fail = false;
  const account = new AccountFlow(new AccountAPI(new APIClient(async () => {
    if (fail) {
      if (failureKind === "connection") throw new Error("offline");
      return failureKind === "http" ? failure("INFRASTRUCTURE_UNAVAILABLE", 503) : json({ invalid: true });
    }
    return json({ authenticated: true, csrf_token: csrf, user: profile });
  })));
  await account.loadSession();
  reservationFlow.dispatch({ type: "update-contact", field: "name", value: "Contacto privado" });
  reservationFlow.dispatch({ type: "update-contact", field: "observations", value: "Observación privada" });
  if (failureKind === "http") { await reservationFlow.submit(); assert.ok(reservationFlow.getSnapshot().confirmation); }
  fail = true; await account.loadSession(true);
  assert.equal(account.getSnapshot().status, "error");
  assert.equal(account.getSnapshot().session, null);
  assert.equal(reservationFlow.getSnapshot().wizard.draft.name, "");
  assert.equal(reservationFlow.getSnapshot().wizard.draft.phone, "");
  assert.equal(reservationFlow.getSnapshot().wizard.draft.observations, "");
  assert.equal(reservationFlow.getSnapshot().confirmation, null);
  assert.equal(reservationFlow.getSnapshot().wizard.confirmationCode, null);
});

test("un fallo de sesión no elimina el contacto ni el comprobante de una reserva anónima", async t => {
  await reservation(t);
  let fail = false;
  const account = new AccountFlow(new AccountAPI(new APIClient(async () => {
    if (fail) throw new Error("offline");
    return json({ authenticated: false, csrf_token: csrf, user: null });
  })));
  await account.loadSession();
  const draft = reservationFlow.getSnapshot().wizard.draft;
  await reservationFlow.submit(); const receipt = reservationFlow.getSnapshot().confirmation; assert.ok(receipt);
  fail = true; await account.loadSession(true);
  assert.deepEqual(reservationFlow.getSnapshot().wizard.draft, draft);
  assert.equal(reservationFlow.getSnapshot().confirmation, receipt);
  assert.equal(reservationFlow.api.csrf, csrf);
});

test("si falla la revalidación posterior al login, retira el perfil recién aceptado y su contacto", async t => {
  await reservation(t);
  let loggedIn = false;
  const account = new AccountFlow(new AccountAPI(new APIClient(async path => {
    if (String(path).endsWith("accounts/login/")) {
      loggedIn = true;
      return json({ authenticated: true, csrf_token: renewedCsrf, user: profile }, 201);
    }
    if (loggedIn) throw new Error("revalidación posterior al acceso fallida");
    return json({ authenticated: false, csrf_token: csrf, user: null });
  })));
  await account.loadSession();
  await account.run("login", { email: profile.email, password: "test-only-password" });
  assert.equal(account.getSnapshot().status, "error");
  assert.equal(account.getSnapshot().session, null);
  assert.equal(reservationFlow.getSnapshot().wizard.draft.name, "");
  assert.equal(reservationFlow.getSnapshot().wizard.draft.phone, "");
});

for (const registered of [false, true]) test(`revalidar sincroniza CSRF para futuras reservas ${registered ? "de cliente" : "anónimas"} sin sobrescribir contacto manual`, async t => {
  const calls = await reservation(t);
  let token = csrf;
  const account = new AccountFlow(new AccountAPI(new APIClient(async () => json({ authenticated: registered, csrf_token: token, user: registered ? profile : null }))));
  await account.loadSession();
  reservationFlow.dispatch({ type: "update-contact", field: "name", value: "Contacto elegido" });
  reservationFlow.dispatch({ type: "update-contact", field: "phone", value: "+34 622 333 444" });
  token = renewedCsrf; await account.loadSession(true);
  assert.equal(reservationFlow.getSnapshot().wizard.draft.name, "Contacto elegido");
  assert.equal(reservationFlow.getSnapshot().wizard.draft.phone, "+34 622 333 444");
  await reservationFlow.submit();
  const request = calls.find(call => call.options.method === "POST"); assert.ok(request);
  assert.equal(new Headers(request.options.headers).get("X-CSRFToken"), renewedCsrf);
  assert.ok(reservationFlow.getSnapshot().confirmation);
});

for (const fail of [false, true]) test(`una revalidación tardía ${fail ? "fallida" : "correcta"} conserva cuerpo, clave y CSRF del intento incierto`, async t => {
  const attempts: RequestCall[] = [];
  await reservation(t, call => {
    if (call.options.method === "POST") {
      attempts.push(call);
      if (attempts.length === 1) throw new Error("respuesta perdida tras commit");
    }
    return defaultResponse(call);
  });
  let reads = 0, release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const account = new AccountFlow(new AccountAPI(new APIClient(async () => {
    if (++reads === 1) return json({ authenticated: true, csrf_token: csrf, user: profile });
    await delayed;
    if (fail) throw new Error("revalidación fallida");
    return json({ authenticated: true, csrf_token: renewedCsrf, user: { ...profile, id: 9, full_name: "Otra identidad" } });
  })));
  await account.loadSession(); const revalidation = account.loadSession(true);
  await reservationFlow.submit(); assert.equal(reservationFlow.getSnapshot().submission, "uncertain");
  const draft = reservationFlow.getSnapshot().wizard.draft;
  release(); await revalidation;
  assert.deepEqual(reservationFlow.getSnapshot().wizard.draft, draft);
  assert.equal(reservationFlow.hasPending(), true);
  await reservationFlow.submit();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].options.body, attempts[1].options.body);
  assert.deepEqual(attempts[0].options.headers, attempts[1].options.headers);
  assert.equal(new Headers(attempts[1].options.headers).get("X-CSRFToken"), csrf);
  assert.equal(reservationFlow.getSnapshot().submission, "confirmed");
});
