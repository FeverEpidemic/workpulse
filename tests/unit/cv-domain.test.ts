import { describe, expect, it, vi } from "vitest";

import {
  CV_ERROR_CODES,
  CV_EXPORT_BLOCKER_CODES,
  CV_EXPORT_ERROR_CODES,
  CV_EXPORT_STATUSES,
  CV_FRESHNESS_STATES,
  CV_SECTION_KEYS,
  CV_SOURCE_TYPES,
  SECTION_FOR_SOURCE_TYPE,
  cvExportReadinessSchema,
  cvExportRowSchema,
  cvFreshnessRowSchema,
  cvProfileSnapshotSchema,
  cvReviewSummarySchema,
  cvSourceSnapshotSchema,
  downloadCvExportInput,
  parseChildItemsDetail,
  removeCvItemInput,
  reorderCvSectionInput,
  requestCvExportInput,
  resolveCvFreshnessInput,
  retryCvExportInput,
  saveCvEditsInput,
  selectCvSourceInput,
  updateCvLayoutInput,
  type CvFreshnessRow,
  type CvSectionKey,
  type CvSourceSnapshot,
} from "@/domain/cv/contracts";
import {
  changedKeys,
  computeItemMove,
  computeSectionMove,
  draftFromSaved,
  droppedEdits,
  isDirty as isDraftDirty,
  itemKey,
  profileKey,
  reconcileDraft,
  resolveConflict,
  syncDraft,
  toSaveInput,
  validateDraft,
} from "@/domain/cv/draft";
import {
  availableActions,
  bulkRefreshResolutions,
  diffDisplayFields,
  diffProfileFields,
  indexFreshness,
  needsReview,
  primaryAction,
  reviewCount,
} from "@/domain/cv/freshness";
import { CV_LABELS, formatCvDateRange, formatCvPartialDate } from "@/domain/cv/labels";
import { buildCvOutline, type OutlineItemInput } from "@/domain/cv/outline";
import { buildCvPreviewModel } from "@/domain/cv/preview";
import { hasOverride, resolveItemText, resolveProfile, resolveSummary, supportsOverride } from "@/domain/cv/resolve";
import { isValidReorder, isValidSectionOrder, requiredParent } from "@/domain/cv/selection";
import {
  BULK_FOCUS_CANDIDATES,
  achievementPlacements,
  addableSelection,
  announcedPosition,
  choiceKeys,
  clientCorrelationId,
  deriveSaveState,
  fieldElementId,
  firstInvalidField,
  initialPoolOpen,
  isReviewBlocked,
  isSourceChangedConflict,
  isStaleConflict,
  poolAddButton,
  pruneChosen,
  reviewFocusCandidates,
  reviewSummaryKey,
  reviewTargets,
  runSequentialAdds,
  singleResolution,
  stateBadge,
} from "@/features/cv/cv-builder-state";
import type { PoolOption } from "@/features/cv/cv-view";
import { actionFailure, actionSuccess } from "@/server/action-result";
import {
  ORDER,
  achievementSnapshot,
  certificationSnapshot,
  documentRow,
  educationSnapshot,
  experienceSnapshot,
  graduateItems,
  itemRow,
  projectSnapshot,
  skillSnapshot,
  uuid,
} from "./cv-fixtures";

