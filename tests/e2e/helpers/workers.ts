import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

import { resolveAIProvider, type AIProviderOptions } from "../../../src/server/ai/resolve-provider";
import { resolveDocxRenderer } from "../../../src/server/documents/docx-renderer";
import { parseInThread } from "../../../src/server/documents/parse-in-thread";
import { resolvePdfRenderer } from "../../../src/server/export/pdf-renderer";
import { resolveMalwareScanner, type MalwareScanner } from "../../../src/server/storage/malware-scanner";
import { runAccountDeletionWorkerOnce } from "../../../workers/account-deletion-worker";
import { runAiWorkerOnce } from "../../../workers/ai-worker";
import { runEvidenceWorkerOnce } from "../../../workers/evidence-worker";
import { runExportWorkerOnce } from "../../../workers/export-worker";
import { runImportWorkerOnce } from "../../../workers/import-worker";
import { createSupabaseAccountDeletionWorkerGateway } from "../../../workers/supabase-account-deletion-gateway";
import { createSupabaseAiWorkerGateway } from "../../../workers/supabase-ai-gateway";
import { createSupabaseEvidenceWorkerGateway } from "../../../workers/supabase-evidence-gateway";
import { createSupabaseExportWorkerGateway } from "../../../workers/supabase-export-gateway";
import { createSupabaseImportWorkerGateway } from "../../../workers/supabase-import-gateway";

export type WorkerScenario =
  | "valid"
  | "with_skills"
  | "malformed"
  | "unavailable"
  | "no_potential"
  | "refusal";

export type ImportWorkerScenario =
  | "valid"
  | "unavailable"
  | "import_empty"
  | "import_partial"
  | "malformed";

export type ExportRenderer = "gotenberg" | "fake" | "unavailable";

const CONTAINER = process.env["WORKPULSE_TEST_DB_CONTAINER"] ?? "supabase_db_WorkPulse";
const CHILD_ONLY_PREFIXES = [
  "WORKPULSE_AI_",
  "WORKPULSE_OPENAI_",
  "WORKPULSE_DOCX_",
  "WORKPULSE_GOTENBERG_",
  "WORKPULSE_PDF_",
  "WORKPULSE_SCANNER_",
  "WORKPULSE_CLAMD_",
];

export const CLAMD_HOST = process.env["WORKPULSE_CLAMD_HOST"]?.trim() || "127.0.0.1";
export const CLAMD_PORT = Number(process.env["WORKPULSE_CLAMD_PORT"] ?? "13310");
export const DOCX_RENDERER_URL = process.env["WORKPULSE_GOTENBERG_URL"]?.trim() || "http://127.0.0.1:13400";
export const REAL_RENDERER_URL = process.env["WORKPULSE_PDF_GOTENBERG_URL"]?.trim() || "http://127.0.0.1:13401";

function supabaseWorkerConfig(): { url: string; secretKey: string } {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.env["SUPABASE_URL"]?.trim();
  const secretKey = process.env["SUPABASE_SECRET_KEY"]?.trim();
  if (!url || !secretKey) throw new Error("Local Supabase worker credentials are required.");
  return { url, secretKey };
}

/** Statements run as the database owner for facts no API role may read or write (receipts, Storage, internal tables). */
export function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", statement],
    { stdio: "pipe", encoding: "utf8" },
  ).trim();
}

export function receiptStatus(userId: string): string {
  return sql(`select coalesce((select status from internal.account_deletions where user_id = '${userId}'::uuid), 'none')`);
}

export function objectCount(userId: string): number {
  return Number(sql(`select count(*) from storage.objects where bucket_id = 'workpulse-private' and starts_with(name, '${userId}/')`));
}

export function assignAiPlan(userId: string, plan: "free" | "unlimited"): void {
  sql(
    `insert into internal.ai_plan_assignments (user_id, plan) values ('${userId}'::uuid, '${plan}') ` +
    `on conflict (user_id) do update set plan = excluded.plan, assigned_at = clock_timestamp()`,
  );
}

