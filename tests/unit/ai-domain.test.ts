import { describe, expect, it } from "vitest";

import { ACHIEVEMENT_FIELD_LIMITS } from "@/domain/achievement/contracts";
import { toAnalysisView, type ToAnalysisViewInput } from "@/domain/ai/analysis-view";
import { suggestionToDraftFields } from "@/domain/ai/apply-mapping";
import {
  AI_CONSENT_VERSION,
  AI_ERROR_CODES,
  AI_JOB_KINDS,
  AI_LEASE_SECONDS,
  AI_MAX_ATTEMPTS,
  AI_PROVIDER_TIMEOUT_MS,
  AI_REVIEW_ERROR_CODES,
} from "@/domain/ai/contracts";
import {
  DETECT_LIMITS,
  detectResultJsonSchema,
  detectResultSchema,
  validateDetectResult,
  type DetectResult,
} from "@/domain/ai/detect-result";
import { buildDetectInput } from "@/domain/ai/minimize";

const sampleSuggestion: DetectResult = {
  schema_version: "detect.v1",
  potential: true,
  suggestion: {
    title: "Migrated 3 reports",
    contribution: "Led the migration",
    outcome: "Reduced manual steps",
    role: null,
    scope: null,
    cv_bullet: "Migrated 3 reports",
    metrics: [],
    skills: [],
  },
  questions: [{ field: "outcome", text: "What was the outcome?" }],
};