describe("T19 & T20 & T33 S13 editor/review/multi-select state", () => {
  const base = { saving: false, busy: false, dirty: false, conflict: false, unresolved: [] as string[], problems: {} };

  it("reports saved, unsaved, saving and conflict and enables Save only for a valid, resolved, idle change", () => {
    expect(deriveSaveState(base)).toEqual({ status: "saved", canSave: false, showConflict: false });
    expect(deriveSaveState({ ...base, dirty: true })).toEqual({ status: "unsaved", canSave: true, showConflict: false });
    expect(deriveSaveState({ ...base, dirty: true, saving: true })).toMatchObject({ status: "saving", canSave: false });
    expect(deriveSaveState({ ...base, dirty: true, busy: true })).toMatchObject({ status: "unsaved", canSave: false });
    expect(deriveSaveState({ ...base, dirty: true, problems: { title: "required" } })).toMatchObject({ canSave: false });
    expect(deriveSaveState({ ...base, dirty: true, unresolved: ["summary"] })).toEqual({ status: "conflict", canSave: false, showConflict: true });
  });

  it("keeps the conflict panel after a stale save only while there is local text to protect", () => {
    expect(deriveSaveState({ ...base, conflict: true, dirty: true }).showConflict).toBe(true);
    expect(deriveSaveState({ ...base, conflict: true, dirty: false }).showConflict).toBe(false);
  });

  it("recognises only the stale-revision answer as a reloadable conflict", () => {
    expect(isStaleConflict(actionFailure("CONFLICT", "error.conflict"))).toBe(true);
    expect(isStaleConflict(actionFailure("CONFLICT", "cv.error.childItemsExist"))).toBe(false);
    expect(isStaleConflict(actionFailure("VALIDATION", "error.validation"))).toBe(false);
    expect(isStaleConflict({ status: "idle" })).toBe(false);
  });

  it("maps draft fields to their inputs and focuses the first invalid one, opening its wording editor", () => {
    expect(fieldElementId("title")).toBe("cv-title");
    expect(fieldElementId("summary")).toBe("cv-summary");
    expect(fieldElementId("profile.website")).toBe("cv-website");
    expect(fieldElementId(`item.${uuid(3)}`)).toBe(`cv-wording-input-${uuid(3)}`);
    expect(firstInvalidField({})).toBeNull();
    expect(firstInvalidField({ [`item.${uuid(3)}`]: "too_long" })).toEqual({ elementId: `cv-wording-input-${uuid(3)}`, openItemId: uuid(3) });
    expect(firstInvalidField({ "profile.contact_email": "invalid" })).toEqual({ elementId: "cv-contact_email", openItemId: null });
  });

  it("announces the 1-based position after a move", () => {
    expect(announcedPosition(1, "up")).toBe(1);
    expect(announcedPosition(0, "down")).toBe(2);
  });

  it("opens the available list for empty sections and for the suggested record only", () => {
    const open = initialPoolOpen(CV_SECTION_KEYS, (key) => (key === "projects" ? 2 : key === "achievements" ? 1 : 0), (key) => key === "achievements");
    expect(open).toMatchObject({ experience: true, projects: false, achievements: true, education: true });
  });

  it("names the parent of every achievement that renders under a project or an experience", () => {
    const child = (id: string, type = "achievement") => ({ row: { source_snapshot: { source_type: type, source_id: id } } });
    const empty = Object.fromEntries(CV_SECTION_KEYS.map((key) => [key, []])) as unknown as Parameters<typeof achievementPlacements>[0];
    const placements = achievementPlacements({
      ...empty,
      projects: [{ headline: "Skripsi Sistem Antrian", children: [child(uuid(301))] }],
      experience: [{ headline: "Analis", children: [child(uuid(305)), child(uuid(306), "project")] }],
      achievements: [{ headline: "Standalone", children: [child(uuid(302))] }],
    });
    expect(placements).toEqual({ [uuid(301)]: "Skripsi Sistem Antrian", [uuid(305)]: "Analis" });
  });

  it("gives client-side failures a correlation id", () => {
    expect(clientCorrelationId()).toMatch(/^[0-9a-f-]{36}$/);
  });

  describe("T20 review state helpers", () => {
    const snapshot = { schema_version: "cv-source.v1" as const, source_type: "skill" as const, source_id: uuid(401), name: "SQL" };
    const fItem = (n: number, state: CvFreshnessRow["state"], live: number | null = 6): CvFreshnessRow => ({
      target: "item", item_id: uuid(n), state, live_revision: live,
      live_snapshot: state === "changed" || state === "kept" ? snapshot : null,
    }) as CvFreshnessRow;
    const fProfile = (state: "fresh" | "changed" | "kept"): CvFreshnessRow => ({
      target: "profile", item_id: null, state, live_revision: 9,
      live_snapshot: state === "fresh" ? null : { display_name: "Ani", headline: null, summary: null, contact_email: null, phone: null, location: null, website: null },
    });

    it("shows a text badge for every state that needs the user's attention and none for fresh", () => {
      expect(stateBadge("changed")).toEqual({ messageKey: "cv.badge.sourceChanged", variant: "warning" });
      expect(stateBadge("kept")).toEqual({ messageKey: "cv.badge.keptWording", variant: "neutral" });
      expect(stateBadge("deleted")).toEqual({ messageKey: "cv.badge.sourceDeleted", variant: "warning" });
      expect(stateBadge("unconfirmed")).toEqual({ messageKey: "cv.badge.sourceUnconfirmed", variant: "warning" });
      expect(stateBadge("fresh")).toBeNull();
    });

    it("lists the review targets with the profile first and the items in database order", () => {
      const rows = [fItem(1, "changed"), fItem(2, "fresh"), fItem(3, "deleted", null), fItem(4, "kept"), fItem(5, "unconfirmed"), fProfile("changed")];
      expect(reviewTargets(rows)).toEqual([
        { kind: "profile", itemId: null, state: "changed" },
        { kind: "item", itemId: uuid(1), state: "changed" },
        { kind: "item", itemId: uuid(3), state: "deleted" },
        { kind: "item", itemId: uuid(5), state: "unconfirmed" },
      ]);
      expect(reviewTargets([fItem(1, "fresh"), fProfile("kept")])).toEqual([]);
      expect(reviewTargets([])).toEqual([]);
    });

    it("picks the singular or plural summary heading", () => {
      expect(reviewSummaryKey(1)).toBe("cv.review.summaryOne");
      expect(reviewSummaryKey(0)).toBe("cv.review.summaryOther");
      expect(reviewSummaryKey(4)).toBe("cv.review.summaryOther");
    });

    it("blocks a review action while wording of that target is unsaved and only then", () => {
      const item = { kind: "item" as const, itemId: uuid(7) };
      expect(isReviewBlocked(item, [])).toBe(false);
      expect(isReviewBlocked(item, [`item.${uuid(8)}`, "title"])).toBe(false);
      expect(isReviewBlocked(item, [`item.${uuid(7)}`])).toBe(true);
      const profile = { kind: "profile" as const, itemId: null };
      expect(isReviewBlocked(profile, [`item.${uuid(7)}`, "title"])).toBe(false);
      expect(isReviewBlocked(profile, ["profile.headline"])).toBe(true);
      expect(isReviewBlocked(profile, ["summary"])).toBe(true);
    });

    it("builds a one-entry resolution from the live revision the user saw", () => {
      const entry = { state: "changed" as const, liveRevision: 6, liveSnapshot: snapshot };
      expect(singleResolution({ kind: "item", itemId: uuid(7) }, entry, { id: "refresh", action: "refresh", primary: true }))
        .toEqual({ target: "item", item_id: uuid(7), source_revision: 6, action: "refresh" });
      expect(singleResolution({ kind: "profile", itemId: null }, { ...entry, liveRevision: 9 }, { id: "keep_saved", action: "keep", primary: false }))
        .toEqual({ target: "profile", source_revision: 9, action: "keep" });
      expect(singleResolution({ kind: "item", itemId: uuid(7) }, { ...entry, liveRevision: null }, { id: "refresh", action: "refresh", primary: true })).toBeNull();
    });

    it("names the label, aria label and announcement of every choice", () => {
      expect(choiceKeys("refresh")).toEqual({ label: "cv.action.refreshFromSource", aria: "cv.aria.refreshFromSource", announce: "cv.announce.refreshed" });
      expect(choiceKeys("keep_saved")).toEqual({ label: "cv.action.keepSaved", aria: "cv.aria.keepSaved", announce: "cv.announce.keptSaved" });
      expect(choiceKeys("keep_mine")).toEqual({ label: "cv.action.keepMine", aria: "cv.aria.keepMine", announce: "cv.announce.keptMine" });
      expect(choiceKeys("replace")).toEqual({ label: "cv.action.replaceFromSource", aria: "cv.aria.replaceFromSource", announce: "cv.announce.replaced" });
    });

    it("returns focus to the review button, then the summary, then the section heading", () => {
      expect(reviewFocusCandidates({ kind: "item", itemId: uuid(7) }, "skills")).toEqual([`cv-review-open-${uuid(7)}`, "cv-review-heading", "cv-section-heading-skills"]);
      expect(reviewFocusCandidates({ kind: "profile", itemId: null }, null)).toEqual(["cv-review-open-profile", "cv-review-heading", "cv-profile-heading"]);
    });

    it("falls back from the summary to the settings panel after a bulk refresh", () => {
      expect([...BULK_FOCUS_CANDIDATES]).toEqual(["cv-review-heading", "cv-settings-heading"]);
    });

    it("reloads on a changed source without treating it as a stale revision", () => {
      expect(isSourceChangedConflict(actionFailure("CONFLICT", "cv.error.sourceChanged"))).toBe(true);
      expect(isSourceChangedConflict(actionFailure("CONFLICT", "error.conflict"))).toBe(false);
      expect(isSourceChangedConflict(actionFailure("VALIDATION", "cv.error.resolutionInvalid"))).toBe(false);
      expect(isSourceChangedConflict({ status: "idle" })).toBe(false);
      expect(isStaleConflict(actionFailure("CONFLICT", "cv.error.sourceChanged"))).toBe(false);
    });
  });

  describe("T33 pool multi-select rules", () => {
    const option = (n: number, selected = false): PoolOption => ({
      sourceType: "achievement", sourceId: uuid(n), label: `Record ${n}`, detail: null, selected,
    });
    const pool = [option(1), option(2, true), option(3), option(4)];

    it("keeps the chosen records in list order, not click order, and drops what is already on the CV or gone", () => {
      expect(addableSelection(pool, new Set([uuid(4), uuid(1)])).map((entry) => entry.sourceId)).toEqual([uuid(1), uuid(4)]);
      expect(addableSelection(pool, new Set([uuid(2), uuid(3)])).map((entry) => entry.sourceId)).toEqual([uuid(3)]);
      expect(addableSelection(pool, new Set([uuid(99)]))).toEqual([]);
      expect(addableSelection(pool, new Set())).toEqual([]);
    });

    it("shows no button when nothing is left to add, a disabled one with no choice, and a count label otherwise", () => {
      expect(poolAddButton(0, 0)).toBeNull();
      expect(poolAddButton(3, 0)).toEqual({ messageKey: "cv.pool.addNone", disabled: true });
      expect(poolAddButton(3, 2)).toEqual({ messageKey: "cv.pool.addSelected", disabled: false });
    });

    const ok = (cvRevision: number) => actionSuccess(undefined, { cvRevision, itemIds: [], parentItemIds: [] });

    it("adds in order, chaining the revision each answer returns, and reports progress", async () => {
      const calls: Array<[string, number]> = [];
      const onProgress = vi.fn();
      const result = await runSequentialAdds({
        options: [option(1), option(3), option(4)], revision: 10, onProgress,
        add: async (entry, revision) => {
          calls.push([entry.sourceId, revision]);
          return ok(revision + 2);
        },
      });
      expect(calls).toEqual([[uuid(1), 10], [uuid(3), 12], [uuid(4), 14]]);
      expect(result.added.map((entry) => entry.sourceId)).toEqual([uuid(1), uuid(3), uuid(4)]);
      expect(result).toMatchObject({ failed: null, failure: null, revision: 16 });
      expect(onProgress.mock.calls).toEqual([[1, 3], [2, 3], [3, 3]]);
    });

    it("stops at the first server failure, keeps what was added, and hands back the failed answer", async () => {
      const failure = actionFailure("NOT_FOUND", "error.notFound");
      const add = vi.fn(async (entry: PoolOption, revision: number) => (entry.sourceId === uuid(3) ? failure : ok(revision + 1)));
      const result = await runSequentialAdds({ options: [option(1), option(3), option(4)], revision: 5, add });
      expect(add).toHaveBeenCalledTimes(2);
      expect(result.added.map((entry) => entry.sourceId)).toEqual([uuid(1)]);
      expect(result.failed?.sourceId).toBe(uuid(3));
      expect(result.failure).toBe(failure);
      expect(result.revision).toBe(6);
    });

    it("treats a thrown call as a failure without an answer and never rejects", async () => {
      const result = await runSequentialAdds({
        options: [option(1), option(3)], revision: 1,
        add: async (entry, revision) => {
          if (entry.sourceId === uuid(3)) throw new Error("network");
          return ok(revision + 1);
        },
      });
      expect(result.added).toHaveLength(1);
      expect(result.failed?.sourceId).toBe(uuid(3));
      expect(result.failure).toBeNull();
      expect(result.revision).toBe(2);
    });

    it("does not guess a revision: a success without a numeric revision stops the run", async () => {
      const add = vi.fn(async () => actionSuccess(undefined, {}));
      const result = await runSequentialAdds({ options: [option(1), option(3)], revision: 7, add });
      expect(add).toHaveBeenCalledTimes(1);
      expect(result.added).toEqual([]);
      expect(result.failed?.sourceId).toBe(uuid(1));
      expect(result.failure).toBeNull();
      expect(result.revision).toBe(7);
    });

    it("returns an empty run untouched", async () => {
      const add = vi.fn();
      expect(await runSequentialAdds({ options: [], revision: 3, add })).toEqual({ added: [], failed: null, failure: null, revision: 3 });
      expect(add).not.toHaveBeenCalled();
    });

    it("drops every id whose record is on the CV now, keeps the rest, and keeps ids it does not know", () => {
      const opts = [option(1, true), option(2, false), option(3, true)];
      expect([...pruneChosen(new Set([uuid(1), uuid(2), uuid(3), uuid(99)]), opts)].sort()).toEqual([uuid(2), uuid(99)].sort());
    });

    it("returns the same set when nothing changes, so a reload does not re-render for nothing", () => {
      const chosen = new Set([uuid(2)]);
      expect(pruneChosen(chosen, [option(1, true), option(2, false)])).toBe(chosen);
      const empty = new Set<string>();
      expect(pruneChosen(empty, [option(1, true)])).toBe(empty);
    });
  });
});

