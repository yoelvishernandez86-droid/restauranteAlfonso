import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { staffAgenda, staffSession } from "../tests/staffFixtures.ts";
import { json, failure } from "../tests/publicApiFixtures.ts";
import type { PrivateReview, ReviewQR } from "../src/services/reviews-api.ts";

const token = "test-signed-qr-token", formToken = "test-bound-session-form", date = "2030-06-15T13:30:00Z";
const receipt = { id: "f1df8672-c246-46c5-8601-9462aab8f801", received: true, created_at: date };
async function publicAPI(page: Page, options: { revoked?: boolean; loseResponse?: boolean; limited?: boolean } = {}) {
  const writes: string[] = [], paths: string[] = [];
  await page.route("**/api/v1/**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname; paths.push(request.url());
    let response: Response;
    if (path === "/api/v1/reviews/session/") response = json({ csrf_token: staffSession.csrf_token });
    else if (path === "/api/v1/reviews/access/") response = options.revoked ? failure("REVIEW_ACCESS_INVALID", 404) : json({ form_token: formToken, minimum_wait_seconds: 0 }, 201);
    else if (path === "/api/v1/reviews/" && request.method() === "POST") {
      writes.push(request.postData()!);
      expect(request.headers()["x-csrftoken"]).toBe(staffSession.csrf_token);
      if (options.loseResponse && writes.length === 1) { await route.abort("failed"); return; }
      if (options.limited && writes.length === 1) { response = failure("RATE_LIMITED", 429); response.headers.set("Retry-After", "2"); }
      else response = json(receipt, 201);
    } else response = failure("NOT_FOUND", 404);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() });
  });
  return { writes, paths };
}
async function fill(page: Page) {
  await page.getByLabel("Nombre", { exact: true }).fill("Cliente QR");
  await page.getByLabel("Comentario", { exact: true }).fill("Una visita excelente.");
}

