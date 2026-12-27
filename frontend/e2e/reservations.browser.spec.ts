/** Integra React, hooks, controles y HTTP con respuestas controladas y fuera de orden. */
import { test, expect, type Page, type Route } from "@playwright/test";
import { configuration, confirmation, defaultResponse, failure, json, slots, tables } from "../tests/publicApiFixtures.ts";
import type { RequestCall } from "../tests/publicApiFixtures.ts";
import { reachContact, reachTables, navigateInternally } from "./helpers.ts";

type Handler = (call: RequestCall, route: Route) => Response | null | Promise<Response | null>;
async function mockAPI(page: Page, handler: Handler = call => defaultResponse(call)) {
  const calls: RequestCall[] = [];
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const call = { path: url.pathname + url.search, options: { method: request.method(), body: request.postData(), headers: request.headers() } };
    calls.push(call);
    const response = await handler(call, route);
    if (response) await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() });
  });
  return calls;
}

test("StrictMode comparte bootstrap, horario remoto y distintos límites de grupo", async ({ page }) => {
  const calls = await mockAPI(page, call => call.path.includes("configuration") ? json({ ...configuration, opening_time: "14:00", closing_time: "23:00", max_guests: 4 }) : defaultResponse(call));
  await page.goto("/reservas");
  await expect(page.locator("footer")).toContainText("14:00-23:00");
  await expect(page.getByRole("button", { name: "4", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "5", exact: true })).toHaveCount(0);
  expect(calls.filter(c => c.path.includes("configuration"))).toHaveLength(1);
});

test("completa los cinco pasos y muestra los datos confirmados por el servidor", async ({ page }, testInfo) => {
  const calls = await mockAPI(page);
  await reachTables(page);
  await expect(page.locator("#reservation-step-title")).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("plano.png"), fullPage: true });
  await page.getByRole("button", { name: "Cualquier mesa disponible" }).click();
  await page.getByLabel("Nombre", { exact: true }).fill("Cliente E2E");
  await page.getByLabel("Teléfono (incluye el prefijo internacional)").fill("+34 600 123 456");
  await page.getByLabel("Observaciones (opcional)").fill("Conservar estas notas");
  await page.getByRole("button", { name: "Confirmar reserva", exact: true }).dblclick();
  await expect(page.getByRole("heading", { name: "Reserva confirmada", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reserva confirmada", exact: true })).toBeInViewport();
  await expect(page.getByText(confirmation.confirmation_code, { exact: true })).toBeVisible();
  await expect(page.getByText("Mesa 2 · Terraza", { exact: true })).toBeVisible();
  const posts = calls.filter(c => c.options.method === "POST"); expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0].options.body as string).notes).toBe("Conservar estas notas");
  expect(posts[0].options.headers).toHaveProperty("x-csrftoken", configuration.csrf_token);
  await expect(page.getByText(/demostración|código de simulación/i)).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("confirmacion.png"), fullPage: true });
});

test("las consultas antiguas de otro grupo no sustituyen las nuevas", async ({ page }) => {
  await mockAPI(page, async call => {
    if (call.path.includes("/slots/")) {
      const url = new URL(call.path, "http://r"); const count = Number(url.searchParams.get("guest_count"));
      if (count === 2) await new Promise(resolve => setTimeout(resolve, 600));
      return json({ ...slots, date: url.searchParams.get("date"), guest_count: count, slots: [{ time: count === 2 ? "13:00" : "13:30", status: "available" }] });
    }
    return defaultResponse(call);
  });
  await page.goto("/reservas"); await page.getByRole("button", { name: "2", exact: true }).click();
  await page.getByRole("button", { name: "Volver", exact: true }).click();
  await page.getByRole("button", { name: "3", exact: true }).click();
  await page.getByRole("button", { name: "Hoy", exact: true }).click();
  await expect(page.getByRole("button", { name: "13:30, disponible", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "13:00, disponible", exact: true })).toHaveCount(0);
});

