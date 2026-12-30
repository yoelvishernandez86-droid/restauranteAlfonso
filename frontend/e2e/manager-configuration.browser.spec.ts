import { test, expect, type Page } from "@playwright/test";
import { configurationVersion, pendingVersion, tablePlan } from "../tests/managerConfigurationFixtures.ts";
import { staffAgenda, staffSession } from "../tests/staffFixtures.ts";
import { json, failure } from "../tests/publicApiFixtures.ts";
import type { ConfigurationVersion } from "../src/types/manager-configuration.type.ts";

async function setup(page: Page, options: { permission?: boolean; conflict?: boolean; stale?: boolean; loseResponse?: boolean; neverActivated?: boolean; superseded?: boolean } = {}) {
  let active = configurationVersion(), draft: ConfigurationVersion | null = null, committed: ConfigurationVersion | null = null, writes = 0;
  const calls: { path: string; method: string; body: Record<string, unknown> | null; csrf: string }[] = [];
  await page.route("**/api/v1/**", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method();
    const body = method === "POST" ? request.postDataJSON() : null;
    calls.push({ path, method, body, csrf: request.headers()["x-csrftoken"] ?? "" });
    let response: Response;
    if (path.endsWith("/session/")) response = json({ ...staffSession, user: { ...staffSession.user!, can_manage_configuration: options.permission !== false, can_view_history: true } });
    else if (path.endsWith("/agenda/")) response = json({ ...staffAgenda, reservations: [] });
    else if (path.endsWith("/configurations/") && method === "GET") response = json({ active, table_identities: active.configuration.tables.map(t => ({ engine_id: t.id, number: t.number })), table_plan: tablePlan });
    else if (path.endsWith("/configurations/") && method === "POST") {
      draft = { ...structuredClone(pendingVersion), configuration: body.configuration };
      response = json(draft, 201);
    } else if (path.endsWith("/validate/")) response = json({ version_id: 2, active_version_id: 1, compatible: !options.conflict,
      conflicts: options.conflict ? [{ rule: "TABLE_REMOVED", reservation: "780a6bfe-9d87-482c-9a9d-baa5e9d46d36" }] : [], checked_at: "2030-06-15T10:00:00Z" }, 201);
    else if (path.endsWith("/activate/")) {
      writes++;
      if (options.stale) response = failure("CONFIGURATION_CHANGED", 409);
      else {
        if (!options.neverActivated) {
          active = { ...draft!, active_configuration_id: 2, status: "active", activated_at: "2030-06-15T10:00:00Z", activated_by: { id: 8, name: "Encargado" }, activation_reason: body.reason };
          committed = active;
        }
        if (options.loseResponse && writes === 1) {
          if (options.neverActivated || options.superseded) active = configurationVersion({ id: 3, version: 3, active_configuration_id: 3, activated_by: { id: 9, name: "Otro encargado" }, activation_reason: "Otra configuración" });
          await route.abort("failed"); return;
        }
        response = json(active, 201);
      }
    } else if (path.endsWith("/history/")) response = json({ versions: [draft ?? pendingVersion, active], page: 1, has_more: false });
    else if (/\/configurations\/\d+\/$/.test(path)) {
      const version = committed ?? draft ?? pendingVersion;
      response = json({ ...version, active_configuration_id: active.id, status: version.activated_at ? version.id === active.id ? "active" : "superseded" : "draft" });
    }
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
  await expect(added.getByLabel("Posición horizontal en el plano")).not.toHaveValue("0");
  await expect(page.getByText("Corrige la distribución antes de activar.")).toHaveCount(0);
  await added.getByRole("combobox", { name: "Zona", exact: true }).selectOption("interior");
  await added.getByLabel("Posición horizontal en el plano").fill("72");
  await added.getByLabel("Posición vertical en el plano").fill("66");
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

test("con terraza llena permite añadir y recuperar una mesa en el interior disponible", async ({ page }) => {
  await setup(page);
  const active = configurationVersion();
  active.configuration.tables = [
    ...Array.from({ length: 16 }, (_, i) => ({ id: i < 10 ? i + 1 : i + 11, number: i < 10 ? i + 1 : i + 11,
      zone: "terraza" as const, normal_chair_count: 2, x: 536 + (i % 4) * 90, y: 146 + Math.floor(i / 4) * 96 })),
    ...active.configuration.tables.filter(t => t.zone === "interior"),
  ];
  await page.route("**/api/v1/manager/configurations/", route => route.fulfill({ json: {
    active, table_identities: active.configuration.tables.map(t => ({ engine_id: t.id, number: t.number })), table_plan: tablePlan,
  } }));
  await page.getByRole("button", { name: "Consultar configuración", exact: true }).click();
  await page.getByRole("button", { name: "Configuración avanzada", exact: true }).click();
  const zone = page.getByRole("combobox", { name: "Zona para añadir o recuperar mesas", exact: true });
  await page.getByRole("button", { name: "Añadir mesa", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("No hay una posición libre en la terraza.");
  await expect(page.getByRole("group", { name: "Mesa 27 · ID 27", exact: true })).toHaveCount(0);
  await zone.selectOption("interior");
  await page.getByRole("button", { name: "Añadir mesa", exact: true }).click();
  const added = page.getByRole("group", { name: "Mesa 27 · ID 27", exact: true });
  await expect(added.getByRole("combobox", { name: "Zona", exact: true })).toHaveValue("interior");
  await expect(added.getByLabel("Posición horizontal en el plano")).toHaveValue("72");
  await expect(added.getByLabel("Posición vertical en el plano")).toHaveValue("66");
  await expect(page.getByText("Corrige la distribución antes de activar.")).toHaveCount(0);
  await page.getByRole("button", { name: "Retirar mesa 20", exact: true }).click();
  await zone.selectOption("terraza");
  const restore = page.getByRole("combobox", { name: "Recuperar una mesa del inventario histórico", exact: true });
  await restore.selectOption("20");
  await expect(page.getByRole("alert")).toContainText("No hay una posición libre en la terraza para recuperar la mesa.");
  await expect(page.getByRole("group", { name: "Mesa 20 · ID 20", exact: true })).toHaveCount(0);
  await zone.selectOption("interior");
  await restore.selectOption("20");
  const recovered = page.getByRole("group", { name: "Mesa 20 · ID 20", exact: true });
  await expect(recovered.getByRole("combobox", { name: "Zona", exact: true })).toHaveValue("interior");
  await expect(recovered.getByLabel("Número de mesa")).toHaveAttribute("readonly", "");
  await expect(page.getByText("Corrige la distribución antes de activar.")).toHaveCount(0);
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

for (const committed of [false, true]) test(`una respuesta perdida ${committed ? "recupera la auditoría de la activación sustituida" : "resuelve el borrador nunca activado y obsoleto"}`, async ({ page }) => {
  const api = await setup(page, { loseResponse: true, neverActivated: !committed, superseded: committed });
  await prepare(page); await confirm(page);
  await page.getByRole("button", { name: "Comprobar activación", exact: true }).click();
  await expect(page.getByText(committed ? /Versión 2 activada el/ : /La versión 2 nunca se activó y su origen ha quedado obsoleto/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Repetir la misma activación" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Consultar configuración", exact: true })).toBeEnabled();
  expect(api.writes()).toBe(1);
  await page.getByRole("button", { name: "Consultar configuración", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Configuración activa · versión 3" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preparar cambios", exact: true })).toBeEnabled();
  await page.getByRole("link", { name: "ALFONSO Personal" }).click();
  await expect(page.getByRole("heading", { name: "Operación pendiente de comprobar" })).toHaveCount(0);
});

test("previsualiza el SVG existente sin selección y mantiene las mesas completas en ambos recortes", async ({ page }, testInfo) => {
  await setup(page);
  await page.getByRole("button", { name: "Consultar configuración", exact: true }).click();
  const preview = page.getByRole("group", { name: "Previsualización estática del restaurante", exact: true });
  await expect(preview).toBeVisible();
  await expect(preview.getByRole("button")).toHaveCount(0);
  await expect(preview.locator("[draggable=true], [tabindex='0']")).toHaveCount(0);
  const verify = async (count: number) => {
    await expect(preview.locator("g[role=img]:visible")).toHaveCount(count);
    expect(await preview.evaluate(svg => {
      const frame = svg.getBoundingClientRect();
      return [...svg.querySelectorAll("g[role=img]")].filter(g => getComputedStyle(g).display !== "none").every(g => {
        const table = g.getBoundingClientRect();
        return table.left >= frame.left - 1 && table.right <= frame.right + 1 && table.top >= frame.top - 1 && table.bottom <= frame.bottom + 1;
      });
    })).toBe(true);
  };
  await verify(testInfo.project.name === "mobile" ? 10 : 20);
  if (testInfo.project.name === "mobile") {
    await page.getByRole("navigation", { name: "Zona del plano" }).getByRole("button", { name: "Interior", exact: true }).click();
    await verify(10);
  }
  await page.getByRole("button", { name: "Configuración avanzada", exact: true }).click();
  await page.getByRole("button", { name: "Añadir mesa", exact: true }).click();
  await page.getByRole("group", { name: "Mesa 21 · ID 21", exact: true }).getByLabel("Número de mesa").fill("2147483647");
  if (testInfo.project.name === "mobile") await page.getByRole("navigation", { name: "Zona del plano" }).getByRole("button", { name: "Terraza", exact: true }).click();
  const added = preview.getByRole("img", { name: "Mesa 2147483647, terraza, propuesta", exact: true });
  await expect(added).toBeVisible();
  expect(await added.evaluate(group => {
    const text = group.querySelector("text")!.getBoundingClientRect(), surface = group.querySelectorAll("rect");
    const table = surface[surface.length - 1].getBoundingClientRect();
    return text.left >= table.left && text.right <= table.right && text.top >= table.top && text.bottom <= table.bottom;
  })).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

for (const position of ["720", "99999"]) test(`la posición ${position} se muestra como inválida y bloquea la activación incluso con una validación antigua`, async ({ page }) => {
  const api = await setup(page);
  await page.getByRole("button", { name: "Consultar configuración", exact: true }).click();
  await page.getByRole("button", { name: "Configuración avanzada", exact: true }).click();
  const table = page.getByRole("group", { name: "Mesa 1 · ID 1", exact: true });
  await table.getByLabel("Posición horizontal en el plano").fill(position);
  await expect(page.getByText("Corrige la distribución antes de activar.")).toBeVisible();
  await page.getByRole("button", { name: "Preparar cambios", exact: true }).click();
  await page.getByRole("button", { name: "Validar compatibilidad", exact: true }).click();
  await expect(page.getByRole("button", { name: "Activar cambios", exact: true })).toBeDisabled();
  expect(api.writes()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await table.getByLabel("Posición horizontal en el plano").fill("830");
  await expect(page.getByText("Corrige la distribución antes de activar.")).toHaveCount(0);
  await page.getByRole("button", { name: "Preparar cambios", exact: true }).click();
  await page.getByRole("button", { name: "Validar compatibilidad", exact: true }).click();
  await expect(page.getByRole("button", { name: "Activar cambios", exact: true })).toBeEnabled();
});
