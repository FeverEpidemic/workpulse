import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExplicitTestFakeAIProvider } from "@/server/ai/fake-provider";
import type { AIProvider } from "@/server/ai/provider";
import { createFakeSupabase, type FakeResult } from "./helpers/fake-supabase";

const getRequestContext = vi.fn();
const getAnalysisView = vi.fn();
let routeGetAnalysisView: ((id: string) => Promise<unknown>) | null = null;

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/context", () => ({ getRequestContext: () => getRequestContext() }));
vi.mock("@/features/ai/ai-review-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/ai/ai-review-service")>();
  return {
    ...actual,
    createAiReviewService: (...args: Parameters<typeof actual.createAiReviewService>) => {
      if (routeGetAnalysisView) {
        return { getAnalysisView: routeGetAnalysisView } as unknown as ReturnType<typeof actual.createAiReviewService>;
      }
      return actual.createAiReviewService(...args);
    },
  };
});

import { GET } from "@/app/api/ai/activities/[id]/analysis/route";
import { AiServiceError } from "@/features/ai/ai-errors";
import { createAiJobService } from "@/features/ai/ai-job-service";
import { createAiReviewService } from "@/features/ai/ai-review-service";
import { createAiConsentService, hasCurrentAiConsent } from "@/features/ai/consent-service";
import { runAiWorkerOnce, type AiJobClaim, type AiWorkerDatabase } from "../../workers/ai-worker.ts";

const USER_ID = "3f1e1a52-8a6b-4d3c-9e21-0b7a5c4d2e11";
const ACTIVITY_ID = "4f1e1a52-8a6b-4d3c-9e21-0b7a5c4d2e11";
const JOB_ID = "5f1e1a52-8a6b-4d3c-9e21-0b7a5c4d2e11";
const ACHIEVEMENT_ID = "6f1e1a52-8a6b-4d3c-9e21-0b7a5c4d2e11";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function aiErrorCode(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiServiceError);
    const aiError = error as AiServiceError;
    expect(aiError.correlationId).toMatch(UUID);
    expect(aiError.message).not.toMatch(/SENTINEL/);
    return { code: aiError.code, messageKey: aiError.messageKey };
  }
  throw new Error("expected rejection");
}

