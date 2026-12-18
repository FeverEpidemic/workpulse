import { existsSync } from "node:fs";

import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";

export const DEFAULT_E2E_PORT = Number(process.env["WORKPULSE_E2E_PORT"] ?? "3100");
const BASE_URL = `http://127.0.0.1:${DEFAULT_E2E_PORT}`;

const WORKER_ONLY_ENV_PREFIXES = [
  "WORKPULSE_AI_",
  "WORKPULSE_OPENAI_",
  "WORKPULSE_DOCX_",
  "WORKPULSE_GOTENBERG_",
  "WORKPULSE_PDF_",
] as const;

export function buildCleanWebEnv(
  baseURL: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (WORKER_ONLY_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    clean[key] = value;
  }
  return {
    ...clean,
    WORKPULSE_SITE_URL: baseURL,
    ...extra,
  };
}

export function buildWebServer(
  port: number,
  baseURL: string,
  extraEnv?: Record<string, string>,
): NonNullable<PlaywrightTestConfig["webServer"]> {
  const skipBuild = process.env["WORKPULSE_E2E_SKIP_BUILD"] === "1" && existsSync(".next/BUILD_ID");
  const nextBin = "node node_modules/next/dist/bin/next";
  return {
    command: skipBuild ? `${nextBin} start --port ${port}` : `${nextBin} build && ${nextBin} start --port ${port}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env["CI"] && process.env["WORKPULSE_E2E_REUSE"] === "1",
    timeout: 300_000,
    env: buildCleanWebEnv(baseURL, extraEnv),
  };
}

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env["CI"]),
  reporter: [["list"]],
  timeout: 900_000,
  use: {
    baseURL: BASE_URL,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: "on-first-retry",
    ...devices["Desktop Chrome"],
  },
  projects: [
    {
      name: "smoke",
      testMatch: "smoke.spec.ts",
      fullyParallel: true,
    },
    {
      name: "core",
      testMatch: [
        "auth-profile.spec.ts",
        "app-frame.spec.ts",
        "activity-ui.spec.ts",
        "projects-ui.spec.ts",
        "achievements-ui.spec.ts",
        "dashboard-timeline.spec.ts",
        "evidence-api.spec.ts",
        "evidence-ui.spec.ts",
      ],
    },
    {
      name: "assisted",
      testMatch: [
        "ai-consent.spec.ts",
        "ai-review.spec.ts",
        "import-onboarding.spec.ts",
        "import-review.spec.ts",
      ],
    },
    {
      name: "cv",
      testMatch: [
        "cv-builder.spec.ts",
        "cv-freshness.spec.ts",
        "cv-export.spec.ts",
      ],
    },
    {
      name: "account",
      testMatch: [
        "account-deletion.spec.ts",
        "m2-manual-journey.spec.ts",
        "m3-assisted-journey.spec.ts",
        "m4-cv-journey.spec.ts",
        "m5-pilot-journey.spec.ts",
      ],
    },
    {
      name: "release",
      testMatch: [
        "release-a11y.spec.ts",
        "release-keyboard.spec.ts",
        "mobile-tab-bar.spec.ts",
        "motion-loading.spec.ts",
        "landing-motion.spec.ts",
        "landing.spec.ts",
      ],
    },
  ],
  webServer: buildWebServer(DEFAULT_E2E_PORT, BASE_URL),
});