describe("T18–T21 CV contracts", () => {
  const ID = "a5000000-0000-4000-8000-000000000001";
  const ID2 = "a5000000-0000-4000-8000-000000000002";

  it("pins the six section keys and maps every source type", () => {
    expect([...CV_SECTION_KEYS]).toEqual(["experience", "projects", "achievements", "education", "skills", "certifications"]);
    expect([...CV_SOURCE_TYPES]).toEqual(["experience", "project", "achievement", "education", "skill", "certification"]);
    expect(SECTION_FOR_SOURCE_TYPE).toEqual({
      experience: "experience",
      project: "projects",
      achievement: "achievements",
      education: "education",
      skill: "skills",
      certification: "certifications",
    });
  });

  it("lists the database error codes", () => {
    expect([...CV_ERROR_CODES].sort()).toEqual([
      "AUTH_REQUIRED", "CV_CHILD_ITEMS_EXIST", "CV_EXPORT_BLOCKED", "CV_EXPORT_EXPIRED", "CV_EXPORT_IMMUTABLE", "CV_EXPORT_IN_PROGRESS",
      "CV_EXPORT_NOT_FOUND", "CV_EXPORT_NOT_READY", "CV_EXPORT_NOT_RETRYABLE", "CV_ITEM_IMMUTABLE", "CV_ITEM_NOT_FOUND", "CV_NOT_FOUND",
      "CV_OVERRIDE_UNSUPPORTED", "CV_REORDER_INVALID", "CV_RESOLUTION_INVALID", "CV_SOURCE_CHANGED", "CV_SOURCE_DUPLICATE", "CV_SOURCE_INELIGIBLE",
      "CV_SOURCE_NOT_FOUND", "EXPORT_RETRY_UNAVAILABLE", "IDEMPOTENCY_KEY_REUSED", "INVALID_CV_INPUT", "ONBOARDING_REQUIRED", "STALE_REVISION",
    ]);
  });

  describe("source snapshots", () => {
    const base = { schema_version: "cv-source.v1" as const, source_id: ID };
    const samples = {
      experience: {
        ...base, source_type: "experience", organization: "PT A", role_title: "Analis", kind: "employment", description: null,
        start_date: "2023-06-01", start_precision: "month", end_date: null, end_precision: null, is_current: true,
      },
      project: {
        ...base, source_type: "project", title: "Skripsi", description: null, user_role: null, outcome: null, status: "completed",
        start_date: null, start_precision: null, end_date: null, end_precision: null, is_current: false, experience_id: null,
      },
      achievement: {
        ...base, source_type: "achievement", title: "Hasil", cv_bullet: "Membangun dasbor", achieved_on: "2024-01-01",
        experience_id: null, project_id: ID2,
      },
      education: {
        ...base, source_type: "education", institution: "Universitas", qualification: "S1", field_of_study: null, description: null,
        start_date: "2019-01-01", start_precision: "year", end_date: "2023-01-01", end_precision: "year", is_current: false,
      },
      skill: { ...base, source_type: "skill", name: "SQL" },
      certification: {
        ...base, source_type: "certification", name: "Sertifikat", issuer: null, issued_date: null, issued_precision: null, credential_url: null,
      },
    } as const;

    it.each(Object.entries(samples))("accepts a %s snapshot with the documented fields", (_type, sample) => {
      expect(cvSourceSnapshotSchema.safeParse(sample).success).toBe(true);
    });

    it.each(["raw_text", "source_excerpt", "contribution", "scope", "metrics", "activity_id", "origin"])(
      "rejects the forbidden key %s",
      (key) => {
        expect(cvSourceSnapshotSchema.safeParse({ ...samples.achievement, [key]: "WP-PRIVATE" }).success).toBe(false);
      },
    );

    it("rejects a missing display field and an unknown type", () => {
      const { title: _title, ...missing } = samples.achievement;
      expect(cvSourceSnapshotSchema.safeParse(missing).success).toBe(false);
      expect(cvSourceSnapshotSchema.safeParse({ ...samples.skill, source_type: "hobby" }).success).toBe(false);
      expect(cvSourceSnapshotSchema.safeParse({ ...samples.skill, schema_version: "cv-source.v2" }).success).toBe(false);
    });
  });

  describe("T18 inputs & parseChildItemsDetail", () => {
    it("selectCvSourceInput requires a positive revision, a known type and a UUID", () => {
      expect(selectCvSourceInput.safeParse({ expected_revision: 1, source_type: "skill", source_id: ID }).success).toBe(true);
      expect(selectCvSourceInput.safeParse({ expected_revision: 0, source_type: "skill", source_id: ID }).success).toBe(false);
      expect(selectCvSourceInput.safeParse({ expected_revision: 1, source_type: "hobby", source_id: ID }).success).toBe(false);
      expect(selectCvSourceInput.safeParse({ expected_revision: 1, source_type: "skill", source_id: "nope" }).success).toBe(false);
      expect(selectCvSourceInput.safeParse({ expected_revision: 1, source_type: "skill", source_id: ID, user_id: ID }).success).toBe(false);
    });

    it("removeCvItemInput takes an explicit child decision", () => {
      expect(removeCvItemInput.safeParse({ expected_revision: 2, item_id: ID, remove_children: false }).success).toBe(true);
      expect(removeCvItemInput.safeParse({ expected_revision: 2, item_id: ID }).success).toBe(false);
      expect(removeCvItemInput.safeParse({ expected_revision: 2, item_id: "x", remove_children: true }).success).toBe(false);
    });

    it("reorderCvSectionInput rejects unknown sections and duplicate ids", () => {
      expect(reorderCvSectionInput.safeParse({ expected_revision: 3, section_key: "skills", item_ids: [ID, ID2] }).success).toBe(true);
      expect(reorderCvSectionInput.safeParse({ expected_revision: 3, section_key: "hobbies", item_ids: [ID] }).success).toBe(false);
      expect(reorderCvSectionInput.safeParse({ expected_revision: 3, section_key: "skills", item_ids: [ID, ID] }).success).toBe(false);
      expect(reorderCvSectionInput.safeParse({ expected_revision: 3, section_key: "skills", item_ids: ["nope"] }).success).toBe(false);
    });

    it("updateCvLayoutInput needs a locale or a full permutation", () => {
      const order = ["skills", "education", "experience", "projects", "achievements", "certifications"];
      expect(updateCvLayoutInput.safeParse({ expected_revision: 1, locale: "id" }).success).toBe(true);
      expect(updateCvLayoutInput.safeParse({ expected_revision: 1, section_order: order }).success).toBe(true);
      expect(updateCvLayoutInput.safeParse({ expected_revision: 1 }).success).toBe(false);
      expect(updateCvLayoutInput.safeParse({ expected_revision: 1, locale: "fr" }).success).toBe(false);
      expect(updateCvLayoutInput.safeParse({ expected_revision: 1, section_order: order.slice(1) }).success).toBe(false);
      expect(updateCvLayoutInput.safeParse({ expected_revision: 1, section_order: [...order.slice(1), "education"] }).success).toBe(false);
    });

    it("parseChildItemsDetail accepts a JSON array of UUIDs only and rejects anything else", () => {
      expect(parseChildItemsDetail(JSON.stringify([ID, ID2]))).toEqual([ID, ID2]);
      expect(parseChildItemsDetail("[]")).toEqual([]);
      expect(parseChildItemsDetail(JSON.stringify(["WP-PRIVATE-CV-SENTINEL"]))).toBeNull();
      expect(parseChildItemsDetail(JSON.stringify([ID, 5]))).toBeNull();
      expect(parseChildItemsDetail(JSON.stringify({ id: ID }))).toBeNull();
      expect(parseChildItemsDetail("not json")).toBeNull();
      expect(parseChildItemsDetail(null)).toBeNull();
      expect(parseChildItemsDetail(undefined)).toBeNull();
    });
  });

  describe("T19 edit contracts", () => {
    it("adds the override error code", () => {
      expect(CV_ERROR_CODES).toContain("CV_OVERRIDE_UNSUPPORTED");
    });

    it("requires at least one edit and accepts null as clear", () => {
      expect(saveCvEditsInput.safeParse({ expected_revision: 1 }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ expected_revision: 0, title: "x" }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ expected_revision: 1, summary_override: null }).success).toBe(true);
      expect(saveCvEditsInput.safeParse({ expected_revision: 1, item_overrides: [{ item_id: ID, override_text: null }] }).success).toBe(true);
    });

    it("enforces limits, key sets, uuids and duplicates", () => {
      const rev = { expected_revision: 1 };
      expect(saveCvEditsInput.safeParse({ ...rev, title: " " }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ ...rev, title: "t".repeat(121) }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ ...rev, summary_override: "s".repeat(5001) }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ ...rev, profile_overrides: { nickname: "x" } }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ ...rev, profile_overrides: { website: "ftp://example.com" } }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ ...rev, profile_overrides: { website: "https://example.com", headline: null } }).success).toBe(true);
      expect(saveCvEditsInput.safeParse({ ...rev, profile_overrides: { contact_email: "bad" } }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ ...rev, item_overrides: [{ item_id: "nope", override_text: "a" }] }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ ...rev, item_overrides: [{ item_id: ID, override_text: "o".repeat(2001) }] }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ ...rev, item_overrides: [{ item_id: ID, override_text: "a" }, { item_id: ID, override_text: "b" }] }).success).toBe(false);
      expect(saveCvEditsInput.safeParse({ ...rev, user_id: ID, title: "x" }).success).toBe(false);
    });

    it("accepts display overrides on the profile snapshot and rejects unknown keys", () => {
      const base = { schema_version: "cv-profile.v1", display_name: "Ani", summary: null };
      expect(cvProfileSnapshotSchema.safeParse({ ...base, display_overrides: { headline: "Analyst" } }).success).toBe(true);
      expect(cvProfileSnapshotSchema.safeParse({ ...base, display_overrides: { nickname: "x" } }).success).toBe(false);
      expect(cvProfileSnapshotSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
      expect(cvProfileSnapshotSchema.safeParse({ ...base, display_overrides: { website: "javascript:alert(1)" } }).success).toBe(false);
    });
  });

  describe("T20 freshness contracts", () => {
    const ITEM = "a5000000-0000-4000-8000-0000000000a1";
    const ITEM2 = "a5000000-0000-4000-8000-0000000000a2";
    const resolution = (overrides: Record<string, unknown> = {}) => ({ target: "item", item_id: ITEM, source_revision: 3, action: "refresh", ...overrides });
    const profileSnapshot = { display_name: "Ani", headline: null, summary: null, contact_email: null, phone: null, location: null, website: null };
    const achievement = {
      schema_version: "cv-source.v1", source_type: "achievement", source_id: ITEM2, title: "Hasil", cv_bullet: "Membangun dasbor",
      achieved_on: "2024-01-01", experience_id: null, project_id: null,
    };

    it("lists the five freshness states", () => {
      expect([...CV_FRESHNESS_STATES]).toEqual(["fresh", "changed", "kept", "deleted", "unconfirmed"]);
    });

    it("resolveCvFreshnessInput validates item/profile resolutions, limits 1-200, and rejects duplicates/invalid", () => {
      expect(resolveCvFreshnessInput.safeParse({
        expected_revision: 4,
        resolutions: [resolution(), resolution({ item_id: ITEM2, action: "keep" }), { target: "profile", source_revision: 2, action: "replace" }],
      }).success).toBe(true);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: [] }).success).toBe(false);
      const many = (count: number) => Array.from({ length: count }, (_, n) => resolution({ item_id: `a5000000-0000-4000-8000-${String(n).padStart(12, "0")}` }));
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: many(200) }).success).toBe(true);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: many(201) }).success).toBe(false);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: [resolution(), resolution({ action: "keep" })] }).success).toBe(false);
      const profile = { target: "profile", source_revision: 1, action: "keep" };
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: [profile, { ...profile, action: "refresh" }] }).success).toBe(false);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: [resolution({ extra: true })] }).success).toBe(false);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: [{ ...profile, item_id: ITEM }] }).success).toBe(false);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: [resolution({ action: "merge" })] }).success).toBe(false);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: [resolution({ source_revision: 0 })] }).success).toBe(false);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 0, resolutions: [resolution()] }).success).toBe(false);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1, resolutions: [resolution({ item_id: "nope" })] }).success).toBe(false);
      expect(resolveCvFreshnessInput.safeParse({ expected_revision: 1.5, resolutions: [resolution()] }).success).toBe(false);
    });

    it("cvFreshnessRowSchema validates states, snapshots, and summary counters", () => {
      expect(cvFreshnessRowSchema.safeParse({ target: "item", item_id: ITEM, state: "fresh", live_revision: 2, live_snapshot: null }).success).toBe(true);
      expect(cvFreshnessRowSchema.safeParse({ target: "item", item_id: ITEM, state: "changed", live_revision: 3, live_snapshot: achievement }).success).toBe(true);
      expect(cvFreshnessRowSchema.safeParse({ target: "item", item_id: ITEM, state: "deleted", live_revision: null, live_snapshot: null }).success).toBe(true);
      expect(cvFreshnessRowSchema.safeParse({ target: "profile", item_id: null, state: "kept", live_revision: 5, live_snapshot: profileSnapshot }).success).toBe(true);
      expect(cvFreshnessRowSchema.safeParse({ target: "profile", item_id: null, state: "fresh", live_revision: 5, live_snapshot: null }).success).toBe(true);
      const base = { target: "item", item_id: ITEM, state: "changed", live_revision: 3, live_snapshot: achievement };
      expect(cvFreshnessRowSchema.safeParse({ ...base, state: "stale" }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ ...base, live_snapshot: { ...achievement, raw_text: "private" } }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ ...base, item_id: null }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ target: "profile", item_id: ITEM, state: "changed", live_revision: 1, live_snapshot: profileSnapshot }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ target: "profile", item_id: null, state: "deleted", live_revision: 1, live_snapshot: null }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ target: "profile", item_id: null, state: "changed", live_revision: 1, live_snapshot: { ...profileSnapshot, display_overrides: {} } }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ target: "item", item_id: ITEM, state: "changed", live_revision: 3, live_snapshot: null }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ target: "item", item_id: ITEM, state: "kept", live_revision: 3, live_snapshot: null }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ target: "item", item_id: ITEM, state: "fresh", live_revision: 3, live_snapshot: achievement }).success).toBe(false);
      expect(cvFreshnessRowSchema.safeParse({ target: "profile", item_id: null, state: "changed", live_revision: 3, live_snapshot: null }).success).toBe(false);
      expect(cvReviewSummarySchema.safeParse({ has_cv: true, review_count: 2, available_count: 0 }).success).toBe(true);
      expect(cvReviewSummarySchema.safeParse({ has_cv: false, review_count: 0, available_count: 3 }).success).toBe(true);
      expect(cvReviewSummarySchema.safeParse({ has_cv: true, review_count: -1, available_count: 0 }).success).toBe(false);
      expect(cvReviewSummarySchema.safeParse({ has_cv: true, review_count: 1, available_count: 0, extra: 1 }).success).toBe(false);
    });
  });

  describe("T21 CV export contracts", () => {
    const EXPORT = "a5000000-0000-4000-8000-0000000000e1";
    const CV_ID = "a5000000-0000-4000-8000-0000000000c1";
    const row = (overrides: Record<string, unknown> = {}) => ({
      id: EXPORT, cv_id: CV_ID, cv_revision: 4, status: "queued", error_code: null, attempt_count: 0, page_count: null, byte_size: null,
      started_at: null, finished_at: null, expires_at: null, purged_at: null, created_at: "2026-10-06T10:00:00Z", updated_at: "2026-10-06T10:00:00Z", revision: 1,
      ...overrides,
    });

    it("pins blocker codes, statuses and the worker error allowlist", () => {
      expect([...CV_EXPORT_BLOCKER_CODES]).toEqual(["CV_NOT_FOUND", "NAME_REQUIRED", "CONTENT_REQUIRED", "ITEM_CHANGED", "ITEM_DELETED", "ITEM_UNCONFIRMED", "PROFILE_CHANGED"]);
      expect([...CV_EXPORT_STATUSES]).toEqual(["queued", "running", "succeeded", "failed"]);
      expect([...CV_EXPORT_ERROR_CODES].sort()).toEqual([
        "ACCOUNT_DELETING", "EXPORT_RENDER_INVALID", "EXPORT_SNAPSHOT_INVALID", "EXPORT_TIMEOUT", "EXPORT_TOO_LONG", "RENDERER_TIMEOUT", "RENDERER_UNAVAILABLE", "STORAGE_UNAVAILABLE",
      ]);
    });

    it("cvExportReadinessSchema validates ready, blocked, missing, and rejects broken", () => {
      expect(cvExportReadinessSchema.safeParse({ has_cv: true, cv_revision: 8, ready: true, blockers: [] }).success).toBe(true);
      expect(cvExportReadinessSchema.safeParse({
        has_cv: true, cv_revision: 8, ready: false, blockers: [{ code: "ITEM_CHANGED", item_id: ID }, { code: "NAME_REQUIRED" }],
      }).success).toBe(true);
      expect(cvExportReadinessSchema.safeParse({ has_cv: false, cv_revision: null, ready: false, blockers: [{ code: "CV_NOT_FOUND" }] }).success).toBe(true);
      expect(cvExportReadinessSchema.safeParse({ has_cv: true, cv_revision: 8, ready: true, blockers: [{ code: "NAME_REQUIRED" }] }).success).toBe(false);
      expect(cvExportReadinessSchema.safeParse({ has_cv: true, cv_revision: 8, ready: false, blockers: [] }).success).toBe(false);
      expect(cvExportReadinessSchema.safeParse({ has_cv: false, cv_revision: null, ready: true, blockers: [] }).success).toBe(false);
      expect(cvExportReadinessSchema.safeParse({ has_cv: true, cv_revision: 8, ready: false, blockers: [{ code: "ITEM_WEIRD" }] }).success).toBe(false);
      expect(cvExportReadinessSchema.safeParse({ has_cv: true, cv_revision: 8, ready: false, blockers: [{ code: "ITEM_CHANGED", item_id: "nope" }] }).success).toBe(false);
      expect(cvExportReadinessSchema.safeParse({ has_cv: true, cv_revision: 8, ready: false, blockers: [{ code: "ITEM_CHANGED", text: "WP-PRIVATE" }] }).success).toBe(false);
      expect(cvExportReadinessSchema.safeParse({ has_cv: true, cv_revision: 8, ready: true, blockers: [], extra: 1 }).success).toBe(false);
    });

    it("cvExportRowSchema accepts safe columns and rejects private columns/invalid statuses", () => {
      expect(cvExportRowSchema.safeParse(row()).success).toBe(true);
      expect(cvExportRowSchema.safeParse(row({ status: "running", attempt_count: 1, started_at: "2026-10-06T10:00:01Z" })).success).toBe(true);
      expect(cvExportRowSchema.safeParse(row({
        status: "succeeded", attempt_count: 1, page_count: 2, byte_size: 54321, finished_at: "2026-10-06T10:00:05Z", expires_at: "2026-10-07T10:00:05Z",
      })).success).toBe(true);
      expect(cvExportRowSchema.safeParse(row({ status: "failed", attempt_count: 1, error_code: "RENDERER_TIMEOUT", finished_at: "2026-10-06T10:00:05Z" })).success).toBe(true);
      for (const key of ["snapshot", "attempt_token", "lease_expires_at", "object_key", "idempotency_key", "user_id"]) {
        expect(cvExportRowSchema.safeParse(row({ [key]: "WP-PRIVATE" })).success).toBe(false);
      }
      expect(cvExportRowSchema.safeParse(row({ status: "done" })).success).toBe(false);
      expect(cvExportRowSchema.safeParse(row({ status: "failed", attempt_count: 1, error_code: "SECRET_TEXT" })).success).toBe(false);
      expect(cvExportRowSchema.safeParse(row({ status: "failed", attempt_count: 1, error_code: null })).success).toBe(false);
      expect(cvExportRowSchema.safeParse(row({ error_code: "EXPORT_TIMEOUT" })).success).toBe(false);
      expect(cvExportRowSchema.safeParse(row({ attempt_count: 4 })).success).toBe(false);
      expect(cvExportRowSchema.safeParse(row({ page_count: 21 })).success).toBe(false);
    });

    it("requestCvExportInput, retryCvExportInput and downloadCvExportInput enforce shapes and trim keys", () => {
      expect(requestCvExportInput.safeParse({ expected_revision: 3, idempotency_key: "req-1_A" }).success).toBe(true);
      expect(requestCvExportInput.parse({ expected_revision: 3, idempotency_key: "  req-1  " }).idempotency_key).toBe("req-1");
      expect(requestCvExportInput.safeParse({ expected_revision: 3, idempotency_key: "k".repeat(200) }).success).toBe(true);
      expect(requestCvExportInput.safeParse({ expected_revision: 3, idempotency_key: "k".repeat(201) }).success).toBe(false);
      expect(requestCvExportInput.safeParse({ expected_revision: 3, idempotency_key: "" }).success).toBe(false);
      expect(requestCvExportInput.safeParse({ expected_revision: 3, idempotency_key: "bad key" }).success).toBe(false);
      expect(requestCvExportInput.safeParse({ expected_revision: 3, idempotency_key: "bad/key" }).success).toBe(false);
      expect(requestCvExportInput.safeParse({ expected_revision: 0, idempotency_key: "ok" }).success).toBe(false);
      expect(requestCvExportInput.safeParse({ expected_revision: 1.5, idempotency_key: "ok" }).success).toBe(false);
      expect(requestCvExportInput.safeParse({ expected_revision: 1, idempotency_key: "ok", user_id: ID }).success).toBe(false);
      for (const schema of [retryCvExportInput, downloadCvExportInput]) {
        expect(schema.safeParse({ export_id: ID }).success).toBe(true);
        expect(schema.safeParse({ export_id: "nope" }).success).toBe(false);
        expect(schema.safeParse({ export_id: ID, object_key: "x" }).success).toBe(false);
        expect(schema.safeParse({}).success).toBe(false);
      }
    });
  });
});

