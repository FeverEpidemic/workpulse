import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("server-only", () => ({}));
vi.mock("@/features/import/actions", () => ({
  cancelImportAction: vi.fn(), retryImportAction: vi.fn(), commitImportAction: vi.fn(), updateImportItemAction: vi.fn(), validateImportAction: vi.fn(),
}));
vi.mock("@/features/ai/actions", () => ({ setAiConsentAction: vi.fn() }));

import { Dialog } from "@/components/ui/dialog";
import type { DashboardData } from "@/domain/dashboard/contracts";
import type { ProfileRow } from "@/domain/database-types";
import { toImportView, withConsentWithdrawn, type ImportBatchRow } from "@/domain/import/import-view";
import { toImportReviewView, type ImportReviewSnapshot, type ReviewItemRow } from "@/domain/import/review-view";
import { DashboardView } from "@/features/dashboard/dashboard-view";
import { ImportModeDialog } from "@/features/import/import-mode-dialog";
import { ImportReview } from "@/features/import/import-review";
import { ImportReviewCandidate, type CandidateHandlers } from "@/features/import/import-review-candidate";
import { chooseImportMode, ImportStart, importFailureKey, importUploadHeaders } from "@/features/import/import-start";
import { ProfileWorkspace } from "@/features/profile/profile-workspace";
import { t, type MessageKey } from "@/i18n/messages";

describe("T17 import entry points", () => {
  const emptyDashboard = { summary: { hasCareerRecords: false } } as unknown as DashboardData;

  function fakeClient() {
    const chain: Record<string, unknown> = {
      select: () => chain, eq: () => chain, order: () => chain, not: () => chain,
      then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null, count: 0 }),
    };
    return { from: () => chain };
  }

  const profile = {
    id: "b3604674-f6d4-4382-a253-ec8af2560a86", display_name: "Rina", locale: "en", timezone: "Asia/Jakarta", revision: 1,
    headline: null, summary: null, contact_email: null, phone: null, location: null, website: null,
    ai_consent_at: null, ai_consent_version: null, onboarding_completed_at: "2026-09-01T00:00:00Z",
  } as unknown as ProfileRow;

  it("links Import CV from the empty dashboard, in English and Indonesian, with no disabled placeholder", () => {
    const en = renderToStaticMarkup(<DashboardView data={emptyDashboard} displayName="Rina" locale="en" />);
    expect(en).toMatch(/<a class="button-secondary" href="\/onboarding\/import">Import CV<\/a>/);
    expect(en).not.toContain("not available yet");
    expect(en).not.toContain("dashboard-import-unavailable");
    const id = renderToStaticMarkup(<DashboardView data={emptyDashboard} displayName="Rina" locale="id" />);
    expect(id).toMatch(/<a class="button-secondary" href="\/onboarding\/import">Impor CV<\/a>/);
  });

  it("offers an Import CV card in S12 that opens S02 and places Career Records above AI consent and Delete Account", async () => {
    const element = await ProfileWorkspace({ client: fakeClient() as never, profile, userEmail: "rina@example.test", locale: "en" });
    const html = renderToStaticMarkup(element);
    expect(html).toContain("Import from a CV");
    expect(html).toMatch(/<a class="button-secondary inline-flex" href="\/onboarding\/import">Import CV<\/a>/);
    expect(html.indexOf('id="career-records-title"')).toBeLessThan(html.indexOf('id="ai-consent-title"'));
    expect(html.indexOf('id="ai-consent-title"')).toBeLessThan(html.indexOf(`>${t("en", "account.delete.title")}</h2>`));
    const id = renderToStaticMarkup(await ProfileWorkspace({ client: fakeClient() as never, profile, userEmail: "rina@example.test", locale: "id" }));
    expect(id).toContain("Impor dari CV");
    expect(id.indexOf('id="career-records-title"')).toBeLessThan(id.indexOf('id="ai-consent-title"'));
    expect(id.indexOf('id="ai-consent-title"')).toBeLessThan(id.indexOf(`>${t("id", "account.delete.title")}</h2>`));
  });
});

