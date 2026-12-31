/** Panel real con API controlada: tablet, teclado, polling y operaciones inciertas. */
import { randomUUID } from "node:crypto";
import { test, expect, type Page, type Route } from "@playwright/test";
import type { StaffReservation } from "../src/types/staff.type.ts";
import { json, failure, slots } from "../tests/publicApiFixtures.ts";
import { receipt, staffConfiguration, staffAgenda, staffReservation, staffSession } from "../tests/staffFixtures.ts";
import { floorFixture } from "../tests/occupancyFixtures.ts";

async function setup(page: Page, options: { authenticated?: boolean; late?: boolean; intercept?: (route: Route) => Promise<boolean> } = {}) {
  const calls: { path: string; method: string; body: string | null; key: string; query: string }[] = [];
  let authenticated = options.authenticated ?? true, revision = 2, actor = 8;
  const blocked = new Set<number>();
  const session = () => authenticated ? { ...staffSession, user: { ...staffSession.user!, id: actor } } : { ...staffSession, authenticated: false, user: null };
  let rows: StaffReservation[] = structuredClone([staffReservation]);
  await page.route("**/api/v1/**", async route => {
    const request = route.request(), url = new URL(request.url());
    calls.push({ path: url.pathname, method: request.method(), query: url.search, body: request.postData(), key: request.headers()["idempotency-key"] ?? "" });
    if (options.intercept && await options.intercept(route)) return;
    let response: Response;
    if (url.pathname.endsWith("/session/")) response = json(session());
    else if (url.pathname.endsWith("/login/")) { authenticated = true; actor = request.postDataJSON().username === "otro" ? 9 : 8; response = json(session(), 201); }
    else if (url.pathname.endsWith("/logout/")) { authenticated = false; response = json({ ...staffSession, authenticated: false, user: null }, 201); }
    else if (url.pathname.endsWith("/configuration/")) response = json(staffConfiguration);
    else if (url.pathname.endsWith("/floor/")) response = json(floorFixture);
    else if (url.pathname.endsWith("/tables/")) {
      const available = staffConfiguration.tables.map(table => ({ ...table, available: !blocked.has(table.id) || url.searchParams.get("reservation_id") === staffReservation.id }));
      const automatic = available.find(t => t.available);
      const kind = url.searchParams.get("preference");
      const requested = kind === "automatic" ? automatic : available.find(t => t.available && t.id === Number(url.searchParams.get("table_id")));
      const assignment = (table: typeof automatic, mode: string) => table ? { zone: table.zone, table_ids: [table.id], guest_count: Number(url.searchParams.get("guest_count")), required_tables: 1, head_seats_used: 0, is_exceptional: false, assignment_mode: mode } : null;
      response = json({ configuration_id: slots.configuration_id, calculated_at: slots.calculated_at, availability_revision: revision, date: url.searchParams.get("date"), time: url.searchParams.get("time"), guest_count: Number(url.searchParams.get("guest_count")), tables: available, automatic_assignment: assignment(automatic, "automatic"), requested_assignment: assignment(requested, kind!), assignment_reason: requested ? null : kind === "specific" ? "REQUESTED_TABLE_UNAVAILABLE" : "NO_AVAILABLE_TABLES" });
    }
    else if (url.pathname.endsWith("/slots/")) response = json({ ...slots, date: url.searchParams.get("date"), guest_count: Number(url.searchParams.get("guest_count")) });
    else if (url.pathname.endsWith("/agenda/")) {
      const date = url.searchParams.get("date") ?? staffAgenda.today;
      const unchanged = url.searchParams.get("known_date") === date && Number(url.searchParams.get("known_revision")) === revision;
      response = json({ ...staffAgenda, date, unchanged, calculated_at: options.late ? "2030-06-15T13:00:00+00:00" : staffAgenda.calculated_at, availability_revision: revision, reservations: unchanged ? [] : rows.filter(row => row.local_date === date) });
    } else if (request.method() === "POST") {
      const body = request.postDataJSON(), segments = url.pathname.split("/").filter(Boolean), action = segments.at(-1), id = segments.at(-2);
      if (action === "reservations") {
        const row: StaffReservation = { ...structuredClone(staffReservation), id: randomUUID(), confirmation_code: `ALF-${randomUUID().replaceAll("-", "").toUpperCase()}`, name: body.name, phone: body.phone, notes: body.notes, guest_count: body.guest_count, local_date: body.date, local_time: body.time, origin: body.origin, tables: [{ id: 101, number: 22, zone: "terraza" }], created_by_id: 8, created_by: { id: 8, name: "Personal de prueba" } };
        row.starts_at = new Date(`${body.date}T${body.time}:00+01:00`).toISOString(); row.ends_at = new Date(Date.parse(row.starts_at) + row.duration_minutes * 60_000).toISOString();
        row.preference = { kind: body.preference.kind, table_id: body.preference.table_id ?? null };
        if (body.preference.kind === "specific") row.tables = [staffConfiguration.tables.find(t => t.id === body.preference.table_id)!];
        rows.push(row); revision++; response = json(receipt(row), 201);
      } else {
        const row = rows.find(row => row.id === id)!;
        if (action === "edit") {
          Object.assign(row, { name: body.name, phone: body.phone, notes: body.notes, guest_count: body.guest_count, local_date: body.date, local_time: body.time, preference: { kind: body.preference.kind, table_id: body.preference.table_id ?? null } });
          row.starts_at = new Date(`${body.date}T${body.time}:00+01:00`).toISOString(); row.ends_at = new Date(Date.parse(row.starts_at) + row.duration_minutes * 60_000).toISOString();
          if (body.preference.kind === "specific") row.tables = [staffConfiguration.tables.find(t => t.id === body.preference.table_id)!];
        }
        else row.status = ({ arrive: "arrived", complete: "completed", "no-show": "no_show", cancel: "cancelled" } as const)[action as "arrive"];
        row.revision++; revision++; response = json(receipt(row), 201);
      }
    } else response = failure("NOT_FOUND", 404);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() });
  });
  return { calls, setAuthenticated: (value: boolean) => { authenticated = value; }, setUnavailable: (ids: number[]) => { blocked.clear(); ids.forEach(id => blocked.add(id)); revision++; }, add: (row: StaffReservation) => { rows.push(row); revision++; }, replace: (reservations: StaffReservation[]) => { rows = reservations; revision++; } };
}
async function openForm(page: Page, virtual = false) {
  await page.getByRole("button", { name: "Reservar mesa", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Reservar mesa", exact: true });
  await form.getByLabel("Nombre", { exact: true }).fill("Cliente telefónico");
  await form.getByLabel("Teléfono con prefijo internacional").fill("+34 600 123 456");
  if (virtual) { await expect(form.getByText(/Hora del restaurante/)).toBeVisible(); await page.clock.runFor(250); }
  await expect(form.getByRole("combobox", { name: "Hora", exact: true })).toBeEnabled();
  await form.getByRole("combobox", { name: "Hora", exact: true }).selectOption("13:00");
  if (virtual) await page.clock.runFor(250);
  return form;
}

for (const closeWith of ["Cerrar formulario", "Retirar datos privados", "Escape"] as const) {
  test(`conflicto de idempotencia: ${closeWith} retira datos y mantiene bloqueada la operación`, async ({ page }) => {
    const h = await setup(page, { intercept: async route => {
      if (route.request().method() !== "POST" || !new URL(route.request().url()).pathname.includes("/reservations/")) return false;
      const response = failure("IDEMPOTENCY_KEY_REUSED");
      await route.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
      return true;
    } });
    await page.goto("/personal");
    let form;
    if (closeWith === "Escape") {
      await page.getByRole("article", { name: "Cliente de prueba" }).getByRole("button", { name: "Modificar", exact: true }).click();
      form = page.getByRole("dialog", { name: "Modificar reserva", exact: true });
      await form.getByRole("button", { name: "Guardar cambios", exact: true }).click();
    } else {
      form = await openForm(page);
      await form.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
    }
    await expect(form.getByText(/El encargado debe comprobar/)).toBeVisible();
    await expect(form.getByRole("button", { name: "Cerrar formulario" })).toBeEnabled();
    await expect(form.getByLabel("Nombre", { exact: true })).toBeDisabled();
    if (closeWith === "Escape") await page.keyboard.press("Escape");
    else await form.getByRole("button", { name: closeWith, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(page.getByLabel("Nombre", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "+34 600 123 456" })).toHaveCount(0);
    await expect(page.getByText(/Hay una operación pendiente de comprobar/)).toBeVisible();
    await page.getByRole("button", { name: "Comprobar sesión", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Agenda de reservas" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reservar mesa", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Repetir la misma operación" })).toHaveCount(0);
    expect(h.calls.filter(c => c.method === "POST" && c.path.includes("/reservations/"))).toHaveLength(1);
    await page.getByRole("button", { name: "Salir", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Acceso del personal" })).toBeVisible();
    await expect(page.getByText(/Hay una operación pendiente de comprobar/)).toBeVisible();
  });
}

test("la navegación pública conserva el bloqueo de la operación de personal pendiente", async ({ page }) => {
  const h = await setup(page, { intercept: async route => {
    if (!route.request().url().endsWith("/staff/reservations/")) return false;
    await route.abort("failed"); return true;
  } });
  await page.goto("/personal");
  const form = await openForm(page);
  await form.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(form.getByRole("button", { name: "Repetir la misma operación" })).toBeVisible();
  await form.getByRole("button", { name: "Retirar datos privados", exact: true }).click();
  await page.getByRole("link", { name: "ALFONSO Personal" }).click();
  await expect(page.getByRole("heading", { name: "Operación de personal pendiente" })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Confirmar reserva", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("link", { name: "Comprobar operación pendiente" }).click();
  await page.getByRole("button", { name: "Comprobar sesión", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reservar mesa", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Repetir la misma operación" })).toBeVisible();
  expect(h.calls.filter(c => c.method === "POST" && c.path.includes("/reservations/"))).toHaveLength(1);
});

test("acceso privado sin consultar datos personales antes de iniciar sesión", async ({ page }) => {
  const h = await setup(page, { authenticated: false });
  await page.goto("/personal");
  await expect(page.getByRole("heading", { name: "Acceso del personal" })).toBeVisible();
  expect(h.calls.filter(c => c.path.includes("agenda") || c.path.includes("configuration"))).toHaveLength(0);
  await page.getByLabel("Usuario", { exact: true }).fill("camarero");
  await page.getByLabel("Contraseña").fill("test-only-password");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("article", { name: "Cliente de prueba" })).toBeVisible();
  await page.getByRole("button", { name: "Salir", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Acceso del personal" })).toBeVisible();
});

test("agenda legible con números visibles, datos reales del contrato y controles táctiles", async ({ page }, testInfo) => {
  const h = await setup(page); await page.goto("/personal");
  const card = page.getByRole("article", { name: "Cliente de prueba" });
  await expect(card).toContainText("13:00"); await expect(card).toContainText("Mesa 22");
  await expect(card).toContainText("Terraza"); await expect(card).toContainText("Silla infantil");
  await expect(card.getByRole("link", { name: "+34 600 123 456" })).toHaveAttribute("href", "tel:+34600123456");
  await expect(page.getByRole("button", { name: "Día anterior" })).toBeDisabled();
  expect(h.calls.filter(c => c.path.endsWith("/session/"))).toHaveLength(1);
  expect(h.calls.filter(c => c.path.endsWith("/agenda/"))).toHaveLength(1);
  const smallTargets = await page.locator("button:visible, input:visible").evaluateAll(elements => elements.filter(element => element.getBoundingClientRect().height < 48).length);
  expect(smallTargets).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("agenda-personal.png"), fullPage: true });
});

test("nuevas reservas aparecen automáticamente y la pestaña oculta suspende consultas", async ({ page }) => {
  await page.clock.install();
  const h = await setup(page);
  const agendaReads = () => h.calls.filter(call => call.method === "GET" && call.path === "/api/v1/staff/agenda/").length;
  const occupancyReads = () => h.calls.filter(call => call.method === "GET" && call.path === "/api/v1/staff/floor/").length;
  await page.goto("/personal");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Plano de ocupación real" })).toBeVisible();
  const agendaBeforePolling = agendaReads(), occupancyBeforePolling = occupancyReads();
  expect(agendaBeforePolling).toBeGreaterThan(0);
  expect(occupancyBeforePolling).toBeGreaterThan(0);
  h.add({ ...structuredClone(staffReservation), id: randomUUID(), name: "Reserva pública nueva", local_time: "13:30" });
  await page.clock.fastForward(30_001);
  await expect(page.getByRole("article", { name: "Reserva pública nueva" })).toBeVisible();
  await expect.poll(agendaReads).toBe(agendaBeforePolling + 1);
  await expect.poll(occupancyReads).toBe(occupancyBeforePolling + 1);
  const agendaBeforeHidden = agendaReads(), occupancyBeforeHidden = occupancyReads();
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
  await page.clock.fastForward(60_000);
  expect(agendaReads()).toBe(agendaBeforeHidden);
  expect(occupancyReads()).toBe(occupancyBeforeHidden);
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(agendaReads).toBe(agendaBeforeHidden + 1);
  await expect.poll(occupancyReads).toBe(occupancyBeforeHidden + 1);
  await expect(page.getByRole("button", { name: "Actualizar", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Actualizar plano", exact: true })).toBeEnabled();
  await page.clock.fastForward(30_001);
  await expect.poll(agendaReads).toBe(agendaBeforeHidden + 2);
  await expect.poll(occupancyReads).toBe(occupancyBeforeHidden + 2);
  await expect(page.getByRole("article")).toHaveCount(2);
});

test("alta rápida sin cuenta, formulario modal y foco devuelto a la agenda", async ({ page }) => {
  const h = await setup(page); await page.goto("/personal");
  const form = await openForm(page);
  await form.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Cliente telefónico" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Agenda de reservas" })).toBeFocused();
  const body = JSON.parse(h.calls.find(c => c.path.endsWith("/staff/reservations/"))!.body!);
  expect(body.origin).toBe("phone"); expect(body.preference).toEqual({ kind: "automatic" });
  expect(body).not.toHaveProperty("customer_user_id");
  expect(await page.evaluate(() => [localStorage, sessionStorage].every(storage => !JSON.stringify(storage).includes("600 123")))).toBe(true);
});

test("llegar conserva la visita activa y finalizar mantiene el histórico", async ({ page }) => {
  await setup(page); await page.goto("/personal");
  const card = page.getByRole("article", { name: "Cliente de prueba" });
  await card.getByRole("button", { name: "Registrar llegada" }).click();
  await expect(card).toContainText("En el restaurante");
  await card.getByRole("button", { name: "Finalizar visita" }).click();
  await expect(card).toContainText("Finalizada"); await expect(card.getByRole("button")).toHaveCount(0);
});

test("la agenda permite ajustar la estimación al llegar sin cambiar las condiciones confirmadas", async ({ page }) => {
  const h = await setup(page); await page.goto("/personal");
  const card = page.getByRole("article", { name: "Cliente de prueba" });
  const duration = card.getByLabel("Duración estimada desde la llegada (minutos)");
  await expect(duration).toHaveValue("");
  await duration.fill("25");
  await card.getByRole("button", { name: "Registrar llegada", exact: true }).click();
  await expect(card).toContainText("En el restaurante");
  expect(JSON.parse(h.calls.find(call => call.path.endsWith("/arrive/"))!.body!)).toEqual({ expected_revision: 1, duration_minutes: 25 });
  await expect(card).toContainText("13:00");
});

test("ausencias y cancelaciones requieren confirmación y conservan sus filas", async ({ page }) => {
  const h = await setup(page, { late: true }); h.add({ ...structuredClone(staffReservation), id: randomUUID(), name: "Otra reserva" });
  await page.goto("/personal");
  const first = page.getByRole("article", { name: "Cliente de prueba" });
  await first.getByRole("button", { name: "No se presentó" }).click();
  await page.getByRole("dialog", { name: "Registrar ausencia" }).getByRole("button", { name: "Confirmar ausencia" }).click();
  await expect(first.getByText("No se presentó", { exact: true })).toBeVisible();
  const second = page.getByRole("article", { name: "Otra reserva" });
  await second.getByRole("button", { name: "Cancelar", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Cancelar reserva" });
  await expect(dialog.getByRole("button", { name: "Volver", exact: true })).toBeFocused();
  await dialog.getByRole("button", { name: "Confirmar cancelación" }).click();
  await expect(second).toContainText("Cancelada"); await expect(page.getByRole("article")).toHaveCount(2);
});

test("modificaciones incompatibles conservan contacto y permiten revisar antes de guardar", async ({ page }) => {
  let reject = true;
  await setup(page, { intercept: async route => {
    if (route.request().url().endsWith("/edit/") && reject) { reject = false; const r = failure("REQUESTED_TABLE_UNAVAILABLE"); await route.fulfill({ status: 409, contentType: "application/json", body: await r.text() }); return true; }
    return false;
  } });
  await page.goto("/personal"); await page.getByRole("article").getByRole("button", { name: "Modificar" }).click();
  const form = page.getByRole("dialog", { name: "Modificar reserva" });
  await form.getByLabel("Nombre", { exact: true }).fill("Contacto corregido");
  await expect(form.getByRole("button", { name: "Guardar cambios" })).toBeEnabled();
  await form.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(form.getByRole("alert")).toContainText("ya no está disponible");
  await expect(form.getByLabel("Nombre", { exact: true })).toHaveValue("Contacto corregido");
  await form.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByRole("article", { name: "Contacto corregido" })).toBeVisible();
});

test("una respuesta perdida bloquea edición y repite cuerpo y clave sin otra reserva", async ({ page }) => {
  let posts = 0;
  const h = await setup(page, { intercept: async route => {
    if (route.request().url().endsWith("/staff/reservations/") && ++posts === 1) { await route.abort("failed"); return true; }
    return false;
  } });
  await page.goto("/personal"); const form = await openForm(page);
  await form.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(form.getByRole("button", { name: "Repetir la misma operación" })).toBeVisible();
  await expect(form.getByLabel("Nombre", { exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Comprobar sesión", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reservar mesa", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Repetir la misma operación" }).click();
  await expect(page.getByRole("article", { name: "Cliente telefónico" })).toBeVisible();
  const attempts = h.calls.filter(c => c.path.endsWith("/staff/reservations/"));
  expect(attempts).toHaveLength(2); expect(attempts[0].body).toBe(attempts[1].body); expect(attempts[0].key).toBe(attempts[1].key);
});

test("el selector consulta mesas reales, muestra disponibilidad y deshabilita incompatibles", async ({ page }) => {
  const h = await setup(page); h.setUnavailable([101]);
  await page.goto("/personal"); const form = await openForm(page);
  await form.getByText("Mesa y observaciones (opcional)", { exact: true }).click();
  const select = form.getByRole("combobox", { name: "Mesa", exact: true });
  await expect(select).toBeEnabled(); await expect(select).toHaveValue("automatic");
  await expect(select.locator('option[value="101"]')).toBeDisabled();
  await expect(select.locator('option[value="101"]')).toContainText("No disponible");
  await expect(select.locator('option[value="102"]')).toBeEnabled();
  expect(h.calls.some(c => c.path.endsWith("/tables/") && c.query.includes("time=13%3A00") && c.query.includes("guest_count=2"))).toBe(true);
});

test("una mesa ocupada mientras el formulario está abierto se deshabilita sin cambiar la elección", async ({ page }) => {
  await page.clock.install(); const h = await setup(page);
  await page.goto("/personal"); const form = await openForm(page, true);
  await form.getByText("Mesa y observaciones (opcional)", { exact: true }).click();
  const select = form.getByRole("combobox", { name: "Mesa", exact: true });
  await expect(select).toBeEnabled(); await select.selectOption("101"); await page.clock.runFor(250);
  await expect(form.getByRole("button", { name: "Confirmar reserva", exact: true })).toBeEnabled();
  h.setUnavailable([101]); await page.clock.fastForward(30_001); await page.clock.runFor(250);
  await expect(select.locator('option[value="101"]')).toBeDisabled(); await expect(select).toHaveValue("101");
  await expect(form.getByRole("button", { name: "Confirmar reserva", exact: true })).toBeDisabled();
  await select.selectOption("automatic"); await page.clock.runFor(250);
  await expect(form.getByRole("button", { name: "Confirmar reserva", exact: true })).toBeEnabled();
});

test("modificar consulta mesas excluyendo la propia reserva", async ({ page }) => {
  const h = await setup(page); h.setUnavailable([101]); await page.goto("/personal");
  await page.getByRole("article").getByRole("button", { name: "Modificar" }).click();
  const form = page.getByRole("dialog", { name: "Modificar reserva" });
  const select = form.getByRole("combobox", { name: "Mesa", exact: true });
  await expect(select).toBeEnabled(); await expect(select.locator('option[value="101"]')).toBeEnabled();
  expect(h.calls.some(c => c.path.endsWith("/tables/") && new URLSearchParams(c.query).get("reservation_id") === staffReservation.id)).toBe(true);
});

test("descarta respuestas antiguas de disponibilidad de otra hora", async ({ page }) => {
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const h = await setup(page, { intercept: async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/tables/") && url.searchParams.get("time") === "13:00") {
      await delayed;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ configuration_id: 1, calculated_at: slots.calculated_at, availability_revision: 2, date: staffAgenda.date, time: "13:00", guest_count: 2, tables: staffConfiguration.tables.map(t => ({ ...t, available: false })), requested_assignment: null, automatic_assignment: null, assignment_reason: "NO_AVAILABLE_TABLES" }) }); return true;
    }
    return false;
  } });
  await page.goto("/personal"); const form = await openForm(page);
  await expect.poll(() => h.calls.filter(c => c.path.endsWith("/tables/")).length).toBe(1);
  await form.getByRole("combobox", { name: "Hora", exact: true }).selectOption("13:30");
  await expect(form.getByRole("button", { name: "Confirmar reserva", exact: true })).toBeEnabled();
  release();
  await form.getByText("Mesa y observaciones (opcional)", { exact: true }).click();
  await expect(form.getByRole("combobox", { name: "Mesa", exact: true }).locator('option[value="102"]')).toBeEnabled();
  await expect(form.getByRole("button", { name: "Confirmar reserva", exact: true })).toBeEnabled();
});

test("una disponibilidad de otra configuración exige actualizar condiciones", async ({ page }) => {
  await setup(page, { intercept: async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.endsWith("/tables/")) return false;
    const assignment = { zone: "terraza", table_ids: [101], guest_count: 2, required_tables: 1, head_seats_used: 0, is_exceptional: false, assignment_mode: "automatic" };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ configuration_id: 2, availability_revision: 3, calculated_at: slots.calculated_at, date: staffAgenda.date, time: "13:00", guest_count: 2, tables: staffConfiguration.tables.map(t => ({ ...t, available: true })), requested_assignment: assignment, automatic_assignment: assignment, assignment_reason: null }) }); return true;
  } });
  await page.goto("/personal"); const form = await openForm(page);
  await expect(form.getByRole("alert")).toContainText("configuración de mesas ha cambiado");
  await expect(form.getByRole("button", { name: "Confirmar reserva", exact: true })).toBeDisabled();
});

