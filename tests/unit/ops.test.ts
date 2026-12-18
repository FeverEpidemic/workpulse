import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { GET, WEB_SERVICE, WEB_SERVICE_VERSION, buildHealthPayload } from "@/app/api/health/route";
import { buildWorkerBootstrap, serializeWorkerBootstrap } from "../../workers/bootstrap.ts";
import {
  DEFAULT_THRESHOLDS,
  METRIC_NAMES,
  evaluateHealth,
  resolveThresholds,
  runOpsCheck,
  type HealthReading,
} from "../../workers/ops-check.ts";
import { compareAriaSnapshot } from "../e2e/helpers/aria-snapshot";
import { percentileNearestRank, summarize } from "../perf/stats";

const manifest = JSON.parse(readFileSync("package.json", "utf8")) as {
  version: string;
  devDependencies: Record<string, string>;
};

describe("compareAriaSnapshot", () => {
  const LOCKED = ["- main:", '  - heading "Dashboard" [level=1]', '  - button "Quick log"'].join("\n");

  it("treats CRLF/trailing whitespace as equal and reports mismatching lines cleanly", () => {
    expect(compareAriaSnapshot(`${LOCKED.replaceAll("\n", "\r\n")}\r\n`, LOCKED)).toBeNull();
    expect(compareAriaSnapshot(`${LOCKED}\n\n`, `${LOCKED}  \n`)).toBeNull();

    const actual = LOCKED.replace("Quick log", "Quick note");
    expect(compareAriaSnapshot(LOCKED.replaceAll("\n", "\r\n"), actual)).toEqual({
      line: 3,
      expected: '  - button "Quick log"',
      actual: '  - button "Quick note"',
    });

    const longer = `${LOCKED}\n  - link "CV"`;
    expect(compareAriaSnapshot(LOCKED, longer)).toEqual({ line: 4, expected: "<end of file>", actual: '  - link "CV"' });
    expect(compareAriaSnapshot(longer, LOCKED)).toEqual({ line: 4, expected: '  - link "CV"', actual: "<end of file>" });
  });
});

describe("GET /api/health", () => {
  it("answers 200 with fixed non-cached contract body aligned to package.json version", async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ status: "ok", service: "workpulse-web", version: "0.1.0" });
    expect(await GET().text()).toBe('{"status":"ok","service":"workpulse-web","version":"0.1.0"}');
    expect(Object.keys(buildHealthPayload()).sort()).toEqual(["service", "status", "version"]);
    expect(buildHealthPayload().service).toBe(WEB_SERVICE);
    expect(WEB_SERVICE_VERSION).toBe(manifest.version);
  });
});

describe("Playwright package alignment", () => {
  it("pins playwright to the exact @playwright/test version", () => {
    const runner = manifest.devDependencies["@playwright/test"];
    expect(runner).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.devDependencies["playwright"]).toBe(runner);
  });
});

describe("worker bootstrap", () => {
  const JOBS = ["evidence-scan", "evidence-cleanup", "ai-detect", "import-scan-parse", "import-cleanup", "ai-import", "cv-export", "export-cleanup", "account-deletion"];

  it("announces registered handlers without claiming dependency health", () => {
    expect(buildWorkerBootstrap()).toEqual({
      status: "ready",
      service: "workpulse-worker",
      registeredJobs: JOBS,
    });
    expect(serializeWorkerBootstrap()).toBe(
      `{"status":"ready","service":"workpulse-worker","registeredJobs":${JSON.stringify(JOBS)}}`,
    );
  });
});

describe("T24 nearest-rank percentile & stats summarize", () => {
  const ramp = (n: number) => Array.from({ length: n }, (_, index) => index + 1);

  it("computes exact nearest-rank percentiles without mutating input", () => {
    expect(percentileNearestRank([42], 95)).toBe(42);
    expect(percentileNearestRank([42], 50)).toBe(42);
    expect(percentileNearestRank(ramp(20), 95)).toBe(19);
    expect(percentileNearestRank(ramp(50), 95)).toBe(48);
    expect(percentileNearestRank(ramp(51), 95)).toBe(49);
    expect(percentileNearestRank(ramp(100), 95)).toBe(95);
    expect(percentileNearestRank(ramp(20), 50)).toBe(10);

    const values = [9, 1, 7, 3, 5, 2, 8, 4, 6, 10];
    const copy = [...values];
    expect(percentileNearestRank(values, 90)).toBe(9);
    expect(percentileNearestRank(values, 100)).toBe(10);
    expect(percentileNearestRank(values, 0)).toBe(1);
    expect(values).toEqual(copy);

    for (const badArgs of [
      [[], 95],
      [[1, 2], -1],
      [[1, 2], 100.5],
      [[1, 2], Number.NaN],
      [[1, Number.NaN], 50],
      [[1, Number.POSITIVE_INFINITY], 50],
    ] as const) {
      expect(() => percentileNearestRank([...badArgs[0]], badArgs[1])).toThrow();
    }
  });

  it("reports n, p50, p95, max and rejects empty sets", () => {
    expect(summarize([5, 1, 3])).toEqual({ n: 3, p50: 3, p95: 5, max: 5 });
    expect(summarize(ramp(50))).toEqual({ n: 50, p50: 25, p95: 48, max: 50 });
    expect(() => summarize([])).toThrow();
  });
});