describe("T26 & T28 import mode dialog", () => {
  function render(locale: "en" | "id" = "en", extra: Partial<Parameters<typeof ImportModeDialog>[0]> = {}) {
    return renderToStaticMarkup(
      <ImportModeDialog
        open locale={locale} step="choose" granted={false} pending={null} error=""
        onCancel={vi.fn()} onChoose={vi.fn()} onBack={vi.fn()} onConfirmRules={vi.fn()} {...extra}
      />,
    );
  }

  it("puts the title first and makes it the initial focus target, not a choice", () => {
    const html = render();
    expect(html).toMatch(/<h2 id="[^"]+" tabindex="-1"[^>]*>How should we read your CV\?<\/h2>/);
    expect(html.indexOf("How should we read your CV?")).toBeLessThan(html.indexOf("<button"));
  });

  it("shows two labelled cards in a fixed order, With AI first", () => {
    const html = render();
    const sections = [...html.matchAll(/<section class="import-mode-option" aria-labelledby="([^"]+)">/g)];
    expect(sections).toHaveLength(2);
    for (const [, id] of sections) expect(html).toContain(`id="${id}"`);
    expect(html.indexOf("With AI")).toBeLessThan(html.indexOf("Without AI"));
    expect(html.indexOf("Use AI")).toBeLessThan(html.indexOf("Read without AI"));
  });

  it("gives both choices the same button variant and no recommendation badge", () => {
    const html = render();
    const choice = (label: string) => new RegExp(`<button[^>]*class="([^"]+)"[^>]*>${label}</button>`).exec(html)?.[1];
    expect(choice("Use AI")).toBe("button-secondary");
    expect(choice("Read without AI")).toBe("button-secondary");
    expect(html).not.toContain("button-primary");
    expect(html).not.toMatch(/recommended|disarankan|badge/i);
  });

  it("explains both paths symmetrically, says the AI permission also covers activity analysis, and offers cancel", () => {
    const html = render();
    expect(html).toContain("Your CV text is sent to an external AI provider. It finds experience, education, skills, certifications and achievements.");
    expect(html).toContain("This permission also covers activity analysis. You can withdraw it in Settings.");
    expect(html).toContain("Your CV text is read on the WorkPulse server using fixed rules. It finds experience, education and skills. You usually get fewer results.");
    expect(html).toContain("Either way, the file, its name and your other records are not sent. You review every result before it is saved.");
    expect(html).toMatch(/<button[^>]*class="ui-button-ghost"[^>]*>Cancel<\/button>/);
  });

  it("has the approved Indonesian copy", () => {
    const html = render("id");
    for (const text of ["Bagaimana CV Anda dibaca?", "Dengan AI", "Tanpa AI", "Pakai AI", "Baca tanpa AI", "Batal",
      "Izin ini juga berlaku untuk analisis aktivitas dan bisa dicabut di Pengaturan."]) {
      expect(html).toContain(text);
    }
  });

  it("shows a save error inside the dialog and a busy state on the chosen button only", () => {
    const html = render("en", { pending: "ai", error: "Could not save." });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Could not save.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"[^>]*>.*?Use AI<span class="sr-only">Saving…<\/span><\/button>/);
    expect(html).toContain("ui-loading-spinner");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Read without AI<\/button>/);
  });

  it("keeps the AI card honest when the AI import limit is reached", () => {
    const html = render("en", { aiNotice: <p>Limit reached</p> });
    expect(html).toContain("Limit reached");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Use AI<\/button>/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Read without AI<\/button>/);
  });

  describe("T28 confirmation before AI is turned off", () => {
    const aiOff = "This also turns off AI for activity analysis. You can turn it back on in Settings.";

    it("tells a user with consent that Read without AI turns AI off, and says nothing of it without consent", () => {
      const withConsent = render("en", { granted: true });
      expect(withConsent).toContain(aiOff);
      expect(withConsent.indexOf("Without AI")).toBeLessThan(withConsent.indexOf(aiOff));
      expect(withConsent.indexOf(aiOff)).toBeLessThan(withConsent.indexOf("Read without AI"));
      expect(render("en", { granted: false })).not.toContain(aiOff);
    });

    it("swaps the cards for a confirmation with a focusable heading and two equal buttons, Turn off first", () => {
      const html = render("en", { granted: true, step: "confirm" });
      expect(html).toMatch(/<h3 id="[^"]+" tabindex="-1"[^>]*>Turn off AI for your account\?<\/h3>/);
      expect(html).toContain("Your CV will be read without AI, and AI stops for activity analysis too. If an AI analysis is still running, its result is discarded. Your notes, drafts and achievements stay as they are. You can turn AI back on in Settings.");
      const choice = (label: string) => new RegExp(`<button[^>]*class="([^"]+)"[^>]*>${label}</button>`).exec(html)?.[1];
      expect(choice("Turn off AI and read CV")).toBe("button-secondary");
      expect(choice("Back")).toBe("button-secondary");
      expect(html.indexOf("Turn off AI and read CV")).toBeLessThan(html.indexOf(">Back<"));
      expect(html).not.toContain("button-primary");
      expect(html).not.toContain("Use AI");
      expect(html).not.toContain(t("en", "import.mode.shared"));
      expect(html).toContain("How should we read your CV?");
    });

    it("shows a withdraw error in the confirmation and a busy state on the confirm button only", () => {
      const html = render("en", { granted: true, step: "confirm", pending: "rules", error: "Reload to see the latest settings." });
      expect(html).toMatch(/<p role="alert"[^>]*>Reload to see the latest settings\.<\/p>/);
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"[^>]*>.*?Turn off AI and read CV<span class="sr-only">Saving…<\/span><\/button>/);
      expect(html).toContain("ui-loading-spinner");
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Back<\/button>/);
    });

    it("disables Cancel while a choice is being saved or uploaded, in both views", () => {
      const cancel = /<button[^>]*>Cancel<\/button>/;
      expect(render("en", { granted: true, step: "confirm", pending: "rules" }).match(cancel)?.[0]).toContain('disabled=""');
      expect(render("en", { pending: "ai" }).match(cancel)?.[0]).toContain('disabled=""');
      expect(render("en", { granted: true, step: "confirm" }).match(cancel)?.[0]).not.toContain("disabled");
      expect(render().match(cancel)?.[0]).not.toContain("disabled");
    });

    it("has the approved Indonesian confirmation", () => {
      const html = render("id", { granted: true, step: "confirm" });
      for (const text of ["Matikan AI untuk akun Anda?", "Matikan AI dan baca CV", "Kembali",
        "Kalau ada analisis AI yang masih berjalan, hasilnya dibuang."]) {
        expect(html).toContain(text);
      }
      expect(render("id", { granted: true })).toContain("Pilihan ini juga mematikan AI untuk analisis aktivitas.");
    });
  });

  describe("T26 Dialog primitive: focusTitle", () => {
    const dialog = (focusTitle?: boolean) => renderToStaticMarkup(
      <Dialog open onOpenChange={vi.fn()} title="Title" description="Body" focusTitle={focusTitle}><button type="button">Go</button></Dialog>,
    );

    it("makes the heading programmatically focusable only when asked", () => {
      expect(dialog(true)).toMatch(/<h2 id="[^"]+" tabindex="-1"/);
      expect(dialog()).not.toContain("tabindex");
      expect(dialog(false)).not.toContain("tabindex");
    });
  });

  it("has every T26 and T28 key in en and id without em dashes", () => {
    const T26_KEYS: MessageKey[] = [
      "import.mode.title", "import.mode.description", "import.mode.aiTitle", "import.mode.aiBody", "import.mode.aiConsent",
      "import.mode.aiAction", "import.mode.rulesTitle", "import.mode.rulesBody", "import.mode.rulesAction", "import.mode.shared",
      "import.rulesNote", "import.emptyBodyRules", "import.failed.IMPORT_RULES_FAILED",
    ];
    const T28_KEYS: MessageKey[] = [
      "import.disclosureChoice", "import.mode.rulesAiOff", "import.mode.confirmTitle", "import.mode.confirmBody",
      "import.mode.confirmAction", "import.mode.confirmBack",
    ];
    for (const key of [...T26_KEYS, ...T28_KEYS]) {
      for (const locale of ["en", "id"] as const) {
        const text = t(locale, key);
        expect(text, `${locale} ${key}`).not.toBe(key);
        expect(text.trim().length).toBeGreaterThan(0);
        expect(text).not.toContain("—");
      }
    }
    expect(t("en", "import.mode.aiAction")).toBe("Use AI");
    expect(t("id", "import.rulesNote")).toBe("Data ini dibaca tanpa AI. Cek nama perusahaan, jabatan, dan tanggal sebelum mengonfirmasi.");
    expect(t("en", "import.disclosureChoice")).toBe("With AI, your CV text is sent to an external AI provider. Without AI, WorkPulse reads it itself using fixed rules. The file, its name and your other records are never sent.");
    expect(t("id", "import.disclosureChoice")).toBe("Dengan AI, teks CV dikirim ke penyedia AI eksternal. Tanpa AI, WorkPulse membacanya sendiri dengan aturan tetap. File, nama file, dan data Anda yang lain tidak pernah dikirim.");
  });
});

