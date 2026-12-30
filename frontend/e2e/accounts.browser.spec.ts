/** Regresiones de identidad con el borrador conservado durante navegación interna. */
import { test, expect, type Page } from "@playwright/test";
import { defaultResponse, failure, json } from "../tests/publicApiFixtures.ts";
import { reachTables, navigateInternally } from "./helpers.ts";
import type { CustomerProfile } from "../src/services/account-api.ts";

const carlos: CustomerProfile = { id: 8, full_name: "Carlos Pérez", email: "carlos@example.test", mobile: "+34 600 123 456", pending_email: "", email_verified: true, no_show_count: 0 };
const ana: CustomerProfile = { ...carlos, id: 9, full_name: "Ana García", email: "ana@example.test", mobile: "+34 611 222 333" };

async function accountAPI(page: Page) {
  let user: CustomerProfile | null = carlos, reads = 0;
  let token = "a".repeat(64), sessionFailed = false;
  const session = () => ({ authenticated: user !== null, user, csrf_token: token });
  await page.route("**/api/v1/**", async route => {
    const request = route.request(), url = new URL(request.url());
    let response: Response;
    if (url.pathname === "/api/v1/accounts/session/") { reads++; response = sessionFailed ? failure("INFRASTRUCTURE_UNAVAILABLE", 503) : json(session()); }
    else if (url.pathname === "/api/v1/accounts/logout/") { user = null; response = json(session(), 201); }
    else if (url.pathname === "/api/v1/accounts/login/") { user = request.postDataJSON().email === ana.email ? ana : carlos; response = json(session(), 201); }
    else if (url.pathname === "/api/v1/accounts/reservations/") response = json({ reservations: [], has_more: false, page: 1, calculated_at: "2030-06-15T09:00:00Z" });
    else if (url.pathname === "/api/v1/reservations/" && request.headers()["x-csrftoken"] !== token) response = failure("CSRF_FAILED", 403);
    else response = defaultResponse({ path: url.pathname + url.search, options: { method: request.method(), body: request.postData(), headers: request.headers() } });
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() });
  });
  return { setUser: (next: CustomerProfile | null) => { user = next; }, reads: () => reads,
    failSession: () => { sessionFailed = true; }, setCsrf: (next: string) => { token = next; } };
}
async function contact(page: Page) {
  await reachTables(page);
  await page.getByRole("button", { name: "Cualquier mesa disponible" }).click();
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(carlos.full_name);
  await expect(page.getByLabel("Teléfono (incluye el prefijo internacional)")).toHaveValue(carlos.mobile);
}