describe("ops:check thresholds and run", () => {
  const URL = "http://127.0.0.1:54321";
  const KEY = "sb-test-secret-value-that-must-not-be-printed";
  const baseEnv = { SUPABASE_URL: URL, SUPABASE_SECRET_KEY: KEY };
  const zeroReadings = (): HealthReading[] => METRIC_NAMES.map((metric) => ({ metric, value: 0 }));
  const reading = (metric: string, value: number): HealthReading[] =>
    zeroReadings().map((entry) => (entry.metric === metric ? { metric, value } : entry));
  const respond = (body: unknown, status = 200): typeof fetch =>
    (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as typeof fetch;

  it("freezes the eight metrics, overrides via env, and rejects invalid integers", () => {
    expect([...METRIC_NAMES]).toEqual([
      "account_deletion_overdue", "storage_cleanup_failed", "storage_cleanup_overdue", "import_purge_overdue",
      "export_purge_overdue", "evidence_stuck", "jobs_failed_24h", "jobs_expired_lease",
    ]);
    expect(DEFAULT_THRESHOLDS).toEqual({
      account_deletion_overdue: 0, storage_cleanup_failed: 0, storage_cleanup_overdue: 0, import_purge_overdue: 0,
      export_purge_overdue: 0, evidence_stuck: 0, jobs_failed_24h: 20, jobs_expired_lease: 0,
    });
    expect(resolveThresholds({
      WORKPULSE_ALERT_DELETION_OVERDUE: "2", WORKPULSE_ALERT_CLEANUP_FAILED: "3", WORKPULSE_ALERT_CLEANUP_OVERDUE: "4",
      WORKPULSE_ALERT_IMPORT_PURGE_OVERDUE: "5", WORKPULSE_ALERT_EXPORT_PURGE_OVERDUE: "6", WORKPULSE_ALERT_EVIDENCE_STUCK: "7",
      WORKPULSE_ALERT_JOBS_FAILED_24H: "8", WORKPULSE_ALERT_JOBS_EXPIRED_LEASE: "9",
    })).toEqual({
      account_deletion_overdue: 2, storage_cleanup_failed: 3, storage_cleanup_overdue: 4, import_purge_overdue: 5,
      export_purge_overdue: 6, evidence_stuck: 7, jobs_failed_24h: 8, jobs_expired_lease: 9,
    });
    expect(resolveThresholds({})).toEqual(DEFAULT_THRESHOLDS);
    expect(resolveThresholds({ WORKPULSE_ALERT_EVIDENCE_STUCK: "" })).toEqual(DEFAULT_THRESHOLDS);
    for (const bad of ["-1", "1.5", "abc", "1e3", " 3 ", "99999999999"]) {
      expect(() => resolveThresholds({ WORKPULSE_ALERT_JOBS_FAILED_24H: bad }), bad).toThrowError("OPS_CONFIG_INVALID");
    }
  });

  it("alerts only strictly above the threshold per metric", () => {
    const at = evaluateHealth(reading("jobs_failed_24h", 20), DEFAULT_THRESHOLDS);
    expect(at.status).toBe("ok");
    expect(at.metrics.find((entry) => entry.metric === "jobs_failed_24h")).toEqual({ metric: "jobs_failed_24h", value: 20, threshold: 20, alert: false });
    const above = evaluateHealth(reading("jobs_failed_24h", 21), DEFAULT_THRESHOLDS);
    expect(above.status).toBe("alert");
    expect(above.metrics.filter((entry) => entry.alert).map((entry) => entry.metric)).toEqual(["jobs_failed_24h"]);
    expect(evaluateHealth(reading("account_deletion_overdue", 1), DEFAULT_THRESHOLDS).status).toBe("alert");
    expect(evaluateHealth(reading("account_deletion_overdue", 1), { ...DEFAULT_THRESHOLDS, account_deletion_overdue: 1 }).status).toBe("ok");
  });

  it("exits 0 on ok, 2 on alert, 1 on backend or config failure, without leaking secrets, using service-role POST", async () => {
    const ok = await runOpsCheck(baseEnv, respond(zeroReadings()));
    expect(ok.exitCode).toBe(0);
    expect(ok.output.endsWith("\n")).toBe(true);
    expect(ok.output.trim().split("\n")).toHaveLength(1);
    const parsed = JSON.parse(ok.output) as { status: string; metrics: unknown[] };
    expect(parsed.status).toBe("ok");
    expect(parsed.metrics).toHaveLength(8);

    const alert = await runOpsCheck(baseEnv, respond(reading("storage_cleanup_failed", 3)));
    expect(alert.exitCode).toBe(2);
    expect(JSON.parse(alert.output)).toMatchObject({ status: "alert" });

    for (const [label, fetcher] of [
      ["http error", respond({ message: "boom" }, 500)],
      ["unauthorized", respond({ message: "denied" }, 401)],
      ["network error", (async () => { throw new Error("connect ECONNREFUSED 127.0.0.1:54321"); }) as typeof fetch],
      ["not an array", respond({ metric: "x", value: 0 })],
      ["missing metric", respond(zeroReadings().slice(1))],
      ["unknown metric", respond([...zeroReadings(), { metric: "surprise", value: 0 }])],
      ["negative value", respond(reading("evidence_stuck", -1))],
      ["fractional value", respond(reading("evidence_stuck", 1.5))],
      ["string value", respond(zeroReadings().map((entry) => ({ ...entry, value: "0" })))],
    ] as const) {
      const result = await runOpsCheck(baseEnv, fetcher);
      expect(result.exitCode, label).toBe(1);
      expect(JSON.parse(result.output), label).toMatchObject({ status: "unavailable", code: "OPS_BACKEND_UNAVAILABLE", metrics: [] });
    }

    const never = (async () => { throw new Error("must not be called"); }) as typeof fetch;
    for (const env of [
      {},
      { SUPABASE_URL: URL },
      { SUPABASE_SECRET_KEY: KEY },
      { SUPABASE_URL: "not a url", SUPABASE_SECRET_KEY: KEY },
      { SUPABASE_URL: "http://example.com", SUPABASE_SECRET_KEY: KEY },
      { SUPABASE_URL: `${URL}/path`, SUPABASE_SECRET_KEY: KEY },
      { ...baseEnv, WORKPULSE_ALERT_EVIDENCE_STUCK: "-5" },
    ] as Record<string, string>[]) {
      const result = await runOpsCheck(env, never);
      expect(result.exitCode, JSON.stringify(Object.keys(env))).toBe(1);
      expect(JSON.parse(result.output)).toMatchObject({ status: "unavailable", code: "OPS_CONFIG_INVALID", metrics: [] });
    }

    for (const output of [
      ok.output,
      (await runOpsCheck(baseEnv, respond(reading("evidence_stuck", 4)))).output,
      (await runOpsCheck(baseEnv, (async () => { throw new Error(`connect failed ${URL} ${KEY}`); }) as typeof fetch)).output,
      (await runOpsCheck(baseEnv, respond({ message: `${KEY} ${URL}` }, 500))).output,
      (await runOpsCheck({ ...baseEnv, WORKPULSE_ALERT_JOBS_FAILED_24H: KEY })).output,
    ]) {
      expect(output).not.toContain(KEY);
      expect(output).not.toContain("127.0.0.1");
      expect(output).not.toContain("ECONNREFUSED");
      expect(output).not.toMatch(/\bat \w+/);
    }

    const seen: { url: string; method: string; body: string; headers: Record<string, string> }[] = [];
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: String(input), method: String(init?.method), body: String(init?.body ?? ""),
        headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      });
      return new Response(JSON.stringify(zeroReadings()), { status: 200 });
    }) as typeof fetch;
    await runOpsCheck(baseEnv, fetcher);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe(`${URL}/rest/v1/rpc/get_operational_health`);
    expect(seen[0]!.method).toBe("POST");
    expect(seen[0]!.body).toBe("{}");
    expect(seen[0]!.headers["apikey"]).toBe(KEY);
  });
});
