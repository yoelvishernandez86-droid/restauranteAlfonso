import assert from "node:assert/strict";
import { test } from "node:test";
import { APIClient, ReservationAPIError } from "../src/services/api.ts";
import { ReviewFormFlow } from "../src/services/reviewFormFlow.ts";
import { decodeReviewPage, decodeReviewQR, decodeReviewReceipt, ReviewsAPI } from "../src/services/reviews-api.ts";
import { failure, json } from "./publicApiFixtures.ts";

const csrf = "a".repeat(64), token = "signed-qr-token";
const receipt = { id: "f1df8672-c246-46c5-8601-9462aab8f801", received: true, created_at: "2030-06-15T13:30:00Z" };
const review = { id: receipt.id, name: "Cliente", comment: "Visita excelente", created_at: receipt.created_at, status: "new", revision: 1 };
function apiFor(write: (body: string, options?: RequestInit) => Promise<Response>, delay = 0) {
  return new ReviewsAPI(new APIClient(async (url, options) => {
    if (String(url).endsWith("/session/")) return json({ csrf_token: csrf });
    if (String(url).endsWith("/access/")) return json({ form_token: "signed-session-form", minimum_wait_seconds: delay }, 201);
    return write(String(options?.body), options);
  }));
}

test("bootstrap se deduplica y el token QR solo viaja en el cuerpo protegido por CSRF", async () => {
  const calls: { url: string; options?: RequestInit }[] = [];
  const api = new ReviewsAPI(new APIClient(async (url, options) => {
    calls.push({ url: String(url), options });
    return String(url).endsWith("/session/") ? json({ csrf_token: csrf }) : json({ form_token: "form", minimum_wait_seconds: 2 }, 201);
  }));
  const flow = new ReviewFormFlow(api);
  const first = flow.open(token); assert.equal(flow.open(token), first); await first;
  assert.equal(calls.length, 2);
  assert.equal(calls.some(call => call.url.includes(token)), false);
  assert.deepEqual(JSON.parse(String(calls[1].options?.body)), { token });
  assert.equal(new Headers(calls[1].options?.headers).get("X-CSRFToken"), csrf);
  assert.equal(calls[1].options?.credentials, "same-origin");
});

test("sin token no abre una sesión ni muestra un formulario utilizable", async () => {
  let calls = 0;
  const flow = new ReviewFormFlow(apiFor(async () => { calls++; return json(receipt, 201); }));
  await flow.open("");
  assert.equal(flow.getSnapshot().phase, "unavailable");
  assert.equal(await flow.submit("Nombre", "Comentario"), false); assert.equal(calls, 0);
});

test("respeta el mínimo del servidor y una doble pulsación produce un solo envío", async () => {
  let now = 0, calls = 0, release!: () => void;
  const writing = new Promise<void>(resolve => { release = resolve; });
  const flow = new ReviewFormFlow(apiFor(async () => { calls++; await writing; return json(receipt, 201); }, 2), () => now);
  await flow.open(token);
  assert.equal(await flow.submit("Nombre", "Comentario"), false);
  now = 2000; const first = flow.submit("Nombre", "Comentario");
  assert.equal(await flow.submit("Nombre", "Comentario"), false);
  release(); assert.equal(await first, true); assert.equal(calls, 1);
  assert.equal(flow.getSnapshot().phase, "sent");
});

test("una respuesta perdida conserva exactamente cuerpo y formulario al reintentar", async () => {
  const bodies: string[] = [];
  const flow = new ReviewFormFlow(apiFor(async body => {
    bodies.push(body); if (bodies.length === 1) throw new Error("lost-after-commit"); return json(receipt, 201);
  }));
  await flow.open(token); await flow.submit(" Nombre ", " Comentario ");
  assert.equal(flow.getSnapshot().phase, "uncertain");
  await flow.submit("Otro", "Texto distinto"); assert.equal(bodies.length, 1);
  assert.equal(await flow.retry(), true); assert.deepEqual(bodies, [bodies[0], bodies[0]]);
  assert.deepEqual(JSON.parse(bodies[0]), { form_token: "signed-session-form", name: "Nombre", comment: "Comentario", website: "" });
  assert.deepEqual(flow.getSnapshot().receipt, receipt);
});

