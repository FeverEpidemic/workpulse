import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/features/import/actions", () => ({ cancelImportAction: vi.fn(), retryImportAction: vi.fn() }));
vi.mock("@/features/ai/actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/ai/actions")>()),
  setAiConsentAction: vi.fn(),
}));

import type { AnalysisState, ApplyBlockReason } from "@/domain/ai/analysis-view";
import type { DetectResult } from "@/domain/ai/detect-result";
import { parseAiUsageRows, type AiUsageWindow } from "@/domain/ai/usage";
import { toImportView, type ImportBatchRow } from "@/domain/import/import-view";
import { ActivityAnalysisPanel } from "@/features/ai/activity-analysis-panel";
import { mapAiDatabaseError } from "@/features/ai/ai-errors";
import { formatAiResetTime } from "@/features/ai/ai-limit-notice";
import type { AnalysisViewPayload } from "@/features/ai/ai-review-service";
import { AiSuggestionAside } from "@/features/ai/ai-suggestion-aside";
import { mapImportDatabaseError } from "@/features/import/import-errors";
import { ImportStart } from "@/features/import/import-start";

describe("ActivityAnalysisPanel", () => {
  const ACTIVITY_ID = "11111111-1111-4111-8111-111111111111";
  const JOB_ID = "22222222-2222-4222-8222-222222222222";
  const ACHIEVEMENT_ID = "33333333-3333-4333-8333-333333333333";
  const SOURCE = "Cut the nightly reconciliation run from four hours to forty minutes.";

  const RESULT: DetectResult = {
    schema_version: "detect.v1",
    potential: true,
    suggestion: {
      title: "Faster reconciliation",
      contribution: "Reworked the nightly reconciliation run.",
      outcome: "Runtime fell from four hours to forty minutes.",
      role: null,
      scope: null,
      cv_bullet: "Cut nightly reconciliation from 4h to 40m.",
      metrics: [],
      skills: ["SQL", "Performance tuning"],
    },
    questions: [{ field: "role", text: "What was your role?" }, { field: "outcome", text: "What changed afterwards?" }],
  };

  function payload(state: AnalysisState, over: {
    status?: "queued" | "running" | "succeeded" | "failed";
    attempt?: number;
    errorCode?: string | null;
    canRetry?: boolean;
    canApply?: boolean;
    block?: ApplyBlockReason | null;
    result?: DetectResult | null;
    questions?: boolean;
    achievement?: AnalysisViewPayload["achievement"];
    usage?: AnalysisViewPayload["usage"];
  } = {}): AnalysisViewPayload {
    const status = over.status ?? (state === "queued" ? "queued" : state === "running" ? "running" : state === "failed" ? "failed" : "succeeded");
    return {
      activityRevision: 1,
      job: state === "none" ? null : {
        id: JOB_ID, kind: "detect", status, inputRevision: state === "stale" ? 0 : 1,
        attemptCount: over.attempt ?? 1, errorCode: over.errorCode ?? null,
        result: over.result === undefined ? (status === "succeeded" ? RESULT : null) : over.result,
      },
      achievement: over.achievement ?? null,
      view: {
        state,
        canRetry: over.canRetry ?? false,
        canApply: over.canApply ?? false,
        applyBlockReason: over.block ?? null,
        visibleQuestions: over.questions === false ? [] : (state === "suggestion" ? RESULT.questions : []),
      },
      usage: over.usage ?? null,
    };
  }

  const DAILY_LIMIT: NonNullable<AnalysisViewPayload["usage"]> = {
    dayUsed: 20, dayLimit: 20, monthUsed: 34, monthLimit: 200, limitReason: "daily", resetsAt: "2026-10-19T00:00:00Z",
  };

  function render(p: AnalysisViewPayload | null, options: { granted?: boolean; locale?: "en" | "id"; timeZone?: string } = {}): string {
    return renderToStaticMarkup(
      <ActivityAnalysisPanel
        locale={options.locale ?? "en"}
        activityId={ACTIVITY_ID}
        activityRevision={1}
        rawText={SOURCE}
        consent={{ granted: options.granted ?? true, profileRevision: 3 }}
        initialPayload={p}
        returnTo="/activity"
        timeZone={options.timeZone}
      />,
    );
  }

  it("offers Analyze with AI and labels the panel as AI without decoration", () => {
    const html = render(payload("none"));
    expect(html).toContain("Analyze with AI");
    expect(html).toContain("ui-badge");
    expect(html).toMatch(/>AI</);
    expect(html.toLowerCase()).not.toContain("gradient");
    expect(html.toLowerCase()).not.toContain("sparkle");
  });

  it("still offers Analyze when consent is missing (the dialog asks first)", () => {
    expect(render(payload("none"), { granted: false })).toContain("Analyze with AI");
  });

  it("shows Waiting to start as a status and makes no result claims while queued", () => {
    const html = render(payload("queued"));
    expect(html).toContain("Waiting to start");
    expect(html).toContain('role="status"');
    expect(html).not.toContain("Review as draft");
    expect(html).not.toContain("Faster reconciliation");
  });

  it("shows Analyzing while running", () => {
    const html = render(payload("running"));
    expect(html).toContain("Analyzing");
    expect(html).toContain('role="status"');
    expect(html).not.toContain("Review as draft");
  });

  it("keeps the source visible and offers Retry and manual creation when failed", () => {
    const html = render(payload("failed", { errorCode: "AI_PROVIDER_UNAVAILABLE", canRetry: true }));
    expect(html).toContain("unavailable");
    expect(html).toContain("Retry");
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*Retry/);
    expect(html).toContain("Create achievement manually");
    expect(html).toContain(SOURCE);
    expect(html).not.toContain("Review as draft");
  });

  it("disables Retry with a reason after three attempts", () => {
    const html = render(payload("failed", { attempt: 3, errorCode: "AI_UNAVAILABLE", canRetry: false }));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^<]*Retry/);
    expect(html).toContain("failed three times");
  });

  it("disables Retry with a consent reason when consent is missing", () => {
    const html = render(payload("failed", { attempt: 1, errorCode: "AI_TIMEOUT", canRetry: false }), { granted: false });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^<]*Retry/);
    expect(html).toContain("Allow AI processing");
  });

  it("says the activity changed when the analysis is stale", () => {
    const html = render(payload("stale"));
    expect(html).toContain("This activity changed after analysis");
    expect(html).toContain("Analyze again");
    expect(html).not.toContain("Faster reconciliation");
  });

  it("explains no potential without discarding the log entry", () => {
    const html = render(payload("no_potential", { result: { schema_version: "detect.v1", potential: false, suggestion: null, questions: [] } }));
    expect(html).toContain("No achievement detected. This activity stays in your log.");
  });

  it("shows the suggestion beside the source with questions, skip and review actions", () => {
    const html = render(payload("suggestion", { canApply: true }));
    expect(html).toContain("Faster reconciliation");
    expect(html).toContain("Cut nightly reconciliation from 4h to 40m.");
    expect(html).toContain(SOURCE);
    expect(html).toContain("What was your role?");
    expect(html).toContain("What changed afterwards?");
    expect(html).toContain("Answer");
    expect(html).toContain("Skip questions");
    expect(html).toContain("Save for later");
    expect(html).toContain("Review as draft");
    expect(html).toContain("Dismiss suggestion");
    expect(html).toContain("SQL");
  });

  it("hides questions once none are visible", () => {
    const html = render(payload("suggestion", { canApply: true, questions: false }));
    expect(html).not.toContain("Skip questions");
    expect(html).toContain("Review as draft");
  });

  it("turns the primary action into Open achievement when a confirmed one exists", () => {
    const html = render(payload("suggestion", {
      canApply: false, block: "ACHIEVEMENT_CONFIRMED", questions: false,
      achievement: { id: ACHIEVEMENT_ID, revision: 4, status: "confirmed", appliedRevision: 1 },
    }));
    expect(html).toContain("Open Achievement");
    expect(html).not.toContain("Review as draft");
    expect(html).toContain(`/achievements/${ACHIEVEMENT_ID}`);
  });

  it("offers Open achievement plus Review as draft when a refresh is allowed", () => {
    const html = render(payload("suggestion", {
      canApply: true, questions: false,
      achievement: { id: ACHIEVEMENT_ID, revision: 2, status: "draft", appliedRevision: 2 },
    }));
    expect(html).toContain("Open Achievement");
    expect(html).toContain("Review as draft");
  });

  it("shows a suppressed suggestion without apply controls", () => {
    const html = render(payload("suppressed", { block: "AI_SUGGESTION_DISMISSED" }));
    expect(html).toContain("dismissed");
    expect(html).not.toContain("Review as draft");
  });

  it("links to the draft when the suggestion was applied", () => {
    const html = render(payload("applied", { achievement: { id: ACHIEVEMENT_ID, revision: 2, status: "draft", appliedRevision: 2 } }));
    expect(html).toContain("Open Achievement");
    expect(html).not.toContain("Review as draft");
  });

  it("renders Indonesian copy", () => {
    const html = render(payload("none"), { locale: "id" });
    expect(html).toContain("Analisis dengan AI");
  });

  it("replaces Analyze with the daily limit, its reset time in the profile timezone, and the manual path", () => {
    const html = render(payload("none", { usage: DAILY_LIMIT }), { timeZone: "Asia/Jakarta" });
    expect(html).not.toContain("Analyze with AI");
    expect(html).toContain("AI analysis limit reached");
    expect(html).toContain("You&#x27;ve used today&#x27;s 20 AI analyses");
    expect(html).toContain("07:00");
    expect(html).toContain("Create achievement manually");
    expect(html).toContain("/achievements/new?");
  });

  it("names the monthly window and the shared capacity separately", () => {
    const monthly = render(payload("stale", { usage: { ...DAILY_LIMIT, monthUsed: 200, limitReason: "monthly", resetsAt: "2026-11-01T00:00:00Z" } }));
    expect(monthly).toContain("this month&#x27;s 200 AI analyses");
    expect(monthly).not.toContain("Analyze again");
    const capacity = render(payload("none", { usage: { ...DAILY_LIMIT, dayUsed: 2, limitReason: "capacity" } }));
    expect(capacity).toContain("paused for all pilot accounts");
  });

  it("hides Retry while limited but keeps the source and manual creation", () => {
    const html = render(payload("failed", { errorCode: "AI_PROVIDER_UNAVAILABLE", canRetry: true, usage: DAILY_LIMIT }));
    expect(html).not.toContain(">Retry<");
    expect(html).toContain("AI analysis limit reached");
    expect(html).toContain("Create achievement manually");
    expect(html).toContain(SOURCE);
  });

  it("keeps Analyze when usage is under the limit or unknown", () => {
    expect(render(payload("none", { usage: { ...DAILY_LIMIT, dayUsed: 19, limitReason: null, resetsAt: null } }))).toContain("Analyze with AI");
    expect(render(payload("none", { usage: null }))).toContain("Analyze with AI");
  });

  it("renders the limit in Indonesian", () => {
    expect(render(payload("none", { usage: DAILY_LIMIT }), { locale: "id" })).toContain("Batas analisis AI tercapai");
  });

  it("renders a loading status before the first payload arrives", () => {
    const html = render(null);
    expect(html).toContain('role="status"');
  });

  it("renders AiSuggestionAside read-only and labelled as not applied", () => {
    const html = renderToStaticMarkup(
      <AiSuggestionAside locale="en" suggestion={RESULT.suggestion!} blockReason="DRAFT_EDITED" />,
    );
    expect(html).toContain("AI suggestion (not applied)");
    expect(html).toContain("Faster reconciliation");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<form");
  });
});