describe("T19 CV draft, sync & moves", () => {
  const saved = () => draftFromSaved(documentRow(), graduateItems());

  it("starts equal to the saved CV and only override-capable items get a field", () => {
    const draft = saved();
    expect(draft.title).toBe("Master CV");
    expect(draft[itemKey(uuid(1))]).toBe("");
    expect(itemKey(uuid(5)) in draft).toBe(false);
    expect(isDraftDirty(draft, { ...draft })).toBe(false);
  });

  it("diffs by trimmed value and builds a minimal save input", () => {
    const base = saved();
    const draft = { ...base, title: " CV Ani ", summary: "Ringkasan", [profileKey("headline")]: "Analyst", [itemKey(uuid(3))]: "Custom", [itemKey(uuid(1))]: "  " };
    expect(changedKeys(base, draft)).toEqual(["item.00000000-0000-4000-8000-000000000003", "profile.headline", "summary", "title"]);
    expect(toSaveInput(base, draft, 4)).toEqual({
      expected_revision: 4, title: "CV Ani", summary_override: "Ringkasan",
      profile_overrides: { headline: "Analyst" }, item_overrides: [{ item_id: uuid(3), override_text: "Custom" }],
    });
    expect(toSaveInput(base, { ...base }, 4)).toBeNull();
  });

  it("sends null to clear an existing override", () => {
    const document = documentRow({ summary_override: "Old" });
    const base = draftFromSaved(document, graduateItems());
    expect(toSaveInput(base, { ...base, summary: "" }, 2)).toEqual({ expected_revision: 2, summary_override: null });
  });

  it("reports field problems without echoing values", () => {
    const draft = { ...saved(), title: " ", [profileKey("website")]: "ftp://x", [profileKey("contact_email")]: "nope", summary: "s".repeat(5001) };
    expect(validateDraft(draft)).toEqual({ title: "required", "profile.website": "invalid", "profile.contact_email": "invalid", summary: "too_long" });
    expect(validateDraft(saved())).toEqual({});
  });

  it("reconciles unchanged, mine and conflicting fields", () => {
    const base = { ...saved(), title: "A", summary: "A", [itemKey(uuid(1))]: "A", [itemKey(uuid(2))]: "A" };
    const draft = { ...base, title: "mine", summary: "mine", [itemKey(uuid(1))]: "mine" };
    const server = { ...base, title: "theirs", summary: "A", [itemKey(uuid(2))]: "theirs" };
    const result = reconcileDraft({ base, draft, server });
    expect(result.fields.title).toBe("conflict");
    expect(result.fields.summary).toBe("mine");
    expect(result.fields[itemKey(uuid(1))]).toBe("mine");
    expect(result.fields[itemKey(uuid(2))]).toBe("unchanged");
    expect(result.merged.title).toBe("mine");
    expect(result.merged[itemKey(uuid(2))]).toBe("theirs");
  });

  it("treats identical edits and removed server fields correctly", () => {
    const base = { ...saved(), summary: "A" };
    const draft = { ...base, summary: "same", [itemKey(uuid(9))]: "orphan" };
    const server = { ...base, summary: "same" };
    const result = reconcileDraft({ base, draft, server });
    expect(result.fields.summary).toBe("unchanged");
    expect(itemKey(uuid(9)) in result.merged).toBe(false);
  });

  describe("moves", () => {
    it("swaps neighbours in a section and stops at the edges", () => {
      const items = [
        itemRow(uuid(10), "skills", 1, graduateItems()[4]!.source_snapshot),
        itemRow(uuid(11), "skills", 2, graduateItems()[4]!.source_snapshot),
        itemRow(uuid(12), "skills", 3, graduateItems()[4]!.source_snapshot),
      ];
      expect(computeItemMove(items, uuid(11), "up", ORDER)).toEqual({ sectionKey: "skills", itemIds: [uuid(11), uuid(10), uuid(12)] });
      expect(computeItemMove(items, uuid(11), "down", ORDER)?.itemIds).toEqual([uuid(10), uuid(12), uuid(11)]);
      expect(computeItemMove(items, uuid(10), "up", ORDER)).toBeNull();
      expect(computeItemMove(items, uuid(12), "down", ORDER)).toBeNull();
      expect(computeItemMove(items, uuid(99), "down", ORDER)).toBeNull();
    });

    it("moves a child achievement only among the siblings of its parent", () => {
      const project = uuid(101);
      const items = [
        itemRow(uuid(2), "projects", 1, graduateItems()[1]!.source_snapshot),
        itemRow(uuid(20), "achievements", 1, achievementSnapshot(uuid(501))),
        itemRow(uuid(21), "achievements", 2, achievementSnapshot(uuid(502), { project_id: project })),
        itemRow(uuid(22), "achievements", 3, achievementSnapshot(uuid(503))),
        itemRow(uuid(23), "achievements", 4, achievementSnapshot(uuid(504), { project_id: project })),
      ];
      expect(computeItemMove(items, uuid(23), "up", ORDER)?.itemIds).toEqual([uuid(20), uuid(23), uuid(22), uuid(21)]);
      expect(computeItemMove(items, uuid(21), "up", ORDER)).toBeNull();
      expect(computeItemMove(items, uuid(22), "up", ORDER)?.itemIds).toEqual([uuid(22), uuid(21), uuid(20), uuid(23)]);
      expect(computeItemMove(items, uuid(22), "down", ORDER)).toBeNull();
    });

    it("moves sections while keeping a valid permutation", () => {
      const down = computeSectionMove(ORDER, "experience", "down");
      expect(down?.slice(0, 2)).toEqual(["projects", "experience"]);
      expect(isValidSectionOrder(down)).toBe(true);
      expect(computeSectionMove(ORDER, "experience", "up")).toBeNull();
      expect(computeSectionMove(ORDER, "certifications", "down")).toBeNull();
    });
  });

  describe("sync", () => {
    it("adopts saved values for untouched fields and keeps the user's edits", () => {
      const base = { ...draftFromSaved(documentRow(), graduateItems()) };
      const draft = { ...base, summary: "mine" };
      const savedDraft = { ...base, title: "Saved title", [itemKey(uuid(1))]: "theirs" };
      const sync = syncDraft({ base, draft, unresolved: [], saved: savedDraft });
      expect(sync.draft.title).toBe("Saved title");
      expect(sync.draft.summary).toBe("mine");
      expect(sync.draft[itemKey(uuid(1))]).toBe("theirs");
      expect(sync.unresolved).toEqual([]);
      expect(sync.base).toEqual(savedDraft);
    });

    it("keeps conflicting text, marks it unresolved, and carries the mark across further syncs", () => {
      const base = draftFromSaved(documentRow(), graduateItems());
      const draft = { ...base, title: "mine" };
      const savedDraft = { ...base, title: "theirs" };
      const first = syncDraft({ base, draft, unresolved: [], saved: savedDraft });
      expect(first.draft.title).toBe("mine");
      expect(first.unresolved).toEqual(["title"]);
      const second = syncDraft({ ...first, saved: savedDraft });
      expect(second.unresolved).toEqual(["title"]);
      expect(isDraftDirty(second.base, second.draft)).toBe(true);
    });

    it("resolves a conflict either way", () => {
      const base = draftFromSaved(documentRow(), graduateItems());
      const savedDraft = { ...base, title: "theirs" };
      const sync = syncDraft({ base, draft: { ...base, title: "mine" }, unresolved: [], saved: savedDraft });
      const kept = resolveConflict(sync, "title", "mine", savedDraft);
      expect(kept).toMatchObject({ draft: { title: "mine" }, unresolved: [] });
      const used = resolveConflict(sync, "title", "saved", savedDraft);
      expect(used).toMatchObject({ draft: { title: "theirs" }, unresolved: [] });
      expect(isDraftDirty(used.base, used.draft)).toBe(false);
    });

    it("clears the mark once the draft equals the saved value", () => {
      const base = draftFromSaved(documentRow(), graduateItems());
      const savedDraft = { ...base, title: "same" };
      const next = syncDraft({ base, draft: { ...base, title: "same" }, unresolved: ["title"], saved: savedDraft });
      expect(next.unresolved).toEqual([]);
    });

    it("reports edited wording of items that disappeared from the saved CV instead of dropping it silently", () => {
      const base = draftFromSaved(documentRow(), graduateItems());
      const draft = { ...base, [itemKey(uuid(3))]: "Typed text", [itemKey(uuid(4))]: "Also typed" };
      const savedDraft = { ...base };
      delete savedDraft[itemKey(uuid(3))];
      delete savedDraft[itemKey(uuid(1))];
      expect(droppedEdits({ base, draft, saved: savedDraft })).toEqual([itemKey(uuid(3))]);
      expect(droppedEdits({ base, draft: base, saved: savedDraft })).toEqual([]);
      expect(itemKey(uuid(3)) in syncDraft({ base, draft, unresolved: [], saved: savedDraft }).draft).toBe(false);
    });
  });
});