describe("T17 & T26 S03 import review UI", () => {
  const BATCH = "8f14e45f-ea5e-4a0b-9c2b-000000000001";
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const OWNER = uuid(900);

  let counter = 0;
  function item(entity_type: ReviewItemRow["entity_type"], ordinal: number, payload: Record<string, unknown> | null, extra: Partial<ReviewItemRow> = {}): ReviewItemRow {
    counter += 1;
    return { id: uuid(counter), entity_type, ordinal, action: "create", target_id: null, confirm_requested: false, payload, source_excerpt: `EXCERPT ${entity_type} ${ordinal}`, revision: 1, ...extra };
  }

  function snapshot(items: ReviewItemRow[], extra: Partial<ImportReviewSnapshot> = {}): ImportReviewSnapshot {
    return {
      batch: { id: BATCH, filename: "cv.pdf", status: "review", stage: "done", error_code: null, revision: 5, commit_result: null },
      items, targets: { experience: [], education: [], certification: [], skill: [], achievement: [] }, errors: [],
      profile: { onboarded: true, current: {} }, ...extra,
    };
  }

  function render(snap: ImportReviewSnapshot, locale: "en" | "id" = "en") {
    return renderToStaticMarkup(<ImportReview locale={locale} snapshot={snap} ownerId={OWNER} defaults={{ locale, timezone: "UTC" }} manualHref="/settings/profile" />);
  }

  const experience = { organization: "PT Sentinel", role_title: "Analis", kind: "employment", start_date: "2019-01-01", start_precision: "year", end_date: null, end_precision: null, is_current: true, description: null };
  const achievement = { title: "Cut report time", contribution: null, outcome: null, cv_bullet: null, achieved_on: null, metrics: [] };

  it("shows groups with counts, excerpts, Create/Map/Skip as radios and a selectable map only for non-profile types", () => {
    counter = 0;
    const html = render(snapshot(
      [item("profile", 1, { headline: "Lead", selected_fields: [] }), item("experience", 1, experience), item("skill", 1, { name: "SQL" })],
      { targets: { experience: [], education: [], certification: [], achievement: [], skill: [{ id: uuid(700), label: "Kotlin", match: null }] } },
    ));
    expect(html).toContain("Review imported data");
    expect(html).toContain("<span>Experience</span><span class=\"import-group-count\">1</span>");
    expect(html).toContain("EXCERPT experience 1");
    expect(html.match(/type="radio"/g)).toHaveLength(2 + 3 + 3);
    expect(html).toContain("What should happen to this candidate?");
    expect(html).not.toContain("Confirm all");
    expect(html).not.toContain("Skip all");
    const profileArticle = html.split("<article").find((chunk) => chunk.includes("EXCERPT profile"))!;
    expect(profileArticle).not.toContain("Map to existing");
  });

  it("highlights a missing required field with text and aria wiring, and lists it in an error summary with a link", () => {
    counter = 0;
    const broken = item("experience", 1, { ...experience, role_title: null });
    const html = render(snapshot([broken], { errors: [{ item_id: broken.id, field: "role_title", code: "REQUIRED" }] }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Fix these before importing");
    expect(html).toContain(`href="#${broken.id}-role_title"`);
    expect(html).toContain(`aria-describedby="${broken.id}-role_title-error"`);
    expect(html).toContain(`id="${broken.id}-role_title-error"`);
    expect(html).toContain("This field is required.");
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("Required");
  });

  it("renders the same review in Indonesian", () => {
    counter = 0;
    const html = render(snapshot([item("experience", 1, experience)]), "id");
    expect(html).toContain("Tinjau data hasil impor");
    expect(html).toContain("Konfirmasi impor");
    expect(html).toContain("Lewati");
    expect(html).toContain("Petakan ke data yang ada");
  });

  it("keeps the confirm checkbox disabled with a visible reason until the achievement fields are saved, and never defaults it on", () => {
    counter = 0;
    const draft = item("achievement", 1, achievement);
    const ready = item("achievement", 2, { ...achievement, contribution: "Built", outcome: "Faster", achieved_on: "2024-05-01" });
    const html = render(snapshot([draft, ready]));
    const [draftHtml, readyHtml] = html.split("<article").filter((chunk) => chunk.includes("Confirm this achievement"));
    expect(draftHtml).toMatch(/type="checkbox"[^>]*disabled/);
    expect(draftHtml).toContain("To confirm, add and save: Contribution, Outcome, Achieved on.");
    const confirmBox = (chunk: string | undefined) => (chunk ?? "").match(/<input type="checkbox"[^>]*aria-describedby="[^"]*-confirm-help"[^>]*\/>/)![0];
    expect(confirmBox(readyHtml)).not.toContain("disabled");
    expect(confirmBox(readyHtml)).not.toContain("checked");
    expect(confirmBox(draftHtml)).not.toContain("checked");
  });

  it("explains every reason the final button is disabled and offers a single primary action", () => {
    counter = 0;
    const broken = item("skill", 1, { name: "" });
    const html = render(snapshot([broken], { errors: [{ item_id: broken.id, field: "name", code: "REQUIRED" }] }));
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-describedby="import-commit-reasons"[^>]*>Confirm import<\/button>|<button[^>]*aria-describedby="import-commit-reasons"[^>]*disabled[^>]*>Confirm import<\/button>/);
    expect(html).toContain("1 selected candidate(s) need fixing.");
    expect(html.match(/class="button-primary"/g) ?? []).toHaveLength(1);
    const clean = render(snapshot([item("skill", 1, { name: "Go" })]));
    expect(clean).not.toMatch(/<button[^>]*disabled[^>]*>Confirm import/);
    expect(clean).not.toContain("import-commit-reasons");
  });

  it("shows the onboarding section only for a provisional account, never prefilled with the placeholder", () => {
    counter = 0;
    const provisional = snapshot([item("profile", 1, { display_name: "Pending onboarding", headline: "Lead", selected_fields: [] }), item("skill", 1, { name: "Go" })], { profile: { onboarded: false, current: {} } });
    const html = render(provisional);
    expect(html).toContain("Your details");
    expect(html).toContain('id="import-onboarding-name"');
    expect(html).not.toContain('value="Pending onboarding"');
    expect(html).toContain("Enter your name to finish getting started.");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Confirm import/);

    counter = 0;
    const named = snapshot([item("profile", 1, { display_name: "Rina Sari", selected_fields: [] })], { profile: { onboarded: false, current: {} } });
    expect(render(named)).toContain('value="Rina Sari"');
    counter = 0;
    expect(render(snapshot([item("skill", 1, { name: "Go" })]))).not.toContain("Your details");
  });

  it("renders committed results from the stored commit result, or no numbers for a legacy batch", () => {
    counter = 0;
    const counts = Object.fromEntries(["profile", "experience", "education", "certification", "skill", "achievement"].map((type) => [type, { created: 0, mapped: 0, skipped: 0 }]));
    counts.experience = { created: 2, mapped: 0, skipped: 0 };
    counts.skill = { created: 1, mapped: 1, skipped: 1 };
    const stored = { schema_version: "import-commit.v1" as const, counts: counts as never, confirmed_achievements: 1, profile_fields_applied: 0, onboarding_completed: true };
    const base = snapshot([]);
    const html = render({ ...base, batch: { ...base.batch, status: "committed", commit_result: stored } });
    expect(html).toContain("Import saved");
    expect(html).toContain("Experience: 2 created · 0 mapped · 0 skipped");
    expect(html).toContain("Skills: 1 created · 1 mapped · 1 skipped");
    expect(html).toContain("Confirmed achievements: 1");
    expect(html).toMatch(/class="button-primary" href="\/dashboard">Open dashboard/);
    const legacy = render({ ...base, batch: { ...base.batch, status: "committed" } });
    expect(legacy).toContain("Your selected records were added to your workspace.");
    expect(legacy).not.toContain("created");
  });

  it("handles empty, failed, cancelled and still-processing batches with the right actions", () => {
    const base = snapshot([]);
    const empty = render(base);
    expect(empty).toContain("Nothing to review");
    expect(empty).toMatch(/class="button-primary" href="\/settings\/profile">Start manually/);
    expect(empty).toContain("Cancel import");
    const failed = render({ ...base, batch: { ...base.batch, status: "failed", error_code: "ENCRYPTED_FILE" } });
    expect(failed).toContain("This file could not be imported");
    expect(failed).toContain("Try another file");
    expect(failed).toContain("Start manually");
    const cancelled = render({ ...base, batch: { ...base.batch, status: "cancelled" } });
    expect(cancelled).toContain("Import cancelled");
    const processing = render({ ...base, batch: { ...base.batch, status: "running" } });
    expect(processing).toContain("Your import is still being prepared");
    expect(processing).toContain('href="/onboarding/import"');
  });

  it("uses a person-friendly, gradient-free layout", () => {
    counter = 0;
    expect(render(snapshot([item("skill", 1, { name: "Go" })]))).not.toMatch(/gradient|sparkle/i);
  });

  describe("candidate persistence states", () => {
    const noop = vi.fn();
    const handlers: CandidateHandlers = {
      onChange: noop, onInvalid: noop, onSave: noop, onDiscard: noop, onAction: noop, onMap: noop, onConfirm: noop, onReload: noop, onProfileField: noop,
    };

    function candidateHtml(status: "idle" | "saving" | "saved" | "failed" | "conflict", draft?: Record<string, string | null>) {
      counter = 0;
      const row = item("experience", 1, experience);
      const view = toImportReviewView(snapshot([row]));
      const candidate = view.groups[0]!.candidates[0]!;
      return renderToStaticMarkup(
        <ImportReviewCandidate locale="en" candidate={candidate} payload={row.payload} draft={draft} status={status} invalidFields={[]} handlers={handlers} titleText="Analis · PT Sentinel" />,
      );
    }

    it("announces Saving…, Saved and Not saved as text", () => {
      expect(candidateHtml("saving")).toContain("Saving…");
      expect(candidateHtml("saved")).toContain("Saved");
      expect(candidateHtml("failed")).toContain("Not saved");
      expect(candidateHtml("idle")).not.toContain("Saving…");
    });

    it("marks unsaved edits, offers Save and Discard, and keeps the local value", () => {
      const html = candidateHtml("idle", { role_title: "Analis Senior" });
      expect(html).toContain("Unsaved edits");
      expect(html).toContain('value="Analis Senior"');
      expect(html).toContain("Save changes");
      expect(html).toContain("Discard edits");
    });

    it("shows the conflict state with local input, the server value and a Reload action", () => {
      const html = candidateHtml("conflict", { role_title: "Analis Senior" });
      expect(html).toContain("This candidate changed elsewhere");
      expect(html).toContain('value="Analis Senior"');
      expect(html).toContain("Saved on server: Analis");
      expect(html).toContain("Reload latest");
      expect(html).toContain("Changed elsewhere");
    });

    it("aligns PartialDateEditor with shared partial-date selects, hides unused parts by precision, and omits em dashes", () => {
      const renderDates = (extraPayload: Record<string, unknown>, locale: "en" | "id" = "en") => {
        counter = 0;
        const row = item("experience", 1, { ...experience, ...extraPayload });
        const view = toImportReviewView(snapshot([row]));
        const candidate = view.groups[0]!.candidates[0]!;
        return renderToStaticMarkup(
          <ImportReviewCandidate locale={locale} candidate={candidate} payload={row.payload} draft={undefined} status="idle" invalidFields={[]} handlers={handlers} titleText="Analis · PT Sentinel" />,
        );
      };

      const yearOnly = renderDates({ start_date: "2021-06-15", start_precision: "year", end_date: null, end_precision: null });
      expect(yearOnly).toContain('class="date-fields-grid"');
      expect(yearOnly).toContain('aria-label="Start date: Year"');
      expect(yearOnly).not.toContain('aria-label="Start date: Month"');
      expect(yearOnly).not.toContain('aria-label="Start date: Day"');
      expect(yearOnly).not.toContain('aria-label="End date: Year"');

      const monthOnly = renderDates({ start_date: "2021-06-15", start_precision: "month", end_date: null, end_precision: null });
      expect(monthOnly).toMatch(/<select[^>]*aria-label="Start date: Month"[^>]*>/);
      expect(monthOnly).toContain("Select month");
      expect(monthOnly).toContain("June");
      expect(monthOnly).not.toContain('aria-label="Start date: Day"');

      const dayFull = renderDates({ start_date: "2021-06-15", start_precision: "day", end_date: null, end_precision: null }, "id");
      expect(dayFull).toContain("Pilih bulan");
      expect(dayFull).toContain("Pilih tanggal");
      expect(dayFull).toContain("Juni");
      expect(dayFull).toContain('<option value="31">31</option>');
      expect(dayFull).not.toContain("\u2014");
    });
  });

  describe("T26 S03: candidates read without AI", () => {
    it("shows a plain-text note above the groups for a rules batch only", () => {
      counter = 0;
      const items = [item("experience", 1, experience)];
      const rules = render(snapshot(items, { batch: { ...snapshot([]).batch, extraction_mode: "rules" } }));
      const note = "These records were read without AI. Check employers, job titles and dates before you confirm.";
      expect(rules).toContain(note);
      expect(rules.indexOf(note)).toBeLessThan(rules.indexOf('class="import-group"'));
      expect(render(snapshot(items))).not.toContain(note);
      expect(render(snapshot(items, { batch: { ...snapshot([]).batch, extraction_mode: "rules" } }), "id"))
        .toContain("Data ini dibaca tanpa AI. Cek nama perusahaan, jabatan, dan tanggal sebelum mengonfirmasi.");
    });

    it("uses the rules copy for an empty rules review", () => {
      const empty = render(snapshot([], { batch: { ...snapshot([]).batch, extraction_mode: "rules" } }));
      expect(empty).toContain("Two-column or table-based CVs often can&#x27;t be read without AI.");
      expect(render(snapshot([]))).not.toContain("Two-column");
    });
  });
});

