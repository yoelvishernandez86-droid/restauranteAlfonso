import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { floorFixture, occupancyFixture } from "../tests/occupancyFixtures.ts";
import { staffAgenda, staffReservation, staffSession } from "../tests/staffFixtures.ts";
import { json, failure } from "../tests/publicApiFixtures.ts";
import type { Floor, Occupancy } from "../src/services/occupancy-api.ts";

async function setup(page: Page, options: { loseResponse?: boolean; conflict?: boolean; overdue?: boolean; reservation?: boolean } = {}) {
  let rows: Occupancy[] = options.overdue ? [{ ...occupancyFixture, started_at: "2030-06-15T08:00:00Z", overdue: true, estimated_end_at: "2030-06-15T08:59:00Z" }] : [];
  let revision = 2, authenticated = true, actor = 8;
  const writes: { body: string | null; key: string }[] = [], receipts = new Map<string, Occupancy>();
  const reservation = { id: staffReservation.id, revision: 1, name: staffReservation.name, confirmation_code: staffReservation.confirmation_code,
    guest_count: 2, table_ids: [1], starts_at: staffReservation.starts_at, ends_at: staffReservation.ends_at };
  const floor = (): Floor => ({ ...structuredClone(floorFixture), availability_revision: revision, occupancies: structuredClone(rows),
    reservations: options.reservation && !rows.some(row => row.reservation_id === reservation.id) ? [reservation] : [],
    tables: floorFixture.tables.map(t => { const row = rows.find(o => o.table_ids.includes(t.id)); return { ...t, state: row ? "occupied" : "free", occupancy_id: row?.id ?? null }; }) });
  await page.route("**/api/v1/**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    let response: Response;
    if (path.endsWith("/session/")) response = json({ ...staffSession, authenticated, user: authenticated ? { ...staffSession.user!, id: actor } : null });
    else if (path.endsWith("/logout/")) { authenticated = false; response = json({ ...staffSession, authenticated: false, user: null }, 201); }
    else if (path.endsWith("/login/")) { authenticated = true; actor = request.postDataJSON().username === "otro" ? 9 : 8; response = json({ ...staffSession, user: { ...staffSession.user!, id: actor } }, 201); }
    else if (path.endsWith("/floor/")) response = json(floor());
    else if (path.endsWith("/agenda/")) response = json({ ...staffAgenda, reservations: [] });
    else if (path.includes("/occupancies/") && request.method() === "POST") {
      const body = request.postDataJSON(), key = request.headers()["idempotency-key"];
      writes.push({ body: request.postData(), key });
      if (receipts.has(key)) response = json(receipts.get(key), 201);
      else if (path.endsWith("/edit/") && options.conflict && body.confirm_conflicts !== true) response = failure("OCCUPANCY_CONFLICT", 409);
      else {
        const target = rows.find(o => path.includes(o.id));
        const row: Occupancy = target ? { ...target, revision: target.revision + 1, table_ids: body.table_ids ?? target.table_ids, guest_count: body.guest_count ?? target.guest_count,
          estimated_end_at: body.estimated_end_at ?? "2030-06-15T10:45:00Z", ended_at: path.endsWith("release/") ? "2030-06-15T09:10:00Z" : null, overdue: false }
          : { ...occupancyFixture, id: randomUUID(), table_ids: body.table_ids ?? reservation.table_ids, guest_count: body.guest_count ?? reservation.guest_count,
            reservation_id: body.reservation_id ?? null, created_by_id: actor,
            ...(body.reservation_id ? { estimated_end_at: body.duration_minutes ? new Date(Date.parse(occupancyFixture.started_at) + body.duration_minutes * 60_000).toISOString() : reservation.ends_at } : {}) };
        rows = [...rows.filter(o => o.id !== row.id), ...(row.ended_at ? [] : [row])]; receipts.set(key, row); revision++;
        if (options.loseResponse && writes.length === 1) { await route.abort("failed"); return; }
        response = json(row, 201);
      }
    } else response = failure("NOT_FOUND", 404);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() });
  });
  await page.goto("/personal");
  await expect(page.getByRole("group", { name: "Plano de ocupación real" })).toBeVisible();
  return { writes };
}
async function occupy(page: Page) {
  await page.getByRole("button", { name: "Mesa 1, terraza, libre", exact: true }).click();
  await page.getByLabel("Comensales sin reserva").fill("2");
  await expect(page.getByLabel("Duración estimada (minutos)")).toHaveValue("90");
  await page.getByRole("button", { name: "Ocupar mesas", exact: true }).click();
}