describe("toAnalysisView", () => {
  const noPotentialResult: DetectResult = { schema_version: "detect.v1", potential: false, suggestion: null, questions: [] };

  function base(overrides: Partial<ToAnalysisViewInput> = {}): ToAnalysisViewInput {
    return {
      activity: { revision: 1, role: null, scope: null, outcome: null },
      job: null,
      review: null,
      consent: true,
      derivedAchievement: null,
      ...overrides,
    };
  }

  it("is none without a job", () => {
    expect(toAnalysisView(base()).state).toBe("none");
  });

  it("is stale when the job's input revision is behind the activity's current revision", () => {
    const view = toAnalysisView(base({
      activity: { revision: 2, role: null, scope: null, outcome: null },
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: sampleSuggestion },
    }));
    expect(view.state).toBe("stale");
    expect(view.canApply).toBe(false);
    expect(view.canRetry).toBe(false);
  });

  it("reflects queued and running without claiming a result", () => {
    const queued = toAnalysisView(base({ job: { id: "j1", kind: "detect", status: "queued", inputRevision: 1, attemptCount: 0, errorCode: null, result: null } }));
    expect(queued.state).toBe("queued");
    const running = toAnalysisView(base({ job: { id: "j1", kind: "detect", status: "running", inputRevision: 1, attemptCount: 1, errorCode: null, result: null } }));
    expect(running.state).toBe("running");
  });

  it("allows retry only under 3 attempts and with current consent", () => {
    const underLimit = toAnalysisView(base({ job: { id: "j1", kind: "detect", status: "failed", inputRevision: 1, attemptCount: 2, errorCode: "AI_UNAVAILABLE", result: null } }));
    expect(underLimit.state).toBe("failed");
    expect(underLimit.canRetry).toBe(true);

    const atLimit = toAnalysisView(base({ job: { id: "j1", kind: "detect", status: "failed", inputRevision: 1, attemptCount: 3, errorCode: "AI_UNAVAILABLE", result: null } }));
    expect(atLimit.canRetry).toBe(false);

    const noConsent = toAnalysisView(base({
      consent: false,
      job: { id: "j1", kind: "detect", status: "failed", inputRevision: 1, attemptCount: 1, errorCode: "AI_UNAVAILABLE", result: null },
    }));
    expect(noConsent.canRetry).toBe(false);
  });

  it("treats a succeeded job with no result as failed (re-validation failure)", () => {
    const view = toAnalysisView(base({ job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: null } }));
    expect(view.state).toBe("failed");
  });

  it("is no_potential for a succeeded job without a suggestion", () => {
    const view = toAnalysisView(base({ job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: noPotentialResult } }));
    expect(view.state).toBe("no_potential");
    expect(view.canApply).toBe(false);
  });

  it("is suggestion with an applyable state when nothing blocks it", () => {
    const view = toAnalysisView(base({ job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: sampleSuggestion } }));
    expect(view.state).toBe("suggestion");
    expect(view.canApply).toBe(true);
    expect(view.applyBlockReason).toBeNull();
  });

  it("filters visibleQuestions to fields still empty on the activity", () => {
    const filled = toAnalysisView(base({
      activity: { revision: 1, role: null, scope: null, outcome: "Already answered" },
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: sampleSuggestion },
    }));
    expect(filled.visibleQuestions).toEqual([]);
  });

  it("hides questions after skip or answer", () => {
    const skipped = toAnalysisView(base({
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: sampleSuggestion },
      review: { state: "open", questionsSkippedAt: "2026-09-28T00:00:00Z", answeredAt: null, appliedAchievementId: null, appliedAchievementRevision: null },
    }));
    expect(skipped.visibleQuestions).toEqual([]);
  });

  it("is suppressed once dismissed, and apply is blocked", () => {
    const view = toAnalysisView(base({
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: sampleSuggestion },
      review: { state: "dismissed", questionsSkippedAt: null, answeredAt: null, appliedAchievementId: null, appliedAchievementRevision: null },
    }));
    expect(view.state).toBe("suppressed");
    expect(view.canApply).toBe(false);
    expect(view.applyBlockReason).toBe("AI_SUGGESTION_DISMISSED");
  });

  it("is applied once the review recorded an apply", () => {
    const view = toAnalysisView(base({
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: sampleSuggestion },
      review: { state: "applied", questionsSkippedAt: null, answeredAt: null, appliedAchievementId: "ach1", appliedAchievementRevision: 1 },
      derivedAchievement: { id: "ach1", revision: 1, status: "draft", appliedRevision: 1 },
    }));
    expect(view.state).toBe("applied");
  });

  it("blocks apply when the derived achievement is confirmed or dismissed", () => {
    const confirmed = toAnalysisView(base({
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: sampleSuggestion },
      derivedAchievement: { id: "ach1", revision: 2, status: "confirmed", appliedRevision: 1 },
    }));
    expect(confirmed.canApply).toBe(false);
    expect(confirmed.applyBlockReason).toBe("ACHIEVEMENT_CONFIRMED");

    const dismissed = toAnalysisView(base({
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: sampleSuggestion },
      derivedAchievement: { id: "ach1", revision: 2, status: "dismissed", appliedRevision: 1 },
    }));
    expect(dismissed.applyBlockReason).toBe("ACHIEVEMENT_DISMISSED");
  });

  it("blocks apply on a draft edited since the last apply, allows an untouched one even from an older applied revision", () => {
    const edited = toAnalysisView(base({
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 2, attemptCount: 1, errorCode: null, result: sampleSuggestion },
      activity: { revision: 2, role: null, scope: null, outcome: null },
      derivedAchievement: { id: "ach1", revision: 2, status: "draft", appliedRevision: 1 },
    }));
    expect(edited.applyBlockReason).toBe("DRAFT_EDITED");

    const untouched = toAnalysisView(base({
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 2, attemptCount: 1, errorCode: null, result: sampleSuggestion },
      activity: { revision: 2, role: null, scope: null, outcome: null },
      derivedAchievement: { id: "ach1", revision: 1, status: "draft", appliedRevision: 1 },
    }));
    expect(untouched.canApply).toBe(true);
    expect(untouched.applyBlockReason).toBeNull();
  });

  it("requires consent to apply even when the suggestion is otherwise applyable", () => {
    const view = toAnalysisView(base({
      consent: false,
      job: { id: "j1", kind: "detect", status: "succeeded", inputRevision: 1, attemptCount: 1, errorCode: null, result: sampleSuggestion },
    }));
    expect(view.canApply).toBe(false);
    expect(view.applyBlockReason).toBe("CONSENT_REQUIRED");
  });
});

