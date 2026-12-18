import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promisify } from "node:util";

import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import type { DetectInput } from "@/domain/ai/minimize";
import { detectResultSchema } from "@/domain/ai/detect-result";
import { AiServiceError } from "@/features/ai/ai-errors";
import { ExplicitTestFakeAIProvider, type FakeAIScenario } from "@/server/ai/fake-provider";
import { OpenAIProvider } from "@/server/ai/openai-provider";
import { UnavailableAIProvider, type AIProvider } from "@/server/ai/provider";

import type { Database } from "@/server/supabase/database.types";

import { runAiWorkerOnce, type AiWorkerSummary } from "../../workers/ai-worker.ts";
import { createSupabaseAiWorkerGateway } from "../../workers/supabase-ai-gateway.ts";
import {
  assignAiPlan, createAccount, getAdmin, getAdminConfig, getPublicConfig, setupHarness, sql, teardownHarness, untrackUser,
  type Account, type Client,
} from "./support/harness";
import { startOpenAIStub, type OpenAIStub } from "./openai-stub";

const execFileAsync = promisify(execFile);
const FAKE_KEY = "sk-test-WP-SENTINEL-KEY";

let admin: Client;
let adminConfig: { url: string; secretKey: string };
let gateway: ReturnType<typeof createSupabaseAiWorkerGateway>;
let ownerA: Account;
let ownerB: Account;
let stub: OpenAIStub;

async function profileRevision(account: Account): Promise<number> {
  const { data, error } = await account.client.from("profiles").select("revision").eq("id", account.id).single();
  if (error || !data) throw new Error("profile unavailable");
  return data.revision;
}

async function setConsent(account: Account, consented: boolean) {
  return account.consent.setConsent({ expectedRevision: await profileRevision(account), consented });
}

async function note(account: Account, rawText: string, extra: { role?: string; outcome?: string; captureMode?: "note" | "chat" } = {}) {
  return account.activities.createActivity({
    operationKey: randomUUID(),
    captureMode: extra.captureMode ?? "note",
    rawText,
    occurredOn: "2026-09-20",
    role: extra.role ?? null,
    scope: null,
    outcome: extra.outcome ?? null,
    experienceId: null,
    projectId: null,
  });
}

async function activityRow(account: Account, activityId: string) {
  return (await account.activities.getActivity(activityId)).activity;
}

async function editNote(account: Account, activityId: string, rawText: string) {
  const current = await activityRow(account, activityId);
  return account.activities.updateActivity({
    activityId,
    expectedRevision: current.revision,
    rawText,
    occurredOn: current.occurred_on,
    role: current.role,
    scope: current.scope,
    outcome: current.outcome,
    experienceId: current.experience_id,
    projectId: current.project_id,
  });
}

async function jobRow(jobId: string) {
  const { data, error } = await admin.from("ai_jobs").select("*").eq("id", jobId).single();
  if (error || !data) throw new Error("job unavailable");
  return data;
}

function fake(scenario: FakeAIScenario = "valid", onDetect?: (input: DetectInput) => Promise<void> | void) {
  return new ExplicitTestFakeAIProvider(scenario, onDetect);
}

async function drain(provider: AIProvider, providerTimeoutMs?: number): Promise<AiWorkerSummary[]> {
  const summaries: AiWorkerSummary[] = [];
  for (let n = 0; n < 50; n++) {
    const summary = await runAiWorkerOnce({ database: gateway, provider, providerTimeoutMs });
    if (!summary.aiJobsClaimed && !summary.aiExpiredLeases) return summaries;
    summaries.push(summary);
  }
  throw new Error("AI queue did not drain");
}

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AiServiceError) return error.code;
    throw error;
  }
  throw new Error("expected AiServiceError");
}

