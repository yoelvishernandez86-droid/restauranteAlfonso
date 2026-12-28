/** React → proxy Vite → Django → PostgreSQL temporal, sin sustituir el backend. */
import { appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import type { ConfirmationDTO, ConfigurationDTO, CreateReservationDTO } from "../src/types/reservation-api.type.ts";
import { addCalendarDays, serverDateKey } from "../src/utils/publicReservationDate.ts";
import { reachContact, navigateInternally } from "./helpers.ts";

async function assertPersistedAvailability(page: Page, result: ConfirmationDTO, sent: CreateReservationDTO, registered = false) {
  const [hour, minute] = sent.time.split(":").map(Number);
  const later = hour * 60 + minute + 30;
  const time = `${String(Math.floor(later / 60)).padStart(2, "0")}:${String(later % 60).padStart(2, "0")}`;
  const query = new URLSearchParams({ date: sent.date, time, guest_count: String(sent.guest_count), preference: "automatic" });
  const response = await page.request.get(`/api/v1/availability/tables/?${query}`);
  expect(response.status()).toBe(200);
  const availability = await response.json();
  for (const id of result.table_ids) expect(availability.tables.find((t: { id: number }) => t.id === id).available).toBe(false);
  expect(availability.configuration_id).toBe(result.configuration_id);
  appendFileSync(process.env.ALFONSO_E2E_RESULT_FILE!, JSON.stringify({ ...result, registered }) + "\n");
}

test("reserva online con una sesión Django de cliente existente conserva titularidad y permisos", async ({ page, context }) => {
  await context.addCookies([{ name: "sessionid", value: process.env.ALFONSO_E2E_CUSTOMER_SESSION!, url: process.env.ALFONSO_E2E_BASE_URL!, httpOnly: true, sameSite: "Lax" }]);
  await reachContact(page, "Mañana", true);
  const forbidden = await page.request.get("/api/v1/staff/agenda/");
  expect(forbidden.status()).toBe(403);
  const responsePromise = page.waitForResponse(response => response.url().endsWith("/api/v1/reservations/") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(201);
  const result: ConfirmationDTO = await response.json();
  expect(result).not.toHaveProperty("customer_user_id");
  expect(result).not.toHaveProperty("created_by_id");
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toBeVisible();
  await assertPersistedAvailability(page, result, response.request().postDataJSON(), true);
});

test("desconexión antes del envío y pulsaciones repetidas recuperan una sola reserva real", async ({ page, context }) => {
  const attempts: { body: string | null; key: string }[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/api/v1/reservations/")) attempts.push({ body: request.postData(), key: request.headers()["idempotency-key"] });
  });
  await reachContact(page, "Mañana", true);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Confirmar reserva", exact: true }).evaluate(button => {
    for (let i = 0; i < 3; i++) (button as HTMLButtonElement).click();
  });
  await expect(page.getByRole("button", { name: "Repetir la misma solicitud" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toHaveCount(0);
  expect(attempts).toHaveLength(1);
  await context.setOffline(false);
  const responsePromise = page.waitForResponse(response => response.url().endsWith("/api/v1/reservations/") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Repetir la misma solicitud" }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(201);
  const result: ConfirmationDTO = await response.json();
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  await assertPersistedAvailability(page, result, response.request().postDataJSON());
});

test("reserva real sin cuenta, protección CSRF/origen y recursos actualizados", async ({ page, context }, testInfo) => {
  const bootstrap = page.waitForResponse(response => response.url().endsWith("/api/v1/restaurant/configuration/"));
  await reachContact(page, "Mañana", true);
  const config: ConfigurationDTO = await (await bootstrap).json();
  const cookies = await context.cookies();
  expect(cookies.find(cookie => cookie.name === "sessionid")?.httpOnly).toBe(true);
  expect(cookies.some(cookie => cookie.name === "csrftoken")).toBe(true);
  const invalidBody = { date: addCalendarDays(serverDateKey(config.calculated_at, config.time_zone), 1), time: "13:00", guest_count: 2, preference: { kind: "automatic" }, name: "CSRF E2E", phone: "+34600123456", expected_configuration_id: config.configuration_id };
  const missing = await page.request.post("/api/v1/reservations/", { headers: { "Idempotency-Key": randomUUID() }, data: invalidBody });
  expect(missing.status()).toBe(403);
  const evil = await page.request.post("/api/v1/reservations/", { headers: { "Idempotency-Key": randomUUID(), "X-CSRFToken": config.csrf_token, Origin: "https://evil.invalid" }, data: invalidBody });
  expect(evil.status()).toBe(403);
  const responsePromise = page.waitForResponse(response => response.url().endsWith("/api/v1/reservations/") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(201);
  const result: ConfirmationDTO = await response.json();
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toBeVisible();
  await expect(page.getByText(result.confirmation_code, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await assertPersistedAvailability(page, result, response.request().postDataJSON());
  await page.screenshot({ path: testInfo.outputPath("reserva-real.png"), fullPage: true });
});

test("commit real seguido de pérdida de respuesta se recupera sin duplicar al navegar", async ({ page }, testInfo) => {
  const requests: { body: string | null; key: string }[] = [];
  let committed: ConfirmationDTO | null = null;
  let bootstrapCalls = 0;
  page.on("request", request => { if (request.url().endsWith("/api/v1/restaurant/configuration/")) bootstrapCalls++; });
  await page.route("**/api/v1/reservations/", async route => {
    requests.push({ body: route.request().postData(), key: route.request().headers()["idempotency-key"] });
    if (requests.length === 1) {
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      committed = await response.json();
      await route.abort("failed");
    } else await route.continue();
  });
  await reachContact(page, "Mañana", true);
  await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(page.getByRole("button", { name: "Repetir la misma solicitud" })).toBeVisible();
  expect(committed).not.toBeNull();
  await navigateInternally(page, "/carta"); await navigateInternally(page, "/reservas");
  await page.getByRole("button", { name: "Repetir la misma solicitud" }).click();
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toBeVisible();
  await expect(page.getByText(committed!.confirmation_code, { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2); expect(requests[0]).toEqual(requests[1]); expect(bootstrapCalls).toBe(1);
  await assertPersistedAvailability(page, committed!, JSON.parse(requests[0].body!));
  await page.screenshot({ path: testInfo.outputPath("reintento-real.png"), fullPage: true });
});

test("otra pestaña que sustituye la sesión perdida no duplica el commit incierto", async ({ page, context }) => {
  let committed: ConfirmationDTO | null = null;
  let body: CreateReservationDTO | null = null;
  let posts = 0;
  await page.route("**/api/v1/reservations/", async route => {
    if (++posts === 1) {
      body = route.request().postDataJSON();
      const response = await route.fetch(); expect(response.status()).toBe(201);
      committed = await response.json(); await route.abort("failed");
    } else await route.continue();
  });
  await reachContact(page, "Mañana", true);
  await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(page.getByRole("button", { name: "Repetir la misma solicitud" })).toBeVisible();
  await context.clearCookies({ name: "sessionid" });
  // Representa otro componente/pestaña fuera del flujo que hace un bootstrap.
  const replacement = await page.request.get("/api/v1/restaurant/configuration/"); expect(replacement.status()).toBe(200);
  await page.getByRole("button", { name: "Repetir la misma solicitud" }).click();
  await expect(page.getByText(/No podemos recuperar este intento con seguridad/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Repetir la misma solicitud" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toHaveCount(0);
  expect(posts).toBe(2);
  await assertPersistedAvailability(page, committed!, body!);
});