describe("suggestionToDraftFields", () => {
  function result(overrides: Partial<NonNullable<DetectResult["suggestion"]>> = {}): DetectResult {
    return {
      schema_version: "detect.v1",
      potential: true,
      suggestion: {
        title: "Migrated 3 reports",
        contribution: "Led the migration",
        outcome: "Reduced manual steps",
        role: "Tech lead",
        scope: "Reporting pipeline",
        cv_bullet: "Migrated 3 reports to the new pipeline",
        metrics: [{ label: "Reports migrated", value: 3, unit: "reports", baseline: null }],
        skills: ["Data migration"],
        ...overrides,
      },
      questions: [],
    };
  }

  it("maps title/contribution/scope/outcome/cv_bullet directly and uses the activity's occurred_on", () => {
    const mapped = suggestionToDraftFields(result(), { occurredOn: "2026-09-20" });
    expect(mapped).toEqual({
      title: "Migrated 3 reports",
      contribution: "Led the migration",
      scope: "Reporting pipeline",
      outcome: "Reduced manual steps",
      cvBullet: "Migrated 3 reports to the new pipeline",
      achievedOn: "2026-09-20",
      metrics: [{ label: "Reports migrated", value: 3, unit: "reports" }],
    });
  });

  it("drops a null baseline instead of keeping it as null", () => {
    const mapped = suggestionToDraftFields(result({ metrics: [{ label: "x", value: 1, unit: "u", baseline: null }] }), { occurredOn: "2026-09-20" });
    expect(mapped.metrics[0]).not.toHaveProperty("baseline");
  });

  it("keeps a numeric baseline", () => {
    const mapped = suggestionToDraftFields(result({ metrics: [{ label: "x", value: 2, unit: "u", baseline: 5 }] }), { occurredOn: "2026-09-20" });
    expect(mapped.metrics[0]).toEqual({ label: "x", value: 2, unit: "u", baseline: 5 });
  });

  it("does not include suggestion.role anywhere in the mapped draft (achievements has no role column)", () => {
    const mapped = suggestionToDraftFields(result({ role: "Tech lead" }), { occurredOn: "2026-09-20" });
    expect(Object.values(mapped)).not.toContain("Tech lead");
    expect(mapped).not.toHaveProperty("role");
  });

  it("throws for a nonpotential result with no suggestion", () => {
    const nonpotential: DetectResult = { schema_version: "detect.v1", potential: false, suggestion: null, questions: [] };
    expect(() => suggestionToDraftFields(nonpotential, { occurredOn: "2026-09-20" })).toThrow();
  });
});

describe("AI contracts", () => {
  it("pins the current AI consent version, lease bounds, and job kinds", () => {
    expect(AI_CONSENT_VERSION).toBe("ai-processing-v1");
    expect(AI_MAX_ATTEMPTS).toBe(3);
    expect(AI_LEASE_SECONDS).toBe(120);
    expect(AI_PROVIDER_TIMEOUT_MS).toBeLessThan(AI_LEASE_SECONDS * 1000);
    expect(AI_JOB_KINDS).toEqual(["detect", "refine"]);
  });

  it("keeps detect suggestion limits inside the Achievement draft limits", () => {
    expect(DETECT_LIMITS.title).toBeLessThanOrEqual(ACHIEVEMENT_FIELD_LIMITS.title);
    expect(DETECT_LIMITS.contribution).toBeLessThanOrEqual(ACHIEVEMENT_FIELD_LIMITS.contribution);
    expect(DETECT_LIMITS.outcome).toBeLessThanOrEqual(ACHIEVEMENT_FIELD_LIMITS.outcome);
    expect(DETECT_LIMITS.scope).toBeLessThanOrEqual(ACHIEVEMENT_FIELD_LIMITS.scope);
    expect(DETECT_LIMITS.cvBullet).toBeLessThanOrEqual(ACHIEVEMENT_FIELD_LIMITS.cvBullet);
    expect(DETECT_LIMITS.metricLabel).toBeLessThanOrEqual(ACHIEVEMENT_FIELD_LIMITS.metricLabel);
    expect(DETECT_LIMITS.metricUnit).toBeLessThanOrEqual(ACHIEVEMENT_FIELD_LIMITS.metricUnit);
    expect(DETECT_LIMITS.metrics).toBeLessThanOrEqual(ACHIEVEMENT_FIELD_LIMITS.metrics);
    expect(DETECT_LIMITS.skills).toBeLessThanOrEqual(ACHIEVEMENT_FIELD_LIMITS.skills);
  });

  it("keeps review error codes disjoint from worker error codes and correctly formed", () => {
    const errorCodePattern = /^[A-Z][A-Z0-9_]{0,63}$/;
    for (const code of AI_REVIEW_ERROR_CODES) {
      expect(code).toMatch(errorCodePattern);
      expect(AI_ERROR_CODES as readonly string[]).not.toContain(code);
    }
  });
});

