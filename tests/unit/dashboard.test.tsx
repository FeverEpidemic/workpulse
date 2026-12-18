import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dashboardLinks } from "@/domain/dashboard/links";
import type { DashboardData } from "@/domain/dashboard/contracts";
import { readAchievementQuery } from "@/domain/routes/achievement-filters";
import { readProjectQuery } from "@/domain/routes/project-filters";
import { sanitizeReturnTo } from "@/domain/routes/safe-return";
import { DashboardServiceError, createDashboardService } from "@/features/dashboard/dashboard-service";
import { DashboardView } from "@/features/dashboard/dashboard-view";
import { createFakeSupabase, type FakeResult } from "./helpers/fake-supabase";

describe("Dashboard source links", () => {
  const SKILL_ID = "70d2c57c-46e8-4cda-9b3b-c47f342099da";
  const RECORD_ID = "36bb2b54-ec81-4e20-9306-93798d993fea";

  function queryRecord(href: string): Record<string, string> {
    const url = new URL(href, "https://workpulse.invalid");
    return Object.fromEntries(url.searchParams.entries());
  }

  it("round-trips every list link through its URL reader and the safe-return allowlist", () => {
    const confirmedHref = dashboardLinks.confirmedAchievements();
    const missingEvidenceHref = dashboardLinks.missingEvidence();
    const skillHref = dashboardLinks.skill(SKILL_ID);
    const activeProjectsHref = dashboardLinks.activeProjects();
    const missingOutcomeHref = dashboardLinks.missingOutcome();

    expect(readAchievementQuery(queryRecord(confirmedHref)).filters).toEqual({
      status: "confirmed", project: "", evidence: "", skill: "",
    });
    expect(readAchievementQuery(queryRecord(missingEvidenceHref)).filters).toEqual({
      status: "confirmed", project: "", evidence: "missing", skill: "",
    });
    expect(readAchievementQuery(queryRecord(skillHref)).filters).toEqual({
      status: "confirmed", project: "", evidence: "", skill: SKILL_ID,
    });
    expect(readProjectQuery(queryRecord(activeProjectsHref)).filters).toEqual({ status: "active", outcome: "" });
    expect(readProjectQuery(queryRecord(missingOutcomeHref)).filters).toEqual({ status: "completed", outcome: "missing" });

    for (const href of [confirmedHref, missingEvidenceHref, skillHref, activeProjectsHref, missingOutcomeHref]) {
      expect(sanitizeReturnTo(href)).toBe(href);
    }
    for (const href of [
      dashboardLinks.activity(RECORD_ID),
      dashboardLinks.project(RECORD_ID),
      dashboardLinks.allActivity(),
      dashboardLinks.newActivity(),
      dashboardLinks.profile(),
    ]) {
      expect(sanitizeReturnTo(href)).toBe(href);
    }
  });
});

