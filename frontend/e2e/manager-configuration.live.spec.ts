/** Formularios React + sesiones privadas + servicios reales + PostgreSQL temporal. */
import { appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { addCalendarDays, serverDateKey } from "../src/utils/publicReservationDate.ts";
import type { ConfigurationVersion } from "../src/types/manager-configuration.type.ts";

test("rechaza conflictos, activa con confirmación y recupera el commit sin tocar la reserva", async ({ page }, testInfo) => {
  const publicState = await (await page.request.get("/api/v1/restaurant/configuration/")).json();
  const booking = await page.request.post("/api/v1/reservations/", { headers: { "X-CSRFToken": publicState.csrf_token, "Idempotency-Key": randomUUID() }, data: {
    date: addCalendarDays(serverDateKey(publicState.calculated_at, publicState.time_zone), 1), time: "13:30", guest_count: 2, preference: { kind: "specific", table_id: testInfo.project.name === "tablet" ? 1 : 2 },
    name: "Reserva conservada", phone: "+34 600 123 456", notes: "Condiciones originales", expected_configuration_id: publicState.configuration_id,
  } });
  expect(booking.status()).toBe(201);
  const original = await booking.json();
  await page.goto("/encargado");
  await page.getByLabel("Correo del encargado", { exact: true }).fill(process.env.ALFONSO_E2E_MANAGER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.ALFONSO_E2E_MANAGER_PASSWORD!);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("button", { name: "Consultar configuración", exact: true }).click();
  await page.getByLabel("Primera reserva", { exact: true }).fill("14:00");
  await page.getByRole("button", { name: "Preparar cambios", exact: true }).click();
  await page.getByRole("button", { name: "Validar compatibilidad", exact: true }).click();
  await expect(page.getByText("El horario, las franjas o la zona horaria no admiten una reserva existente.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Activar cambios", exact: true })).toBeDisabled();
  await page.getByLabel("Primera reserva", { exact: true }).fill("13:00");
  const duration = Number(await page.getByLabel("Duración de la reserva (minutos)", { exact: true }).inputValue()) + 30;
  await page.getByLabel("Duración de la reserva (minutos)", { exact: true }).fill(String(duration));
  await page.getByRole("button", { name: "Configuración avanzada", exact: true }).click();
  const table = page.getByRole("group", { name: "Mesa 20 · ID 20", exact: true });
  const chairs = Number(await table.getByLabel("Sillas ordinarias").inputValue()) + 1;
  await table.getByLabel("Sillas ordinarias").fill(String(chairs));
  await page.getByRole("button", { name: "Preparar cambios", exact: true }).click();
  await page.getByRole("button", { name: "Validar compatibilidad", exact: true }).click();
  await expect(page.getByText(/Compatible con las reservas existentes/)).toBeVisible();
  await page.getByRole("button", { name: "Activar cambios", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Confirmar y activar" })).toBeDisabled();
  const reason = `Servicio ${testInfo.project.name}: ampliar duración y sillas`;
  await dialog.getByLabel("Motivo de la activación").fill(reason);
  await dialog.getByRole("checkbox").check();
  const attempts: string[] = [];
  let activated: ConfigurationVersion | null = null;
  await page.route("**/api/v1/manager/configurations/*/activate/", async route => {
    attempts.push(route.request().postData()!);
    const result = await route.fetch(); expect(result.status()).toBe(201);
    activated = await result.json(); await route.abort("failed");
  });
  await dialog.getByRole("button", { name: "Confirmar y activar" }).click();
  await page.getByRole("button", { name: "Comprobar activación", exact: true }).click();
  await expect(page.getByText(new RegExp(`Versión ${activated!.version} activada el`))).toBeVisible();
  expect(attempts).toHaveLength(1);
  await page.getByRole("button", { name: "Consultar histórico de configuración" }).click();
  await expect(page.getByText(`Motivo: ${reason}`, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: `Ver cambios de la versión ${activated!.version}`, exact: true }).click();
  await expect(page.getByRole("heading", { name: `Cambios de la versión ${activated!.version}` })).toBeVisible();
  const active = await (await page.request.get("/api/v1/manager/configurations/")).json();
  expect(active.active.id).toBe(activated!.id);
  expect(active.active.configuration.reservation.duration_minutes).toBe(duration);
  expect(active.active.activation_reason).toBe(reason);
  appendFileSync(process.env.ALFONSO_E2E_RESULT_FILE!, JSON.stringify({ original, version_id: activated!.id, duration, chairs, reason }) + "\n");
});