beforeAll(async () => {
  setupHarness();
  admin = getAdmin();
  adminConfig = getAdminConfig();
  gateway = createSupabaseAiWorkerGateway(adminConfig);
  stub = await startOpenAIStub();
  // Clear any leftover queued jobs from earlier interrupted runs before counting provider calls.
  await drain(new UnavailableAIProvider());
});

afterAll(async () => {
  await stub?.close();
  await teardownHarness();
});

describe("T13 durable AI jobs and consent against local PostgreSQL", () => {
  beforeAll(async () => {
    ownerA = await createAccount("a", { onboard: false, aiPlan: "unlimited", prefix: "ai" });
    ownerB = await createAccount("b", { onboard: false, aiPlan: "unlimited", prefix: "ai" });
  });

  it("1. without consent nothing is queued and the manual path still confirms", async () => {
    const activity = await note(ownerA, "Manual only: planned 2 workshops");
    expect(await errorCode(ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 }))).toBe("CONSENT_REQUIRED");
    const { count } = await admin.from("ai_jobs").select("id", { count: "exact", head: true }).eq("user_id", ownerA.id);
    expect(count).toBe(0);
    expect((await activityRow(ownerA, activity.activityId)).analysis_state).toBe("not_requested");

    const created = await ownerA.achievements[0]!.createAchievement({
      operationKey: randomUUID(), activityId: activity.activityId, projectId: null, experienceId: null,
    });
    const confirmed = await ownerA.achievements[0]!.saveAchievement({
      achievementId: created.achievementId, expectedRevision: created.revision, action: "confirm",
      changes: {
        title: "Planned workshops", contribution: "Planned 2 workshops", scope: "", outcome: "Workshops scheduled",
        cvBullet: "Planned 2 workshops that were scheduled", achievedOn: "2026-09-20", metrics: [],
      },
      skillNames: [],
    });
    expect(confirmed.status).toBe("confirmed");
  });

  it("2-3. duplicate and concurrent requests share one job; the worker stores a validated result", async () => {
    const consent = await setConsent(ownerA, true);
    expect(consent.aiConsentVersion).toBe("ai-processing-v1");
    const sentinel = `WP-PRIVATE-SENTINEL-${randomUUID()}`;
    const activity = await note(ownerA, `Led migration of 3 reports ${sentinel}`, { role: "Analyst" });

    const receipts = await Promise.all(Array.from({ length: 5 }, () =>
      ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 })));
    expect(new Set(receipts.map((receipt) => receipt.jobId)).size).toBe(1);
    const { count } = await admin.from("ai_jobs").select("id", { count: "exact", head: true }).eq("activity_id", activity.activityId);
    expect(count).toBe(1);
    expect((await activityRow(ownerA, activity.activityId)).analysis_state).toBe("queued");

    const provider = fake();
    await drain(provider);
    expect(provider.calls).toEqual([
      { locale: "en", raw_text: `Led migration of 3 reports ${sentinel}`, role: "Analyst", scope: null, outcome: null },
    ]);
    const job = await jobRow(receipts[0]!.jobId);
    expect(job.status).toBe("succeeded");
    expect(detectResultSchema.safeParse(job.result).success).toBe(true);
    expect((await activityRow(ownerA, activity.activityId)).analysis_state).toBe("done");

    const latest = await ownerA.jobs.getLatestJobForActivity(activity.activityId);
    expect(latest).toMatchObject({ jobId: job.id, status: "succeeded", attemptCount: 1 });
    // A repeated request for the analysed revision returns the finished job instead of a new one.
    expect((await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 })).jobId).toBe(job.id);
  });

  it("4. an edit while queued makes the job stale without calling the provider", async () => {
    const activity = await note(ownerA, "Wrote 4 onboarding guides");
    const first = await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    const edited = await editNote(ownerA, activity.activityId, "Wrote 5 onboarding guides");
    expect(edited.revision).toBe(2);
    expect(edited.analysis_state).toBe("not_requested");

    const provider = fake();
    await drain(provider);
    expect(provider.calls).toHaveLength(0);
    expect(await jobRow(first.jobId)).toMatchObject({ status: "failed", error_code: "STALE_INPUT", result: null });
    expect(await errorCode(ownerA.jobs.retryJob({ jobId: first.jobId }))).toBe("STALE_INPUT");
    expect(await errorCode(ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 }))).toBe("STALE_INPUT");

    const second = await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 2 });
    expect(second.jobId).not.toBe(first.jobId);
    await drain(fake());
    expect((await jobRow(second.jobId)).status).toBe("succeeded");
  });

  it("5. an edit while the provider is running prevents the late result from being stored", async () => {
    const activity = await note(ownerA, "Reduced ticket backlog by 12 items");
    const receipt = await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    const provider = fake("valid", async () => {
      await editNote(ownerA, activity.activityId, "Reduced ticket backlog by 15 items");
    });
    const [summary] = await drain(provider);
    expect(summary?.aiFailed).toEqual({ STALE_INPUT: 1 });
    expect(await jobRow(receipt.jobId)).toMatchObject({ status: "failed", error_code: "STALE_INPUT", result: null });
    expect((await activityRow(ownerA, activity.activityId)).analysis_state).toBe("not_requested");
  });

  it("6. withdrawn consent stops queued jobs before sending and discards running results", async () => {
    const queued = await note(ownerA, "Mentored 2 interns");
    const queuedJob = await ownerA.jobs.requestAnalysis({ activityId: queued.activityId, expectedRevision: 1 });
    await setConsent(ownerA, false);
    const provider = fake();
    await drain(provider);
    expect(provider.calls).toHaveLength(0);
    expect(await jobRow(queuedJob.jobId)).toMatchObject({ status: "failed", error_code: "CONSENT_REQUIRED" });
    expect(await errorCode(ownerA.jobs.retryJob({ jobId: queuedJob.jobId }))).toBe("CONSENT_REQUIRED");

    await setConsent(ownerA, true);
    const running = await note(ownerA, "Ran 6 customer interviews");
    const runningJob = await ownerA.jobs.requestAnalysis({ activityId: running.activityId, expectedRevision: 1 });
    await drain(fake("valid", async () => {
      await setConsent(ownerA, false);
    }));
    expect(await jobRow(runningJob.jobId)).toMatchObject({ status: "failed", error_code: "CONSENT_WITHDRAWN", result: null });
    await setConsent(ownerA, true);
  });

  it("7. a deleting account is blocked without a provider call", async () => {
    const doomed = await createAccount("deleting", { onboard: false, aiPlan: "unlimited", prefix: "ai" });
    await setConsent(doomed, true);
    const activity = await note(doomed, "Closed 7 audits");
    const receipt = await doomed.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    const marked = await admin.from("profiles").update({ deleting_at: new Date().toISOString() }).eq("id", doomed.id);
    expect(marked.error).toBeNull();

    const provider = fake();
    await drain(provider);
    expect(provider.calls).toHaveLength(0);
    expect(await jobRow(receipt.jobId)).toMatchObject({ status: "failed", error_code: "ACCOUNT_DELETING" });
    expect(await errorCode(doomed.jobs.retryJob({ jobId: receipt.jobId }))).toBe("UNAUTHENTICATED");
    expect(await errorCode(doomed.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 }))).toBe("UNAUTHENTICATED");
  });

  it("8. retries stop after three attempts", async () => {
    const activity = await note(ownerA, "Prepared 3 budget drafts");
    const receipt = await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    await drain(fake("unavailable"));
    expect(await jobRow(receipt.jobId)).toMatchObject({ status: "failed", error_code: "AI_PROVIDER_UNAVAILABLE", attempt_count: 1 });
    for (const attempt of [2, 3]) {
      expect((await ownerA.jobs.retryJob({ jobId: receipt.jobId })).status).toBe("queued");
      await drain(fake("malformed"));
      expect(await jobRow(receipt.jobId)).toMatchObject({ status: "failed", error_code: "AI_OUTPUT_INVALID", attempt_count: attempt });
    }
    expect(await errorCode(ownerA.jobs.retryJob({ jobId: receipt.jobId }))).toBe("RETRY_EXHAUSTED");
    expect((await activityRow(ownerA, activity.activityId)).analysis_state).toBe("failed");
  });

  it.each(["chat_completions", "responses"] as const)("9. the real OpenAI-compatible adapter (%s) maps stub responses through the worker", async (api) => {
    const provider = new OpenAIProvider({ apiKey: FAKE_KEY, model: "gpt-6-luna", baseUrl: stub.baseUrl, api });
    const cases: Array<[Parameters<OpenAIStub["setMode"]>[0], string, number?]> = [
      ["valid", "succeeded"],
      ["rate_limited", "AI_RATE_LIMITED"],
      ["refusal", "AI_REFUSED"],
      ["slow", "AI_PROVIDER_TIMEOUT", 300],
    ];
    for (const [mode, expected, timeoutMs] of cases) {
      stub.setMode(mode, "WP-PRIVATE-SENTINEL-stub");
      const activity = await note(ownerA, `Stub case ${api} ${mode}: shipped 1 release`);
      const receipt = await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
      await drain(provider, timeoutMs);
      const job = await jobRow(receipt.jobId);
      if (expected === "succeeded") expect(job.status).toBe("succeeded");
      else expect(job).toMatchObject({ status: "failed", error_code: expected });
    }
    stub.setMode("valid");
    const last = stub.requests.at(-1)!;
    expect(last.authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(last.body).toMatchObject({ model: "gpt-6-luna" });
    if (api === "chat_completions") {
      expect(last.path).toBe("/v1/chat/completions");
      // A compatible (non-OpenAI) endpoint receives no official-only fields.
      expect(last.body).not.toHaveProperty("store");
      const messages = last.body.messages as Array<{ role: string; content: string }>;
      expect(Object.keys(JSON.parse(messages[1]!.content)).sort()).toEqual(["locale", "outcome", "raw_text", "role", "scope"]);
    } else {
      expect(last.path).toBe("/v1/responses");
      expect(last.body).toMatchObject({ store: false });
      expect(Object.keys(JSON.parse(String(last.body.input))).sort()).toEqual(["locale", "outcome", "raw_text", "role", "scope"]);
    }
  });

  it("10. an unavailable provider fails the job and an explicit retry succeeds later", async () => {
    const activity = await note(ownerA, "Documented 9 runbooks");
    const receipt = await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    await drain(new UnavailableAIProvider());
    expect(await jobRow(receipt.jobId)).toMatchObject({ status: "failed", error_code: "AI_UNAVAILABLE" });
    expect((await activityRow(ownerA, activity.activityId)).analysis_state).toBe("failed");
    await ownerA.jobs.retryJob({ jobId: receipt.jobId });
    await drain(fake());
    expect(await jobRow(receipt.jobId)).toMatchObject({ status: "succeeded", attempt_count: 2 });
  });

  it("11. another account cannot read, request or retry A's jobs", async () => {
    const activity = await note(ownerA, "Private A work with 4 steps");
    const receipt = await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    await setConsent(ownerB, true);

    const visible = await ownerB.client.from("ai_jobs").select("id").eq("id", receipt.jobId);
    expect(visible.data).toEqual([]);
    expect(await ownerB.jobs.getLatestJobForActivity(activity.activityId)).toBeNull();
    expect(await errorCode(ownerB.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 }))).toBe("NOT_FOUND");
    expect(await errorCode(ownerB.jobs.requestAnalysis({ activityId: randomUUID(), expectedRevision: 1 }))).toBe("NOT_FOUND");
    expect(await errorCode(ownerB.jobs.retryJob({ jobId: receipt.jobId }))).toBe("NOT_FOUND");
    expect(await errorCode(ownerB.jobs.retryJob({ jobId: randomUUID() }))).toBe("NOT_FOUND");

    const lease = await ownerA.client.from("ai_jobs").select("attempt_token").eq("id", receipt.jobId);
    expect(lease.error).not.toBeNull();
    await drain(fake());
  });

  it("12. the worker process never prints source text or the API key", async () => {
    const sentinel = `WP-PRIVATE-SENTINEL-${randomUUID()}`;
    const activity = await note(ownerA, `Secret project ${sentinel} with 2 launches`);
    const receipt = await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    stub.setMode("server_error_leaky", `${sentinel} ${FAKE_KEY}`);

    const { stdout, stderr } = await execFileAsync(process.execPath, ["workers/run.ts", "--once"], {
      env: {
        ...process.env,
        SUPABASE_URL: adminConfig.url,
        SUPABASE_SECRET_KEY: adminConfig.secretKey,
        WORKPULSE_SCANNER_MODE: "unavailable",
        WORKPULSE_AI_MODE: "openai",
        WORKPULSE_OPENAI_API_KEY: FAKE_KEY,
        WORKPULSE_AI_MODEL: "gpt-6-luna",
        WORKPULSE_OPENAI_BASE_URL: stub.baseUrl,
      },
      timeout: 60_000,
    });

    expect(await jobRow(receipt.jobId)).toMatchObject({ status: "failed", error_code: "AI_PROVIDER_UNAVAILABLE" });
    const output = `${stdout}\n${stderr}`;
    expect(output).toContain("\"aiJobsClaimed\":1");
    expect(output).not.toContain(sentinel);
    expect(output).not.toContain(FAKE_KEY);
    expect(output).not.toContain("Secret project");
    const stored = JSON.stringify(await jobRow(receipt.jobId));
    expect(stored).not.toContain(sentinel);
    expect(stored).not.toContain(FAKE_KEY);
    stub.setMode("valid");
  }, 90_000);

  it("13. deleting the activity removes its jobs and a late worker write is stale", async () => {
    const activity = await note(ownerA, "Consolidated 8 dashboards");
    const receipt = await ownerA.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    const provider = fake("valid", async () => {
      const current = await activityRow(ownerA, activity.activityId);
      await ownerA.activities.deleteActivity({ activityId: activity.activityId, expectedRevision: current.revision });
    });
    const summaries = await drain(provider);
    expect(provider.calls).toHaveLength(1);
    expect(summaries.reduce((total, summary) => total + summary.aiStale, 0)).toBe(1);
    const { data } = await admin.from("ai_jobs").select("id").eq("id", receipt.jobId);
    expect(data).toEqual([]);
  });
});

