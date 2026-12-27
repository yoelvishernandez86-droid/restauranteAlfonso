/** Acciones sobre los controles reales, comunes a escritorio y móvil. */
import { expect, type Page } from "@playwright/test";
export async function reachTables(page: Page, day: "Hoy" | "Mañana" = "Hoy", firstAvailable = false) {
  await page.goto("/reservas");
  await page.getByRole("button", { name: "2", exact: true }).click();
  await page.getByRole("button", { name: day, exact: true }).click();
  if (firstAvailable) await page.getByRole("group", { name: "Horas disponibles", exact: true }).getByRole("button", { name: /, disponible$/ }).first().click();
  else await page.getByRole("button", { name: /^13:00, disponible$/ }).click();
  await expect(page.getByRole("heading", { name: "¿Dónde quieres sentarte?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cualquier mesa disponible" })).toBeEnabled();
}
export async function reachContact(page: Page, day: "Hoy" | "Mañana" = "Hoy", firstAvailable = false) {
  await reachTables(page, day, firstAvailable);
  await page.getByRole("button", { name: "Cualquier mesa disponible" }).click();
  await expect(page.getByRole("heading", { name: "¿A nombre de quién?" })).toBeVisible();
  await page.getByLabel("Nombre", { exact: true }).fill("Cliente E2E");
  await page.getByLabel("Teléfono (incluye el prefijo internacional)").fill("+34 600 123 456");
  await page.getByLabel("Observaciones (opcional)").fill("Prueba automática en base temporal");
  await expect(page.getByRole("button", { name: "Confirmar reserva", exact: true })).toBeEnabled();
}
export async function navigateInternally(page: Page, href: string) {
  if (await page.getByRole("button", { name: "Abrir menú", exact: true }).isVisible()) await page.getByRole("button", { name: "Abrir menú", exact: true }).click();
  await page.locator(`a[href="${href}"]:visible`).first().click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
}