test("revalida el perfil al volver y al recuperar foco sin sobrescribir ediciones del mismo cliente", async ({ page }) => {
  const api = await accountAPI(page); await contact(page);
  api.setUser({ ...carlos, full_name: "Carlos Actualizado", mobile: "+34 633 444 555" });
  await navigateInternally(page, "/mi-cuenta");
  await expect(page.getByRole("button", { name: "Mis datos", exact: true })).toBeVisible();
  await navigateInternally(page, "/reservas");
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Carlos Actualizado");
  await expect(page.getByLabel("Teléfono (incluye el prefijo internacional)")).toHaveValue("+34 633 444 555");
  await page.getByLabel("Nombre", { exact: true }).fill("Contacto manual");
  await page.getByLabel("Teléfono (incluye el prefijo internacional)").fill("");
  api.setUser({ ...carlos, full_name: "Carlos con otro perfil", mobile: "+34 644 555 666" });
  const revalidated = page.waitForResponse(r => r.url().endsWith("/api/v1/accounts/session/"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await revalidated;
  await expect(page.getByLabel("Nombre", { exact: true })).toBeEnabled();
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Contacto manual");
  await expect(page.getByLabel("Teléfono (incluye el prefijo internacional)")).toHaveValue("");
});

test("cerrar sesión y entrar con otro cliente elimina los datos personales del borrador anterior", async ({ page }) => {
  await accountAPI(page); await contact(page);
  await page.getByLabel("Nombre", { exact: true }).fill("Contacto privado de Carlos");
  await page.getByLabel("Observaciones (opcional)").fill("Observación privada de Carlos");
  await navigateInternally(page, "/mi-cuenta");
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await expect(page.getByRole("button", { name: "Entrar en mi cuenta", exact: true })).toBeVisible();
  await navigateInternally(page, "/reservas");
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Teléfono (incluye el prefijo internacional)")).toHaveValue("");
  await expect(page.getByLabel("Observaciones (opcional)")).toHaveValue("");
  await navigateInternally(page, "/mi-cuenta");
  await page.getByLabel("Correo electrónico", { exact: true }).fill(ana.email);
  await page.getByLabel("Contraseña", { exact: true }).fill("test-only-password");
  await page.getByRole("button", { name: "Entrar en mi cuenta", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mis datos", exact: true })).toBeVisible();
  await navigateInternally(page, "/reservas");
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(ana.full_name);
  await expect(page.getByLabel("Teléfono (incluye el prefijo internacional)")).toHaveValue(ana.mobile);
});

test("un cambio de identidad en otra pestaña se detecta al recuperar foco", async ({ page }) => {
  const api = await accountAPI(page); await contact(page);
  await page.getByLabel("Nombre", { exact: true }).fill("Contacto privado de Carlos");
  api.setUser(ana);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(ana.full_name);
  await expect(page.getByLabel("Teléfono (incluye el prefijo internacional)")).toHaveValue(ana.mobile);
  api.setUser(null);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Teléfono (incluye el prefijo internacional)")).toHaveValue("");
});

test("un fallo de revalidación retira el contacto privado y las observaciones del cliente anterior", async ({ page }) => {
  const api = await accountAPI(page); await contact(page);
  await page.getByLabel("Nombre", { exact: true }).fill("Contacto privado de Carlos");
  await page.getByLabel("Observaciones (opcional)").fill("Observaciones privadas");
  api.failSession();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Teléfono (incluye el prefijo internacional)")).toHaveValue("");
  await expect(page.getByLabel("Observaciones (opcional)")).toHaveValue("");
});

for (const nextUser of [ana, null]) test(`el comprobante anterior desaparece al ${nextUser ? "cambiar de cliente" : "cerrar sesión en otra pestaña"}`, async ({ page }) => {
  const api = await accountAPI(page); await contact(page);
  await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reserva confirmada", exact: true })).toBeVisible();
  api.setUser(nextUser);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("heading", { name: "Reserva confirmada", exact: true })).toHaveCount(0);
  await expect(page.getByText("Código de confirmación:", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "¿Cuántas personas sois?", exact: true })).toBeVisible();
});

for (const registered of [false, true]) test(`la siguiente reserva ${registered ? "de cliente" : "anónima"} utiliza el CSRF revalidado`, async ({ page }) => {
  const api = await accountAPI(page); await contact(page);
  api.setCsrf("b".repeat(64));
  if (!registered) api.setUser(null);
  const revalidated = page.waitForResponse(r => r.url().endsWith("/api/v1/accounts/session/"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await revalidated;
  await expect(page.getByLabel("Nombre", { exact: true })).toBeEnabled();
  await page.getByLabel("Nombre", { exact: true }).fill("Contacto manual");
  await page.getByLabel("Teléfono (incluye el prefijo internacional)").fill("+34 622 333 444");
  const confirmed = page.waitForResponse(r => r.url().endsWith("/api/v1/reservations/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  const response = await confirmed;
  expect(response.request().headers()["x-csrftoken"]).toBe("b".repeat(64));
  expect(response.status()).toBe(201);
  await expect(page.getByRole("heading", { name: "Reserva confirmada", exact: true })).toBeVisible();
});
