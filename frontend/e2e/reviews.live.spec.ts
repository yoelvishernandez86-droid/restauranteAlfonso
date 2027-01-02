/** QR real, sesión anónima, pérdida posterior al commit, gestión y revocación. */
import { appendFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import type { ReviewReceipt } from "../src/services/reviews-api.ts";

test("el QR real recibe un único comentario privado y el encargado lo gestiona y revoca", async ({ page, browser }, testInfo) => {
  await page.goto("/encargado");
  await page.getByLabel("Correo del encargado", { exact: true }).fill(process.env.ALFONSO_E2E_MANAGER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.ALFONSO_E2E_MANAGER_PASSWORD!);
  const loginResponse = page.waitForResponse(r => r.url().endsWith("/api/v1/manager/login/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  expect((await loginResponse).status()).toBe(201);
  await page.getByRole("button", { name: "Consultar comentarios y QR" }).click();
  await expect(page.getByRole("region", { name: "QR de comentarios" })).toBeVisible();
  const generatedResponse = page.waitForResponse(r => r.url().endsWith("/api/v1/manager/reviews/qr/") && r.request().method() === "POST");
  if (await page.getByRole("button", { name: "Generar QR", exact: true }).count()) await page.getByRole("button", { name: "Generar QR", exact: true }).click();
  else {
    await page.getByRole("button", { name: "Renovar QR", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirmar renovación" }).click();
  }
  const generated = await generatedResponse; expect(generated.status(), await generated.text()).toBe(201);
  const generatedQR = (await generated.json()).qr;
  const link = page.getByLabel("Enlace del formulario");
  await expect(link).toHaveValue(generatedQR.url); const originalURL = await link.inputValue();
  expect(new URL(originalURL).origin).toBe(process.env.ALFONSO_E2E_BASE_URL);
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Descargar QR", exact: true }).click();
  const download = await downloading; expect(download.suggestedFilename()).toBe("alfonso-comentarios-qr.svg");
  const svgPath = testInfo.outputPath("qr-real.svg"); await download.saveAs(svgPath);

  const guestContext = await browser.newContext({ baseURL: process.env.ALFONSO_E2E_BASE_URL, locale: "es-ES", reducedMotion: "reduce", viewport: page.viewportSize()! });
  const guest = await guestContext.newPage();
  expect((await guest.request.get("/api/v1/manager/reviews/")).status()).toBe(403);
  await guest.goto(originalURL);
  await expect(guest.getByRole("textbox")).toHaveCount(2);
  await expect(guest.getByRole("navigation")).toHaveCount(0);
  const name = "Cliente QR " + testInfo.project.name;
  await guest.getByLabel("Nombre", { exact: true }).fill(name);
  await guest.getByLabel("Comentario", { exact: true }).fill("Comentario privado real desde " + testInfo.project.name);
  await expect(guest.getByRole("button", { name: "Enviar comentario", exact: true })).toBeEnabled();
  const attempts: string[] = []; let receipt!: ReviewReceipt;
  await guest.route("**/api/v1/reviews/", async route => {
    attempts.push(route.request().postData()!);
    if (attempts.length === 1) {
      const response = await route.fetch(); expect(response.status(), await response.text()).toBe(201);
      receipt = await response.json(); await route.abort("failed");
    } else await route.continue();
  });
  await guest.getByRole("button", { name: "Enviar comentario", exact: true }).click();
  await expect(guest.getByRole("button", { name: "Comprobar el mismo envío" })).toBeVisible();
  await expect(guest.getByLabel("Comentario", { exact: true })).toBeDisabled();
  await guest.getByRole("button", { name: "Comprobar el mismo envío" }).click();
  await expect(guest.getByRole("heading", { name: "Gracias por tu comentario" })).toBeVisible();
  expect(attempts).toHaveLength(2); expect(attempts[0]).toBe(attempts[1]);
  expect((await guest.request.get("/api/v1/reviews/")).status()).toBe(405);
  expect((await guest.request.get(`/api/v1/reviews/${receipt.id}/`)).status()).toBe(404);
  await guest.screenshot({ path: testInfo.outputPath("comentario-recibido.png"), fullPage: true });

  await page.getByRole("button", { name: "Consultar comentarios y QR" }).click();
  const card = page.getByRole("article").filter({ hasText: name });
  await expect(card).toContainText("Comentario privado real");
  await card.getByRole("button", { name: "Marcar como leído" }).click();
  await expect(card).toHaveCount(0);
  await page.getByLabel("Mostrar comentarios").selectOption("read");
  await card.getByRole("button", { name: "Archivar comentario" }).click();
  await page.getByLabel("Mostrar comentarios").selectOption("archived");
  await expect(card).toBeVisible();

  const pendingContext = await browser.newContext({ baseURL: process.env.ALFONSO_E2E_BASE_URL, locale: "es-ES", reducedMotion: "reduce" });
  const pending = await pendingContext.newPage(); await pending.goto(originalURL);
  await pending.getByLabel("Nombre", { exact: true }).fill("Envío con QR antiguo");
  await pending.getByLabel("Comentario", { exact: true }).fill("Este formulario ya abierto debe quedar revocado.");
  await expect(pending.getByRole("button", { name: "Enviar comentario", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Renovar QR", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar renovación" }).click();
  await expect(link).not.toHaveValue(originalURL); const renewedURL = await link.inputValue();
  const staleResponse = pending.waitForResponse(r => r.url().endsWith("/api/v1/reviews/") && r.request().method() === "POST");
  await pending.getByRole("button", { name: "Enviar comentario", exact: true }).click();
  const stale = await staleResponse; expect(stale.status()).toBe(404);
  expect((await stale.json()).error.code).toBe("REVIEW_ACCESS_INVALID");
  await expect(pending.getByRole("alert")).toContainText("QR ya no está disponible");
  await pending.goto(originalURL);
  await expect(pending.getByRole("alert")).toContainText("QR ya no está disponible");
  await expect(pending.getByLabel("Comentario", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Revocar QR", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar revocación" }).click();
  await expect(link).toHaveCount(0);
  await pending.goto(renewedURL);
  await expect(pending.getByRole("alert")).toContainText("QR ya no está disponible");
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("comentarios-encargado.png"), fullPage: true });
  appendFileSync(process.env.ALFONSO_E2E_RESULT_FILE!, JSON.stringify({ id: receipt.id, name, attempts: attempts.length, svg_path: svgPath }) + "\n");
  await pendingContext.close();
  await guestContext.close();
});
