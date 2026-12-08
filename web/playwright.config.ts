import { defineConfig, devices } from "@playwright/test";

/** Tests de bout en bout du site : chaque outil local est exécuté pour de vrai dans Chromium. */
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 120_000,
  fullyParallel: true,
  workers: 3,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:4321", acceptDownloads: true, trace: "off" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: { command: "npx astro preview --port 4321 --host 127.0.0.1", url: "http://127.0.0.1:4321/", reuseExistingServer: true, timeout: 60_000 },
});