for (const duration of [undefined, 25]) {
  test(`el plano registra la llegada con ${duration === undefined ? "el final confirmado" : "duración estimada ajustada"}`, async ({ page }) => {
    const h = await setup(page, { reservation: true });
    const field = page.getByLabel("Duración estimada desde la llegada (minutos)");
    await expect(field).toHaveValue("");
    if (duration !== undefined) await field.fill(String(duration));
    await page.getByRole("button", { name: `Sentar reserva ${staffReservation.confirmation_code}`, exact: true }).click();
    await expect(page.getByRole("button", { name: "Mesa 1, terraza, ocupada", exact: true })).toBeVisible();
    expect(h.writes).toHaveLength(1);
    expect(JSON.parse(h.writes[0].body!)).toEqual({ reservation_id: staffReservation.id, expected_reservation_revision: 1,
      expected_configuration_id: 1, ...(duration === undefined ? {} : { duration_minutes: duration }) });
  });
}

test("la confirmación de un sobrepaso no se aplica al añadir mesas o comensales desde el editor", async ({ page }) => {
  const h = await setup(page, { overdue: true, conflict: true });
  await page.getByRole("button", { name: "Mesa 1, terraza, ocupada", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Prolongar 15 minutos", exact: true }).click();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Mesa 2", exact: true }).click();
  await dialog.getByLabel("Comensales", { exact: true }).fill("4");
  await dialog.getByLabel("Minutos estimados restantes").fill("30");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Guardar ocupación", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(JSON.parse(h.writes.at(-1)!.body!)).toMatchObject({ table_ids: [1, 2], guest_count: 4, confirm_conflicts: false });
});

test("ocupa sin contacto, añade y traslada mesas, cambia comensales y libera con botones táctiles", async ({ page }) => {
  const h = await setup(page); await occupy(page);
  await page.getByRole("button", { name: "Mesa 1, terraza, ocupada", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Gestionar ocupación" });
  await dialog.getByRole("button", { name: "Mesa 2", exact: true }).click();
  await dialog.getByLabel("Comensales", { exact: true }).fill("4");
  await dialog.getByRole("button", { name: "Guardar ocupación", exact: true }).click();
  await page.getByRole("button", { name: "Mesa 2, terraza, ocupada", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Mesa 1", exact: true }).click();
  await dialog.getByLabel("Comensales", { exact: true }).fill("2");
  await dialog.getByRole("button", { name: "Guardar ocupación", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mesa 1, terraza, libre", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Mesa 2, terraza, ocupada", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Liberar mesas", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mesa 2, terraza, libre", exact: true })).toBeVisible();
  expect(h.writes).toHaveLength(4);
  expect(JSON.parse(h.writes[0].body!)).toEqual({ table_ids: [1], guest_count: 2, duration_minutes: 90, expected_configuration_id: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("una respuesta perdida conserva clave y cuerpo e impide cambiar de flujo", async ({ page }) => {
  const h = await setup(page, { loseResponse: true }); await occupy(page);
  await expect(page.getByRole("button", { name: "Repetir operación de ocupación" })).toBeVisible();
  await page.getByRole("link", { name: "ALFONSO Personal" }).click();
  await expect(page.getByRole("heading", { name: "Operación de personal pendiente" })).toBeVisible();
  await page.getByRole("link", { name: "Comprobar operación pendiente" }).click();
  await page.getByRole("button", { name: "Repetir operación de ocupación", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mesa 1, terraza, ocupada", exact: true })).toBeVisible();
  expect(h.writes).toHaveLength(2); expect(h.writes[0]).toEqual(h.writes[1]);
});

test("estima sin liberar y exige confirmación para registrar un sobrepaso real en conflicto", async ({ page }) => {
  await setup(page, { overdue: true, conflict: true });
  await expect(page.getByText(/Hay estimaciones superadas/)).toBeVisible();
  await page.getByRole("button", { name: "Mesa 1, terraza, ocupada", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Prolongar 15 minutos", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("conflicto con reservas");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Prolongar 15 minutos", exact: true }).click();
  await expect(page.getByText(/Hay estimaciones superadas/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mesa 1, terraza, ocupada", exact: true })).toBeVisible();
});

test("cerrar sesión en incertidumbre exige autorizar la misma tablet para repetir", async ({ page }) => {
  const h = await setup(page, { loseResponse: true }); await occupy(page);
  await page.getByRole("button", { name: "Salir", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Acceso del personal" })).toBeVisible();
  await page.getByLabel("Usuario", { exact: true }).fill("otro"); await page.getByLabel("Contraseña").fill("test-only");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Repetir operación de ocupación" })).toBeDisabled();
  await page.getByRole("button", { name: "Salir", exact: true }).click();
  await page.getByLabel("Usuario", { exact: true }).fill("misma-tablet"); await page.getByLabel("Contraseña").fill("test-only");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("button", { name: "Repetir operación de ocupación" }).click();
  await expect(page.getByRole("button", { name: "Mesa 1, terraza, ocupada", exact: true })).toBeVisible();
  expect(h.writes[0]).toEqual(h.writes[1]);
});