test("la revocación en incertidumbre retira agenda y formulario, permite salir y exige el mismo empleado", async ({ page }) => {
  let posts = 0;
  const h = await setup(page, { intercept: async route => {
    if (!route.request().url().endsWith("/staff/reservations/")) return false;
    posts++;
    if (posts === 1) { await route.abort("failed"); return true; }
    if (posts === 2) { h.setAuthenticated(false); const response = failure("PERMISSION_DENIED", 403); await route.fulfill({ status: 403, contentType: "application/json", body: await response.text() }); return true; }
    return false;
  } });
  await page.goto("/personal"); const form = await openForm(page);
  await form.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await form.getByRole("button", { name: "Repetir la misma operación" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0); await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByText("+34 600 123 456", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Comprobar sesión", exact: true }).click();
  await page.getByLabel("Usuario", { exact: true }).fill("otro"); await page.getByLabel("Contraseña").fill("test-password");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Acceso del personal" })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0); expect(posts).toBe(2);
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeEnabled();
  await page.getByLabel("Usuario", { exact: true }).fill("original"); await page.getByLabel("Contraseña").fill("test-password");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("button", { name: "Repetir la misma operación", exact: true }).click();
  await expect(page.getByRole("article", { name: "Cliente telefónico" })).toBeVisible();
  const attempts = h.calls.filter(c => c.path.endsWith("/staff/reservations/"));
  expect(attempts).toHaveLength(3); expect(attempts.every(c => c.body === attempts[0].body && c.key === attempts[0].key)).toBe(true);
});

test("un recibo con mesa inexistente no muestra éxito y conserva el reintento", async ({ page }) => {
  let posts = 0;
  const h = await setup(page, { intercept: async route => {
    if (!route.request().url().endsWith("/staff/reservations/") || ++posts > 1) return false;
    const body = route.request().postDataJSON();
    await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ ...receipt(), name: body.name, phone: body.phone, notes: body.notes, origin: body.origin, created_by_id: 8, tables: [{ id: 999, number: 22, zone: "terraza" }] }) }); return true;
  } });
  await page.goto("/personal"); const form = await openForm(page);
  await form.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(form.getByRole("button", { name: "Repetir la misma operación" })).toBeVisible();
  await expect(page.getByText("Reserva registrada.", { exact: true })).toHaveCount(0);
  await form.getByRole("button", { name: "Repetir la misma operación" }).click();
  await expect(page.getByRole("article", { name: "Cliente telefónico" })).toBeVisible();
  const attempts = h.calls.filter(c => c.path.endsWith("/staff/reservations/"));
  expect(attempts[0].body).toBe(attempts[1].body); expect(attempts[0].key).toBe(attempts[1].key);
});
