/** El LiveServerTestCase Django proporciona origen y base temporal; nunca apunta por defecto a producción. */
import { defineConfig, devices } from "@playwright/test";
if (!process.env.ALFONSO_E2E_BASE_URL || !process.env.ALFONSO_E2E_RESULT_FILE) throw new Error("Ejecuta esta suite con manage.py test e2e.browser_scenarios.");
export default defineConfig({
  testDir: "./e2e", testMatch: "reservations.live.spec.ts", fullyParallel: false, workers: 1, timeout: 40_000,
  use: { baseURL: process.env.ALFONSO_E2E_BASE_URL, trace: "retain-on-failure", reducedMotion: "reduce", locale: "es-ES" },
  projects: [{ name: "desktop", use: { viewport: { width: 1440, height: 1000 } } }, { name: "mobile", use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" } }],
});
