/** Pruebas React reales con API controlada; dos tamaños y StrictMode de la aplicación. */
import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e", testMatch: ["reservations.browser.spec.ts", "staff.browser.spec.ts", "accounts.browser.spec.ts", "manager-configuration.browser.spec.ts", "occupancy.browser.spec.ts", "reviews.browser.spec.ts"], fullyParallel: false, workers: 1,
  timeout: 30_000, use: { baseURL: "http://127.0.0.1:5174", trace: "retain-on-failure", reducedMotion: "reduce", locale: "es-ES" },
  projects: [{ name: "desktop", use: { viewport: { width: 1440, height: 1000 } } }, { name: "mobile", use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" } }, { name: "tablet", testMatch: ["staff.browser.spec.ts", "manager-configuration.browser.spec.ts", "occupancy.browser.spec.ts", "reviews.browser.spec.ts"], use: { viewport: { width: 1024, height: 1366 }, isMobile: true, hasTouch: true } }],
  webServer: { command: "npm run dev -- --host 127.0.0.1 --port 5174 --strictPort", url: "http://127.0.0.1:5174", reuseExistingServer: false },
});
