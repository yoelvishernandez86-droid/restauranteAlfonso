/** Plano real con cookies, CSRF, conflictos y respuesta perdida después del commit. */
import { appendFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import type { Floor, Occupancy } from "../src/services/occupancy-api.ts";

test("ocupa antes de una reserva, recupera el commit, cambia mesas y vincula la llegada real", async ({ page }, testInfo) => {
  const fixture = JSON.parse(process.env.ALFONSO_E2E_OCCUPANCY_FIXTURES!)[testInfo.project.name] as { reservation: string; code: string; table: number; extra: number };
  await page.goto("/personal");
  await page.getByLabel("Usuario", { exact: true }).fill(process.env.ALFONSO_E2E_STAFF_USERNAME!);
  await page.getByLabel("Contraseña").fill(process.env.ALFONSO_E2E_STAFF_PASSWORD!);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ocupación del restaurante" })).toBeVisible();
  const floor = async () => {
    const response = await page.request.get("/api/v1/staff/floor/"); expect(response.status()).toBe(200);
    return await response.json() as Floor;
  };
  const initial = await floor();
  expect(initial.tables.find(t => t.id === fixture.table)?.state).toBe("reserved");
  await page.getByRole("button", { name: `Mesa ${fixture.table}, terraza, libre con reserva próxima`, exact: true }).click();
  await expect(page.getByLabel("Duración estimada (minutos)")).toHaveValue(String(initial.default_duration_minutes));
  await page.getByRole("button", { name: "Ocupar mesas", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Reduce la duración" })).toBeVisible();
  await page.getByLabel("Duración estimada (minutos)").fill("30");

  const attempts: { body: string | null; key: string }[] = [];
  let walkin: Occupancy;
  await page.route("**/api/v1/staff/occupancies/", async route => {
    attempts.push({ body: route.request().postData(), key: route.request().headers()["idempotency-key"] });
    if (attempts.length === 1) {
      const response = await route.fetch(); expect(response.status()).toBe(201);
      walkin = await response.json(); await route.abort("failed");
    } else await route.continue();
  });
  await page.getByRole("button", { name: "Ocupar mesas", exact: true }).click();
  await expect(page.getByRole("button", { name: "Repetir operación de ocupación" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reservar mesa", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Repetir operación de ocupación", exact: true }).click();
  await expect(page.getByRole("button", { name: `Mesa ${fixture.table}, terraza, ocupada`, exact: true })).toBeVisible();
  expect(attempts).toHaveLength(2); expect(attempts[0]).toEqual(attempts[1]);
  expect((await floor()).occupancies.filter(o => o.id === walkin!.id)).toHaveLength(1);
  await page.unroute("**/api/v1/staff/occupancies/");

  await page.getByRole("button", { name: `Mesa ${fixture.table}, terraza, ocupada`, exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Gestionar ocupación" });
  await dialog.getByRole("button", { name: `Mesa ${fixture.extra}`, exact: true }).click();
  await dialog.getByLabel("Comensales", { exact: true }).fill("4");
  await dialog.getByLabel("Minutos estimados restantes").fill("45");
  await dialog.getByRole("button", { name: "Guardar ocupación", exact: true }).click();
  await expect(page.getByRole("button", { name: `Mesa ${fixture.extra}, terraza, ocupada`, exact: true })).toBeVisible();
  await page.getByRole("button", { name: `Mesa ${fixture.extra}, terraza, ocupada`, exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: `Mesa ${fixture.table}`, exact: true }).click();
  await dialog.getByLabel("Comensales", { exact: true }).fill("2");
  await dialog.getByRole("button", { name: "Guardar ocupación", exact: true }).click();
  await expect(page.getByRole("button", { name: `Mesa ${fixture.table}, terraza, libre con reserva próxima`, exact: true })).toBeVisible();
  await page.getByRole("button", { name: `Mesa ${fixture.extra}, terraza, ocupada`, exact: true }).click();
  const extensionResponse = page.waitForResponse(r => r.url().endsWith(`/api/v1/staff/occupancies/${walkin!.id}/edit/`) && r.request().method() === "POST");
  await page.getByRole("dialog").getByRole("button", { name: "Prolongar 15 minutos", exact: true }).click();
  const extension = await extensionResponse; expect(extension.status(), await extension.text()).toBe(201);
  const savedExtension: Occupancy = await extension.json();
  expect(savedExtension.revision).toBe(4);
  await expect(page.getByRole("dialog", { name: "Gestionar ocupación" })).toHaveCount(0);
  const extended = (await floor()).occupancies.find(o => o.id === walkin!.id)!;
  expect(extended).toEqual(savedExtension);
  expect(extended.revision).toBe(4);
  expect(Date.parse(extended.estimated_end_at) - Date.parse(initial.calculated_at)).toBe(60 * 60000);
  await page.getByRole("button", { name: `Mesa ${fixture.extra}, terraza, ocupada`, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Liberar mesas", exact: true }).click();
  await expect(page.getByRole("button", { name: `Mesa ${fixture.extra}, terraza, libre`, exact: true })).toBeVisible();
  const walkinHistory = await page.request.get(`/api/v1/staff/occupancies/${walkin!.id}/history/`);
  expect(walkinHistory.status()).toBe(200);
  expect((await walkinHistory.json()).events).toHaveLength(5);

  const arrivalResponse = page.waitForResponse(r => r.url().endsWith("/api/v1/staff/occupancies/") && r.request().method() === "POST");
  await page.getByRole("button", { name: `Sentar reserva ${fixture.code}`, exact: true }).click();
  const arrival = await arrivalResponse; expect(arrival.status()).toBe(201);
  const linked: Occupancy = await arrival.json(); expect(linked.reservation_id).toBe(fixture.reservation);
  await expect(page.getByRole("button", { name: `Mesa ${fixture.table}, terraza, ocupada`, exact: true })).toBeVisible();
  expect((await floor()).reservations.some(r => r.id === fixture.reservation)).toBe(false);
  await page.getByRole("button", { name: `Mesa ${fixture.table}, terraza, ocupada`, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Liberar mesas", exact: true }).click();
  await expect(page.getByRole("button", { name: `Mesa ${fixture.table}, terraza, libre`, exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("ocupacion-real.png"), fullPage: true });
  appendFileSync(process.env.ALFONSO_E2E_RESULT_FILE!, JSON.stringify({ walkin_id: walkin!.id, occupancy_id: linked.id, reservation_id: fixture.reservation, attempts: attempts.length }) + "\n");
});
