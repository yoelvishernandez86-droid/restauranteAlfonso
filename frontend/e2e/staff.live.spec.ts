/** React + sesión/CSRF Django + PostgreSQL: dos contextos, polling y edición con respuesta perdida. */
import { appendFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import type { ConfirmationDTO, ConfigurationDTO } from "../src/types/reservation-api.type.ts";
import type { StaffReceipt } from "../src/types/staff.type.ts";
import { serverDateKey } from "../src/utils/publicReservationDate.ts";
import { reachContact } from "./helpers.ts";

test("operativa real: reserva pública automática, alta manual, edición atómica, llegada, fin e histórico", async ({ page, browser }, testInfo) => {
  await page.clock.install();
  await page.goto("/personal");
  await page.getByLabel("Usuario", { exact: true }).fill(process.env.ALFONSO_E2E_STAFF_USERNAME!);
  await page.getByLabel("Contraseña").fill(process.env.ALFONSO_E2E_STAFF_PASSWORD!);
  const agendaResponse = page.waitForResponse(r => r.url().includes("/api/v1/staff/agenda/") && r.request().method() === "GET");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Agenda de reservas" })).toBeVisible();
  const config: ConfigurationDTO = await (await page.request.get("/api/v1/restaurant/configuration/")).json();
  const day = serverDateKey(config.calculated_at, config.time_zone);
  await expect(page.getByRole("button", { name: "Reservar mesa", exact: true })).toBeEnabled();
  const initialResponse = await agendaResponse; expect(initialResponse.status()).toBe(200);
  const initialAgenda = await initialResponse.json();
  expect(initialAgenda.date).toBe(day);
  await expect(page.getByRole("textbox", { name: "Fecha de la agenda", exact: true })).toHaveValue(day);
  const initialCount = initialAgenda.reservations.length as number;
  await expect(page.getByRole("article")).toHaveCount(initialCount);

  const guestContext = await browser.newContext({ baseURL: process.env.ALFONSO_E2E_BASE_URL, locale: "es-ES", reducedMotion: "reduce" });
  const guest = await guestContext.newPage();
  await reachContact(guest, "Hoy", true);
  const publicResponse = guest.waitForResponse(r => r.url().endsWith("/api/v1/reservations/") && r.request().method() === "POST");
  await guest.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  const response = await publicResponse; expect(response.status()).toBe(201);
  const publicReceipt: ConfirmationDTO = await response.json();
  expect(publicReceipt.local_date).toBe(day);
  expect(publicReceipt.local_time).toBe("15:30");
  const forbidden = await guest.request.get(`/api/v1/staff/agenda/?date=${day}`);
  expect(forbidden.status()).toBe(403); expect(await forbidden.text()).not.toContain("600 123");
  await page.clock.fastForward(30_001);
  const publicCard = page.locator(`article[aria-labelledby="booking-${publicReceipt.id}"]`);
  await expect(publicCard).toBeVisible();
  for (const id of publicReceipt.table_ids) await expect(publicCard).toContainText(String(config.tables.find(t => t.id === id)!.number));

  await page.getByRole("button", { name: "Reservar mesa", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Reservar mesa", exact: true });
  await form.getByLabel("Nombre", { exact: true }).fill("Cliente del personal");
  await form.getByLabel("Teléfono con prefijo internacional").fill("+34 600 123 456");
  // El reloj virtual solo se usa para la actualización del navegador; el servidor decide disponibilidad.
  await expect(form.getByText(/Hora del restaurante/)).toBeVisible();
  await page.clock.runFor(250);
  await expect(form.getByRole("combobox", { name: "Hora", exact: true })).toBeEnabled();
  await form.getByRole("combobox", { name: "Hora", exact: true }).selectOption("15:00");
  await page.clock.runFor(250);
  await form.getByRole("combobox", { name: "Origen", exact: true }).selectOption("staff_manual");
  const createdResponse = page.waitForResponse(r => r.url().endsWith("/api/v1/staff/reservations/") && r.request().method() === "POST");
  await form.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  const created = await createdResponse; expect(created.status()).toBe(201);
  const manual: StaffReceipt = await created.json();
  const card = page.locator(`article[aria-labelledby="booking-${manual.id}"]`);
  await expect(card).toBeVisible();

  const attempts: { body: string | null; key: string }[] = [];
  await page.route(`**/api/v1/staff/reservations/${manual.id}/edit/`, async route => {
    attempts.push({ body: route.request().postData(), key: route.request().headers()["idempotency-key"] });
    if (attempts.length === 1) {
      const result = await route.fetch(); expect(result.status()).toBe(201);
      if (testInfo.project.name === "tablet") {
        const inconsistent: StaffReceipt = await result.json(); inconsistent.tables[0].number += 1000;
        await route.fulfill({ response: result, json: inconsistent });
      } else await route.abort("failed");
    }
    else await route.continue();
  });
  await card.getByRole("button", { name: "Modificar" }).click();
  const edit = page.getByRole("dialog", { name: "Modificar reserva" });
  await edit.getByLabel("Nombre", { exact: true }).fill("Contacto actualizado");
  await expect(edit.getByText(/Hora del restaurante/)).toBeVisible();
  await page.clock.runFor(250);
  await expect(edit.getByRole("combobox", { name: "Hora", exact: true })).toBeEnabled();
  await edit.getByRole("combobox", { name: "Hora", exact: true }).selectOption("16:00");
  await page.clock.runFor(250);
  await edit.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(edit.getByRole("button", { name: "Repetir la misma operación" })).toBeVisible();
  await expect(edit.getByLabel("Nombre", { exact: true })).toBeDisabled();
  await edit.getByRole("button", { name: "Repetir la misma operación" }).click();
  await expect(card).toContainText("Contacto actualizado");
  await expect(card).toContainText("16:00");
  expect(attempts).toHaveLength(2); expect(attempts[0]).toEqual(attempts[1]);
  const arrivalResponse = page.waitForResponse(r => r.url().endsWith(`/api/v1/staff/reservations/${manual.id}/arrive/`) && r.request().method() === "POST");
  await card.getByRole("button", { name: "Registrar llegada" }).click();
  const arrival = await arrivalResponse; expect(arrival.status(), await arrival.text()).toBe(201);
  expect(await arrival.json()).toMatchObject({ id: manual.id, status: "arrived", revision: 3, local_date: day, local_time: "16:00" });
  await expect(card).toContainText("En el restaurante");
  const completionResponse = page.waitForResponse(r => r.url().endsWith(`/api/v1/staff/reservations/${manual.id}/complete/`) && r.request().method() === "POST");
  await card.getByRole("button", { name: "Finalizar visita" }).click();
  const completion = await completionResponse; expect(completion.status(), await completion.text()).toBe(201);
  expect(await completion.json()).toMatchObject({ id: manual.id, status: "completed", revision: 4 });
  await expect(card).toContainText("Finalizada");
  await publicCard.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page.getByRole("dialog", { name: "Cancelar reserva" }).getByRole("button", { name: "Confirmar cancelación" }).click();
  await expect(publicCard).toContainText("Cancelada");
  await expect(page.getByRole("article")).toHaveCount(initialCount + 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("operativa-real.png"), fullPage: true });
  appendFileSync(process.env.ALFONSO_E2E_RESULT_FILE!, JSON.stringify({ manual_id: manual.id, public_id: publicReceipt.id, edit_attempts: attempts.length }) + "\n");
  await guestContext.close();
});