test("una avería no inventa horarios y el resto de la web continúa utilizable", async ({ page }) => {
  await mockAPI(page, () => failure("INFRASTRUCTURE_UNAVAILABLE", 503));
  await page.goto("/reservas");
  await expect(page.getByRole("button", { name: "Reintentar reservas" })).toBeVisible();
  await expect(page.locator("footer")).toContainText("Horario no disponible");
  await expect(page.getByRole("button", { name: "2", exact: true })).toHaveCount(0);
  await navigateInternally(page, "/carta");
  await expect(page.locator("main")).toBeVisible();
});

test("los fallos de disponibilidad no se presentan como una fecha sin franjas", async ({ page }) => {
  await mockAPI(page, call => call.path.includes("/slots/") ? failure("INFRASTRUCTURE_UNAVAILABLE", 503) : defaultResponse(call));
  await page.goto("/reservas"); await page.getByRole("button", { name: "2", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reintentar disponibilidad" })).toBeVisible();
  await expect(page.getByText("No hay horas disponibles hoy ni mañana.")).toHaveCount(0);
});

test("una preferencia retirada conserva el contacto y exige revisar otra elección", async ({ page }) => {
  await mockAPI(page, call => call.path.includes("preference=specific") ? json({ ...tables, requested_assignment: null, assignment_reason: "REQUESTED_TABLE_UNAVAILABLE" }) : defaultResponse(call));
  await reachContact(page);
  await page.getByRole("button", { name: "Volver", exact: true }).click();
  await page.getByRole("button", { name: "Mesa 1, terraza, disponible", exact: true }).click();
  await expect(page.getByText("La mesa elegida ya no está disponible. Revisa las otras mesas.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "¿Dónde quieres sentarte?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "¿Dónde quieres sentarte?" })).toBeFocused();
  await page.getByRole("button", { name: "Cualquier mesa disponible" }).click();
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Cliente E2E");
  await expect(page.getByLabel("Observaciones (opcional)")).toHaveValue("Prueba automática en base temporal");
});

test("un resultado incierto sobrevive a navegación interna y repite cuerpo/clave", async ({ page }) => {
  let posts = 0;
  const calls = await mockAPI(page, async (call, route) => {
    if (call.options.method === "POST" && ++posts === 1) { await route.abort("failed"); return null; }
    return defaultResponse(call);
  });
  await reachContact(page); await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(page.getByRole("button", { name: "Repetir la misma solicitud" })).toBeVisible();
  await expect(page.getByLabel("Nombre", { exact: true })).toBeDisabled();
  await navigateInternally(page, "/carta"); await navigateInternally(page, "/reservas");
  await page.getByRole("button", { name: "Repetir la misma solicitud" }).click();
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toBeVisible();
  const attempts = calls.filter(c => c.options.method === "POST");
  expect(attempts).toHaveLength(2); expect(attempts[0].options.body).toBe(attempts[1].options.body);
  expect((attempts[0].options.headers as Record<string, string>)["idempotency-key"]).toBe((attempts[1].options.headers as Record<string, string>)["idempotency-key"]);
  expect(calls.filter(c => c.path.includes("configuration"))).toHaveLength(1);
});

test("una sesión perdida durante incertidumbre impide iniciar otra reserva", async ({ page }) => {
  let posts = 0;
  const calls = await mockAPI(page, async (call, route) => {
    if (call.options.method === "POST") {
      if (++posts === 1) { await route.abort("failed"); return null; }
      return failure("SESSION_REQUIRED", 403);
    }
    return defaultResponse(call);
  });
  await reachContact(page); await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await page.getByRole("button", { name: "Repetir la misma solicitud" }).click();
  await expect(page.getByText(/No podemos recuperar este intento con seguridad/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Repetir la misma solicitud" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hacer otra reserva" })).toHaveCount(0);
  expect(calls.filter(c => c.path.includes("configuration"))).toHaveLength(1);
});

test("mapea notes a observaciones y conserva los datos ante validación", async ({ page }) => {
  await mockAPI(page, call => call.options.method === "POST" ? failure("INVALID_INPUT", 400, { notes: [{ code: "invalid", message: "Revisa las observaciones." }] }) : defaultResponse(call));
  await reachContact(page); await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(page.getByText("Revisa las observaciones.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Observaciones (opcional)")).toHaveValue("Prueba automática en base temporal");
});

