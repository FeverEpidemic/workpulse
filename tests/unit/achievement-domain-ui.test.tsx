import { readFileSync } from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { decodeAchievementCursor, encodeAchievementCursor } from "@/domain/achievement/achievement-cursor";
import { buildFactualCvBullet } from "@/domain/achievement/cv-bullet";
import { parseAchievementMetrics } from "@/domain/achievement/metrics";
import { availableAchievementActions, nextAchievementStatus } from "@/domain/achievement/transition";
import {
  achievementListHref,
  EMPTY_ACHIEVEMENT_FILTERS,
  readAchievementQuery,
} from "@/domain/routes/achievement-filters";
import { AchievementSourceCard } from "@/features/achievement/achievement-source-card";
import { MetricsEditor } from "@/features/achievement/metrics-editor";
import { SkillTags } from "@/features/achievement/skill-tags";
import { t } from "@/i18n/messages";

describe("factual CV bullet", () => {
  it("preserves English and Indonesian text and trims only the edges", () => {
    expect(buildFactualCvBullet("  Built the intake flow", "Mengurangi waktu tunggu")).toEqual({ status: "ok", value: "Built the intake flow. Mengurangi waktu tunggu" });
  });

  it("uses one space after punctuation and does not duplicate identical outcome", () => {
    expect(buildFactualCvBullet("Built it.", "Reduced rework")).toEqual({ status: "ok", value: "Built it. Reduced rework" });
    expect(buildFactualCvBullet("Reduced rework", "Reduced rework")).toEqual({ status: "ok", value: "Reduced rework" });
  });

  it("does not truncate an over-limit result", () => {
    const result = buildFactualCvBullet("x".repeat(1_000), "y".repeat(1_100));
    expect(result.status).toBe("too_long");
    expect(result.value).toHaveLength(2_102);
  });
});

describe("achievement metrics", () => {
  it("accepts qualitative-free optional metric objects with negative decimals", () => {
    expect(parseAchievementMetrics([{ label: "Time", value: -1.5, unit: "hours", baseline: 2.25 }])).toEqual([
      { label: "Time", value: -1.5, unit: "hours", baseline: 2.25 },
    ]);
  });

  it("rejects additional keys and string numbers", () => {
    expect(() => parseAchievementMetrics([{ label: "x", value: "1", unit: "count" }])).toThrow();
    expect(() => parseAchievementMetrics([{ label: "x", value: 1, unit: "count", extra: true }])).toThrow();
  });

  it("rejects blank values without converting them to zero and accepts explicit zero or decimals", () => {
    expect(() => parseAchievementMetrics([{ label: "People", value: "", unit: "people" }])).toThrow();
    expect(() => parseAchievementMetrics([{ label: "People", value: "   ", unit: "people" }])).toThrow();
    expect(parseAchievementMetrics([])).toEqual([]);
    expect(parseAchievementMetrics([
      { label: "People", value: 0, unit: "people" },
      { label: "Hours", value: -1.25, unit: "hours" },
    ])).toEqual([
      { label: "People", value: 0, unit: "people" },
      { label: "Hours", value: -1.25, unit: "hours" },
    ]);
  });
});

describe("achievement lifecycle", () => {
  it("requires reopen before a dismissed achievement can confirm", () => {
    expect(nextAchievementStatus("dismissed", "confirm")).toBeNull();
    expect(nextAchievementStatus("dismissed", "reopen")).toBe("draft");
    expect(nextAchievementStatus("draft", "confirm")).toBe("confirmed");
    expect(nextAchievementStatus("confirmed", "save_changes")).toBe("confirmed");
    expect(availableAchievementActions("draft")).toEqual(["save_draft", "confirm", "dismiss"]);
    expect(availableAchievementActions("dismissed")).toContain("reopen");
    expect(availableAchievementActions("confirmed")).toContain("save_changes");
  });
});