describe("Dashboard service", () => {
  const ACTOR_ID = "d8edc2e3-618e-4f23-a1de-e9ae18cb9740";
  const validSummary = {
    confirmed_achievement_count: 5,
    active_project_count: 1,
    demonstrated_skill_count: 2,
    missing_evidence_count: 4,
    completed_missing_outcome_count: 1,
    has_career_records: true,
  };

  interface ServiceOptions {
    user?: { id: string } | null;
    summary?: FakeResult;
    skills?: FakeResult;
    activity?: FakeResult<Record<string, unknown>[] | null>;
    projects?: FakeResult<Record<string, unknown>[] | null>;
    cvReview?: FakeResult;
  }

  function makeService(options: ServiceOptions = {}) {
    const fake = createFakeSupabase({
      user: options.user === undefined ? { id: ACTOR_ID } : options.user,
      rpc: {
        get_dashboard_summary: options.summary ?? { data: [validSummary], error: null },
        list_demonstrated_skills: options.skills ?? { data: [], error: null },
        get_cv_review_summary: options.cvReview ?? { data: [{ has_cv: true, review_count: 0, available_count: 0 }], error: null },
      },
      tables: {
        activities: () => options.activity ?? { data: [], error: null },
        projects: () => options.projects ?? { data: [], error: null },
      },
    });
    return { service: createDashboardService(fake.client), getUser: fake.getUser, rpc: fake.rpc, from: fake.from };
  }

  async function rejectedDashboardError(promise: Promise<unknown>): Promise<DashboardServiceError> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof DashboardServiceError) return error;
      throw error;
    }
    throw new Error("Expected a DashboardServiceError");
  }

  it("maps a missing summary row to sign-in recovery", async () => {
    const { service } = makeService({ summary: { data: [], error: null } });
    const error = await rejectedDashboardError(service.getDashboard());
    expect(error.code).toBe("UNAUTHENTICATED");
    expect(error.messageKey).toBe("auth.signInRequired");
  });

  it("maps RPC and invalid count failures to a safe unavailable error", async () => {
    const rpcFailure = await rejectedDashboardError(makeService({
      summary: { data: null, error: { message: "private database detail" } },
    }).service.getDashboard());
    expect(rpcFailure.code).toBe("UNAVAILABLE");
    expect(rpcFailure.message).not.toContain("private database detail");
    expect(rpcFailure.correlationId).toMatch(/^[0-9a-f-]{36}$/i);

    const invalidCount = await rejectedDashboardError(makeService({
      summary: { data: [{ ...validSummary, confirmed_achievement_count: -1 }], error: null },
    }).service.getDashboard());
    expect(invalidCount.code).toBe("UNAVAILABLE");
    expect(invalidCount.correlationId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("accepts PostgreSQL timestamptz offsets in active project rows", async () => {
    const project = { id: "4b9d2123-d0fd-4e0f-aec6-b30f59e8663d", title: "Active project", updated_at: "2026-09-26T15:29:56+00:00" };
    const result = await makeService({ projects: { data: [project], error: null } }).service.getDashboard();
    expect(result.activeProjects).toEqual([project]);
  });

  it("does not query with an absent session", async () => {
    const { service, rpc, from } = makeService({ user: null });
    const error = await rejectedDashboardError(service.getDashboard());
    expect(error.code).toBe("UNAUTHENTICATED");
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("maps the CV review summary into separate review and available counts", async () => {
    const { service, rpc } = makeService({ cvReview: { data: [{ has_cv: true, review_count: 3, available_count: 2 }], error: null } });
    const result = await service.getDashboard();
    expect(result.cvReview).toEqual({ hasCv: true, reviewCount: 3, availableCount: 2 });
    expect(rpc).toHaveBeenCalledWith("get_cv_review_summary");
    const withoutCv = await makeService({ cvReview: { data: [{ has_cv: false, review_count: 0, available_count: 5 }], error: null } }).service.getDashboard();
    expect(withoutCv.cvReview).toEqual({ hasCv: false, reviewCount: 0, availableCount: 5 });
  });

  it("treats a failing or malformed CV summary as unavailable and an empty one as signed out", async () => {
    const failing = await rejectedDashboardError(makeService({ cvReview: { data: null, error: { message: "private database detail" } } }).service.getDashboard());
    expect(failing.code).toBe("UNAVAILABLE");
    expect(failing.message).not.toContain("private database detail");
    const negative = await rejectedDashboardError(makeService({ cvReview: { data: [{ has_cv: true, review_count: -1, available_count: 0 }], error: null } }).service.getDashboard());
    expect(negative.code).toBe("UNAVAILABLE");
    const extra = await rejectedDashboardError(makeService({ cvReview: { data: [{ has_cv: true, review_count: 1, available_count: 0, title: "x" }], error: null } }).service.getDashboard());
    expect(extra.code).toBe("UNAVAILABLE");
    const empty = await rejectedDashboardError(makeService({ cvReview: { data: [], error: null } }).service.getDashboard());
    expect(empty.code).toBe("UNAUTHENTICATED");
  });
});

describe("T20 dashboard CV checks", () => {
  function data(over: Partial<DashboardData> = {}): DashboardData {
    return {
      summary: {
        confirmedAchievementCount: 4, activeProjectCount: 1, demonstratedSkillCount: 2, missingEvidenceCount: 0,
        completedMissingOutcomeCount: 0, hasCareerRecords: true,
      },
      cvReview: { hasCv: true, reviewCount: 0, availableCount: 0 },
      recentActivities: [],
      activeProjects: [],
      skills: [],
      ...over,
    };
  }

  const render = (value: DashboardData, locale: "en" | "id" = "en") =>
    renderToStaticMarkup(<DashboardView data={value} displayName="Ani" locale={locale} />);

  it("shows no CV check and keeps the empty message when both counts are zero", () => {
    const html = render(data());
    expect(html).not.toContain("/cv#");
    expect(html).toContain("No checks need attention.");
  });

  it("shows two separate checks with their own counts and links", () => {
    const html = render(data({ cvReview: { hasCv: true, reviewCount: 3, availableCount: 2 } }));
    expect(html).toContain("3 CV items need review.");
    expect(html).toContain("2 confirmed achievements are not on your CV.");
    expect(html).toContain('href="/cv#cv-review"');
    expect(html).toContain('href="/cv#cv-pool-achievements"');
    expect(html).not.toContain("No checks need attention.");
  });

  it("uses the singular form and hides a check whose count is zero", () => {
    const review = render(data({ cvReview: { hasCv: true, reviewCount: 1, availableCount: 0 } }));
    expect(review).toContain("1 CV item needs review.");
    expect(review).toContain('href="/cv#cv-review"');
    expect(review).not.toContain("/cv#cv-pool-achievements");
    const available = render(data({ cvReview: { hasCv: false, reviewCount: 0, availableCount: 1 } }));
    expect(available).toContain("1 confirmed achievement is not on your CV.");
    expect(available).not.toContain("/cv#cv-review");
  });

  it("keeps the existing checks beside the CV checks", () => {
    const html = render(data({
      summary: { ...data().summary, missingEvidenceCount: 2, completedMissingOutcomeCount: 1 },
      cvReview: { hasCv: true, reviewCount: 1, availableCount: 1 },
    }));
    expect(html).toContain("2 confirmed achievements have no ready evidence.");
    expect(html).toContain("1 completed project has no outcome.");
    expect(html.match(/<li><a[^>]*>/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });

  it("localizes both checks in Indonesian", () => {
    const html = render(data({ cvReview: { hasCv: true, reviewCount: 2, availableCount: 5 } }), "id");
    expect(html).toContain("2 item CV perlu ditinjau.");
    expect(html).toContain("5 pencapaian terkonfirmasi belum ada di CV Anda.");
  });
});
