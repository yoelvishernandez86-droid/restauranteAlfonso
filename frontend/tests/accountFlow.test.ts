import assert from "node:assert/strict";
import { AccountFlow } from "../src/services/accountFlow.ts";
import { AccountAPI, decodeCustomerReservation } from "../src/services/account-api.ts";
import { APIClient } from "../src/services/api.ts";
import { confirmation, json, failure } from "./publicApiFixtures.ts";

const profile = { id: 8, full_name: "Carlos Pérez", email: "carlos@example.test", mobile: "+34 600 123 456", pending_email: "", email_verified: true, no_show_count: 0 };
const csrf = "a".repeat(64);
const booking = { ...confirmation, name: "María Pérez", phone: "+34 622 333 444", notes: "", preference: { kind: "automatic", table_id: null }, can_modify: true, can_cancel: true, absence_corrected: false };
const original = decodeCustomerReservation(booking);

{
  const attempts: { body?: string | null; key: string | null }[] = [];
  let first = true;
  const api = new AccountAPI(new APIClient(async (path, options) => {
    if (String(path).includes("session/")) return json({ authenticated: true, csrf_token: csrf, user: profile });
    attempts.push({ body: options?.body as string, key: new Headers(options?.headers).get("Idempotency-Key") });
    if (first) { first = false; throw new Error("lost-response-after-commit"); }
    return json({ ...booking, revision: 2, status: "cancelled", can_modify: false, can_cancel: false }, 201);
  }));
  const flow = new AccountFlow(api); await flow.loadSession();
  await flow.save(original, "cancel", { expected_revision: 1 });
  assert.equal(flow.getSnapshot().submission, "uncertain"); assert.equal(flow.hasPending(), true);
  await flow.save(original, "cancel", { expected_revision: 1 }); assert.equal(attempts.length, 1);
  await flow.retry(); assert.equal(flow.hasPending(), false); assert.deepEqual(attempts[0], attempts[1]);
}
{
  let actor = profile.id, attempts = 0;
  const api = new AccountAPI(new APIClient(async path => {
    if (String(path).includes("session/")) return json({ authenticated: true, csrf_token: csrf, user: { ...profile, id: actor } });
    attempts++; throw new Error("uncertain");
  }));
  const flow = new AccountFlow(api); await flow.loadSession(); await flow.save(original, "cancel", { expected_revision: 1 });
  actor = 9; await flow.loadSession(true); assert.equal(flow.getSnapshot().submission, "blocked");
  await flow.retry(); assert.equal(attempts, 1); assert.equal(flow.hasPending(), true);
  actor = 8; await flow.loadSession(true); assert.equal(flow.getSnapshot().submission, "uncertain");
}
{
  const api = new AccountAPI(new APIClient(async path => String(path).includes("session/") ? json({ authenticated: true, csrf_token: csrf, user: profile }) : failure("RESERVATION_CHANGED", 409)));
  const flow = new AccountFlow(api); await flow.loadSession(); await flow.save(original, "cancel", { expected_revision: 1 });
  assert.equal(flow.hasPending(), false); assert.equal(flow.getSnapshot().submission, "idle");
}
{
  const api = new AccountAPI(new APIClient(async path => String(path).includes("session/") ? json({ authenticated: true, csrf_token: csrf, user: profile }) : json({ ...booking, revision: 2, status: "cancelled", id: "00000000-0000-4000-8000-000000000000" }, 201)));
  const flow = new AccountFlow(api); await flow.loadSession(); await flow.save(original, "cancel", { expected_revision: 1 });
  assert.equal(flow.hasPending(), true); assert.equal(flow.getSnapshot().submission, "uncertain");
}