/** Fails loudly when the real Chromium PDF renderer is not reachable so tests never silently fall back to fake. */
export async function requireRealRenderer(): Promise<void> {
  const response = await fetch(`${REAL_RENDERER_URL.replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!response?.ok) {
    throw new Error(
      "The PDF renderer is not reachable: start workpulse-t21-pdf (docs/verification/T21-pdf-renderer-runbook.md); this suite never falls back to the fake renderer",
    );
  }
}

async function captureOutput<T>(run: () => Promise<T>): Promise<{ result: T; output: string }> {
  const chunks: string[] = [];
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  const origStderrWrite = process.stderr.write.bind(process.stderr);

  const intercept =
    (orig: typeof process.stdout.write): typeof process.stdout.write =>
    ((chunk: string | Uint8Array, encoding?: BufferEncoding | ((err?: Error | null) => void), cb?: (err?: Error | null) => void) => {
      const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      chunks.push(text);
      if (typeof encoding === "function") return orig(chunk, encoding);
      return orig(chunk, encoding, cb);
    }) as typeof process.stdout.write;

  process.stdout.write = intercept(origStdoutWrite);
  process.stderr.write = intercept(origStderrWrite);
  try {
    const result = await run();
    return { result, output: chunks.join("") };
  } finally {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
  }
}

function clamavScanner() {
  return resolveMalwareScanner({ mode: "clamav", nodeEnv: "test", clamdHost: CLAMD_HOST, clamdPort: CLAMD_PORT });
}

function fakeAiProvider(scenario: AIProviderOptions["fakeScenario"]) {
  return resolveAIProvider({ mode: "fake", nodeEnv: "test", fakeScenario: scenario });
}

/** Drain evidence scan and cleanup jobs in-process using local ClamAV. */
export async function drainEvidenceWorker(): Promise<{ scanJobsClaimed: number; cleanupJobsClaimed: number }> {
  const gateway = createSupabaseEvidenceWorkerGateway(supabaseWorkerConfig());
  const scanner = clamavScanner();
  let scanJobsClaimed = 0;
  let cleanupJobsClaimed = 0;
  for (let pass = 0; pass < 100; pass += 1) {
    const summary = await runEvidenceWorkerOnce({ ...gateway, scanner });
    scanJobsClaimed += summary.scanJobsClaimed;
    cleanupJobsClaimed += summary.cleanupJobsClaimed;
    if (!summary.scanJobsClaimed && !summary.cleanupJobsClaimed) break;
  }
  return { scanJobsClaimed, cleanupJobsClaimed };
}

/** Drain the AI queue in-process with the explicit fake provider; returns how many jobs were claimed in total. */
export async function drainAiWorker(scenario: WorkerScenario = "valid"): Promise<number> {
  const database = createSupabaseAiWorkerGateway(supabaseWorkerConfig());
  const provider = fakeAiProvider(scenario);
  let total = 0;
  for (let round = 0; round < 5; round += 1) {
    const summary = await runAiWorkerOnce({ database, provider });
    if (summary.aiJobsClaimed === 0) return total;
    total += summary.aiJobsClaimed;
  }
  return total;
}

/** Drain scan/parse and AI import jobs in-process using local ClamAV and fake AI/DOCX. */
export async function drainImportWorker(scenario: ImportWorkerScenario = "valid"): Promise<{ claimed: number; output: string }> {
  const cfg = supabaseWorkerConfig();
  const importGateway = createSupabaseImportWorkerGateway(cfg);
  const aiDatabase = createSupabaseAiWorkerGateway(cfg);
  const scanner = clamavScanner();
  const provider = fakeAiProvider(scenario);
  const renderer = resolveDocxRenderer({
    mode: "fake",
    nodeEnv: "test",
    countPdfPages: async (pdf) => {
      const counted = await parseInThread("pdf-pages", pdf);
      return counted.status === "ok" && counted.pageCount !== null
        ? { status: "ok", pageCount: counted.pageCount }
        : { status: "error", code: "PAGE_COUNT_UNAVAILABLE" };
    },
  });

  let claimed = 0;
  let output = "";
  for (let round = 0; round < 10; round += 1) {
    const { result, output: logs } = await captureOutput(async () => {
      const imports = await runImportWorkerOnce({ ...importGateway, scanner, renderer, parse: parseInThread });
      const ai = await runAiWorkerOnce({ database: aiDatabase, provider });
      return { imports, ai };
    });
    output += logs + JSON.stringify({ ...result.imports, ...result.ai }) + "\n";
    const roundClaimed = result.imports.importJobsClaimed + result.ai.aiJobsClaimed;
    if (roundClaimed === 0) break;
    claimed += roundClaimed;
  }
  return { claimed, output };
}

/** Drain the CV export queue in-process with the selected renderer. */
export async function drainExportWorker(
  rendererMode: ExportRenderer,
): Promise<{ claimed: number; succeeded: number; failed: Record<string, number>; output: string }> {
  const gateway = createSupabaseExportWorkerGateway(supabaseWorkerConfig());
  const renderer = resolvePdfRenderer({
    mode: rendererMode,
    nodeEnv: "test",
    baseUrl: rendererMode === "gotenberg" ? REAL_RENDERER_URL : undefined,
  });

  let claimed = 0;
  let succeeded = 0;
  let output = "";
  const failed: Record<string, number> = {};
  for (let round = 0; round < 8; round += 1) {
    const { result: summary, output: logs } = await captureOutput(() =>
      runExportWorkerOnce({ ...gateway, renderer, parse: parseInThread }),
    );
    output += logs + JSON.stringify(summary) + "\n";
    if (summary.exportJobsClaimed === 0) break;
    claimed += summary.exportJobsClaimed;
    succeeded += summary.exportSucceeded;
    for (const [code, total] of Object.entries(summary.exportFailed)) {
      if (total !== undefined) failed[code] = (failed[code] ?? 0) + total;
    }
  }
  return { claimed, succeeded, failed, output };
}

/** Drain account-deletion and storage cleanup passes in-process until the receipt is completed or rounds are exhausted. */
export async function drainUntilCompleted(userId: string, rounds = 12): Promise<{ output: string; rounds: number }> {
  const cfg = supabaseWorkerConfig();
  const deletionGateway = createSupabaseAccountDeletionWorkerGateway(cfg);
  const evidenceGateway = createSupabaseEvidenceWorkerGateway(cfg);
  const importGateway = createSupabaseImportWorkerGateway(cfg);
  const exportGateway = createSupabaseExportWorkerGateway(cfg);
  const cleanScanner = { scan: async () => ({ status: "clean" as const }) } as MalwareScanner;
  const fakeDocx = resolveDocxRenderer({
    mode: "fake",
    nodeEnv: "test",
    countPdfPages: async () => ({ status: "error", code: "PAGE_COUNT_UNAVAILABLE" }),
  });
  const fakePdf = resolvePdfRenderer({ mode: "fake", nodeEnv: "test" });

  let output = "";
  for (let round = 1; round <= rounds; round += 1) {
    const { result: summary, output: logs } = await captureOutput(async () => {
      const deletion = await runAccountDeletionWorkerOnce(deletionGateway);
      await runEvidenceWorkerOnce({ ...evidenceGateway, scanner: cleanScanner });
      await runImportWorkerOnce({ ...importGateway, scanner: cleanScanner, renderer: fakeDocx, parse: parseInThread });
      await runExportWorkerOnce({ ...exportGateway, renderer: fakePdf, parse: parseInThread });
      return deletion;
    });
    output += logs + JSON.stringify(summary) + "\n";
    if (receiptStatus(userId) === "completed") return { output, rounds: round };
  }
  return { output, rounds };
}

/** Spawn the real CLI worker subprocess (`node workers/run.ts --once`) for end-to-end bootstrap verification (M5). */
export function runWorkerCliOnce(overrides: Record<string, string> = {}): Promise<{ summary: Record<string, unknown>; output: string }> {
  supabaseWorkerConfig();
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!CHILD_ONLY_PREFIXES.some((prefix) => key.startsWith(prefix))) env[key] = value;
  }
  Object.assign(env, { NODE_ENV: "test", ...overrides });

  return new Promise((resolve, reject) => {
    execFile(process.execPath, ["workers/run.ts", "--once"], { env: env as NodeJS.ProcessEnv, timeout: 150_000 }, (error, stdout, stderr) => {
      const line = stdout.trim().split("\n").filter(Boolean).at(-1) ?? "";
      let summary: Record<string, unknown> | null = null;
      try {
        summary = JSON.parse(line) as Record<string, unknown>;
      } catch {
        summary = null;
      }
      if (summary === null) return reject(new Error(`worker produced no summary${error ? " (process failed)" : ""}`));
      resolve({ summary, output: stdout + stderr });
    });
  });
}