describe("decision 0032 AI usage contract & S02 limits", () => {
  const row = (bucket: string, over: Record<string, unknown> = {}) => ({
    bucket, day_used: 0, day_limit: 20, month_used: 0, month_limit: 200, limit_reason: null, resets_at: null, ...over,
  });

  it("parses get_ai_usage rows and drops a reset time that has no blocking window", () => {
    const usage = parseAiUsageRows([
      row("analysis", { day_used: 20, limit_reason: "daily", resets_at: "2026-10-19T00:00:00+00:00" }),
      row("import", { day_limit: 3, month_limit: 5, resets_at: "2026-10-19T00:00:00+00:00" }),
    ]);
    expect(usage?.analysis).toEqual({
      dayUsed: 20, dayLimit: 20, monthUsed: 0, monthLimit: 200, limitReason: "daily", resetsAt: "2026-10-19T00:00:00+00:00",
    });
    expect(usage?.import.resetsAt).toBeNull();
  });

  it("treats a missing bucket or an unknown reason as unreadable", () => {
    expect(parseAiUsageRows([row("analysis")])).toBeNull();
    expect(parseAiUsageRows([row("analysis", { limit_reason: "weekly" }), row("import")])).toBeNull();
    expect(parseAiUsageRows(null)).toBeNull();
  });

  it("keeps an unlimited plan as null limits", () => {
    const usage = parseAiUsageRows([row("analysis", { day_limit: null, month_limit: null }), row("import", { day_limit: null })]);
    expect(usage?.analysis.dayLimit).toBeNull();
    expect(usage?.import.dayLimit).toBeNull();
  });

  it("maps the database refusals to stable service codes", () => {
    expect(mapAiDatabaseError({ code: "P0001", message: "AI_QUOTA_EXCEEDED" }).code).toBe("QUOTA_EXCEEDED");
    expect(mapAiDatabaseError({ code: "P0001", message: "AI_CAPACITY_EXCEEDED" }).code).toBe("CAPACITY_EXCEEDED");
    const importError = mapImportDatabaseError({ code: "P0001", message: "AI_QUOTA_EXCEEDED" });
    expect(importError.code).toBe("QUOTA_EXCEEDED");
    expect(importError.status).toBe(429);
    expect(mapImportDatabaseError({ code: "P0001", message: "AI_CAPACITY_EXCEEDED" }).messageKey).toBe("import.error.capacityExceeded");
  });

  it("formats the reset in the profile timezone and falls back to labelled UTC", () => {
    expect(formatAiResetTime("2026-10-19T00:00:00Z", "en", "Asia/Jakarta")).toContain("07:00");
    expect(formatAiResetTime("2026-10-19T00:00:00Z", "en", "Not/AZone")).toContain("UTC");
    expect(formatAiResetTime(null, "en")).toBe("");
  });

  describe("S02 import under the AI usage limit", () => {
    const consent = { granted: true, profileRevision: 2 };
    const now = new Date("2026-10-18T10:00:00Z");
    const limit: AiUsageWindow = {
      dayUsed: 3, dayLimit: 3, monthUsed: 3, monthLimit: 5, limitReason: "daily", resetsAt: "2026-10-19T00:00:00Z",
    };
    const failed: ImportBatchRow = {
      id: "8f14e45f-ea5e-4a0b-9c2b-000000000001", filename: "cv.pdf", status: "failed", stage: "extracting",
      error_code: "AI_PROVIDER_UNAVAILABLE", retry_count: 0, page_count: 2, expires_at: "2026-10-19T09:00:00Z",
      purged_at: null, created_at: "2026-10-18T09:00:00Z", revision: 3,
    };
    const render = (batch: ImportBatchRow | null, usage: AiUsageWindow | null) => renderToStaticMarkup(
      <ImportStart locale="en" initialView={toImportView({ batch, consent: true, now })} consent={consent} usage={usage} timeZone="Asia/Jakarta" />,
    );

    it("keeps the drop area and shows the limit on the AI card, so reading without AI stays open", () => {
      const html = render(null, limit);
      expect(html).toContain('class="import-dropzone"');
      expect(html).toContain("Upload and extract");
      expect(html).toContain("CV import limit reached");
      expect(html).toContain("You&#x27;ve used today&#x27;s 3 CV imports");
      expect(html).toContain("07:00");
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Use AI<\/button>/);
      expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Read without AI<\/button>/);
      expect(html).not.toMatch(/class="button-primary" href="\/settings\/profile\?mode=onboarding"/);
    });

    it("hides Retry on a retriable failure while limited", () => {
      const html = render(failed, limit);
      expect(html).toContain("CV import limit reached");
      expect(html).not.toContain(">Retry<");
      expect(html).toContain("Start manually");
    });

    it("keeps the normal chooser when usage is under the limit or unknown", () => {
      expect(render(null, { ...limit, dayUsed: 1, limitReason: null, resetsAt: null })).toContain("Upload and extract");
      expect(render(null, null)).toContain("Upload and extract");
    });
  });
});