describe("T15, T26 & T28 S02 import start UI & upload", () => {
  const consent = { granted: true, profileRevision: 2 };
  const noConsent = { granted: false, profileRevision: 2 };
  const now = new Date("2026-09-29T10:00:00Z");

  function batch(overrides: Partial<ImportBatchRow> = {}): ImportBatchRow {
    return {
      id: "8f14e45f-ea5e-4a0b-9c2b-000000000001", filename: "cv.pdf", status: "queued", stage: "screening",
      error_code: null, retry_count: 0, page_count: null, expires_at: null, purged_at: null,
      created_at: "2026-09-29T09:00:00Z", revision: 3, ...overrides,
    };
  }

  function render(row: ImportBatchRow | null, extra: Partial<Parameters<typeof toImportView>[0]> = {}, locale: "en" | "id" = "en") {
    const view = toImportView({ batch: row, consent: true, now, ...extra });
    return renderToStaticMarkup(<ImportStart locale={locale} initialView={view} consent={consent} />);
  }

  const renderWith = (view: ReturnType<typeof toImportView>, grant: typeof consent, extra: Record<string, unknown> = {}, locale: "en" | "id" = "en") =>
    renderToStaticMarkup(<ImportStart locale={locale} initialView={view} consent={grant} {...extra} />);

  it("shows constraints, disclosure, a keyboard-reachable drop area and the manual path before upload", () => {
    const html = render(null);
    expect(html).toContain("PDF or DOCX, up to 10 MiB and 20 pages");
    expect(html).toContain("How your CV is processed");
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-label="CV file. Press Enter or Space to choose a file."');
    expect(html).toContain('accept=".pdf,.docx,application/pdf,');
    expect(html).toContain('href="/settings/profile?mode=onboarding"');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Upload and extract/);
  });

  it("reports saved progress honestly without claiming results", () => {
    for (const [row, text] of [
      [batch({ status: "queued", stage: "screening" }), "Waiting to start"],
      [batch({ status: "running", stage: "screening" }), "Checking file"],
      [batch({ status: "running", stage: "parsing" }), "Reading document"],
      [batch({ status: "running", stage: "extracting" }), "Extracting career data"],
    ] as const) {
      const html = render(row);
      expect(html).toContain(`role="status">${text}`);
      expect(html).toContain("You can leave this page");
      expect(html).toContain("Cancel import");
      expect(html).not.toContain("Extraction finished");
      expect(html).not.toContain("Retry");
    }
  });

  it("offers another file and manual entry, never retry, for permanent failures", () => {
    const html = render(batch({ status: "failed", error_code: "ENCRYPTED_FILE" }));
    expect(html).toContain("This file could not be imported");
    expect(html).toContain("The file is password protected.");
    expect(html).toContain("Try another file");
    expect(html).toContain("Start manually");
    expect(html).not.toContain(">Retry<");
  });

  it("offers retry for transient failures and disables it with a reason when blocked", () => {
    const ok = render(batch({ status: "failed", stage: "extracting", error_code: "AI_UNAVAILABLE", expires_at: "2026-09-30T00:00:00Z" }));
    expect(ok).toContain("Extraction did not finish");
    expect(ok).toContain("The AI service could not extract data from this file right now.");
    expect(ok).toMatch(/<button[^>]*>Retry<\/button>/);
    expect(ok).not.toMatch(/<button[^>]*disabled[^>]*>Retry/);
    expect(ok).toContain("Start manually");
    const exhausted = render(batch({ status: "failed", stage: "extracting", error_code: "AI_UNAVAILABLE", retry_count: 3, expires_at: "2026-09-30T00:00:00Z" }));
    expect(exhausted).toMatch(/<button[^>]*disabled[^>]*>Retry/);
    expect(exhausted).toContain("The retry limit was reached");
  });

  it("shows candidate counts with a review link, and the manual path for an empty extraction", () => {
    const ready = render(batch({ status: "review", stage: "done", page_count: 2 }), { counts: { experience: 2, skill: 3 } });
    expect(ready).toContain("Extraction finished");
    expect(ready).toContain("We found 5 candidate records");
    expect(ready).toContain("<dt>Experience</dt><dd>2</dd>");
    expect(ready).toMatch(/class="button-primary" href="\/imports\/8f14e45f-ea5e-4a0b-9c2b-000000000001\/review">Review candidates/);
    expect(ready).not.toContain("not available yet");
    const empty = render(batch({ status: "review", stage: "done", page_count: 1 }));
    expect(empty).toContain("No career data found");
    expect(empty).toMatch(/class="button-primary" href="\/settings\/profile\?mode=onboarding"/);
  });

  it("shows the non-blocking duplicate warning and Indonesian copy", () => {
    const html = render(batch(), { duplicate: { createdAt: "2026-09-20T09:00:00Z", status: "committed" } }, "id");
    expect(html).toContain("Anda sudah pernah mengimpor file dengan isi yang sama");
    expect(html).toContain("Menunggu dimulai");
    expect(html).toContain("Batalkan impor");
  });

  it("shows a saved-import result for a committed batch, with the dashboard as the primary action", () => {
    const html = render(batch({ status: "committed", stage: "done" }));
    expect(html).toContain("Import saved");
    expect(html).toContain("Your selected records were added to your workspace.");
    expect(html).not.toContain("Import cancelled");
    expect(html).not.toContain("Nothing was added");
    expect(html).toMatch(/class="button-primary" href="\/dashboard">Open dashboard/);
    expect(html).not.toContain("Start manually");
  });

  it("sends a returning user's manual path to the profile editor, not onboarding mode", () => {
    const view = toImportView({ batch: null, consent: true, now });
    const html = renderToStaticMarkup(<ImportStart locale="en" initialView={view} consent={consent} onboarded />);
    expect(html).toContain('href="/settings/profile"');
    expect(html).not.toContain("mode=onboarding");
    const first = render(null);
    expect(first).toContain('href="/settings/profile?mode=onboarding"');
  });

  it("uses no gradient or sparkle styling", () => {
    const html = render(null);
    expect(html).not.toMatch(/gradient|sparkle/i);
  });

  it("maps failure codes to specific messages with safe fallbacks", () => {
    expect(importFailureKey("SCANNED_PDF")).toBe("import.failed.SCANNED_PDF");
    expect(importFailureKey("AI_RATE_LIMITED")).toBe("import.failed.AI");
    expect(importFailureKey("CONSENT_REQUIRED")).toBe("import.failed.CONSENT_REQUIRED");
    expect(importFailureKey("CONSENT_WITHDRAWN")).toBe("import.failed.CONSENT_WITHDRAWN");
    expect(importFailureKey("SOMETHING_NEW")).toBe("import.failed.GENERIC");
    expect(importFailureKey(null)).toBe("import.failed.GENERIC");
  });

  it("tells the truth about a consent withdrawn while the text was being processed", () => {
    const failed = { status: "failed", stage: "extracting", error_code: "CONSENT_WITHDRAWN", expires_at: "2026-09-30T00:00:00Z" } as const;
    const en = render(batch(failed), { consent: false });
    expect(en).toContain("AI processing was withdrawn while this file was being processed. The result was discarded and nothing was added.");
    expect(en).not.toContain("was not sent");
    expect(en).toContain("Allow AI processing to retry this import.");
    expect(en).toMatch(/<button[^>]*disabled[^>]*>Retry/);
    const id = render(batch(failed), { consent: false }, "id");
    expect(id).toContain("Pemrosesan AI ditarik saat file ini sedang diproses. Hasilnya dibuang dan tidak ada data yang ditambahkan.");
    expect(id).not.toContain("tidak dikirim");
    const before = render(batch({ ...failed, error_code: "CONSENT_REQUIRED" }), { consent: false });
    expect(before).toContain("AI processing is not allowed, so the text was not sent.");
  });

  it("explains both paths to a user without consent and offers the neutral choice, not the consent dialog", () => {
    const html = renderWith(toImportView({ batch: null, consent: false, now }), noConsent);
    expect(html).toContain("With AI, your CV text is sent to an external AI provider. Without AI, WorkPulse reads it itself using fixed rules.");
    expect(html).toContain("How should we read your CV?");
    expect(html).not.toContain(t("en", "ai.consent.dialogTitle"));
    const id = renderWith(toImportView({ batch: null, consent: false, now }), noConsent, {}, "id");
    expect(id).toContain("Dengan AI, teks CV dikirim ke penyedia AI eksternal.");
  });

  it("gives a user who already consented the same disclosure and the same choice on upload", () => {
    const html = renderWith(toImportView({ batch: null, consent: true, now }), consent);
    expect(html).toContain('class="import-dropzone"');
    expect(html).toContain("With AI, your CV text is sent to an external AI provider. Without AI, WorkPulse reads it itself using fixed rules.");
    expect(html).toContain("How should we read your CV?");
    expect(html).toContain("This also turns off AI for activity analysis.");
    expect(renderWith(toImportView({ batch: null, consent: false, now }), noConsent)).not.toContain("This also turns off AI");
  });

  it("keeps the upload open at the AI import limit with or without consent, and disables only Use AI", () => {
    const usage = { bucket: "import", dayUsed: 3, dayLimit: 3, monthUsed: 3, monthLimit: 5, limitReason: "daily", resetsAt: "2026-09-30T00:00:00Z" };
    for (const [grant, consented] of [[noConsent, false], [consent, true]] as const) {
      const html = renderWith(toImportView({ batch: null, consent: consented, now }), grant, { usage, timeZone: "UTC" });
      expect(html).toContain('class="import-dropzone"');
      expect(html).toMatch(/<button[^>]*disabled[^>]*>Upload and extract/);
      expect(html).toContain("CV import limit reached");
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Use AI<\/button>/);
      expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Read without AI<\/button>/);
    }
  });

  it("notes a rules result and uses the rules copy for an empty result, only for rules batches", () => {
    const ready = { status: "review" as const, stage: "done" as const, page_count: 1 };
    const rules = render(batch({ ...ready, extraction_mode: "rules" }), { counts: { experience: 1 } });
    expect(rules).toContain("These records were read without AI. Check employers, job titles and dates before you confirm.");
    const ai = render(batch(ready), { counts: { experience: 1 } });
    expect(ai).not.toContain("read without AI");
    const emptyRules = render(batch({ ...ready, extraction_mode: "rules" }));
    expect(emptyRules).toContain("Two-column or table-based CVs often can&#x27;t be read without AI.");
    expect(render(batch(ready))).toContain(t("en", "import.emptyBody"));
  });

  it("names IMPORT_RULES_FAILED without a retry, and lets a rules retry through when the AI limit is reached", () => {
    expect(importFailureKey("IMPORT_RULES_FAILED")).toBe("import.failed.IMPORT_RULES_FAILED");
    const failed = render(batch({ status: "failed", stage: "parsing", error_code: "IMPORT_RULES_FAILED", extraction_mode: "rules" }), { consent: false });
    expect(failed).toContain("We couldn&#x27;t read this CV without AI. Try another file or start manually.");
    expect(failed).not.toContain(">Retry<");
    const usage = { bucket: "import", dayUsed: 3, dayLimit: 3, monthUsed: 3, monthLimit: 5, limitReason: "daily", resetsAt: "2026-09-30T00:00:00Z" };
    const transient = toImportView({ batch: batch({ status: "failed", stage: "screening", error_code: "SCANNER_UNAVAILABLE", extraction_mode: "rules", expires_at: "2026-09-30T00:00:00Z" }), consent: false, now });
    const html = renderWith(transient, noConsent, { usage, timeZone: "UTC" });
    expect(html).toMatch(/<button[^>]*>Retry<\/button>/);
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Retry/);
  });

  it("blocks Retry of a transient ai failure with the consent reason after consent is withdrawn in the page", () => {
    const failedAi = batch({ status: "failed", stage: "extracting", error_code: "AI_UNAVAILABLE", expires_at: "2026-09-30T00:00:00Z" });
    const before = toImportView({ batch: failedAi, consent: true, now });
    expect(before.canRetry).toBe(true);
    const after = withConsentWithdrawn(before);
    expect(after).toEqual(toImportView({ batch: failedAi, consent: false, now }));
    expect(after.retryBlockReason).toBe("consent");
    expect(after.canRetry).toBe(false);
  });

  it("leaves rules batches, other states and an earlier block reason alone when consent is withdrawn", () => {
    const failedAi = batch({ status: "failed", stage: "extracting", error_code: "AI_UNAVAILABLE", expires_at: "2026-09-30T00:00:00Z" });
    const rules = toImportView({ batch: batch({ ...failedAi, extraction_mode: "rules", error_code: "SCANNER_UNAVAILABLE" }), consent: true, now });
    expect(withConsentWithdrawn(rules)).toBe(rules);
    const waiting = toImportView({ batch: batch(), consent: true, now });
    expect(withConsentWithdrawn(waiting)).toBe(waiting);
    const exhausted = toImportView({ batch: batch({ ...failedAi, retry_count: 3 }), consent: true, now });
    expect(withConsentWithdrawn(exhausted)).toBe(exhausted);
  });

  it("sends the mode as x-extraction-mode and orchestrates consent + upload steps cleanly", async () => {
    expect(importUploadHeaders("application/pdf", "k", "cv a.pdf", "rules")).toEqual({
      "content-type": "application/pdf", "x-idempotency-key": "k", "x-file-name": "cv%20a.pdf", "x-extraction-mode": "rules",
    });

    const recorder = (errors: { save?: string; withdraw?: string } = {}) => {
      const calls: string[] = [];
      const steps = {
        saveConsent: vi.fn(async () => { calls.push("save"); return errors.save ?? null; }),
        withdrawConsent: vi.fn(async () => { calls.push("withdraw"); return errors.withdraw ?? null; }),
        upload: vi.fn(async (mode: "ai" | "rules") => { calls.push(`upload:${mode}`); }),
      };
      return { calls, steps };
    };

    const ai = recorder();
    expect(await chooseImportMode("ai", false, ai.steps)).toBeNull();
    expect(ai.calls).toEqual(["save", "upload:ai"]);

    const rules = recorder();
    expect(await chooseImportMode("rules", false, rules.steps)).toBeNull();
    expect(rules.calls).toEqual(["upload:rules"]);

    const aiConsented = recorder();
    expect(await chooseImportMode("ai", true, aiConsented.steps)).toBeNull();
    expect(aiConsented.calls).toEqual(["upload:ai"]);

    const rulesConsented = recorder();
    expect(await chooseImportMode("rules", true, rulesConsented.steps)).toBeNull();
    expect(rulesConsented.calls).toEqual(["withdraw", "upload:rules"]);

    const save = recorder({ save: "Could not save." });
    expect(await chooseImportMode("ai", false, save.steps)).toBe("Could not save.");
    expect(save.calls).toEqual(["save"]);
    expect(save.steps.upload).not.toHaveBeenCalled();

    const withdraw = recorder({ withdraw: "Reload to see the latest settings." });
    expect(await chooseImportMode("rules", true, withdraw.steps)).toBe("Reload to see the latest settings.");
    expect(withdraw.calls).toEqual(["withdraw"]);
    expect(withdraw.steps.upload).not.toHaveBeenCalled();
  });
});