describe("T20 CV freshness rules", () => {
  const fItem = (n: number, state: CvFreshnessRow["state"], liveRevision: number | null = 5): CvFreshnessRow => ({
    target: "item", item_id: uuid(n), state, live_revision: liveRevision,
    live_snapshot: state === "changed" || state === "kept" ? achievementSnapshot(uuid(900 + n)) : null,
  }) as CvFreshnessRow;
  const fProfile = (state: "fresh" | "changed" | "kept"): CvFreshnessRow => ({
    target: "profile", item_id: null, state, live_revision: 7,
    live_snapshot: state === "fresh" ? null : { display_name: "Ani", headline: null, summary: null, contact_email: null, phone: null, location: null, website: null },
  });

  it("flags changed, deleted and unconfirmed for review, nothing else", () => {
    expect(needsReview("changed")).toBe(true);
    expect(needsReview("deleted")).toBe(true);
    expect(needsReview("unconfirmed")).toBe(true);
    expect(needsReview("fresh")).toBe(false);
    expect(needsReview("kept")).toBe(false);
  });

  describe("actions per state (decision 0026, point 3)", () => {
    for (const target of ["item", "profile"] as const) {
      it(`${target}: changed without wording refreshes first and may keep the saved wording`, () => {
        const actions = availableActions({ state: "changed", hasOverride: false, target });
        expect(actions).toEqual([
          { id: "refresh", action: "refresh", primary: true },
          { id: "keep_saved", action: "keep", primary: false },
        ]);
        expect(primaryAction({ state: "changed", hasOverride: false, target })?.id).toBe("refresh");
      });

      it(`${target}: changed with manual wording keeps the wording by refreshing details, or replaces explicitly`, () => {
        const actions = availableActions({ state: "changed", hasOverride: true, target });
        expect(actions).toEqual([
          { id: "keep_mine", action: "refresh", primary: true },
          { id: "replace", action: "replace", primary: false },
        ]);
        expect(primaryAction({ state: "changed", hasOverride: true, target })?.action).toBe("refresh");
      });

      it(`${target}: kept only offers an optional refresh, with or without wording`, () => {
        expect(availableActions({ state: "kept", hasOverride: false, target })).toEqual([{ id: "refresh", action: "refresh", primary: false }]);
        expect(availableActions({ state: "kept", hasOverride: true, target })).toEqual([{ id: "refresh", action: "refresh", primary: false }]);
        expect(primaryAction({ state: "kept", hasOverride: false, target })).toBeNull();
      });

      it(`${target}: fresh, deleted and unconfirmed offer no resolution`, () => {
        for (const state of ["fresh", "deleted", "unconfirmed"] as const) {
          for (const hasOverride of [false, true]) {
            expect(availableActions({ state, hasOverride, target })).toEqual([]);
            expect(primaryAction({ state, hasOverride, target })).toBeNull();
          }
        }
      });
    }
  });

  describe("index and counts", () => {
    const rows = [fItem(1, "changed"), fItem(2, "fresh", 3), fItem(3, "deleted", null), fItem(4, "unconfirmed"), fItem(5, "kept"), fProfile("changed")];

    it("indexes item rows by id and keeps the profile row apart", () => {
      const index = indexFreshness(rows);
      expect(index.items.get(uuid(1))).toMatchObject({ state: "changed", liveRevision: 5 });
      expect(index.items.get(uuid(3))).toMatchObject({ state: "deleted", liveRevision: null, liveSnapshot: null });
      expect(index.items.size).toBe(5);
      expect(index.profile).toMatchObject({ state: "changed", liveRevision: 7 });
      expect(indexFreshness([fItem(1, "fresh")]).profile).toBeNull();
    });

    it("counts changed, deleted and unconfirmed items plus a changed profile", () => {
      expect(reviewCount(rows)).toBe(4);
      expect(reviewCount([...rows.slice(0, 5), fProfile("kept")])).toBe(3);
      expect(reviewCount([...rows.slice(0, 5), fProfile("fresh")])).toBe(3);
      expect(reviewCount([])).toBe(0);
    });
  });

  describe("bulk refresh", () => {
    it("selects only changed items without manual wording and carries the live revision", () => {
      const rows = [fItem(1, "changed", 9), fItem(2, "changed", 4), fItem(3, "kept"), fItem(4, "fresh"), fItem(5, "deleted", null), fItem(6, "unconfirmed"), fProfile("changed")];
      const items = [
        { id: uuid(1), override_text: null },
        { id: uuid(2), override_text: "Wording saya" },
        { id: uuid(3), override_text: null },
        { id: uuid(4), override_text: null },
        { id: uuid(5), override_text: null },
        { id: uuid(6), override_text: null },
      ];
      expect(bulkRefreshResolutions(rows, items)).toEqual([{ target: "item", item_id: uuid(1), source_revision: 9, action: "refresh" }]);
    });

    it("never includes the profile, an unknown item or a changed item without a live revision", () => {
      const rows = [fItem(1, "changed", null), fItem(2, "changed"), fProfile("changed")];
      expect(bulkRefreshResolutions(rows, [{ id: uuid(1), override_text: null }])).toEqual([]);
      expect(bulkRefreshResolutions([], [])).toEqual([]);
    });

    it("stops at the 200-resolution limit of the RPC", () => {
      const rows = Array.from({ length: 205 }, (_, n) => fItem(n + 1, "changed"));
      const items = rows.map((row) => ({ id: row.item_id as string, override_text: null }));
      expect(bulkRefreshResolutions(rows, items)).toHaveLength(200);
    });
  });

  describe("display differences", () => {
    const id = uuid(500);

    it("lists only the displayed fields that differ, per source type", () => {
      expect(diffDisplayFields(experienceSnapshot(id), experienceSnapshot(id, { role_title: "Lead" }), "en"))
        .toEqual({ fields: [{ field: "headline", saved: "Analis", live: "Lead" }], contextChanged: false });
      expect(diffDisplayFields(projectSnapshot(id), projectSnapshot(id, { title: "Baru", description: "Deskripsi baru" }), "en").fields.map((entry) => entry.field))
        .toEqual(["headline", "text"]);
      expect(diffDisplayFields(achievementSnapshot(id), achievementSnapshot(id, { cv_bullet: "Kalimat baru" }), "en").fields)
        .toEqual([{ field: "text", saved: "Bullet " + id.slice(-3), live: "Kalimat baru" }]);
      expect(diffDisplayFields(educationSnapshot(id), educationSnapshot(id, { institution: "Kampus Baru" }), "en").fields)
        .toEqual([{ field: "subline", saved: "Universitas Contoh", live: "Kampus Baru" }]);
      expect(diffDisplayFields(skillSnapshot(id, "SQL"), skillSnapshot(id, "PostgreSQL"), "en").fields)
        .toEqual([{ field: "headline", saved: "SQL", live: "PostgreSQL" }]);
      expect(diffDisplayFields(certificationSnapshot(id), { ...certificationSnapshot(id), issuer: "Badan X" } as ReturnType<typeof certificationSnapshot>, "en").fields)
        .toEqual([{ field: "subline", saved: null, live: "Badan X" }]);
    });

    it("formats partial dates by the CV locale and never invents a date for unknown values", () => {
      const saved = educationSnapshot(id);
      const live = educationSnapshot(id, { end_date: "2024-01-01", end_precision: "year" });
      expect(diffDisplayFields(saved, live, "en").fields).toEqual([{ field: "dates", saved: "2019 – 2023", live: "2019 – 2024" }]);
      const unknown = educationSnapshot(id, { start_date: null, start_precision: null, end_date: null, end_precision: null });
      expect(diffDisplayFields(saved, unknown, "id").fields).toEqual([{ field: "dates", saved: "2019 – 2023", live: null }]);
      const month = experienceSnapshot(id, { start_date: "2023-03-01", start_precision: "month" });
      const nextMonth = experienceSnapshot(id, { start_date: "2023-04-01", start_precision: "month" });
      expect(diffDisplayFields(month, nextMonth, "id").fields[0]).toMatchObject({ field: "dates", saved: "Mar 2023 – Sekarang", live: "Apr 2023 – Sekarang" });
      expect(diffDisplayFields(month, nextMonth, "en").fields[0]).toMatchObject({ saved: "Mar 2023 – Present" });
    });

    it("does not translate source content", () => {
      const result = diffDisplayFields(achievementSnapshot(id, { cv_bullet: "Merancang sistem" }), achievementSnapshot(id, { cv_bullet: "Designed a system" }), "id");
      expect(result.fields).toEqual([{ field: "text", saved: "Merancang sistem", live: "Designed a system" }]);
    });

    it("reports a context change when only a parent link moved", () => {
      const result = diffDisplayFields(achievementSnapshot(id), achievementSnapshot(id, { project_id: uuid(600) }), "en");
      expect(result).toEqual({ fields: [], contextChanged: true });
      expect(diffDisplayFields(projectSnapshot(id), projectSnapshot(id, { experience_id: uuid(601) }), "en").contextChanged).toBe(true);
      expect(diffDisplayFields(achievementSnapshot(id), achievementSnapshot(id), "en")).toEqual({ fields: [], contextChanged: false });
    });

    it("compares the seven profile fields and ignores overrides and the schema marker", () => {
      const saved = {
        schema_version: "cv-profile.v1" as const, display_name: "Ani", headline: "Graduate", summary: "Ringkasan", contact_email: "ani@example.com",
        phone: null, location: null, website: null, display_overrides: { headline: "Headline saya" },
      };
      const live = { display_name: "Ani Baru", headline: "Graduate", summary: "Ringkasan", contact_email: "ani@example.com", phone: "+62 812", location: null, website: null };
      expect(diffProfileFields(saved, live)).toEqual([
        { field: "display_name", saved: "Ani", live: "Ani Baru" },
        { field: "phone", saved: null, live: "+62 812" },
      ]);
      expect(diffProfileFields({ ...saved, display_overrides: undefined }, { ...live, display_name: "Ani", phone: null })).toEqual([]);
      expect(diffProfileFields({ display_name: "Ani" }, { ...live, display_name: "Ani", headline: null, summary: null, contact_email: null, phone: null })).toEqual([]);
    });
  });
});

