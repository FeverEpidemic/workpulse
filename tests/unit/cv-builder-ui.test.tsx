import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/cv/actions", () => ({
  removeCvItemAction: vi.fn(), reorderCvSectionAction: vi.fn(), resolveCvFreshnessAction: vi.fn(), saveCvEditsAction: vi.fn(), selectCvSourceAction: vi.fn(), updateCvLayoutAction: vi.fn(),
}));

import type { CvFreshnessRow } from "@/domain/cv/contracts";
import { buildCvPreviewModel } from "@/domain/cv/preview";
import type { EducationRow, ExperienceRow } from "@/domain/database-types";
import { CvBuilder } from "@/features/cv/cv-builder";
import { CvConflictPanel, CvProfileEditor, CvRemoveDialog } from "@/features/cv/cv-panels";
import { CvExportLink, CvPreview } from "@/features/cv/cv-preview";
import { CvReviewPanel, CvReviewSummary } from "@/features/cv/cv-review";
import { EMPTY_POOL, resolveHighlight, toPoolOptions, type PoolBySection } from "@/features/cv/cv-view";
import { FoundationEditors } from "@/features/profile/foundation-editors";
import { documentRow, graduateItems, uuid } from "./cv-fixtures";

describe("T19–T33 S13 CV builder UI", () => {
  const pool = (over: Partial<PoolBySection> = {}): PoolBySection => ({
    ...EMPTY_POOL,
    education: [{ sourceType: "education", sourceId: uuid(201), label: "S1 · Informatika · Universitas Contoh", detail: null, selected: true }],
    projects: [{ sourceType: "project", sourceId: uuid(101), label: "Skripsi Sistem Antrian", detail: null, selected: true }],
    achievements: [
      { sourceType: "achievement", sourceId: uuid(301), label: "Title 301", detail: "Bullet 301", selected: true },
      { sourceType: "achievement", sourceId: uuid(302), label: "Title 302", detail: "Bullet 302", selected: true },
      { sourceType: "achievement", sourceId: uuid(303), label: "Belum ditambahkan", detail: "Bullet 303", selected: false },
    ],
    skills: [{ sourceType: "skill", sourceId: uuid(401), label: "SQL", detail: null, selected: true }],
    ...over,
  });

  function render(props: Partial<React.ComponentProps<typeof CvBuilder>> = {}) {
    return renderToStaticMarkup(
      <CvBuilder locale="en" document={documentRow()} items={graduateItems()} pool={pool()} highlightId={null} {...props} />,
    );
  }

  const tag = (html: string, pattern: RegExp) => html.match(pattern)?.[0] ?? "";

  it("shows an empty CV with an explanation, an available list per section and nothing added automatically", () => {
    const html = render({ items: [], pool: { ...EMPTY_POOL, skills: [{ sourceType: "skill", sourceId: uuid(401), label: "SQL", detail: null, selected: false }] } });
    expect(html).toContain("Your CV is empty");
    expect(html).toContain("Nothing is added automatically");
    expect(html).toContain("Available to add (1)");
    expect(html).not.toContain('aria-label="Add SQL to CV"');
    expect(html).not.toContain("Add all");
    expect(html).not.toContain("Select all");
    expect(html).toContain("Add records to see your CV here.");
    expect(html).toContain("All changes saved");
    expect(html.match(/data-testid="cv-item"/g)).toBeNull();
  });

  it("lists selected items, nests the child achievement under its project once and offers only unadded records as Add", () => {
    const html = render();
    const items = [...html.matchAll(/data-item-id="([^"]+)"/g)].map((match) => match[1]);
    expect(items).toEqual([uuid(2), uuid(3), uuid(4), uuid(1), uuid(5)]);
    expect(items.filter((id) => id === uuid(3))).toHaveLength(1);
    expect(html).not.toContain("Draf saja");
    expect(html).not.toContain("cv-add-");
    expect(html).not.toContain('aria-label="Add Belum ditambahkan to CV"');
    expect(html.match(/data-testid="cv-pool-placement"/g)).toHaveLength(1);
    expect(html).toContain("On the CV under Skripsi Sistem Antrian");
  });

  it("gives every record not yet on the CV one checkbox named after the record, and no per-row Add button", () => {
    const html = render();
    const checkbox = tag(html, new RegExp(`<input[^>]*id="cv-pool-check-${uuid(303)}"[^>]*>`));
    expect(checkbox).toContain('type="checkbox"');
    expect(checkbox).not.toContain("checked");
    expect(checkbox).toContain(`aria-labelledby="cv-pool-name-${uuid(303)}"`);
    expect(checkbox).toContain(`aria-describedby="cv-pool-detail-${uuid(303)}"`);
    expect(html).toContain(`<span id="cv-pool-name-${uuid(303)}">Belum ditambahkan</span>`);
    expect(html).toContain(`id="cv-pool-detail-${uuid(303)}"`);
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
    const row = tag(html, new RegExp(`<li[^>]*data-testid="cv-pool-row"[^>]*>(?:(?!</li>)[\\s\\S])*cv-pool-check-${uuid(303)}`));
    expect(row).not.toContain("<button");
  });

  it("shows a record already on the CV as text with no checkbox, keeping its placement note", () => {
    const html = render();
    for (const id of [uuid(301), uuid(302), uuid(401)]) {
      expect(html).not.toContain(`cv-pool-check-${id}`);
      const added = tag(html, new RegExp(`<span[^>]*id="cv-pool-added-${id}"[^>]*>[\\s\\S]*?</span></span>`));
      expect(added).toContain('data-testid="cv-pool-added"');
      expect(added).toContain("Added");
    }
    expect(html).toContain("is already on the CV");
    expect(html).toContain("On the CV under Skripsi Sistem Antrian");
  });

  it("shows one add button per section that still has records, disabled with a visible hint until one is chosen", () => {
    const html = render();
    const buttons = [...html.matchAll(/<button[^>]*data-testid="cv-pool-add"[^>]*>[\s\S]*?<\/button>/g)].map((match) => match[0]);
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain('id="cv-pool-add-achievements"');
    expect(buttons[0]).toContain('aria-disabled="true"');
    expect(buttons[0]).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(buttons[0]).toContain("Add to CV");
    expect(buttons[0]).toContain('aria-describedby="cv-pool-hint-achievements"');
    expect(html).toContain('id="cv-pool-hint-achievements"');
    expect(html).toContain("Select at least one record.");
    expect(html).not.toContain("cv-pool-add-education");
    expect(html).not.toContain("cv-pool-add-skills");
    expect(html).not.toContain("cv-pool-add-experience");
  });

  it("localizes the add button and hint in Indonesian", () => {
    const html = render({ locale: "id" });
    expect(html).toContain("Tambahkan ke CV");
    expect(html).toContain("Pilih minimal satu catatan.");
  });

  it("checks the suggested record and labels the button with the count", () => {
    const html = render({ highlightId: uuid(303) });
    const checkbox = tag(html, new RegExp(`<input[^>]*id="cv-pool-check-${uuid(303)}"[^>]*>`));
    expect(checkbox).toContain('checked=""');
    const button = tag(html, /<button[^>]*data-testid="cv-pool-add"[^>]*>[\s\S]*?<\/button>/);
    expect(button).toContain("Add 1 to CV");
    expect(button).not.toContain('aria-disabled="true"');
    expect(html).not.toContain("Select at least one record.");
  });

  it("ignores a highlight that does not name an unadded achievement", () => {
    expect(render({ highlightId: null })).not.toContain('checked=""');
    expect(tag(render({ highlightId: null }), /<button[^>]*data-testid="cv-pool-add"[^>]*>/)).toContain('aria-disabled="true"');
  });

  it("labels every move control with the item or section name and disables the edges", () => {
    const html = render();
    expect(html).toContain('aria-label="Move Skripsi Sistem Antrian up"');
    expect(html).toContain('aria-label="Move Skripsi Sistem Antrian down"');
    expect(html).toContain('aria-label="Move Experience section up"');
    expect(html).toContain('aria-label="Move Certifications section down"');
    const firstUp = html.match(/<button[^>]*id="cv-move-00000000-0000-4000-8000-000000000002-up"[^>]*>/)?.[0] ?? "";
    expect(firstUp).toContain("disabled");
    const sectionUp = html.match(/<button[^>]*id="cv-section-move-experience-up"[^>]*>/)?.[0] ?? "";
    expect(sectionUp).toContain("disabled");
    const sectionDown = html.match(/<button[^>]*id="cv-section-move-experience-down"[^>]*>/)?.[0] ?? "";
    expect(sectionDown).not.toContain("disabled");
  });

  it("offers wording edits for wording items but not for skills or certifications", () => {
    const html = render();
    expect(html).toContain('aria-label="Edit wording for Skripsi Sistem Antrian"');
    expect(html).toContain('aria-label="Edit wording for Title 302"');
    expect(html).not.toContain('aria-label="Edit wording for SQL"');
  });

  it("marks manual wording and a deleted source with text badges", () => {
    const items = graduateItems();
    items[3] = { ...items[3]!, override_text: "Custom", source_deleted: true, achievement_id: null };
    const html = render({ items });
    expect(html).toContain("Manual wording");
    expect(html).toContain("Source deleted");
    expect(html).toContain("The record was deleted. The CV keeps the copy saved when you added it.");
  });

  it("shows the Suggested badge, marks the row current and opens the list for a highlighted achievement", () => {
    const html = render({ highlightId: uuid(303) });
    expect(html).toContain("Suggested");
    expect(html).toContain('aria-current="true"');
    const details = html.match(/<details[^>]*class="cv-pool"[^>]*>/g) ?? [];
    expect(details.some((entry) => entry.includes(" open"))).toBe(true);
  });

  it("keeps the interface language separate from the CV language", () => {
    const html = render({ locale: "en", document: documentRow({ locale: "id" }) });
    expect(html).toContain("CV settings");
    expect(html).toContain('lang="id"');
    expect(html).toContain("Pendidikan");
    expect(html).toContain("Skripsi Sistem Antrian");
    expect(html).toContain('<option value="id" selected="">Bahasa Indonesia</option>');
  });

  it("renders the saved preview only and disables Save while nothing changed", () => {
    const html = render({ document: documentRow({ title: "CV Ani", summary_override: "Ringkasan tersimpan" }) });
    expect(html).toContain("Ringkasan tersimpan");
    expect(html).not.toContain("Unsaved changes are not shown");
    const save = html.match(/<button[^>]*>Save changes<\/button>/)?.[0] ?? "";
    expect(save).toContain("disabled");
  });

  it("is a labelled, focusable preview region for keyboard scrolling", () => {
    const column = render().match(/<div class="cv-preview-column"[^>]*>/)?.[0] ?? "";
    expect(column).toContain('role="region"');
    expect(column).toContain('aria-label="Preview"');
    expect(column).toContain('tabindex="0"');
  });

  describe("T19 CV preview, panels and view helpers", () => {
    it("tells the user that unsaved edits are not in the preview", () => {
      const model = buildCvPreviewModel({ document: documentRow(), items: graduateItems() });
      const dirty = renderToStaticMarkup(<CvPreview model={model} locale="en" dirty />);
      const clean = renderToStaticMarkup(<CvPreview model={model} locale="en" dirty={false} />);
      expect(dirty).toContain("Unsaved changes are not shown until you save.");
      expect(clean).not.toContain("Unsaved changes are not shown");
      expect(dirty).toContain("Bullet 301");
    });

    it("asks before removing a parent and names each child achievement from client state", () => {
      const html = renderToStaticMarkup(
        <CvRemoveDialog locale="en" open name="Skripsi Sistem Antrian" childNames={["Title 301", "Title 305"]} busy={false} onCancel={() => undefined} onConfirm={() => undefined} />,
      );
      expect(html).toContain("Remove Skripsi Sistem Antrian?");
      expect(html).toContain("<li>Title 301</li>");
      expect(html).toContain("Remove parent and its achievements");
      expect(html).toContain("Cancel");
    });

    it("presents each conflicting field with both versions and a Keep mine / Use saved choice", () => {
      const html = renderToStaticMarkup(
        <CvConflictPanel locale="en" headingRef={{ current: null }} onResolve={() => undefined} fields={[{ key: "summary", label: "Summary", mine: "My text", saved: "Their text" }]} />,
      );
      expect(html).toContain("This CV changed somewhere else");
      expect(html).toContain("My text");
      expect(html).toContain("Their text");
      expect(html).toContain("Keep mine");
      expect(html).toContain("Use saved");
    });

    it("accepts a highlight only for an unselected achievement in the caller's own pool", () => {
      const options = pool();
      expect(resolveHighlight(options, uuid(303))).toBe(uuid(303));
      expect(resolveHighlight(options, uuid(301))).toBeNull();
      expect(resolveHighlight(options, uuid(999))).toBeNull();
      expect(resolveHighlight(options, null)).toBeNull();
      expect(resolveHighlight(options, "not-a-uuid")).toBeNull();
    });

    it("reduces pool rows to display text", () => {
      const options = toPoolOptions({
        experience: [{ row: { id: uuid(1), role_title: "Analis", organization: "PT Magang" } as never, selected: false }],
        projects: [], achievements: [{ row: { id: uuid(2), title: "Hasil", cv_bullet: "Bullet", achieved_on: null, experience_id: null, project_id: null, revision: 1 }, selected: true }],
        education: [], skills: [], certifications: [],
      });
      expect(options.experience[0]).toMatchObject({ sourceType: "experience", label: "Analis · PT Magang", selected: false });
      expect(options.achievements[0]).toMatchObject({ sourceType: "achievement", label: "Hasil", detail: "Bullet", selected: true });
      expect(JSON.stringify(options)).not.toContain("user_id");
    });
  });

  describe("T20 S13 freshness review UI", () => {
    const achievementLive = (title: string, bullet: string) => ({
      schema_version: "cv-source.v1" as const, source_type: "achievement" as const, source_id: uuid(301), title, cv_bullet: bullet,
      achieved_on: "2023-05-10", experience_id: null, project_id: uuid(101),
    });
    const rows = (): CvFreshnessRow[] => [
      { target: "item", item_id: uuid(1), state: "changed", live_revision: 4, live_snapshot: { schema_version: "cv-source.v1", source_type: "education", source_id: uuid(201), institution: "Kampus Baru", qualification: "S1", field_of_study: "Informatika", description: null, start_date: "2019-01-01", start_precision: "year", end_date: "2023-01-01", end_precision: "year", is_current: false } },
      { target: "item", item_id: uuid(2), state: "fresh", live_revision: 1, live_snapshot: null },
      { target: "item", item_id: uuid(3), state: "kept", live_revision: 5, live_snapshot: achievementLive("Title 301", "Bullet baru") },
      { target: "item", item_id: uuid(4), state: "unconfirmed", live_revision: 2, live_snapshot: null },
      { target: "item", item_id: uuid(5), state: "deleted", live_revision: null, live_snapshot: null },
      { target: "profile", item_id: null, state: "changed", live_revision: 6, live_snapshot: { display_name: "Ani Baru", headline: "Graduate", summary: "Source summary", contact_email: "ani@example.com", phone: null, location: null, website: null } },
    ];

    it("renders a text badge, a review button and a summary for every item that needs review, and nothing for fresh ones", () => {
      const html = render({ freshness: rows(), items: graduateItems().map((item, index) => (index === 4 ? { ...item, source_deleted: true } : item)) });
      expect(html).toContain("Source changed");
      expect(html).toContain("Saved wording kept");
      expect(html).toContain("Source unconfirmed");
      expect(html).toContain('id="cv-review"');
      expect(html).toContain("4 items need review");
      expect(html).toContain('aria-label="Review change for S1, Informatika"');
      expect(html).toContain('href="#cv-profile-heading"');
      expect(html).toContain(`href="#cv-item-${uuid(1)}"`);
      const secondItem = html.match(new RegExp(`<li[^>]*data-item-id="${uuid(2)}"[^>]*>`))?.[0] ?? "";
      expect(secondItem).toContain('data-freshness="fresh"');
      expect(html).not.toContain(`cv-review-open-${uuid(2)}`);
    });

    it("offers the bulk refresh only when a changed item has no manual wording", () => {
      expect(render({ freshness: rows() })).toContain("Refresh all items without manual wording");
      const withWording = graduateItems().map((item) => (item.id === uuid(1) ? { ...item, override_text: "Teks saya" } : item));
      expect(render({ freshness: rows(), items: withWording })).not.toContain("Refresh all items without manual wording");
      expect(render({ freshness: [] })).not.toContain('id="cv-review"');
      expect(render({ freshness: [{ target: "item", item_id: uuid(1), state: "kept", live_revision: 3, live_snapshot: achievementLive("T", "B") }] })).not.toContain('id="cv-review"');
    });

    it("keeps every review panel closed until the user opens one, and the preview shows the saved CV only", () => {
      const html = render({ freshness: rows() });
      expect(html).not.toContain('data-testid="cv-review-panel"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain("Bullet 301");
      expect(html).not.toContain("Bullet baru");
    });

    it("gives the achievement pool a stable anchor for the dashboard link", () => {
      expect(render()).toContain('id="cv-pool-achievements"');
    });

    const panel = (over: Partial<React.ComponentProps<typeof CvReviewPanel>> = {}) =>
      renderToStaticMarkup(
        <CvReviewPanel
          locale="en" id="cv-review-x" name="Title 301" kind="item" state="changed" hasOverride={false} overrideText={null}
          rows={[{ label: "Description", saved: "Bullet lama", live: "Bullet baru" }]} contextChanged={false}
          choices={[{ id: "refresh", action: "refresh", primary: true }, { id: "keep_saved", action: "keep", primary: false }]}
          blocked={false} busy={false} achievementId={null} onChoose={() => undefined} {...over}
        />,
      );

    it("compares saved vs current version and respects manual wording overrides in review panels", () => {
      const html = panel();
      expect(html).toContain("Saved on CV");
      expect(html).toContain("Current source");
      expect(html).toContain("Bullet lama");
      expect(html).toContain("Bullet baru");
      expect(html).toContain('aria-label="Refresh Title 301 from source"');
      expect(html).toContain('aria-label="Keep saved wording for Title 301"');
      expect(html).toContain("Refresh from source");
      expect(html).toContain("Keep saved wording");
      expect(html).not.toContain("Replace from source");

      const mine = panel({
        hasOverride: true, overrideText: "Kalimat saya",
        choices: [{ id: "keep_mine", action: "refresh", primary: true }, { id: "replace", action: "replace", primary: false }],
      });
      expect(mine).toContain("Your wording");
      expect(mine).toContain("Kalimat saya");
      expect(mine.indexOf("Keep my wording")).toBeLessThan(mine.indexOf("Replace from source"));
      expect(mine).toContain("Your own wording stays on the CV");
      expect(mine.match(/<button[^>]*>Keep my wording<\/button>/)?.[0] ?? "").toContain("button-primary");
    });

    it("disables actions when blocked/busy, handles deleted/unconfirmed/kept states, and localizes in id", () => {
      const blocked = panel({ blocked: true });
      expect(blocked).toContain("Save or discard your wording first.");
      expect(blocked.match(/<button[^>]*disabled/g)).toHaveLength(2);
      expect(blocked).toContain('aria-describedby="cv-review-x-reason"');
      expect(panel({ blocked: false })).not.toContain("Save or discard your wording first.");
      expect(panel({ busy: true }).match(/<button[^>]*disabled/g)).toHaveLength(2);

      const deleted = panel({ state: "deleted", choices: [], rows: [] });
      expect(deleted).toContain("The record was deleted, so there is nothing to refresh.");
      expect(deleted).not.toContain("<button");
      const unconfirmed = panel({ state: "unconfirmed", choices: [], rows: [], achievementId: uuid(301) });
      expect(unconfirmed).toContain(`href="/achievements/${uuid(301)}"`);
      expect(unconfirmed).toContain("Open achievement");
      expect(unconfirmed).not.toContain("<button");

      expect(panel({ rows: [], contextChanged: true })).toContain("The project or experience this record belongs to changed.");
      const kept = panel({ state: "kept", choices: [{ id: "refresh", action: "refresh", primary: false }] });
      expect(kept).toContain("You kept the saved wording for the current version");
      expect(kept).not.toContain("Replace from source");
      expect(kept).not.toContain("button-primary");

      const idHtml = panel({ locale: "id" });
      expect(idHtml).toContain("Tersimpan di CV");
      expect(idHtml).toContain("Sumber terbaru");
      expect(idHtml).toContain("Perbarui dari sumber");
    });

    it("renders the summary with a count heading, per-entry links and the bulk action", () => {
      const html = renderToStaticMarkup(
        <CvReviewSummary
          locale="en" busy={false} bulkCount={2} onBulk={() => undefined}
          entries={[{ kind: "profile", itemId: null, state: "changed", name: "Profile" }, { kind: "item", itemId: uuid(1), state: "deleted", name: "S1" }]}
        />,
      );
      expect(html).toContain("2 items need review");
      expect(html).toContain('href="#cv-profile-heading"');
      expect(html).toContain(`href="#cv-item-${uuid(1)}"`);
      expect(html).toContain("Source deleted");
      expect(html).toContain("Refresh all items without manual wording");
      const one = renderToStaticMarkup(<CvReviewSummary locale="en" busy={false} bulkCount={0} onBulk={() => undefined} entries={[{ kind: "profile", itemId: null, state: "changed", name: "Profile" }]} />);
      expect(one).toContain("1 item needs review");
      expect(one).not.toContain("Refresh all items");
    });

    it("reviews the profile with the seven source fields and replaces overrides only by explicit choice", () => {
      const html = renderToStaticMarkup(
        <CvProfileEditor
          locale="en" draft={{}} sourceValues={{}} problems={{}} onDraftChange={() => undefined}
          review={{
            state: "changed", open: true, blocked: false, busy: false, hasOverride: true,
            rows: [{ label: "Name", saved: "Ani Contoh", live: "Ani Baru" }],
            choices: [{ id: "keep_mine", action: "refresh", primary: true }, { id: "replace", action: "replace", primary: false }],
            onToggle: () => undefined, onChoose: () => undefined,
          }}
        />,
      );
      expect(html).toContain("Source changed");
      expect(html).toContain('id="cv-review-open-profile"');
      expect(html).toContain("Ani Baru");
      expect(html).toContain("Keep my wording");
      expect(html).toContain("Replace from source");
      const closed = renderToStaticMarkup(<CvProfileEditor locale="en" draft={{}} sourceValues={{}} problems={{}} onDraftChange={() => undefined} review={null} />);
      expect(closed).not.toContain("cv-review-open-profile");
    });
  });
});

describe("profile record deep links", () => {
  const OWNER_ID = "b3604674-f6d4-4382-a253-ec8af2560a86";
  const EXPERIENCE_ID = "2fd50de3-b317-4515-b76e-8425909c0b15";
  const EDUCATION_ID = "120886f3-6f71-4f43-8f1b-045bc20e3fa1";

  const experience: ExperienceRow = {
    id: EXPERIENCE_ID, user_id: OWNER_ID, organization: "Northwind", role_title: "Analyst", description: null,
    kind: "employment", start_date: "2021-03-01", start_precision: "month", end_date: "2023-06-01", end_precision: "month", is_current: false,
    created_at: "2026-09-26T00:00:00.000Z", updated_at: "2026-09-26T00:00:00.000Z", revision: 1,
  };

  const education: EducationRow = {
    id: EDUCATION_ID, user_id: OWNER_ID, institution: "Universitas Indonesia", qualification: "S.Kom", field_of_study: null, description: null,
    start_date: "2016-01-01", start_precision: "year", end_date: "2020-01-01", end_precision: "year", is_current: false,
    created_at: "2026-09-26T00:00:00.000Z", updated_at: "2026-09-26T00:00:00.000Z", revision: 1,
  };

  function renderProfile(openRecordId?: string): string {
    return renderToStaticMarkup(
      <FoundationEditors
        ownerId={OWNER_ID} experiences={[experience]} education={[education]} certifications={[]} skills={[]}
        releaseCounts={{}} releaseCountUnavailable={false} locale="en" openRecordId={openRecordId}
      />,
    );
  }

  it("opens only the matching experience or education record", () => {
    const html = renderProfile(EXPERIENCE_ID);
    expect(html).toContain(`id="experience-${EXPERIENCE_ID}" open=""`);
    expect(html).toContain(`id="education-${EDUCATION_ID}"`);
    expect(html).not.toMatch(new RegExp(`<details[^>]*id="education-${EDUCATION_ID}"[^>]*open`));
  });

  it("leaves record editors closed for an unrelated target", () => {
    const html = renderProfile("d4c19443-e40f-468c-824c-a51e2f7990ba");
    expect(html).not.toMatch(new RegExp(`<details[^>]*id="experience-${EXPERIENCE_ID}"[^>]*open`));
    expect(html).not.toMatch(new RegExp(`<details[^>]*id="education-${EDUCATION_ID}"[^>]*open`));
    expect(html).toContain("Select month");
    expect(html).toContain("Select day");
    expect(html).not.toContain("\u2014");
  });
});

describe("UI01 S13 sticky offsets, semantic notices, and aria-disabled button primitives", () => {
  it("applies semantic ui-message modifiers to builder info and dropped notices", () => {
    const source = readFileSync("src/features/cv/cv-builder.tsx", "utf8");
    expect(source).toContain('className="ui-message ui-message--info" role="status" data-testid="cv-info-notice"');
    expect(source).toContain('className="ui-message ui-message--warning space-y-2" role="status" data-testid="cv-dropped-notice"');
  });

  it("keeps CvExportLink focusable with aria-disabled and primitive styling when dirty", () => {
    const html = renderToStaticMarkup(<CvExportLink locale="en" disabled reasonKey="cv.builder.previewAndExportDisabled" />);
    expect(html).toContain('class="button-secondary"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(html).toContain("Save your changes first.");
  });

  it("defines sticky offsets, scroll margins, neutral ui-message tokens, and aria-disabled primitive rules in globals.css", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toContain("--workspace-sticky-offset: 72px;");
    expect(css).toContain("--workspace-sticky-offset: 52px;");
    expect(css).toContain('.workspace-layout:has(.workspace-mobile-header[data-hidden="true"]:not(:focus-within))');
    expect(css).toContain("top: calc(var(--workspace-sticky-offset, 0px) + var(--space-2));");
    expect(css).toContain("scroll-margin-top: calc(var(--workspace-sticky-offset, 72px) + 5.5rem);");
    expect(css).toContain(".project-achievement-row");
    expect(css).not.toContain(".workspace-quick-log-form");
    expect(css).toContain(".button-secondary[aria-disabled=\"true\"]");
    expect(css).toContain(".button-secondary:active:not(:disabled):not([aria-disabled=\"true\"])");
  });
});
