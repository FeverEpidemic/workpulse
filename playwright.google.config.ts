import { defineConfig, devices } from "@playwright/test";

import { buildWebServer, DEFAULT_E2E_PORT } from "./playwright.config";

const PORT = Number(process.env["WORKPULSE_E2E_GOOGLE_PORT"] ?? String(DEFAULT_E2E_PORT + 1));
const BASE_URL = `http://127.0.0.1:${PORT}`;

// T29: runs on its own port with Google sign-in enabled without polluting the default E2E server.
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "auth-google.spec.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env["CI"]),
  reporter: [["list"]],
  timeout: 240_000,
  use: {
    baseURL: BASE_URL,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: "on-first-retry",
    ...devices["Desktop Chrome"],
  },
  webServer: buildWebServer(PORT, BASE_URL, { WORKPULSE_AUTH_GOOGLE_ENABLED: "true" }),
});