// Decision 0032: per-account AI units (analysis 20/day 200/month, import 3/day 5/month) and a shared daily
// capacity, charged in the transaction that queues the provider attempt.
describe("Decision 0032 AI usage limits against local PostgreSQL", () => {
  const PDF_MIME = "application/pdf";
  const ANSWER = "The reports went live a week early.";

  const usageAccount = (label: string, plan: "free" | "unlimited" = "free") =>
    createAccount(label, { onboard: false, consent: true, aiPlan: plan === "unlimited" ? "unlimited" : undefined, prefix: "ai-usage" });

  function setUnits(userId: string, bucket: "analysis" | "import", window: "day" | "month", unitsCount: number): void {
    const start = window === "day" ? "(now() at time zone 'UTC')::date" : "date_trunc('month', now() at time zone 'UTC')::date";
    sql(
      `insert into internal.ai_usage (user_id, bucket, window_kind, window_start, units) values ('${userId}', '${bucket}', '${window}', ${start}, ${unitsCount}) ` +
      `on conflict (user_id, bucket, window_kind, window_start) do update set units = excluded.units`,
    );
  }

  function units(userId: string, bucket: "analysis" | "import", window: "day" | "month"): number {
    return Number(sql(
      `select coalesce(sum(units), 0) from internal.ai_usage where user_id = '${userId}' and bucket = '${bucket}' and window_kind = '${window}'`,
    ));
  }

  async function jobCount(userId: string, activityId?: string): Promise<number> {
    let query = admin.from("ai_jobs").select("id", { count: "exact", head: true }).eq("user_id", userId);
    if (activityId) query = query.eq("activity_id", activityId);
    const { count } = await query;
    return count ?? 0;
  }

  function beginImport(account: Account, key = randomUUID(), name = "cv.pdf") {
    return account.client.rpc("begin_import_batch", {
      p_idempotency_key: key, p_filename: name, p_bytes: 64, p_mime_type: PDF_MIME,
      p_sha256: createHash("sha256").update(key).digest("hex"),
    });
  }

  function nextUtcMidnight(): string {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
  }

  it("1. the 21st analysis of the day is refused with no job, replays are free, and the manual path still confirms", async () => {
    const owner = await usageAccount("daily");
    const first = await note(owner, "Shipped the onboarding checklist to 3 teams.");
    const second = await note(owner, "Wrote the incident review for the billing outage.");
    setUnits(owner.id, "analysis", "day", 19);

    const receipt = await owner.jobs.requestAnalysis({ activityId: first.activityId, expectedRevision: 1 });
    expect(units(owner.id, "analysis", "day")).toBe(20);
    expect(units(owner.id, "analysis", "month")).toBe(1);

    expect(await errorCode(owner.jobs.requestAnalysis({ activityId: second.activityId, expectedRevision: 1 }))).toBe("QUOTA_EXCEEDED");
    expect(await jobCount(owner.id, second.activityId)).toBe(0);
    expect((await owner.activities.getActivity(second.activityId)).activity.analysis_state).toBe("not_requested");
    expect(units(owner.id, "analysis", "day")).toBe(20);

    const replay = await owner.jobs.requestAnalysis({ activityId: first.activityId, expectedRevision: 1 });
    expect(replay.jobId).toBe(receipt.jobId);
    expect(units(owner.id, "analysis", "day")).toBe(20);

    const usage = await owner.aiUsage.getUsage();
    expect(usage.analysis).toMatchObject({ dayUsed: 20, dayLimit: 20, monthLimit: 200, limitReason: "daily" });
    expect(new Date(usage.analysis.resetsAt!).toISOString()).toBe(nextUtcMidnight());
    expect(usage.import).toMatchObject({ dayUsed: 0, dayLimit: 3, monthLimit: 5, limitReason: null, resetsAt: null });

    const view = await owner.aiReview.getAnalysisView(second.activityId);
    expect(view.usage?.limitReason).toBe("daily");

    const created = await owner.achievements[0]!.createAchievement({
      operationKey: randomUUID(), activityId: second.activityId, projectId: null, experienceId: null,
    });
    const confirmed = await owner.achievements[0]!.saveAchievement({
      achievementId: created.achievementId, expectedRevision: created.revision, action: "confirm",
      changes: {
        title: "Incident review", contribution: "Wrote the incident review", scope: "", outcome: "Review published",
        cvBullet: "Wrote the billing outage incident review", achievedOn: "2026-10-18", metrics: [],
      },
      skillNames: [],
    });
    expect(confirmed.status).toBe("confirmed");
  });

  it("2. concurrent requests at the boundary never overshoot the limit", async () => {
    const owner = await usageAccount("race");
    const notes = await Promise.all(Array.from({ length: 6 }, (_, n) => note(owner, `Race note ${n}: closed 2 support tickets.`)));
    setUnits(owner.id, "analysis", "day", 18);

    const results = await Promise.allSettled(notes.map((activity) =>
      owner.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 })));
    const accepted = results.filter((result) => result.status === "fulfilled");
    const refused = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    expect(accepted).toHaveLength(2);
    expect(refused.map((result) => (result.reason as AiServiceError).code)).toEqual(Array(4).fill("QUOTA_EXCEEDED"));
    expect(units(owner.id, "analysis", "day")).toBe(20);
    expect(await jobCount(owner.id)).toBe(2);
  });

  it("3. the monthly window blocks even with daily units left and resets on the first of next month", async () => {
    const owner = await usageAccount("monthly");
    const activity = await note(owner, "Mentored 2 new analysts through their first close.");
    setUnits(owner.id, "analysis", "month", 200);

    expect(await errorCode(owner.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 }))).toBe("QUOTA_EXCEEDED");
    expect(units(owner.id, "analysis", "day")).toBe(0);
    const usage = await owner.aiUsage.getUsage();
    expect(usage.analysis.limitReason).toBe("monthly");
    const now = new Date();
    expect(new Date(usage.analysis.resetsAt!).toISOString())
      .toBe(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString());
  });

  it("4. an explicit retry is charged; at the limit it is refused and the job stays failed", async () => {
    const owner = await usageAccount("retry");
    const activity = await note(owner, "Rebuilt the weekly KPI sheet in 2 days.");
    const job = await owner.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    await drain(new UnavailableAIProvider());
    const { data: failed } = await admin.from("ai_jobs").select("status").eq("id", job.jobId).single();
    expect(failed?.status).toBe("failed");

    setUnits(owner.id, "analysis", "day", 20);
    expect(await errorCode(owner.jobs.retryJob({ jobId: job.jobId }))).toBe("QUOTA_EXCEEDED");
    const { data: still } = await admin.from("ai_jobs").select("status").eq("id", job.jobId).single();
    expect(still?.status).toBe("failed");

    setUnits(owner.id, "analysis", "day", 5);
    expect((await owner.jobs.retryJob({ jobId: job.jobId })).status).toBe("queued");
    expect(units(owner.id, "analysis", "day")).toBe(6);
    await drain(new UnavailableAIProvider());
  });

  it("5. answers are saved when the follow-up refine is refused, and no refine job is queued", async () => {
    const owner = await usageAccount("refine");
    const activity = await note(owner, "Migrated 3 reports to the new pipeline.");
    const job = await owner.jobs.requestAnalysis({ activityId: activity.activityId, expectedRevision: 1 });
    await drain(new ExplicitTestFakeAIProvider("valid"));
    const view = await owner.aiReview.getAnalysisView(activity.activityId);
    expect(view.view.visibleQuestions.some((question) => question.field === "outcome")).toBe(true);

    setUnits(owner.id, "analysis", "day", 20);
    const answer = await owner.aiReview.answerQuestions({ jobId: job.jobId, expectedRevision: 1, answers: { outcome: ANSWER } });
    expect(answer).toEqual({ activityRevision: 2, jobId: null, jobStatus: null });
    expect((await owner.activities.getActivity(activity.activityId)).activity.outcome).toBe(ANSWER);
    expect(await jobCount(owner.id, activity.activityId)).toBe(1);
    expect(units(owner.id, "analysis", "day")).toBe(20);
  });

  it("6. each new import batch is charged, a replay is not, and the fourth of the day leaves no batch", async () => {
    const owner = await usageAccount("import");
    const key = randomUUID();
    const first = await beginImport(owner, key);
    expect(first.error).toBeNull();
    const replay = await beginImport(owner, key);
    expect(replay.error).toBeNull();
    expect((replay.data as Array<{ replayed: boolean }>)[0]?.replayed).toBe(true);
    expect(units(owner.id, "import", "day")).toBe(1);

    expect((await beginImport(owner)).error).toBeNull();
    expect((await beginImport(owner)).error).toBeNull();
    const fourth = await beginImport(owner, randomUUID(), "fourth.pdf");
    expect(fourth.error?.message).toBe("AI_QUOTA_EXCEEDED");
    const { count } = await admin.from("import_batches").select("id", { count: "exact", head: true }).eq("user_id", owner.id);
    expect(count).toBe(3);
    expect((await owner.aiUsage.getUsage()).import).toMatchObject({ dayUsed: 3, monthUsed: 3, limitReason: "daily" });
    expect((await owner.aiUsage.getUsage()).analysis.limitReason).toBeNull();
  });

  it("7. an import retry is charged and refused at the limit without resuming the batch", async () => {
    const owner = await usageAccount("import-retry");
    const begun = await beginImport(owner);
    const batchId = (begun.data as Array<{ batch_id: string }>)[0]!.batch_id;
    sql(
      `update public.import_batches set status = 'failed', stage = 'screening', error_code = 'SCANNER_UNAVAILABLE', ` +
      `failed_at = now(), expires_at = now() + interval '23 hours' where id = '${batchId}'`,
    );
    setUnits(owner.id, "import", "month", 5);
    const refused = await owner.client.rpc("retry_import_batch", { p_batch_id: batchId });
    expect(refused.error?.message).toBe("AI_QUOTA_EXCEEDED");
    const { data: batch } = await admin.from("import_batches").select("status, retry_count").eq("id", batchId).single();
    expect(batch).toEqual({ status: "failed", retry_count: 0 });
    expect((await owner.aiUsage.getUsage()).import.limitReason).toBe("monthly");
  });

  it("8. the shared capacity refuses free accounts, while unlimited accounts neither stop nor count toward it", async () => {
    const free = await usageAccount("capacity-free");
    const unlimited = await usageAccount("capacity-unlimited", "unlimited");
    const freeNote = await note(free, "Ran the quarterly access review for 4 systems.");
    const unlimitedNote = await note(unlimited, "Ran the quarterly access review for 5 systems.");
    const before = sql("select daily_units from internal.ai_capacity");
    try {
      sql("update internal.ai_capacity set daily_units = 0");
      expect(await errorCode(free.jobs.requestAnalysis({ activityId: freeNote.activityId, expectedRevision: 1 }))).toBe("CAPACITY_EXCEEDED");
      expect(units(free.id, "analysis", "day")).toBe(0);
      expect((await free.aiUsage.getUsage()).analysis.limitReason).toBe("capacity");

      const capacityBefore = sql("select coalesce(sum(units), 0) from internal.ai_capacity_usage");
      setUnits(unlimited.id, "analysis", "day", 5000);
      await unlimited.jobs.requestAnalysis({ activityId: unlimitedNote.activityId, expectedRevision: 1 });
      expect(sql("select coalesce(sum(units), 0) from internal.ai_capacity_usage")).toBe(capacityBefore);
      const unlimitedUsage = await unlimited.aiUsage.getUsage();
      expect(unlimitedUsage.analysis).toMatchObject({ dayLimit: null, monthLimit: null, limitReason: null });
    } finally {
      sql(`update internal.ai_capacity set daily_units = ${Number(before)}`);
    }
    expect((await free.jobs.requestAnalysis({ activityId: freeNote.activityId, expectedRevision: 1 })).status).toBe("queued");
    await drain(new UnavailableAIProvider());
  });

  it("9. counters are private to the database and leave with the Auth user", async () => {
    const owner = await usageAccount("private");
    setUnits(owner.id, "analysis", "day", 3);
    const direct = await owner.client.schema("internal" as "public").from("ai_usage" as "ai_jobs").select("*");
    expect(direct.data ?? []).toHaveLength(0);
    expect(direct.error).not.toBeNull();
    const pub = getPublicConfig();
    const anon = createClient<Database>(pub.url, pub.publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    expect((await anon.rpc("get_ai_usage")).error).not.toBeNull();

    expect((await admin.auth.admin.deleteUser(owner.id)).error).toBeNull();
    untrackUser(owner.id);
    expect(units(owner.id, "analysis", "day")).toBe(0);
  });
});