test("el formulario QR solo pide nombre y comentario y no ofrece navegación habitual", async ({ page }) => {
  const api = await publicAPI(page);
  await page.goto(`/comentarios#token=${token}`);
  await expect(page.getByRole("heading", { name: "¿Cómo ha ido tu visita?" })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(2);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("link")).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await fill(page); await page.getByRole("button", { name: "Enviar comentario", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Gracias por tu comentario" })).toBeVisible();
  expect(JSON.parse(api.writes[0])).toEqual({ form_token: formToken, name: "Cliente QR", comment: "Una visita excelente.", website: "" });
  expect(api.paths.some(path => path.includes(token))).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const missing of [true, false]) {
  test(`un acceso ${missing ? "sin token" : "revocado"} no admite comentarios`, async ({ page }) => {
    const api = await publicAPI(page, { revoked: true });
    await page.goto(missing ? "/comentarios" : `/comentarios#token=${token}`);
    await expect(page.getByRole("alert")).toContainText(missing ? "Abre el enlace del QR" : "QR ya no está disponible");
    await expect(page.getByLabel("Comentario", { exact: true })).toHaveCount(0);
    expect(api.writes).toHaveLength(0);
  });
}

test("una respuesta perdida bloquea la edición y recupera exactamente el mismo envío", async ({ page }) => {
  const api = await publicAPI(page, { loseResponse: true });
  await page.goto(`/comentarios#token=${token}`); await fill(page);
  await page.getByRole("button", { name: "Enviar comentario", exact: true }).click();
  await expect(page.getByRole("button", { name: "Comprobar el mismo envío" })).toBeVisible();
  await expect(page.getByLabel("Nombre", { exact: true })).toBeDisabled();
  await expect(page.getByLabel("Comentario", { exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Comprobar el mismo envío" }).click();
  await expect(page.getByRole("heading", { name: "Gracias por tu comentario" })).toBeVisible();
  expect(api.writes).toHaveLength(2); expect(api.writes[0]).toBe(api.writes[1]);
});

test("el formulario respeta Retry-After sin reenviar automáticamente", async ({ page }) => {
  await page.clock.install(); const api = await publicAPI(page, { limited: true });
  await page.goto(`/comentarios#token=${token}`); await fill(page);
  await page.getByRole("button", { name: "Enviar comentario", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("demasiadas solicitudes");
  await expect(page.getByRole("button", { name: "Enviar comentario", exact: true })).toBeDisabled();
  await page.clock.fastForward(2001);
  await expect(page.getByRole("button", { name: "Enviar comentario", exact: true })).toBeEnabled();
  expect(api.writes).toHaveLength(1);
  await page.getByRole("button", { name: "Enviar comentario", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Gracias por tu comentario" })).toBeVisible();
});

async function managerAPI(page: Page, permission = true) {
  let qr: ReviewQR | null = null, denied = false;
  const rows: PrivateReview[] = [{ id: randomUUID(), name: "<script>Cliente</script>", comment: "<img src=x onerror=alert(1)> Una visita agradable.", status: "new", revision: 1, created_at: date }];
  const calls: string[] = [];
  await page.route("**/api/v1/**", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, body = request.method() === "POST" ? request.postDataJSON() : null;
    calls.push(path);
    let response: Response;
    if (path.endsWith("/session/")) response = json({ ...staffSession, user: { ...staffSession.user!, can_manage_reviews: permission && !denied } });
    else if (path.endsWith("/agenda/")) response = json({ ...staffAgenda, reservations: [] });
    else if (path.includes("/manager/reviews/") && denied) response = failure("PERMISSION_DENIED", 403);
    else if (path.endsWith("/qr/download/")) { await route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="white"/><path d="M10 10h100v100H10z"/></svg>' }); return; }
    else if (path.endsWith("/qr/") && request.method() === "GET") response = json({ qr });
    else if (path.endsWith("/qr/") || path.endsWith("/qr/revoke/")) {
      const active = !path.endsWith("/revoke/");
      qr = { revision: (qr?.revision ?? 0) + 1, active, url: active ? `http://127.0.0.1:5174/comentarios#token=${randomUUID()}` : null, updated_at: date };
      response = json({ qr }, 201);
    } else if (path === "/api/v1/manager/reviews/") {
      const status = url.searchParams.get("status"); response = json({ reviews: rows.filter(row => status === "all" || row.status === status), page: 1, has_more: false });
    } else if (path.includes("/manager/reviews/") && body) {
      const row = rows.find(row => path.endsWith(`${row.id}/`))!;
      expect(body.expected_revision).toBe(row.revision); expect(request.headers()["x-csrftoken"]).toBe(staffSession.csrf_token);
      row.status = body.status; row.revision++; response = json(row, 201);
    } else response = failure("NOT_FOUND", 404);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() });
  });
  await page.goto("/encargado");
  await expect(page.getByRole("heading", { name: "Agenda de reservas" })).toBeVisible();
  return { calls, rows, deny: () => { denied = true; } };
}

test("el encargado descarga, renueva y revoca el QR y gestiona comentarios como texto privado", async ({ page }) => {
  const api = await managerAPI(page);
  await page.getByRole("button", { name: "Consultar comentarios y QR" }).click();
  await page.getByRole("button", { name: "Generar QR", exact: true }).click();
  await expect(page.getByLabel("Enlace del formulario")).toBeVisible();
  const original = await page.getByLabel("Enlace del formulario").inputValue();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Descargar QR", exact: true }).click();
  expect((await downloading).suggestedFilename()).toBe("alfonso-comentarios-qr.svg");
  const card = page.getByRole("article").filter({ hasText: api.rows[0].name });
  await expect(card).toContainText(api.rows[0].comment);
  await expect(card.locator("img, script")).toHaveCount(0);
  await card.getByRole("button", { name: "Marcar como leído" }).click();
  await expect(card).toHaveCount(0);
  await page.getByLabel("Mostrar comentarios").selectOption("read");
  await card.getByRole("button", { name: "Archivar comentario" }).click();
  await page.getByLabel("Mostrar comentarios").selectOption("archived");
  await card.getByRole("button", { name: "Recuperar comentario" }).click();
  await page.getByLabel("Mostrar comentarios").selectOption("new");
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "Renovar QR", exact: true }).click();
  await expect(page.getByLabel("Enlace del formulario")).toHaveValue(original);
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar renovación" }).click();
  await expect(page.getByLabel("Enlace del formulario")).not.toHaveValue(original);
  await page.getByRole("button", { name: "Revocar QR", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar revocación" }).click();
  await expect(page.getByLabel("Enlace del formulario")).toHaveCount(0);
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("una sesión sin permiso no ofrece el panel ni consulta datos de comentarios", async ({ page }) => {
  const api = await managerAPI(page, false);
  await expect(page.getByRole("button", { name: "Consultar comentarios y QR" })).toHaveCount(0);
  expect(api.calls.some(path => path.includes("/reviews/"))).toBe(false);
});

test("perder permisos retira los comentarios y el enlace QR de la página", async ({ page }) => {
  const api = await managerAPI(page);
  await page.getByRole("button", { name: "Consultar comentarios y QR" }).click();
  await expect(page.getByText(api.rows[0].name, { exact: true })).toBeVisible();
  api.deny();
  await page.getByRole("button", { name: "Consultar comentarios y QR" }).click();
  await expect(page.getByRole("heading", { name: "Comentarios del restaurante" })).toHaveCount(0);
  await expect(page.getByText(api.rows[0].name, { exact: true })).toHaveCount(0);
});