test("un recibo incoherente mantiene el envío pendiente y nunca muestra éxito", async () => {
  const flow = new ReviewFormFlow(apiFor(async () => json({ ...receipt, received: false }, 201)));
  await flow.open(token); await flow.submit("Nombre", "Comentario");
  assert.equal(flow.getSnapshot().phase, "uncertain"); assert.equal(flow.getSnapshot().receipt, null);
});

test("429 respeta Retry-After y permite corregir un envío rechazado", async () => {
  let now = 0, calls = 0;
  const flow = new ReviewFormFlow(apiFor(async () => {
    calls++;
    if (calls === 1) { const result = failure("RATE_LIMITED", 429); result.headers.set("Retry-After", "5"); return result; }
    return json(receipt, 201);
  }), () => now);
  await flow.open(token); await flow.submit("Nombre", "Comentario");
  assert.equal(flow.getSnapshot().phase, "ready"); assert.equal(flow.waitSeconds(), 5);
  await flow.submit("Nombre", "Comentario nuevo"); assert.equal(calls, 1);
  now = 5000; assert.equal(await flow.submit("Nombre", "Comentario nuevo"), true);
});

test("un QR revocado o un formulario de otra sesión bloquea nuevos envíos", async () => {
  for (const [status, code] of [[404, "REVIEW_ACCESS_INVALID"], [403, "REVIEW_FORM_INVALID"]] as const) {
    const flow = new ReviewFormFlow(apiFor(async () => failure(code, status)));
    await flow.open(token); await flow.submit("Nombre", "Comentario");
    assert.equal(flow.getSnapshot().phase, "unavailable"); assert.equal(await flow.retry(), false);
  }
});

test("los contratos privados validan estados, fechas, revisiones y enlaces de QR", () => {
  assert.deepEqual(decodeReviewPage({ reviews: [review], page: 1, has_more: false }).reviews[0], review);
  assert.throws(() => decodeReviewPage({ reviews: [{ ...review, status: "published" }], page: 1, has_more: false }));
  assert.throws(() => decodeReviewReceipt({ ...receipt, id: "invalid" }));
  for (const url of ["javascript:alert(1)", "https://example.test/otra#token=test", "https://example.test/comentarios"]) {
    assert.throws(() => decodeReviewQR({ qr: { revision: 1, active: true, url, updated_at: receipt.created_at } }));
  }
  assert.throws(() => decodeReviewQR({ qr: { revision: 1, active: false, url: "https://example.test/comentarios#token=test", updated_at: receipt.created_at } }));
});

test("gestión utiliza cookie de mismo origen, CSRF y revisión esperada sin editar el texto", async () => {
  const calls: { url: string; options?: RequestInit }[] = [];
  const api = new ReviewsAPI(new APIClient(async (url, options) => {
    calls.push({ url: String(url), options }); return json({ ...review, status: "read", revision: 2 }, 201);
  }));
  await api.manage({ ...review, status: "new" }, "read", csrf);
  assert.deepEqual(JSON.parse(String(calls[0].options?.body)), { expected_revision: 1, status: "read" });
  assert.equal(new Headers(calls[0].options?.headers).get("X-CSRFToken"), csrf);
  assert.equal(calls[0].url, `/api/v1/manager/reviews/${review.id}/`);
});

test("la descarga rechaza errores de sesión y respuestas que no sean SVG", async () => {
  const denied = new ReviewsAPI(new APIClient(async () => failure("PERMISSION_DENIED", 403)));
  await assert.rejects(denied.download(), error => error instanceof ReservationAPIError && error.status === 403);
  const invalid = new ReviewsAPI(new APIClient(async () => new Response("<html>login</html>", { headers: { "Content-Type": "text/html" } })));
  await assert.rejects(invalid.download(), error => error instanceof ReservationAPIError && error.kind === "protocol");
});