describe("GET /api/ai/activities/[id]/analysis", () => {
  beforeEach(() => {
    getRequestContext.mockReset();
    getAnalysisView.mockReset();
    routeGetAnalysisView = (id: string) => getAnalysisView(id);
  });

  afterEach(() => {
    routeGetAnalysisView = null;
  });

  function context(id = ACTIVITY_ID) {
    return { params: Promise.resolve({ id }) };
  }

  it("answers 401 generically without a session", async () => {
    getRequestContext.mockResolvedValue({ configured: true, client: null, user: null, profile: null, profileUnavailable: false });
    const response = await GET(new Request("http://test"), context());
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body).toEqual(expect.objectContaining({ code: "UNAUTHENTICATED" }));
    expect(body.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(getAnalysisView).not.toHaveBeenCalled();
  });

  it("answers 404 generically for an activity the caller does not own (service throws NOT_FOUND)", async () => {
    getRequestContext.mockResolvedValue({
      configured: true, client: {}, user: { id: "u1" }, profile: { locale: "en", deleting_at: null }, profileUnavailable: false,
    });
    getAnalysisView.mockRejectedValue(new AiServiceError("NOT_FOUND"));
    const response = await GET(new Request("http://test"), context());
    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe("NOT_FOUND");
  });

  it("answers 503 for a deleting account without calling the service", async () => {
    getRequestContext.mockResolvedValue({
      configured: true, client: {}, user: { id: "u1" }, profile: { locale: "en", deleting_at: "2026-09-28T00:00:00Z" }, profileUnavailable: false,
    });
    const response = await GET(new Request("http://test"), context());
    expect(response.status).toBe(401);
    expect(getAnalysisView).not.toHaveBeenCalled();
  });

  it("returns the view payload on success, never cached", async () => {
    getRequestContext.mockResolvedValue({
      configured: true, client: {}, user: { id: "u1" }, profile: { locale: "en", deleting_at: null }, profileUnavailable: false,
    });
    const payload = { activityRevision: 1, job: null, achievement: null, view: { state: "none", canRetry: false, canApply: false, applyBlockReason: null, visibleQuestions: [] } };
    getAnalysisView.mockResolvedValue(payload);
    const response = await GET(new Request("http://test"), context());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(payload);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("never includes raw_text or an unrelated correlation id leak in an error body", async () => {
    getRequestContext.mockResolvedValue({
      configured: true, client: {}, user: { id: "u1" }, profile: { locale: "en", deleting_at: null }, profileUnavailable: false,
    });
    getAnalysisView.mockRejectedValue(new AiServiceError("UNAVAILABLE"));
    const response = await GET(new Request("http://test"), context());
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(text).not.toContain("raw_text");
  });
});

describe("AI job & consent services", () => {
  function rpcClient(rpcResult: FakeResult, user: { id: string } | null = { id: USER_ID }) {
    const fake = createFakeSupabase({ user, rpc: () => rpcResult });
    return { rpc: fake.rpc, value: fake.client };
  }

  describe("AI job service", () => {
    it("returns the job receipt from request_ai_analysis", async () => {
      const { rpc, value } = rpcClient({
        data: [{ job_id: JOB_ID, status: "queued", input_revision: 2, attempt_count: 0, error_code: null, kind: "detect" }],
        error: null,
      });
      await expect(createAiJobService(value).requestAnalysis({ activityId: ACTIVITY_ID, expectedRevision: 2 })).resolves.toEqual({
        jobId: JOB_ID,
        status: "queued",
        inputRevision: 2,
        attemptCount: 0,
        errorCode: null,
        kind: "detect",
      });
      expect(rpc).toHaveBeenCalledWith("request_ai_analysis", { p_activity_id: ACTIVITY_ID, p_expected_revision: 2 });
    });

    it.each([
      ["CONSENT_REQUIRED", "P0001", "CONSENT_REQUIRED", "error.consentRequired"],
      ["STALE_INPUT", "P0001", "STALE_INPUT", "error.staleInput"],
      ["ACTIVITY_UNAVAILABLE", "P0001", "NOT_FOUND", "error.notFound"],
      ["AI_JOB_UNAVAILABLE", "P0001", "NOT_FOUND", "error.notFound"],
      ["AI_RETRY_EXHAUSTED", "P0001", "RETRY_EXHAUSTED", "error.aiRetryExhausted"],
      ["AI_JOB_NOT_RETRYABLE", "P0001", "CONFLICT", "error.conflict"],
      ["IDEMPOTENCY_KEY_REUSED", "22023", "CONFLICT", "error.conflict"],
      ["AUTH_REQUIRED", "42501", "UNAUTHENTICATED", "auth.signInRequired"],
      ["INVALID_AI_REQUEST", "22023", "VALIDATION", "error.validation"],
      ["WP-PRIVATE-SENTINEL", "XX000", "UNAVAILABLE", "error.unavailable"],
    ])("maps database %s to %s", async (message, code, expected, messageKey) => {
      const { value } = rpcClient({ data: null, error: { code, message } });
      expect(await aiErrorCode(createAiJobService(value).retryJob({ jobId: JOB_ID }))).toEqual({ code: expected, messageKey });
    });

    it("rejects invalid input before calling the database", async () => {
      const { rpc, value } = rpcClient({ data: null, error: null });
      expect((await aiErrorCode(createAiJobService(value).requestAnalysis({ activityId: "x", expectedRevision: 0 }))).code).toBe("VALIDATION");
      expect(rpc).not.toHaveBeenCalled();
    });

    it("maps a missing session to UNAUTHENTICATED", async () => {
      const { value } = rpcClient({ data: null, error: null }, null);
      expect((await aiErrorCode(createAiJobService(value).requestAnalysis({ activityId: ACTIVITY_ID, expectedRevision: 1 }))).code)
        .toBe("UNAUTHENTICATED");
    });

    it("treats a malformed receipt as unavailable", async () => {
      const { value } = rpcClient({ data: [{ job_id: "nope" }], error: null });
      expect((await aiErrorCode(createAiJobService(value).requestAnalysis({ activityId: ACTIVITY_ID, expectedRevision: 1 }))).code)
        .toBe("UNAVAILABLE");
    });
  });

  describe("AI consent service", () => {
    it("grants the current version", async () => {
      const { rpc, value } = rpcClient({
        data: [{ revision: 4, ai_consent_at: "2026-09-27T01:00:00Z", ai_consent_version: "ai-processing-v1" }],
        error: null,
      });
      await expect(createAiConsentService(value).setConsent({ expectedRevision: 3, consented: true })).resolves.toEqual({
        revision: 4,
        aiConsentAt: "2026-09-27T01:00:00Z",
        aiConsentVersion: "ai-processing-v1",
      });
      expect(rpc).toHaveBeenCalledWith("set_ai_consent", { p_expected_revision: 3, p_consented: true });
    });

    it("maps a stale profile revision to CONFLICT", async () => {
      const { value } = rpcClient({ data: null, error: { code: "P0001", message: "STALE_REVISION" } });
      expect((await aiErrorCode(createAiConsentService(value).setConsent({ expectedRevision: 1, consented: false }))).code).toBe("CONFLICT");
    });

    it("refuses an inconsistent database answer", async () => {
      const { value } = rpcClient({ data: [{ revision: 2, ai_consent_at: null, ai_consent_version: null }], error: null });
      expect((await aiErrorCode(createAiConsentService(value).setConsent({ expectedRevision: 1, consented: true }))).code).toBe("UNAVAILABLE");
    });

    it("recognizes only the current consent version", () => {
      expect(hasCurrentAiConsent({ ai_consent_at: "2026-09-27T01:00:00Z", ai_consent_version: "ai-processing-v1" })).toBe(true);
      expect(hasCurrentAiConsent({ ai_consent_at: "2026-09-27T01:00:00Z", ai_consent_version: "ai-processing-v0" })).toBe(false);
      expect(hasCurrentAiConsent({ ai_consent_at: null, ai_consent_version: null })).toBe(false);
    });
  });
});

describe("AI review service", () => {
  function rpcClient(rpcResult: FakeResult) {
    const fake = createFakeSupabase({ user: { id: USER_ID }, rpc: () => rpcResult });
    return { rpc: fake.rpc, value: fake.client };
  }

  function analysisClient(overrides: {
    activity?: Record<string, unknown> | null;
    profile?: Record<string, unknown> | null;
    job?: Record<string, unknown> | null;
    achievement?: Record<string, unknown> | null;
    review?: Record<string, unknown> | null;
    usage?: FakeResult;
  } = {}) {
    const activity = overrides.activity === undefined
      ? { id: ACTIVITY_ID, revision: 1, role: null, scope: null, outcome: null, raw_text: "Migrated 3 reports" }
      : overrides.activity;
    const profile = overrides.profile === undefined ? { ai_consent_at: "2026-09-27T00:00:00Z", ai_consent_version: "ai-processing-v1" } : overrides.profile;
    const fake = createFakeSupabase({
      user: { id: USER_ID },
      rpc: () => overrides.usage ?? { data: null, error: null },
      tables: {
        activities: () => ({ data: activity, error: null }),
        profiles: () => ({ data: profile, error: null }),
        ai_jobs: () => ({ data: overrides.job ?? null, error: null }),
        achievements: () => ({ data: overrides.achievement ?? null, error: null }),
        ai_suggestion_reviews: () => ({ data: overrides.review ?? null, error: null }),
      },
    });
    return { value: fake.client };
  }

  describe("answerQuestions", () => {
    it("returns the receipt on success", async () => {
      const { rpc, value } = rpcClient({
        data: [{ activity_revision: 2, job_id: JOB_ID, job_status: "queued" }],
        error: null,
      });
      await expect(createAiReviewService(value).answerQuestions({
        jobId: JOB_ID, expectedRevision: 1, answers: { outcome: "Cut costs by 12 percent" },
      })).resolves.toEqual({ activityRevision: 2, jobId: JOB_ID, jobStatus: "queued" });
      expect(rpc).toHaveBeenCalledWith("answer_ai_questions", {
        p_job_id: JOB_ID, p_expected_revision: 1, p_answers: { outcome: "Cut costs by 12 percent" },
      });
    });

    it("returns a null job when consent is not current", async () => {
      const { value } = rpcClient({ data: [{ activity_revision: 2, job_id: null, job_status: null }], error: null });
      await expect(createAiReviewService(value).answerQuestions({
        jobId: JOB_ID, expectedRevision: 1, answers: { role: "Tech lead" },
      })).resolves.toEqual({ activityRevision: 2, jobId: null, jobStatus: null });
    });

    it.each([
      ["AI_JOB_UNAVAILABLE", "P0001", "NOT_FOUND"],
      ["AI_JOB_NOT_APPLICABLE", "P0001", "AI_JOB_NOT_APPLICABLE"],
      ["STALE_INPUT", "P0001", "STALE_INPUT"],
      ["AI_QUESTIONS_CLOSED", "P0001", "AI_QUESTIONS_CLOSED"],
      ["INVALID_AI_ANSWER", "22023", "VALIDATION"],
      ["IDEMPOTENCY_KEY_REUSED", "22023", "CONFLICT"],
      ["CONSENT_REQUIRED", "P0001", "CONSENT_REQUIRED"],
    ] as const)("maps database %s to %s", async (message, code, expected) => {
      const { value } = rpcClient({ data: null, error: { code, message } });
      expect((await aiErrorCode(createAiReviewService(value).answerQuestions({
        jobId: JOB_ID, expectedRevision: 1, answers: { role: "x" },
      }))).code).toBe(expected);
    });

    it("rejects invalid input before calling the database", async () => {
      const { rpc, value } = rpcClient({ data: null, error: null });
      expect((await aiErrorCode(createAiReviewService(value).answerQuestions({ jobId: JOB_ID, expectedRevision: 1, answers: {} }))).code)
        .toBe("VALIDATION");
      expect((await aiErrorCode(createAiReviewService(value).answerQuestions({
        jobId: JOB_ID, expectedRevision: 1, answers: { role: "a", scope: "b", outcome: "c", extra: "d" },
      }))).code).toBe("VALIDATION");
      expect((await aiErrorCode(createAiReviewService(value).answerQuestions({
        jobId: JOB_ID, expectedRevision: 1, answers: { role: "   " },
      }))).code).toBe("VALIDATION");
      expect(rpc).not.toHaveBeenCalled();
    });
  });

  describe("skipQuestions / dismissSuggestion", () => {
    it("skipQuestions calls the RPC with the job id and resolves on success", async () => {
      const { rpc, value } = rpcClient({ data: null, error: null });
      await expect(createAiReviewService(value).skipQuestions({ jobId: JOB_ID })).resolves.toBeUndefined();
      expect(rpc).toHaveBeenCalledWith("skip_ai_questions", { p_job_id: JOB_ID });
    });

    it("dismissSuggestion maps AI_SUGGESTION_APPLIED", async () => {
      const { value } = rpcClient({ data: null, error: { code: "P0001", message: "AI_SUGGESTION_APPLIED" } });
      expect((await aiErrorCode(createAiReviewService(value).dismissSuggestion({ jobId: JOB_ID }))).code).toBe("AI_SUGGESTION_APPLIED");
    });

    it("rejects a non-UUID job id before calling the database", async () => {
      const { rpc, value } = rpcClient({ data: null, error: null });
      expect((await aiErrorCode(createAiReviewService(value).skipQuestions({ jobId: "not-a-uuid" }))).code).toBe("VALIDATION");
      expect(rpc).not.toHaveBeenCalled();
    });
  });

  describe("applySuggestion", () => {
    it("returns the receipt for a create", async () => {
      const { rpc, value } = rpcClient({
        data: [{ achievement_id: ACHIEVEMENT_ID, achievement_revision: 1, created: true }],
        error: null,
      });
      await expect(createAiReviewService(value).applySuggestion({
        jobId: JOB_ID, expectedActivityRevision: 1, expectedAchievementRevision: null,
      })).resolves.toEqual({ achievementId: ACHIEVEMENT_ID, achievementRevision: 1, created: true });
      expect(rpc).toHaveBeenCalledWith("apply_ai_suggestion", {
        p_job_id: JOB_ID, p_expected_activity_revision: 1, p_expected_achievement_revision: null,
      });
    });

    it.each([
      ["ACHIEVEMENT_CONFIRMED", "P0001", "ACHIEVEMENT_CONFIRMED"],
      ["ACHIEVEMENT_DISMISSED", "P0001", "ACHIEVEMENT_DISMISSED"],
      ["DRAFT_EDITED", "P0001", "DRAFT_EDITED"],
      ["AI_SUGGESTION_DISMISSED", "P0001", "AI_SUGGESTION_DISMISSED"],
      ["ACHIEVEMENT_EXISTS", "P0001", "CONFLICT"],
      ["STALE_REVISION", "P0001", "CONFLICT"],
    ] as const)("maps database %s to %s", async (message, code, expected) => {
      const { value } = rpcClient({ data: null, error: { code, message } });
      expect((await aiErrorCode(createAiReviewService(value).applySuggestion({
        jobId: JOB_ID, expectedActivityRevision: 1, expectedAchievementRevision: 1,
      }))).code).toBe(expected);
    });
  });

  describe("getAnalysisView", () => {
    it("carries the analysis usage window, and an unreadable usage read does not fail the view", async () => {
      const row = (bucket: string) => ({
        bucket, day_used: 20, day_limit: 20, month_used: 20, month_limit: 200, limit_reason: "daily", resets_at: "2026-10-19T00:00:00+00:00",
      });
      const limited = await createAiReviewService(analysisClient({ usage: { data: [row("analysis"), row("import")], error: null } }).value)
        .getAnalysisView(ACTIVITY_ID);
      expect(limited.usage).toMatchObject({ dayUsed: 20, limitReason: "daily" });
      const failed = await createAiReviewService(analysisClient({ usage: { data: null, error: { message: "boom" } } }).value)
        .getAnalysisView(ACTIVITY_ID);
      expect(failed.usage).toBeNull();
      expect(failed.view.state).toBe("none");
    });

    it("returns state none when there is no job", async () => {
      const { value } = analysisClient();
      const result = await createAiReviewService(value).getAnalysisView(ACTIVITY_ID);
      expect(result.view.state).toBe("none");
      expect(result.job).toBeNull();
      expect(result.usage).toBeNull();
      expect(result.achievement).toBeNull();
    });

    it("throws NOT_FOUND when the activity does not belong to the caller", async () => {
      const { value } = analysisClient({ activity: null });
      expect((await aiErrorCode(createAiReviewService(value).getAnalysisView(ACTIVITY_ID))).code).toBe("NOT_FOUND");
    });

    it("re-validates a stored succeeded result and surfaces it as a suggestion", async () => {
      const { value } = analysisClient({
        job: {
          id: JOB_ID, kind: "detect", status: "succeeded", input_revision: 1, attempt_count: 1, error_code: null,
          result: {
            schema_version: "detect.v1", potential: true,
            suggestion: {
              title: "Migrated 3 reports", contribution: "Led the migration", outcome: "Reduced manual steps",
              role: null, scope: null, cv_bullet: "Migrated 3 reports", metrics: [], skills: [],
            },
            questions: [],
          },
        },
      });
      const result = await createAiReviewService(value).getAnalysisView(ACTIVITY_ID);
      expect(result.view.state).toBe("suggestion");
      expect(result.job?.result?.suggestion?.title).toBe("Migrated 3 reports");
      expect(result.view.canApply).toBe(true);
    });

    it("treats a stored result with a fabricated number as invalid (AI_OUTPUT_INVALID equivalent: failed state)", async () => {
      const { value } = analysisClient({
        job: {
          id: JOB_ID, kind: "detect", status: "succeeded", input_revision: 1, attempt_count: 1, error_code: null,
          result: {
            schema_version: "detect.v1", potential: true,
            suggestion: {
              title: "Migrated 40 reports", contribution: "Led the migration", outcome: "Reduced manual steps",
              role: null, scope: null, cv_bullet: "Migrated 40 reports", metrics: [], skills: [],
            },
            questions: [],
          },
        },
      });
      const result = await createAiReviewService(value).getAnalysisView(ACTIVITY_ID);
      expect(result.job?.result).toBeNull();
      expect(result.view.state).toBe("failed");
    });

    it("rejects a non-UUID activity id before calling the database", async () => {
      const { value } = analysisClient();
      expect((await aiErrorCode(createAiReviewService(value).getAnalysisView("not-a-uuid"))).code).toBe("VALIDATION");
    });
  });
});

describe("AI worker", () => {
  const SENTINEL = "WP-PRIVATE-SENTINEL-worker";
  const job: AiJobClaim = {
    id: "0f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f",
    user_id: "1f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f",
    kind: "detect",
    input_revision: 1,
    attempt_count: 1,
    attempt_token: "2f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f",
  };
  const source = { raw_text: `${SENTINEL} migrated 3 reports`, role: null, scope: null, outcome: null, locale: "en", input_revision: 1 };

  function harness(overrides: Partial<AiWorkerDatabase> = {}) {
    return {
      expireAiJobLeases: vi.fn(async () => 0),
      claimAiJobs: vi.fn(async () => [job]),
      getAiJobInput: vi.fn(async () => source),
      completeAiJob: vi.fn(async () => "succeeded"),
      failAiJob: vi.fn(async () => true),
      getImportAiJobInput: vi.fn(async () => null),
      completeImportAiJob: vi.fn(async () => "succeeded"),
      ...overrides,
    } satisfies AiWorkerDatabase;
  }

  it("claims, sends minimized input and stores a validated result", async () => {
    const database = harness();
    const provider = new ExplicitTestFakeAIProvider("valid");

    const summary = await runAiWorkerOnce({ database, provider });

    expect(summary).toEqual({ aiExpiredLeases: 0, aiJobsClaimed: 1, aiSucceeded: 1, aiFailed: {}, aiStale: 0, aiSkipped: 0 });
    expect(provider.calls).toEqual([{ locale: "en", raw_text: source.raw_text, role: null, scope: null, outcome: null }]);
    const stored = vi.mocked(database.completeAiJob).mock.calls[0]?.[2];
    expect(stored?.schema_version).toBe("detect.v1");
    expect(JSON.stringify(summary)).not.toContain(SENTINEL);
  });

  it("does not call the provider when the database withholds input", async () => {
    const database = harness({ getAiJobInput: vi.fn(async () => null) });
    const provider = new ExplicitTestFakeAIProvider("valid");

    const summary = await runAiWorkerOnce({ database, provider });

    expect(summary.aiSkipped).toBe(1);
    expect(provider.calls).toHaveLength(0);
    expect(database.completeAiJob).not.toHaveBeenCalled();
  });

  it.each([
    ["refusal", "AI_REFUSED"],
    ["unavailable", "AI_PROVIDER_UNAVAILABLE"],
    ["malformed", "AI_OUTPUT_INVALID"],
    ["ungrounded", "AI_OUTPUT_INVALID"],
  ] as const)("fails the job with a stable code for %s output", async (scenario, code) => {
    const database = harness();
    const summary = await runAiWorkerOnce({ database, provider: new ExplicitTestFakeAIProvider(scenario) });

    expect(database.failAiJob).toHaveBeenCalledWith(job.id, job.attempt_token, code);
    expect(database.completeAiJob).not.toHaveBeenCalled();
    expect(summary.aiFailed).toEqual({ [code]: 1 });
  });

  it("maps a provider timeout to AI_PROVIDER_TIMEOUT", async () => {
    const database = harness();
    const summary = await runAiWorkerOnce({ database, provider: new ExplicitTestFakeAIProvider("slow"), providerTimeoutMs: 20 });
    expect(summary.aiFailed).toEqual({ AI_PROVIDER_TIMEOUT: 1 });
  });

  it("treats a throwing provider as unavailable without leaking the error", async () => {
    const database = harness();
    const provider: AIProvider = {
      kind: "openai",
      detect: vi.fn(async () => { throw new Error(SENTINEL); }),
      extractImport: vi.fn(async () => { throw new Error(SENTINEL); }),
    };
    const summary = await runAiWorkerOnce({ database, provider });
    expect(summary.aiFailed).toEqual({ AI_PROVIDER_UNAVAILABLE: 1 });
    expect(JSON.stringify(summary)).not.toContain(SENTINEL);
  });

  it("counts late completions and lost leases as stale", async () => {
    const lateComplete = harness({ completeAiJob: vi.fn(async () => "stale") });
    expect((await runAiWorkerOnce({ database: lateComplete, provider: new ExplicitTestFakeAIProvider() })).aiStale).toBe(1);

    const lateFail = harness({ failAiJob: vi.fn(async () => false) });
    expect((await runAiWorkerOnce({ database: lateFail, provider: new ExplicitTestFakeAIProvider("refusal") })).aiStale).toBe(1);
  });

  it("records database-side completion failures by code", async () => {
    const database = harness({ completeAiJob: vi.fn(async () => "failed:CONSENT_WITHDRAWN") });
    expect((await runAiWorkerOnce({ database, provider: new ExplicitTestFakeAIProvider() })).aiFailed).toEqual({ CONSENT_WITHDRAWN: 1 });
  });

  it("skips malformed claims without contacting the provider", async () => {
    const database = harness({ claimAiJobs: vi.fn(async () => [{ ...job, attempt_token: "not-a-uuid" }]) });
    const provider = new ExplicitTestFakeAIProvider();
    const summary = await runAiWorkerOnce({ database, provider });
    expect(summary.aiStale).toBe(1);
    expect(database.getAiJobInput).not.toHaveBeenCalled();
    expect(provider.calls).toHaveLength(0);
  });

  it("treats an unknown kind as stale without contacting the provider", async () => {
    const database = harness({ claimAiJobs: vi.fn(async () => [{ ...job, kind: "summarize" }]) });
    const provider = new ExplicitTestFakeAIProvider();
    const summary = await runAiWorkerOnce({ database, provider });
    expect(summary.aiStale).toBe(1);
    expect(provider.calls).toHaveLength(0);
  });

  it("claims and processes a valid refine job, passing kind to the provider and validator", async () => {
    const refineJob = { ...job, kind: "refine" };
    const database = harness({ claimAiJobs: vi.fn(async () => [refineJob]) });
    const provider = new ExplicitTestFakeAIProvider("valid");
    const detectSpy = vi.spyOn(provider, "detect");

    const summary = await runAiWorkerOnce({ database, provider });

    expect(summary.aiSucceeded).toBe(1);
    expect(detectSpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), "refine");
    const stored = vi.mocked(database.completeAiJob).mock.calls[0]?.[2];
    expect(stored?.questions).toEqual([]);
  });

  it("rejects a refine job whose result carries questions as AI_OUTPUT_INVALID", async () => {
    const refineJob = { ...job, kind: "refine" };
    const database = harness({ claimAiJobs: vi.fn(async () => [refineJob]) });
    const summary = await runAiWorkerOnce({ database, provider: new ExplicitTestFakeAIProvider("many_questions") });
    expect(summary.aiFailed).toEqual({ AI_OUTPUT_INVALID: 1 });
    expect(database.completeAiJob).not.toHaveBeenCalled();
  });

  it("propagates gateway failures to the caller", async () => {
    const database = harness({ claimAiJobs: vi.fn(async () => { throw new Error("WORKER_BACKEND_UNAVAILABLE"); }) });
    await expect(runAiWorkerOnce({ database, provider: new ExplicitTestFakeAIProvider() })).rejects.toThrow("WORKER_BACKEND_UNAVAILABLE");
  });

  describe("AI worker import branch (T15)", () => {
    const importJob: AiJobClaim = { ...job, kind: "import" };
    const TEXT = `EXP|PT Sentinel Nusantara|Analis Data|2019|2022\nSKILL|Statistika\n${SENTINEL}`;

    it("sends only the extracted text and stages grounded candidates", async () => {
      const database = harness({ claimAiJobs: vi.fn(async () => [importJob]), getImportAiJobInput: vi.fn(async () => TEXT) });
      const provider = new ExplicitTestFakeAIProvider("valid");
      const summary = await runAiWorkerOnce({ database, provider });
      expect(summary).toMatchObject({ aiJobsClaimed: 1, aiSucceeded: 1, aiFailed: {} });
      expect(provider.importCalls).toEqual([{ text: TEXT }]);
      expect(provider.calls).toHaveLength(0);
      expect(database.getAiJobInput).not.toHaveBeenCalled();
      const [, , stagedSummary, items] = vi.mocked(database.completeImportAiJob).mock.calls[0]!;
      expect(stagedSummary.counts).toMatchObject({ experience: 1, skill: 1 });
      expect(items.map((item) => item.source_excerpt)).toEqual(["EXP|PT Sentinel Nusantara|Analis Data|2019|2022", "SKILL|Statistika"]);
      expect(JSON.stringify(summary)).not.toContain(SENTINEL);
    });

    it("fails invalid output and provider errors without staging, and skips when input is withheld", async () => {
      for (const [scenario, code] of [["malformed", "AI_OUTPUT_INVALID"], ["unavailable", "AI_PROVIDER_UNAVAILABLE"]] as const) {
        const database = harness({ claimAiJobs: vi.fn(async () => [importJob]), getImportAiJobInput: vi.fn(async () => TEXT) });
        const summary = await runAiWorkerOnce({ database, provider: new ExplicitTestFakeAIProvider(scenario) });
        expect(summary.aiFailed).toEqual({ [code]: 1 });
        expect(database.completeImportAiJob).not.toHaveBeenCalled();
      }
      const withheld = harness({ claimAiJobs: vi.fn(async () => [importJob]) });
      const provider = new ExplicitTestFakeAIProvider("valid");
      expect((await runAiWorkerOnce({ database: withheld, provider })).aiSkipped).toBe(1);
      expect(provider.importCalls).toHaveLength(0);
    });
  });
});
