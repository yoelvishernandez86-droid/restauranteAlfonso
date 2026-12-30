import { test, expect, type Page } from "@playwright/test";
import { configurationVersion, pendingVersion } from "../tests/managerConfigurationFixtures.ts";
import { staffAgenda, staffSession } from "../tests/staffFixtures.ts";
import { json, failure } from "../tests/publicApiFixtures.ts";
import type { ConfigurationVersion } from "../src/types/manager-configuration.type.ts";

async function setup(page: Page, options: { permission?: boolean; conflict?: boolean; stale?: boolean; loseResponse?: boolean } = {}) {
  let active = configurationVersion(), draft: ConfigurationVersion | null = null, writes = 0;
  const calls: { path: string; method: string; body: Record<string, unknown> | null; csrf: string }[] = [];
  await page.route("**/api/v1/**", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method();
    const body = method === "POST" ? request.postDataJSON() : null;
    calls.push({ path, method, body, csrf: request.headers()["x-csrftoken"] ?? "" });
    let response: Response;
    if (path.endsWith("/session/")) response = json({ ...staffSession, user: { ...staffSession.user!, can_manage_configuration: options.permission !== false, can_view_history: true } });
    else if (path.endsWith("/agenda/")) response = json({ ...staffAgenda, reservations: [] });
    else if (path.endsWith("/configurations/") && method === "GET") response = json({ active, table_identities: active.configuration.tables.map(t => ({ engine_id: t.id, number: t.number })) });
    else if (path.endsWith("/configurations/") && method === "POST") {
      draft = { ...structuredClone(pendingVersion), configuration: body.configuration };
      response = json(draft, 201);
    } else if (path.endsWith("/validate/")) response = json({ version_id: 2, active_version_id: 1, compatible: !options.conflict,
      conflicts: options.conflict ? [{ rule: "TABLE_REMOVED", reservation: "780a6bfe-9d87-482c-9a9d-baa5e9d46d36" }] : [], checked_at: "2030-06-15T10:00:00Z" }, 201);
    else if (path.endsWith("/activate/")) {
      writes++;
      if (options.stale) response = failure("CONFIGURATION_CHANGED", 409);
      else {
        active = { ...draft!, status: "active", activated_at: "2030-06-15T10:00:00Z", activated_by: { id: 8, name: "Encargado" }, activation_reason: body.reason };
        if (options.loseResponse && writes === 1) { await route.abort("failed"); return; }
        response = json(active, 201);
      }
    } else if (path.endsWith("/history/")) response = json({ versions: [draft ?? pendingVersion, active], page: 1, has_more: false });
    else if (/\/configurations\/\d+\/$/.test(path)) response = json(active.id === 2 ? active : draft ?? pendingVersion);
    else response = failure("NOT_FOUND", 404);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() });
  });
  await page.goto("/encargado");
  await expect(page.getByRole("heading", { name: "Agenda de reservas" })).toBeVisible();
  return { calls, writes: () => writes };
}
async function prepare(page: Page) {
  await page.getByRole("button", { name: "Consultar configuración", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Configuración activa · versión 1" })).toBeVisible();
  await page.getByLabel("Duración de la reserva (minutos)", { exact: true }).fill("120");
  await page.getByRole("button", { name: "Preparar cambios", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cambios pendientes · versión 2" })).toBeVisible();
}
async function confirm(page: Page) {
  await page.getByRole("button", { name: "Validar compatibilidad", exact: true }).click();
  await page.getByRole("button", { name: "Activar cambios", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Confirmar activación de la versión 2" });
  await dialog.getByLabel("Motivo de la activación").fill("Ampliar duración");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Confirmar y activar", exact: true }).click();
}

test("prepara y valida sin activar hasta confirmar explícitamente con motivo", async ({ page }) => {
  const api = await setup(page); await prepare(page);
  await expect(page.getByRole("button", { name: "Activar cambios", exact: true })).toBeDisabled();
  expect(api.writes()).toBe(0);
  await page.getByRole("button", { name: "Validar compatibilidad", exact: true }).click();
  await page.getByRole("button", { name: "Activar cambios", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Confirmar y activar" })).toBeDisabled();
  await dialog.getByLabel("Motivo de la activación").fill("Ampliar duración");
  await expect(dialog.getByRole("button", { name: "Confirmar y activar" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Volver", exact: true }).click();
  expect(api.writes()).toBe(0);
  await page.getByRole("button", { name: "Activar cambios", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Motivo de la activación").fill("Ampliar duración");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Confirmar y activar" }).click();
  await expect(page.getByText(/Versión 2 activada el/)).toBeVisible();
  expect(api.writes()).toBe(1);
  const request = api.calls.find(c => c.path.endsWith("/activate/"))!;
  expect(request.body).toEqual({ expected_active_version_id: 1, confirmed: true, reason: "Ampliar duración" });
  expect(request.csrf).toBe(staffSession.csrf_token);
  await page.getByRole("button", { name: "Consultar configuración", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Configuración activa · versión 2" })).toBeVisible();
});

test("inventario, zonas y capacidades se editan mediante formularios adaptables", async ({ page }) => {
  const api = await setup(page);
  await page.getByRole("button", { name: "Consultar configuración", exact: true }).click();
  await page.getByRole("button", { name: "Configuración avanzada", exact: true }).click();
  const table = page.getByRole("group", { name: "Mesa 1 · ID 1", exact: true });
  await expect(table.getByLabel("Número de mesa")).toHaveAttribute("readonly", "");
  await table.getByLabel("Sillas ordinarias").fill("3");
  await page.getByRole("button", { name: "Añadir mesa", exact: true }).click();
  const added = page.getByRole("group", { name: "Mesa 21 · ID 21", exact: true });
  await added.getByRole("combobox", { name: "Zona", exact: true }).selectOption("interior");
  await page.getByLabel("Orden de mesas del interior", { exact: false }).fill("11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21");
  await page.getByRole("button", { name: "Preparar cambios", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cambios pendientes · versión 2" })).toBeVisible();
  const body = api.calls.find(c => c.method === "POST" && c.path.endsWith("/configurations/"))!.body!;
  const configuration = body.configuration as ConfigurationVersion["configuration"];
  expect(configuration.tables.find(t => t.id === 1)?.normal_chair_count).toBe(3);
  expect(configuration.tables.at(-1)).toMatchObject({ id: 21, number: 21, zone: "interior", normal_chair_count: 2 });
  expect(configuration.assignment.interior_table_order.at(-1)).toBe(21);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("los conflictos impiden activar y editar invalida la validación anterior", async ({ page }) => {
  await setup(page, { conflict: true }); await prepare(page);
  await page.getByRole("button", { name: "Validar compatibilidad" }).click();
  await expect(page.getByText("Una reserva utiliza una mesa retirada del inventario.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Activar cambios", exact: true })).toBeDisabled();
  await page.getByLabel("Duración de la reserva (minutos)", { exact: true }).fill("150");
  await expect(page.getByRole("heading", { name: "Cambios pendientes · versión 2" })).toHaveCount(0);
  await expect(page.getByText(/Hay cambios sin preparar/)).toBeVisible();
});

test("una activación obsoleta obliga a recargar la configuración activa", async ({ page }) => {
  const api = await setup(page, { stale: true }); await prepare(page); await confirm(page);
  await expect(page.getByText(/La configuración activa ha cambiado/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Preparar cambios", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Activar cambios", exact: true })).toBeDisabled();
  expect(api.writes()).toBe(1);
});

test("recupera una respuesta perdida por consulta e impide cambiar de flujo mientras queda incierta", async ({ page }) => {
  const api = await setup(page, { loseResponse: true }); await prepare(page); await confirm(page);
  await expect(page.getByRole("button", { name: "Comprobar activación", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "ALFONSO Personal" }).click();
  await expect(page.getByRole("heading", { name: "Operación pendiente de comprobar" })).toBeVisible();
  await page.getByRole("link", { name: "Volver a la operación pendiente" }).click();
  await page.getByRole("button", { name: "Comprobar activación", exact: true }).click();
  await expect(page.getByText(/Versión 2 activada el/)).toBeVisible();
  expect(api.writes()).toBe(1);
});

test("consulta histórico y recupera un borrador con nueva validación obligatoria", async ({ page }) => {
  await setup(page);
  await page.getByRole("button", { name: "Consultar configuración", exact: true }).click();
  await page.getByRole("button", { name: "Consultar histórico de configuración" }).click();
  await page.getByRole("button", { name: "Ver cambios de la versión 2" }).click();
  await expect(page.getByRole("heading", { name: "Cambios de la versión 2" })).toBeVisible();
  await page.getByRole("button", { name: "Recuperar borrador 2" }).click();
  await expect(page.getByLabel("Duración de la reserva (minutos)", { exact: true })).toHaveValue("120");
  await expect(page.getByRole("button", { name: "Activar cambios", exact: true })).toBeDisabled();
});

test("una sesión sin manage_configuration no ofrece el panel ni consulta sus datos", async ({ page }) => {
  const api = await setup(page, { permission: false });
  await expect(page.getByRole("heading", { name: "Configuración del restaurante" })).toHaveCount(0);
  expect(api.calls.some(c => c.path.includes("/configurations/"))).toBe(false);
});