describe("achievement cursor and URL", () => {
  it("keeps the nullable-date bucket explicit", () => {
    const dated = encodeAchievementCursor({ achievedOn: "2026-09-21", id: "00000000-0000-4000-8000-000000000001" });
    const empty = encodeAchievementCursor({ achievedOn: null, id: "00000000-0000-4000-8000-000000000002" });
    expect(decodeAchievementCursor(dated).bucket).toBe("dated");
    expect(decodeAchievementCursor(empty).bucket).toBe("null");
  });

  it("rejects duplicate or foreign filter values", () => {
    expect(readAchievementQuery("status=draft&status=confirmed").isValid).toBe(false);
    expect(readAchievementQuery("project=not-a-uuid").isValid).toBe(false);
    expect(readAchievementQuery("status=confirmed").filters.status).toBe("confirmed");
  });
});

describe("Achievement list filters", () => {
  const SKILL_ID = "70d2c57c-46e8-4cda-9b3b-c47f342099da";

  it("accepts missing evidence and a UUID skill filter", () => {
    expect(readAchievementQuery(`status=confirmed&evidence=missing&skill=${SKILL_ID}`).filters).toEqual({
      status: "confirmed",
      project: "",
      evidence: "missing",
      skill: SKILL_ID,
    });
  });

  it("rejects unsupported values, duplicates, and non-UUID skills independently", () => {
    expect(readAchievementQuery("evidence=yes")).toMatchObject({
      filters: { evidence: "" },
      errors: { evidence: "invalid" },
      isValid: false,
    });
    expect(readAchievementQuery("evidence=missing&evidence=missing").errors.evidence).toBe("invalid");
    expect(readAchievementQuery("skill=not-a-uuid")).toMatchObject({
      filters: { skill: "" },
      errors: { skill: "invalid" },
      isValid: false,
    });
    expect(readAchievementQuery(`skill=${SKILL_ID}&skill=${SKILL_ID}`).errors.skill).toBe("invalid");
  });

  it("writes filters in a stable order and omits empty values", () => {
    expect(achievementListHref({
      status: "confirmed",
      project: SKILL_ID,
      evidence: "missing",
      skill: SKILL_ID,
    }, "cursor-value")).toBe(
      `/achievements?status=confirmed&project=${SKILL_ID}&evidence=missing&skill=${SKILL_ID}&cursor=cursor-value`,
    );
    expect(achievementListHref(EMPTY_ACHIEVEMENT_FILTERS)).toBe("/achievements");
    expect(EMPTY_ACHIEVEMENT_FILTERS).toEqual({ status: "", project: "", evidence: "", skill: "" });
  });
});

describe("T16 S08 achievement provenance", () => {
  const EXCERPT = "ACH|Menurunkan waktu laporan dari 5 ke 2 jam|PT Contoh";
  const activity = {
    id: "8f14e45f-ea5e-4a0b-9c2b-000000000001", raw_text: "Catatan aktivitas asli", revision: 3, occurred_on: "2026-09-01",
    role: null, scope: null, outcome: null, experience_id: null, project_id: null,
  } as never;

  function render(locale: "en" | "id", achievement: { origin: "manual" | "activity" | "import"; source_excerpt: string | null; source_activity_revision: number | null }, source: typeof activity | null) {
    return renderToStaticMarkup(<AchievementSourceCard locale={locale} achievement={achievement} activity={source} detailReturn="/achievements/x" />);
  }

  it.each(["en", "id"] as const)("labels an imported achievement as imported from the CV with its excerpt (%s)", (locale) => {
    const html = render(locale, { origin: "import", source_excerpt: EXCERPT, source_activity_revision: null }, null);
    expect(html).toContain(t(locale, "achievement.importedFromCv"));
    expect(html).toContain(t(locale, "achievement.importedHelp"));
    expect(html).toContain(t(locale, "achievement.sourceExcerpt"));
    expect(html).toContain("Menurunkan waktu laporan");
    expect(html).not.toContain(t(locale, "achievement.sourceUnavailable"));
    expect(html).not.toContain("/activity/");
  });

  it("keeps the retained-excerpt notice for an activity achievement whose activity was deleted", () => {
    const html = render("en", { origin: "activity", source_excerpt: "Catatan lama", source_activity_revision: 2 }, null);
    expect(html).toContain(t("en", "achievement.sourceUnavailable"));
    expect(html).toContain(t("en", "achievement.source"));
    expect(html).not.toContain(t("en", "achievement.importedFromCv"));
  });

  it("keeps the activity view unchanged, including the changed-source warning", () => {
    const html = render("en", { origin: "activity", source_excerpt: "Catatan lama", source_activity_revision: 2 }, activity);
    expect(html).toContain("Catatan aktivitas asli");
    expect(html).toContain(t("en", "achievement.sourceChanged"));
    expect(html).toContain("/activity/8f14e45f-ea5e-4a0b-9c2b-000000000001");
    expect(html).not.toContain(t("en", "achievement.sourceUnavailable"));
  });

  it("renders nothing for a manual achievement without a source", () => {
    expect(render("en", { origin: "manual", source_excerpt: null, source_activity_revision: null }, null)).toBe("");
  });
});

