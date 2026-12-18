import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  // Next.js owns the app's JSX transform (`jsx: preserve` in tsconfig.json), so the
  // test runner asks the Vite 8 oxc transform for the automatic React runtime instead
  // of inheriting the app tsconfig.
  oxc: {
    jsx: {
      runtime: "automatic",
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    reporters: ["default"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx"],
          pool: "threads",
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          pool: "threads",
          maxWorkers: 1,
          testTimeout: 45_000,
          hookTimeout: 45_000,
        },
      },
      {
        extends: true,
        test: {
          name: "pdf",
          environment: "node",
          include: ["tests/pdf/**/*.test.ts"],
          pool: "threads",
          maxWorkers: 1,
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
      {
        extends: true,
        test: {
          name: "perf",
          environment: "node",
          include: ["tests/perf/**/*.test.ts"],
          pool: "threads",
          maxWorkers: 1,
          testTimeout: 600_000,
          hookTimeout: 600_000,
        },
      },
      {
        extends: true,
        test: {
          name: "live",
          environment: "node",
          include: ["tests/live/**/*.test.ts"],
          pool: "threads",
          maxWorkers: 1,
          testTimeout: 180_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
