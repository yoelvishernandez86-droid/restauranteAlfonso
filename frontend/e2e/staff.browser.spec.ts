/** Panel real con API controlada: tablet, teclado, polling y operaciones inciertas. */
import { randomUUID } from "node:crypto";
import { test, expect, type Page, type Route } from "@playwright/test";
import type { StaffReservation } from "../src/types/staff.type.ts";
import { configuration, json, failure, slots } from "../tests/publicApiFixtures.ts";
import { receipt, staffAgenda, staffReservation, staffSession } from "../tests/staffFixtures.ts";

async function setup(page: Page, options: { authenticated?: boolean; late?: boolean; intercept?: (route: Route) => Promise<boolean> } = {}) {
  const calls: { path: string; method: string; body: string | null; key: string }[] = [];
  let authenticated = options.authenticated ?? true, revision = 2;
  let rows: StaffReservation[] = structuredClone([staffReservation]);
  await page.route("**/api/v1/**", async route => {
    const request = route.request(), url = new URL(request.url());
    calls.push({ path: url.pathname, method: request.method(), body: request.postData(), key: request.headers()["idempotency-key"] ?? "" });
    if (options.intercept && await options.intercept(route)) return;
    let response: Response;
    if (url.pathname.endsWith("/session/")) response = json(authenticated ? staffSession : { ...staffSession, authenticated: false, user: null });
    else if (url.pathname.endsWith("/login/")) { authenticated = true; response = json(staffSession, 201); }
    else if (url.pathname.endsWith("/logout/")) { authenticated = false; response = json({ ...staffSession, authenticated: false, user: null }, 201); }
    else if (url.pathname.endsWith("/configuration/")) response = json(configuration);
    else if (url.pathname.endsWith("/slots/")) response = json({ ...slots, date: url.searchParams.get("date"), guest_count: Number(url.searchParams.get("guest_count")) });
    else if (url.pathname.endsWith("/agenda/")) {
      const date = url.searchParams.get("date") ?? staffAgenda.today;
      const unchanged = url.searchParams.get("known_date") === date && Number(url.searchParams.get("known_revision")) === revision;
      response = json({ ...staffAgenda, date, unchanged, calculated_at: options.late ? "2030-06-15T13:00:00+00:00" : staffAgenda.calculated_at, availability_revision: revision, reservations: unchanged ? [] : rows.filter(row => row.local_date === date) });
    } else if (request.method() === "POST") {
      const body = request.postDataJSON(), segments = url.pathname.split("/").filter(Boolean), action = segments.at(-1), id = segments.at(-2);
      if (action === "reservations") {
        const row = { ...structuredClone(staffReservation), id: randomUUID(), confirmation_code: `ALF-${randomUUID().replaceAll("-", "").toUpperCase()}`, name: body.name, phone: body.phone, notes: body.notes, guest_count: body.guest_count, local_date: body.date, local_time: body.time, origin: body.origin, tables: [{ id: 1, number: 1, zone: "terraza" as const }], created_by: { id: 8, name: "Personal de prueba" } };
        rows.push(row); revision++; response = json(receipt(row), 201);
      } else {
        const row = rows.find(row => row.id === id)!;
        if (action === "edit") Object.assign(row, { name: body.name, phone: body.phone, notes: body.notes, guest_count: body.guest_count, local_date: body.date, local_time: body.time });
        else row.status = ({ arrive: "arrived", complete: "completed", "no-show": "no_show", cancel: "cancelled" } as const)[action as "arrive"];
        row.revision++; revision++; response = json(receipt(row), 201);
      }
    } else response = failure("NOT_FOUND", 404);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() });
  });
  return { calls, add: (row: StaffReservation) => { rows.push(row); revision++; }, replace: (reservations: StaffReservation[]) => { rows = reservations; revision++; } };
}
async function openForm(page: Page) {
  await page.getByRole("button", { name: "Reservar mesa", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Reservar mesa", exact: true });
  await form.getByLabel("Nombre", { exact: true }).fill("Cliente telefónico");
  await form.getByLabel("Teléfono con prefijo internacional").fill("+34 600 123 456");
  await expect(form.getByRole("combobox", { name: "Hora", exact: true })).toBeEnabled();
  await form.getByRole("combobox", { name: "Hora", exact: true }).selectOption("13:00");
  return form;
}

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
  const h = await setup(page); await page.goto("/personal"); await expect(page.getByRole("article")).toHaveCount(1);
  h.add({ ...structuredClone(staffReservation), id: randomUUID(), name: "Reserva pública nueva", local_time: "13:30" });
  await page.clock.fastForward(30_001);
  await expect(page.getByRole("article", { name: "Reserva pública nueva" })).toBeVisible();
  await page.evaluate(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));
  const count = h.calls.length; await page.clock.fastForward(60_000); expect(h.calls.length).toBe(count);
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(() => h.calls.length).toBe(count + 1);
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
  await page.keyboard.press("Escape"); await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Repetir la misma operación" }).click();
  await expect(page.getByRole("article", { name: "Cliente telefónico" })).toBeVisible();
  const attempts = h.calls.filter(c => c.path.endsWith("/staff/reservations/"));
  expect(attempts).toHaveLength(2); expect(attempts[0].body).toBe(attempts[1].body); expect(attempts[0].key).toBe(attempts[1].key);
});