describe("AI input minimization", () => {
  it("sends only the note, role, scope, outcome and locale", () => {
    const source = {
      raw_text: "Shipped the onboarding flow",
      role: "Engineer",
      scope: null,
      outcome: "Launched",
      locale: "id",
      id: "7c1a3f0e-0000-4000-8000-000000000001",
      user_id: "SENTINEL-USER-ID",
      display_name: "SENTINEL-NAME",
      email: "sentinel@example.test",
      project_title: "SENTINEL-PROJECT",
      organization: "SENTINEL-EMPLOYER",
      filename: "SENTINEL-EVIDENCE.pdf",
    };
    const input = buildDetectInput(source);

    expect(Object.keys(input).sort()).toEqual(["locale", "outcome", "raw_text", "role", "scope"]);
    expect(input).toEqual({ locale: "id", raw_text: "Shipped the onboarding flow", role: "Engineer", scope: null, outcome: "Launched" });
    expect(JSON.stringify(input)).not.toMatch(/SENTINEL|7c1a3f0e/);
  });

  it("falls back to English for an unsupported locale", () => {
    expect(buildDetectInput({ raw_text: "x", role: null, scope: null, outcome: null, locale: "fr" }).locale).toBe("en");
    expect(buildDetectInput({ raw_text: "x", role: null, scope: null, outcome: null, locale: null }).locale).toBe("en");
  });
});