describe("T19 CV labels, preview, resolve & outline", () => {
  it("has a heading for every section in en and id", () => {
    for (const locale of ["en", "id"] as const) {
      for (const key of CV_SECTION_KEYS) expect(CV_LABELS[locale].sections[key]).toBeTruthy();
    }
    expect(CV_LABELS.en.sections.education).toBe("Education");
    expect(CV_LABELS.id.sections.education).toBe("Pendidikan");
  });

  it("formats partial dates and ranges accurately without placeholder dates", () => {
    expect(formatCvPartialDate("2024-03-01", "year", "en")).toBe("2024");
    expect(formatCvPartialDate("2024-03-01", "month", "en")).toBe("Mar 2024");
    expect(formatCvPartialDate("2024-03-01", "day", "en")).toBe("Mar 1, 2024");
    expect(formatCvPartialDate("2024-03-01", "day", "id")).toContain("2024");
    expect(formatCvPartialDate("2024-12-31", "day", "en")).toBe("Dec 31, 2024");
    expect(formatCvPartialDate(null, null, "en")).toBeNull();
    expect(formatCvPartialDate("2024-03-01", "unknown", "en")).toBeNull();
    expect(formatCvPartialDate("garbage", "day", "en")).toBeNull();
    const base = { start_date: "2023-03-01", start_precision: "month", end_date: null, end_precision: null, is_current: true };
    expect(formatCvDateRange(base, "en")).toBe("Mar 2023 – Present");
    expect(formatCvDateRange(base, "id")).toContain("Sekarang");
    expect(formatCvDateRange({ ...base, is_current: false, end_date: "2024-01-01", end_precision: "year" }, "en")).toBe("Mar 2023 – 2024");
    expect(formatCvDateRange({ ...base, is_current: false }, "en")).toBe("Mar 2023");
    expect(formatCvDateRange({ start_date: null, start_precision: null, end_date: null, end_precision: null, is_current: false }, "en")).toBeNull();
    expect(formatCvDateRange({ start_date: null, start_precision: null, end_date: null, end_precision: null, is_current: true }, "en")).toBe("Present");
  });

  it("buildCvPreviewModel nests once, preserves overrides/deleted, switches locale, resolves profile", () => {
    const model = buildCvPreviewModel({ document: documentRow(), items: graduateItems() });
    expect(model.sections.map((section) => section.key)).toEqual(["projects", "achievements", "education", "skills"]);
    expect(model.sections[0]!.entries[0]!.children.map((child) => child.itemId)).toEqual([uuid(3)]);
    expect(model.sections[1]!.entries.map((entry) => entry.itemId)).toEqual([uuid(4)]);
    const all = model.sections.flatMap((section) => section.entries.flatMap((entry) => [entry.itemId, ...entry.children.map((c) => c.itemId)]));
    expect(all.filter((id) => id === uuid(3))).toHaveLength(1);

    const reordered = buildCvPreviewModel({
      document: documentRow({ section_order: ["education", "skills", "projects", "achievements", "experience", "certifications"] }),
      items: graduateItems(),
    });
    expect(reordered.sections.map((section) => section.key)).toEqual(["education", "skills", "projects", "achievements"]);

    const items = graduateItems();
    items[2] = { ...items[2]!, override_text: "Custom bullet" };
    items[3] = { ...items[3]!, source_deleted: true, achievement_id: null };
    const edited = buildCvPreviewModel({ document: documentRow(), items });
    expect(edited.sections[0]!.entries[0]!.children[0]).toMatchObject({ text: "Custom bullet", hasOverride: true, deleted: false });
    expect(edited.sections[1]!.entries[0]).toMatchObject({ deleted: true, hasOverride: false, text: "Bullet 302" });

    const en = buildCvPreviewModel({ document: documentRow({ locale: "en" }), items: graduateItems() });
    const id = buildCvPreviewModel({ document: documentRow({ locale: "id" }), items: graduateItems() });
    expect(en.sections[2]!.heading).toBe("Education");
    expect(id.sections[2]!.heading).toBe("Pendidikan");
    expect(en.sections[2]!.entries[0]).toMatchObject({ headline: "S1, Informatika", subline: "Universitas Contoh", dates: "2019 – 2023" });
    expect(id.sections[0]!.entries[0]!.headline).toBe(en.sections[0]!.entries[0]!.headline);
    expect(id.sections[0]!.entries[0]!.text).toBe("Deskripsi skripsi");

    const profileDoc = documentRow({ summary_override: "Mine", title: "CV Ani" });
    const emptyModel = buildCvPreviewModel({ document: profileDoc, items: [] });
    expect(emptyModel).toMatchObject({ title: "CV Ani", summary: "Mine", sections: [] });
    expect(emptyModel.profile.display_name).toBe("Ani Contoh");
  });

  it("resolveItemText, supportsOverride, resolveProfile & resolveSummary honor overrides", () => {
    const snapshot = achievementSnapshot(uuid(1));
    expect(resolveItemText({ override_text: null, source_snapshot: snapshot })).toBe("Bullet 001");
    expect(resolveItemText({ override_text: "Custom", source_snapshot: snapshot })).toBe("Custom");
    expect(hasOverride({ override_text: "Custom" })).toBe(true);
    expect(hasOverride({ override_text: null })).toBe(false);
    expect(resolveItemText({ override_text: null, source_snapshot: educationSnapshot(uuid(2)) })).toBeNull();
    expect(resolveItemText({ override_text: null, source_snapshot: skillSnapshot(uuid(3)) })).toBeNull();

    expect(supportsOverride(achievementSnapshot(uuid(1)))).toBe(true);
    expect(supportsOverride(educationSnapshot(uuid(2)))).toBe(true);
    expect(supportsOverride(skillSnapshot(uuid(3)))).toBe(false);
    expect(supportsOverride(certificationSnapshot(uuid(4)))).toBe(false);

    const document = documentRow();
    expect(resolveProfile(document).headline).toBe("Graduate");
    const overridden = documentRow({ profile_snapshot: { ...document.profile_snapshot, display_overrides: { headline: "Analyst" } } });
    expect(resolveProfile(overridden)).toMatchObject({ display_name: "Ani Contoh", headline: "Analyst", phone: null });

    expect(resolveSummary(documentRow())).toBe("Source summary");
    expect(resolveSummary(documentRow({ summary_override: "Mine" }))).toBe("Mine");
    expect(resolveSummary(documentRow({ profile_snapshot: {} }))).toBeNull();
  });

  describe("T18 buildCvOutline", () => {
    const OUTLINE_ORDER: CvSectionKey[] = ["experience", "projects", "achievements", "education", "skills", "certifications"];
    let counter = 0;

    const project = (sourceId: string, position: number, deleted = false): OutlineItemInput => ({
      id: `item-${sourceId}`, section_key: "projects", position, source_deleted: deleted,
      source_snapshot: {
        schema_version: "cv-source.v1", source_type: "project", source_id: sourceId, title: `Project ${sourceId}`, description: null,
        user_role: null, outcome: null, status: "completed", start_date: null, start_precision: null, end_date: null,
        end_precision: null, is_current: false, experience_id: null,
      },
    });
    const experience = (sourceId: string, position: number): OutlineItemInput => ({
      id: `item-${sourceId}`, section_key: "experience", position, source_deleted: false,
      source_snapshot: {
        schema_version: "cv-source.v1", source_type: "experience", source_id: sourceId, organization: "Org", role_title: "Role",
        kind: "employment", description: null, start_date: null, start_precision: null, end_date: null, end_precision: null, is_current: false,
      },
    });
    const achievement = (id: string, position: number, context: { experience?: string; project?: string }): OutlineItemInput => {
      counter += 1;
      const snapshot: CvSourceSnapshot = {
        schema_version: "cv-source.v1", source_type: "achievement", source_id: `src-${id}-${counter}`, title: id, cv_bullet: `Bullet ${id}`,
        achieved_on: "2024-01-01", experience_id: context.experience ?? null, project_id: context.project ?? null,
      };
      return { id: `item-${id}`, section_key: "achievements", position, source_deleted: false, source_snapshot: snapshot };
    };
    const skill = (name: string, position: number): OutlineItemInput => ({
      id: `item-${name}`, section_key: "skills", position, source_deleted: false,
      source_snapshot: { schema_version: "cv-source.v1", source_type: "skill", source_id: `src-${name}`, name },
    });
    const ids = (entries: { item: { id: string }; children: { id: string }[] }[]) => entries.map((entry) => [entry.item.id, ...entry.children.map((child) => child.id)]);

    it("places, nests once, orders deterministically, and flags deleted parents", () => {
      const p1 = buildCvOutline({ sectionOrder: OUTLINE_ORDER, items: [project("P1", 1), achievement("a1", 1, { project: "P1" })] });
      expect(ids(p1.sections.find((s) => s.key === "projects")!.entries)).toEqual([["item-P1", "item-a1"]]);
      expect(p1.sections.find((s) => s.key === "achievements")!.entries).toEqual([]);

      const expFallback = buildCvOutline({
        sectionOrder: OUTLINE_ORDER,
        items: [experience("E1", 1), achievement("a1", 1, { project: "P-not-selected", experience: "E1" }), achievement("a2", 2, { experience: "E1" })],
      });
      expect(ids(expFallback.sections.find((s) => s.key === "experience")!.entries)).toEqual([["item-E1", "item-a1", "item-a2"]]);

      const both = buildCvOutline({ sectionOrder: OUTLINE_ORDER, items: [experience("E1", 1), project("P1", 1), achievement("a1", 1, { project: "P1", experience: "E1" })] });
      expect(ids(both.sections.find((s) => s.key === "projects")!.entries)).toEqual([["item-P1", "item-a1"]]);
      expect(ids(both.sections.find((s) => s.key === "experience")!.entries)).toEqual([["item-E1"]]);

      const solo = buildCvOutline({ sectionOrder: OUTLINE_ORDER, items: [achievement("solo", 1, {})] });
      expect(ids(solo.sections.find((s) => s.key === "achievements")!.entries)).toEqual([["item-solo"]]);

      const dedup = buildCvOutline({
        sectionOrder: OUTLINE_ORDER,
        items: [
          experience("E1", 1), project("P1", 1),
          achievement("a1", 1, { project: "P1", experience: "E1" }), achievement("a2", 2, { experience: "E1" }),
          achievement("a3", 3, {}), achievement("a4", 4, { project: "P-missing" }),
        ],
      });
      const rendered = dedup.sections.flatMap((section) => section.entries.flatMap((entry) => [entry.item.id, ...entry.children.map((c) => c.id)]));
      expect(rendered.filter((id) => id.startsWith("item-a")).sort()).toEqual(["item-a1", "item-a2", "item-a3", "item-a4"]);
      expect(new Set(rendered).size).toBe(rendered.length);

      const ordered = buildCvOutline({
        sectionOrder: ["skills", "education", "experience", "projects", "achievements", "certifications"],
        items: [skill("B", 2), skill("A", 1), skill("C", 3)],
      });
      expect(ordered.sections.map((section) => section.key)).toEqual(["skills", "education", "experience", "projects", "achievements", "certifications"]);
      expect(ids(ordered.sections[0]!.entries)).toEqual([["item-A"], ["item-B"], ["item-C"]]);

      const childOrder = buildCvOutline({
        sectionOrder: OUTLINE_ORDER,
        items: [project("P1", 1), achievement("late", 5, { project: "P1" }), achievement("early", 2, { project: "P1" })],
      });
      expect(ids(childOrder.sections.find((s) => s.key === "projects")!.entries)).toEqual([["item-P1", "item-early", "item-late"]]);

      const deletedParent = buildCvOutline({ sectionOrder: OUTLINE_ORDER, items: [project("P1", 1, true), achievement("a1", 1, { project: "P1" })] });
      expect(deletedParent.sections.find((s) => s.key === "projects")!.entries[0]!.deleted).toBe(true);
      expect(deletedParent.sections.find((s) => s.key === "projects")!.entries[0]!.children.map((c) => c.id)).toEqual(["item-a1"]);

      const tieA = buildCvOutline({ sectionOrder: OUTLINE_ORDER, items: [skill("B", 1), skill("A", 1)] });
      const tieB = buildCvOutline({ sectionOrder: OUTLINE_ORDER, items: [skill("A", 1), skill("B", 1)] });
      expect(ids(tieA.sections.find((s) => s.key === "skills")!.entries)).toEqual(ids(tieB.sections.find((s) => s.key === "skills")!.entries));
    });
  });

  describe("T18 CV selection rules", () => {
    const P = "a6000000-0000-4000-8000-000000000001";
    const E = "a1000000-0000-4000-8000-000000000001";
    const ach = (exp: string | null, proj: string | null): CvSourceSnapshot => ({
      schema_version: "cv-source.v1", source_type: "achievement", source_id: "a5000000-0000-4000-8000-000000000001",
      title: "Hasil", cv_bullet: "Bullet", achieved_on: "2024-01-01", experience_id: exp, project_id: proj,
    });

    it("enforces requiredParent, isValidSectionOrder and isValidReorder", () => {
      expect(requiredParent(ach(E, P))).toEqual({ type: "project", id: P });
      expect(requiredParent(ach(E, null))).toEqual({ type: "experience", id: E });
      expect(requiredParent(ach(null, null))).toBeNull();
      expect(requiredParent({ schema_version: "cv-source.v1", source_type: "skill", source_id: E, name: "SQL" })).toBeNull();
      expect(requiredParent({
        schema_version: "cv-source.v1", source_type: "project", source_id: P, title: "T", description: null, user_role: null, outcome: null,
        status: "active", start_date: null, start_precision: null, end_date: null, end_precision: null, is_current: false, experience_id: E,
      })).toBeNull();

      const valid = ["skills", "education", "experience", "projects", "achievements", "certifications"];
      expect(isValidSectionOrder(valid)).toBe(true);
      expect(isValidSectionOrder(["experience", "projects", "achievements", "education", "skills", "certifications"])).toBe(true);
      expect(isValidSectionOrder(valid.slice(1))).toBe(false);
      expect(isValidSectionOrder([...valid.slice(1), "education"])).toBe(false);
      expect(isValidSectionOrder([...valid.slice(1), "hobbies"])).toBe(false);
      expect(isValidSectionOrder([...valid.slice(1), 7])).toBe(false);
      expect(isValidSectionOrder("skills")).toBe(false);
      expect(isValidSectionOrder(null)).toBe(false);

      expect(isValidReorder(["a", "b", "c"], ["c", "a", "b"])).toBe(true);
      expect(isValidReorder([], [])).toBe(true);
      expect(isValidReorder(["a", "b"], ["a"])).toBe(false);
      expect(isValidReorder(["a", "b"], ["a", "b", "c"])).toBe(false);
      expect(isValidReorder(["a", "b"], ["a", "a"])).toBe(false);
      expect(isValidReorder(["a", "b"], ["a", "x"])).toBe(false);
    });
  });
});