test("las respuestas ilegibles no muestran confirmación", async ({ page }) => {
  await mockAPI(page, call => call.options.method === "POST" ? json({ invalid: true }, 201) : defaultResponse(call));
  await reachContact(page); await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(page.getByRole("button", { name: "Repetir la misma solicitud" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toHaveCount(0);
});

test("una configuración modificada se recupera sin perder el contacto ni reenviar sola", async ({ page }) => {
  let version = 1;
  const calls = await mockAPI(page, call => {
    if (call.path.includes("configuration")) return json({ ...configuration, configuration_id: version, availability_revision: version + 1, duration_minutes: version === 1 ? 90 : 120, closing_time: version === 1 ? "22:00" : "23:00", csrf_token: (version === 1 ? "a" : "b").repeat(64) });
    if (call.options.method === "POST") {
      if (version === 1) { version = 2; return failure("CONFIGURATION_CHANGED"); }
      return json({ ...confirmation, configuration_id: 2, duration_minutes: 120, ends_at: "2030-06-15T14:00:00+00:00" }, 201);
    }
    const body = defaultResponse(call);
    return body.json().then(data => json({ ...data, configuration_id: version, availability_revision: version + 1 }));
  });
  await reachContact(page); await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(page.locator("footer")).toContainText("12:00-23:00");
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Cliente E2E");
  expect(calls.filter(c => c.options.method === "POST")).toHaveLength(1);
  await expect(page.getByRole("button", { name: "Confirmar reserva", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toBeVisible();
  const last = calls.filter(c => c.options.method === "POST")[1];
  expect(JSON.parse(last.options.body as string).expected_configuration_id).toBe(2);
  expect((last.options.headers as Record<string, string>)["x-csrftoken"]).toBe("b".repeat(64));
});

test("respeta Retry-After antes de volver a consultar disponibilidad", async ({ page }) => {
  let limited = true;
  const calls = await mockAPI(page, call => call.path.includes("/slots/") && limited ? failure("RATE_LIMITED", 429, {}, { "Retry-After": "1" }) : defaultResponse(call));
  await page.goto("/reservas"); await page.getByRole("button", { name: "2", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Reintentar en/ })).toBeDisabled();
  const count = calls.length;
  await expect.poll(() => calls.length).toBe(count);
  limited = false;
  const retry = page.getByRole("button", { name: "Reintentar disponibilidad", exact: true });
  await expect(retry).toBeEnabled({ timeout: 4000 }); await retry.click();
  await expect(page.getByRole("button", { name: "Hoy", exact: true })).toBeEnabled();
});

test("el día y las horas dependen del servidor aunque el reloj del dispositivo sea incorrecto", async ({ page }) => {
  await page.addInitScript(() => {
    const NativeDate = Date;
    class DeviceDate extends NativeDate {
      constructor(value?: string | number) { super(value === undefined ? "2050-01-01T10:00:00Z" : value); }
      static now() { return NativeDate.parse("2050-01-01T10:00:00Z"); }
    }
    globalThis.Date = DeviceDate as DateConstructor;
  });
  const calls = await mockAPI(page);
  await reachContact(page); await page.getByRole("button", { name: "Confirmar reserva", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reserva confirmada" })).toBeVisible();
  const post = calls.find(c => c.options.method === "POST")!;
  expect(JSON.parse(post.options.body as string).date).toBe("2030-06-15");
});

test("una selección nueva durante Retry-After empieza al vencer la espera", async ({ page }) => {
  const calls = await mockAPI(page, call => call.path.includes("/slots/") && call.path.includes("guest_count=2") ? failure("RATE_LIMITED", 429, {}, { "Retry-After": "2" }) : defaultResponse(call));
  await page.goto("/reservas"); await page.getByRole("button", { name: "2", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Reintentar en/ })).toBeDisabled();
  await page.getByRole("button", { name: "Volver", exact: true }).click();
  await page.getByRole("button", { name: "3", exact: true }).click();
  expect(calls.filter(c => c.path.includes("guest_count=3"))).toHaveLength(0);
  await expect(page.getByRole("button", { name: "Hoy", exact: true })).toBeEnabled({ timeout: 5000 });
  expect(calls.filter(c => c.path.includes("guest_count=3"))).toHaveLength(2);
});