describe("detect.v1 result", () => {
  const input = buildDetectInput({
    raw_text: "Led migration of 3 reports; cut weekly prep from 5 to 2 hours.",
    role: null,
    scope: null,
    outcome: null,
    locale: "en",
  });

  type Metric = { label: string; value: number; unit: string; baseline: number | null };
  type ValidResult = DetectResult & { suggestion: NonNullable<DetectResult["suggestion"]> };

  function valid(): ValidResult {
    return {
      schema_version: "detect.v1",
      potential: true,
      suggestion: {
        title: "Migrated weekly reports",
        contribution: "Led the migration of 3 reports.",
        outcome: "Weekly prep dropped from 5 to 2 hours.",
        role: null,
        scope: "3 reports",
        cv_bullet: "Migrated 3 reports, cutting weekly prep from 5 to 2 hours.",
        metrics: [{ label: "Weekly prep", value: 2, unit: "hours", baseline: 5 }] as Metric[],
        skills: ["Reporting"],
      },
      questions: [{ field: "role", text: "What was your role?" }],
    };
  }

  it("accepts a grounded structured result", () => {
    expect(validateDetectResult(valid(), input)).toEqual({ ok: true, result: valid() });
  });

  it("accepts routine activity without potential", () => {
    const routine = { schema_version: "detect.v1", potential: false, suggestion: null, questions: [] };
    expect(validateDetectResult(routine, input).ok).toBe(true);
  });

  it.each([
    ["unknown top-level key", { ...valid(), extra: 1 }],
    ["wrong version", { ...valid(), schema_version: "detect.v2" }],
    ["potential without suggestion", { ...valid(), suggestion: null }],
    ["no potential with suggestion", { ...valid(), potential: false }],
    ["no potential with questions", { schema_version: "detect.v1", potential: false, suggestion: null, questions: [{ field: "role", text: "Role?" }] }],
    ["four questions", { ...valid(), questions: [
      { field: "role", text: "a" }, { field: "scope", text: "b" }, { field: "outcome", text: "c" }, { field: "role", text: "d" },
    ] }],
    ["duplicate question field", { ...valid(), questions: [{ field: "role", text: "a" }, { field: "role", text: "b" }] }],
    ["blank title", { ...valid(), suggestion: { ...valid().suggestion, title: "   " } }],
    ["unknown suggestion key", { ...valid(), suggestion: { ...valid().suggestion, impact: "huge" } }],
    ["string metric value", { ...valid(), suggestion: { ...valid().suggestion, metrics: [{ label: "x", value: "2", unit: "h", baseline: null }] } }],
  ])("rejects %s", (_name, value) => {
    expect(validateDetectResult(value, input)).toEqual({ ok: false });
  });

  it("rejects metrics whose numbers are not written in the user's text", () => {
    const ungrounded = valid();
    ungrounded.suggestion.metrics = [{ label: "Adoption", value: 40, unit: "%", baseline: 5 }];
    expect(validateDetectResult(ungrounded, input)).toEqual({ ok: false });

    const inventedBaseline = valid();
    inventedBaseline.suggestion.metrics = [{ label: "Weekly prep", value: 2, unit: "hours", baseline: 9 }];
    expect(validateDetectResult(inventedBaseline, input)).toEqual({ ok: false });
  });

  it("grounds metrics written with Indonesian decimal or thousand separators", () => {
    const idInput = buildDetectInput({ raw_text: "Memproses 1.500 dokumen, akurasi naik ke 98,5 persen.", role: null, scope: null, outcome: null, locale: "id" });
    const result = valid();
    result.suggestion.title = "Memproses dokumen batch";
    result.suggestion.contribution = "Memproses seluruh dokumen batch.";
    result.suggestion.outcome = "Akurasi meningkat signifikan.";
    result.suggestion.scope = null;
    result.suggestion.cv_bullet = "Memproses dokumen batch dengan akurasi tinggi.";
    result.suggestion.metrics = [
      { label: "Dokumen", value: 1500, unit: "dokumen", baseline: null },
      { label: "Akurasi", value: 98.5, unit: "persen", baseline: null },
    ];
    expect(validateDetectResult(result, idInput).ok).toBe(true);
  });

  it("rejects a fabricated number in title, contribution, outcome or cv_bullet", () => {
    const fabricatedTitle = valid();
    fabricatedTitle.suggestion.title = "Migrated 40 weekly reports";
    expect(validateDetectResult(fabricatedTitle, input)).toEqual({ ok: false });

    const fabricatedOutcome = valid();
    fabricatedOutcome.suggestion.outcome = "Weekly prep dropped from 5 to 2 hours, a 40% cut";
    expect(validateDetectResult(fabricatedOutcome, input)).toEqual({ ok: false });

    const fabricatedBullet = valid();
    fabricatedBullet.suggestion.cv_bullet = "Migrated 3 reports for a team of 12 people";
    expect(validateDetectResult(fabricatedBullet, input)).toEqual({ ok: false });
  });

  it("accepts a number in suggestion text that only appears in role/scope/outcome input, not raw_text", () => {
    const withOutcome = buildDetectInput({ raw_text: "Led a migration project", role: null, scope: null, outcome: "Cut costs by 12 percent", locale: "en" });
    const result = valid();
    result.suggestion.title = "Led a migration project";
    result.suggestion.contribution = "Led the migration end to end.";
    result.suggestion.outcome = "Cut costs by 12 percent";
    result.suggestion.scope = null;
    result.suggestion.cv_bullet = "Led a migration that cut costs by 12 percent.";
    result.suggestion.metrics = [];
    expect(validateDetectResult(result, withOutcome).ok).toBe(true);
  });

  it("rejects a refine result that carries any questions", () => {
    const withQuestions = { ...valid(), questions: [] as const };
    expect(validateDetectResult(withQuestions, input, { kind: "refine" }).ok).toBe(true);
    expect(validateDetectResult(valid(), input, { kind: "refine" })).toEqual({ ok: false });
  });

  it("keeps the strict JSON Schema aligned with the Zod shape", () => {
    const zodKeys = Object.keys(valid()).sort();
    expect(detectResultSchema.safeParse(valid()).success).toBe(true);
    expect([...detectResultJsonSchema.required].sort()).toEqual(zodKeys);
    expect(Object.keys(detectResultJsonSchema.properties).sort()).toEqual(zodKeys);

    const suggestion = detectResultJsonSchema.properties.suggestion.anyOf[0];
    expect([...suggestion.required].sort()).toEqual(Object.keys(suggestion.properties).sort());
    expect(Object.keys(suggestion.properties).sort()).toEqual(Object.keys(valid().suggestion).sort());
    expect(suggestion.additionalProperties).toBe(false);
    expect(detectResultJsonSchema.additionalProperties).toBe(false);
    const metric = suggestion.properties.metrics.items;
    expect([...metric.required].sort()).toEqual(Object.keys(valid().suggestion.metrics[0] ?? {}).sort());
  });
});
