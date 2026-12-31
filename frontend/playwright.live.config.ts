/** El LiveServerTestCase Django proporciona origen y base temporal; nunca apunta por defecto a producción. */
import { defineConfig, devices } from "@playwright/test";
if (!process.env.ALFONSO_E2E_BASE_URL || !process.env.ALFONSO_E2E_RESULT_FILE) throw new Error("Ejecuta esta suite con manage.py test e2e.browser_scenarios.");
const staff = process.env.ALFONSO_E2E_STAFF_ONLY === "1";
const accounts = process.env.ALFONSO_E2E_ACCOUNTS_ONLY === "1";
const configuration = process.env.ALFONSO_E2E_CONFIGURATION_ONLY === "1";
const occupancy = process.env.ALFONSO_E2E_OCCUPANCY_ONLY === "1";
export default defineConfig({
  testDir: "./e2e", testMatch: occupancy ? "occupancy.live.spec.ts" : configuration ? "manager-configuration.live.spec.ts" : accounts ? "accounts.live.spec.ts" : staff ? "staff.live.spec.ts" : "reservations.live.spec.ts", fullyParallel: false, workers: 1, timeout: 40_000,
  use: { baseURL: process.env.ALFONSO_E2E_BASE_URL, trace: "retain-on-failure", reducedMotion: "reduce", locale: "es-ES" },
  projects: [{ name: staff || configuration || occupancy ? "tablet" : "desktop", use: { viewport: staff || configuration || occupancy ? { width: 1024, height: 1366 } : { width: 1440, height: 1000 }, ...(staff || configuration || occupancy ? { isMobile: true, hasTouch: true } : {}) } }, { name: "mobile", use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" } }],
});