describe("UI01 MetricsEditor tokens", () => {
  it("uses defined border-default and subtle background tokens", () => {
    const html = renderToStaticMarkup(
      <MetricsEditor locale="en" initialValue={[{ label: "Hours saved", value: 4, unit: "hours" }]} />,
    );
    expect(html).toContain("border-[var(--color-border-default)]");
    expect(html).toContain("bg-[var(--color-bg-subtle)]");
    expect(html).not.toContain("border-[var(--color-border)]");
  });

  it("keeps SkillTags accessible ARIA structure while enlarging touch targets", () => {
    const html = renderToStaticMarkup(
      <SkillTags locale="en" value={["SQL", "Go"]} onChange={() => undefined} />,
    );
    expect(html).toContain('<span class="ui-badge skill-tag-chip">SQL<button type="button" class="skill-tag-remove" aria-label="Remove SQL">×</button></span>');
    expect(html).toContain('<span class="ui-badge skill-tag-chip">Go<button type="button" class="skill-tag-remove" aria-label="Remove Go">×</button></span>');
  });

  it("enforces Fase 3 layout filters, dashboard hover, and 44px disclosure/touch CSS rules", () => {
    const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8").replaceAll("\r\n", "\n");
    const achievementsPage = readFileSync(
      path.join(process.cwd(), "src/app/(workspace)/achievements/page.tsx"),
      "utf8",
    );
    expect(achievementsPage).toContain('className="workspace-filter-form workspace-filter-form--single"');
    expect(css).toContain(".workspace-filter-form.workspace-filter-form--single {\n  grid-template-columns: minmax(0, 22rem) auto;");
    expect(css).toContain(".dashboard-row:not(:has(> time)) {\n  grid-template-columns: minmax(0, 1fr);\n}");
    expect(css).toContain(".dashboard-row:hover span,");
    expect(css).not.toContain(".dashboard-row:hover .dashboard-row span");
    expect(css).toContain(".skill-tag-remove {\n  display: inline-flex;\n  min-width: var(--touch-target-min);\n  min-height: var(--touch-target-min);");
    expect(css).toContain(".import-excerpt summary {\n  cursor: pointer;\n  min-height: var(--touch-target-min);\n  align-content: center;");
    expect(css).toContain(".cv-pool summary {\n  cursor: pointer;\n  min-height: var(--touch-target-min);\n  align-content: center;");
    expect(css).not.toMatch(/\.cv-pool summary\s*\{[^}]*display:\s*flex/);
    expect(css).not.toMatch(/\.import-excerpt summary\s*\{[^}]*display:\s*flex/);
    expect(css).toContain(".import-radio,\n.import-checkbox {\n  display: inline-flex;\n  align-items: center;\n  gap: var(--space-2);\n  min-height: var(--touch-target-min);");
    expect(css).toContain(".auth-inline-button {\n  display: inline-flex;\n  min-height: var(--touch-target-min);");
    expect(css).toContain(".landing-text-link {\n  box-sizing: border-box;\n  min-height: calc(var(--touch-target-min) + 2px);");
  });
});
