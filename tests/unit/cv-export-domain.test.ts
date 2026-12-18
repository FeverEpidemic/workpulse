import { describe, expect, it } from "vitest";

import {
  CV_EXPORT_BLOCKER_CODES,
  CV_EXPORT_ERROR_CODES,
  cvExportRowSchema,
  type CvExportBlocker,
  type CvExportErrorCode,
  type CvExportReadiness,
  type CvExportRow,
} from "@/domain/cv/contracts";
import {
  CV_EXPORT_DOWNLOAD_TTL_SECONDS,
  CV_EXPORT_MAX_ATTEMPTS,
  CV_EXPORT_MAX_BYTES,
  CV_EXPORT_MAX_PAGES,
  CV_EXPORT_TTL_HOURS,
  buildExportRenderModel,
  cvExportSnapshotSchema,
  effectiveExportName,
  exportTextShowsName,
  isExportExpired,
  isPermanentExportError,
} from "@/domain/cv/export";
import {
  EXPORT_POLL_DELAYS,
  blockerLink,
  exportActions,
  exportDownloadName,
  exportStatusView,
  type ExportAction,
} from "@/domain/cv/export-view";
import { CV_LABELS } from "@/domain/cv/labels";
import { buildCvPreviewModel, type CvPreviewEntry, type CvPreviewModel } from "@/domain/cv/preview";
import { sanitizeReturnTo } from "@/domain/routes/safe-return";
import { previewLinkState } from "@/features/cv/cv-builder-state";
import {
  EXPORT_HISTORY_LIMIT,
  becameTerminal,
  blockerMessageKey,
  classifyExportResult,
  clampPage,
  failureMessageKey,
  formatExportTime,
  isActiveExport,
  mergeExportRow,
  parseStatusResponse,
  pollingPlan,
  stepPage,
} from "@/features/cv/cv-export-page-state";
import { t } from "@/i18n/messages";
import type { ActionState } from "@/server/action-result";
import { ExplicitTestFakePdfRenderer, type PdfRenderer } from "@/server/export/pdf-renderer";
import { entryFlowsAcrossPages, minEntryHeightPt, renderCvPrintHtml } from "@/server/export/cv-print-template";
import { parseInThread } from "../../src/server/documents/parse-in-thread.ts";

import {
  achievementSnapshot,
  documentRow,
  exportSnapshotFrom,
  graduateItems,
  itemRow,
  richCvFixture,
  skillSnapshot,
  uuid,
} from "./cv-fixtures";

describe("T21 export snapshot schema", () => {
  it("accepts the snapshot of a saved CV", () => {
    const { document, items } = richCvFixture("id");
    const parsed = cvExportSnapshotSchema.safeParse(exportSnapshotFrom(document, items));
    expect(parsed.success).toBe(true);
  });

  it("accepts a CV with no items", () => {
    expect(cvExportSnapshotSchema.safeParse(exportSnapshotFrom(documentRow(), [])).success).toBe(true);
  });

  it("rejects an unknown top-level key, another schema version and another template", () => {
    const snapshot = exportSnapshotFrom(documentRow(), graduateItems());
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, evidence: [] }).success).toBe(false);
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, schema_version: "cv-export.v2" }).success).toBe(false);
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, template_key: "two_column" }).success).toBe(false);
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, locale: "fr" }).success).toBe(false);
  });

  it("rejects an item with a foreign key, a private source key or the wrong section", () => {
    const snapshot = exportSnapshotFrom(documentRow(), graduateItems());
    const first = snapshot.items[0]!;
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, items: [{ ...first, source_deleted: false }, ...snapshot.items.slice(1)] }).success).toBe(false);
    expect(cvExportSnapshotSchema.safeParse({
      ...snapshot, items: [{ ...first, source_snapshot: { ...first.source_snapshot, raw_text: "WP-PRIVATE" } }, ...snapshot.items.slice(1)],
    }).success).toBe(false);
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, items: [{ ...first, section_key: "skills" }, ...snapshot.items.slice(1)] }).success).toBe(false);
  });

  it("rejects duplicate item ids and a duplicate section position", () => {
    const snapshot = exportSnapshotFrom(documentRow(), graduateItems());
    const [first, second, ...rest] = snapshot.items;
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, items: [first, { ...second, id: first!.id }, ...rest] }).success).toBe(false);
    expect(cvExportSnapshotSchema.safeParse({
      ...snapshot, items: [first, { ...second, section_key: first!.section_key, position: first!.position, source_snapshot: first!.source_snapshot }, ...rest],
    }).success).toBe(false);
  });

  it("rejects a malformed profile snapshot and a bad section order", () => {
    const snapshot = exportSnapshotFrom(documentRow(), []);
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, profile_snapshot: { ...snapshot.profile_snapshot, extra: 1 } }).success).toBe(false);
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, section_order: ["skills"] }).success).toBe(false);
    expect(cvExportSnapshotSchema.safeParse({ ...snapshot, title: "" }).success).toBe(false);
  });
});

describe("T21 export render model (preview parity)", () => {
  it.each(["en", "id"] as const)("equals the T19 preview model of the saved CV in %s", (locale) => {
    const { document, items } = richCvFixture(locale);
    const parsed = cvExportSnapshotSchema.parse(exportSnapshotFrom(document, items));
    expect(buildExportRenderModel(parsed)).toEqual(buildCvPreviewModel({ document, items }));
  });

  it("keeps the nested achievement once, the override wording and the section order", () => {
    const { document, items } = richCvFixture("id");
    const model = buildExportRenderModel(cvExportSnapshotSchema.parse(exportSnapshotFrom(document, items)));
    expect(model.sections.map((section) => section.key)).toEqual(["experience", "projects", "achievements", "education", "skills", "certifications"]);
    expect(model.sections[1]!.entries[0]!.children.map((child) => child.itemId)).toEqual([uuid(3)]);
    expect(model.sections[2]!.entries.map((entry) => entry.text)).toEqual(["Bullet yang ditulis ulang"]);
    expect(model.sections[1]!.entries[0]!.children[0]!.text).toBe("Pengelolaan anggaran Rp1,5 miliar — “tepat waktu”");
    expect(model.profile.headline).toBe("Analis Data Senior");
    expect(model.summary).toBe("Ringkasan buatan sendiri");
    expect(model.sections[0]!.heading).toBe("Pengalaman");
  });

  it("never marks an exported entry as deleted", () => {
    const { document, items } = richCvFixture("en");
    const model = buildExportRenderModel(cvExportSnapshotSchema.parse(exportSnapshotFrom(document, items)));
    const entries = model.sections.flatMap((section) => section.entries.flatMap((entry) => [entry, ...entry.children]));
    expect(entries.every((entry) => entry.deleted === false)).toBe(true);
  });

  it("is built from the snapshot alone: a later change of the stored CV does not move it", () => {
    const { document, items } = richCvFixture("en");
    const snapshot = cvExportSnapshotSchema.parse(exportSnapshotFrom(document, items));
    const before = buildExportRenderModel(snapshot);
    items[2] = { ...items[2]!, source_snapshot: achievementSnapshot(uuid(301), { cv_bullet: "WP-LATER-EDIT" }) };
    expect(buildExportRenderModel(snapshot)).toEqual(before);
    expect(JSON.stringify(before)).not.toContain("WP-LATER-EDIT");
  });
});

describe("T21 export name, errors and expiry", () => {
  const snapshotWith = (profile: Record<string, unknown>) =>
    cvExportSnapshotSchema.parse({ ...exportSnapshotFrom(documentRow(), []), profile_snapshot: profile });

  it("prefers the display override and trims blanks to null", () => {
    expect(effectiveExportName(snapshotWith({ display_name: "Ani" }))).toBe("Ani");
    expect(effectiveExportName(snapshotWith({ display_name: "Ani", display_overrides: { display_name: "Nama Tampil" } }))).toBe("Nama Tampil");
    expect(effectiveExportName(snapshotWith({ display_name: "  Ani  " }))).toBe("Ani");
    expect(effectiveExportName(snapshotWith({ display_name: "   " }))).toBeNull();
    expect(effectiveExportName(snapshotWith({}))).toBeNull();
    expect(effectiveExportName(snapshotWith({ display_name: null }))).toBeNull();
  });

  it("treats exactly three worker codes as permanent", () => {
    expect(["EXPORT_SNAPSHOT_INVALID", "EXPORT_TOO_LONG", "ACCOUNT_DELETING"].every(isPermanentExportError)).toBe(true);
    for (const code of ["EXPORT_TIMEOUT", "RENDERER_UNAVAILABLE", "RENDERER_TIMEOUT", "EXPORT_RENDER_INVALID", "STORAGE_UNAVAILABLE", null, "OTHER"]) {
      expect(isPermanentExportError(code)).toBe(false);
    }
  });

  it("reports expiry by clock or by purge, only for a succeeded export", () => {
    const now = new Date("2026-10-06T12:00:00Z");
    const base = { status: "succeeded" as const, expires_at: "2026-10-07T12:00:00Z", purged_at: null };
    expect(isExportExpired(base, now)).toBe(false);
    expect(isExportExpired({ ...base, expires_at: "2026-10-06T12:00:00Z" }, now)).toBe(true);
    expect(isExportExpired({ ...base, expires_at: "2026-10-06T11:59:59Z" }, now)).toBe(true);
    expect(isExportExpired({ ...base, purged_at: "2026-10-06T11:00:00Z" }, now)).toBe(true);
    expect(isExportExpired({ status: "failed", expires_at: null, purged_at: null }, now)).toBe(false);
    expect(isExportExpired({ status: "queued", expires_at: null, purged_at: null }, now)).toBe(false);
    expect(isExportExpired({ ...base, expires_at: "not a date" }, now)).toBe(true);
  });

  it("pins the plan limits", () => {
    expect(CV_EXPORT_MAX_PAGES).toBe(20);
    expect(CV_EXPORT_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(CV_EXPORT_MAX_ATTEMPTS).toBe(3);
    expect(CV_EXPORT_TTL_HOURS).toBe(24);
    expect(CV_EXPORT_DOWNLOAD_TTL_SECONDS).toBe(300);
  });
});

describe("T22 S14 client state", () => {
  const EXPORT = uuid(50);
  const ITEM = uuid(9);

  function row(over: Partial<CvExportRow> = {}): CvExportRow {
    return cvExportRowSchema.parse({
      id: EXPORT, cv_id: uuid(60), cv_revision: 3, status: "succeeded", error_code: null, attempt_count: 1, page_count: 2, byte_size: 2048,
      started_at: "2026-10-07T01:00:00.000Z", finished_at: "2026-10-07T01:00:05.000Z", expires_at: "2026-10-08T01:00:05.000Z", purged_at: null,
      created_at: "2026-10-07T01:00:00.000Z", updated_at: "2026-10-07T01:00:05.000Z", revision: 2, ...over,
    });
  }
  const queued = (over: Partial<CvExportRow> = {}) => row({
    status: "queued", attempt_count: 0, page_count: null, byte_size: null, started_at: null, finished_at: null, expires_at: null, ...over,
  });
  const running = (over: Partial<CvExportRow> = {}) => queued({ status: "running", attempt_count: 1, started_at: "2026-10-07T01:00:01.000Z", ...over });
  const success = (data: unknown): ActionState => ({ status: "success", correlationId: uuid(70), data });
  const failure = (
    code: "VALIDATION" | "UNAUTHENTICATED" | "CONFLICT" | "NOT_FOUND" | "UNAVAILABLE",
    messageKey: Parameters<typeof t>[1],
    latestRecord?: Record<string, unknown>,
  ): ActionState => ({
    status: "error", error: { code, messageKey, correlationId: uuid(71), ...(latestRecord ? { latestRecord } : {}) },
  });

  describe("action results", () => {
    it("reads a request receipt as a started export, keeping the reuse flag", () => {
      expect(classifyExportResult(success({ exportId: EXPORT, status: "queued", cvRevision: 3, reused: false }))).toEqual({ kind: "started", exportId: EXPORT, status: "queued", reused: false });
      expect(classifyExportResult(success({ exportId: EXPORT, status: "succeeded", cvRevision: 3, reused: true }))).toEqual({ kind: "started", exportId: EXPORT, status: "succeeded", reused: true });
    });

    it("reads a retry receipt as a started export", () => {
      expect(classifyExportResult(success({ exportId: EXPORT, status: "queued", attemptCount: 2 }))).toEqual({ kind: "started", exportId: EXPORT, status: "queued", reused: false });
    });

    it("reads a download receipt as the URL to use at once", () => {
      expect(classifyExportResult(success({ url: "http://127.0.0.1:54321/storage/v1/object/sign/x?token=t", expiresInSeconds: 300 }))).toEqual({
        kind: "download", url: "http://127.0.0.1:54321/storage/v1/object/sign/x?token=t",
      });
      expect(classifyExportResult(success({ url: "https://storage.example/signed?token=t", expiresInSeconds: 300 })).kind).toBe("download");
    });

    it("refuses a URL that is not http(s) and any malformed success data", () => {
      for (const data of [
        { url: "javascript:alert(1)", expiresInSeconds: 300 }, { url: "data:text/html,x", expiresInSeconds: 300 }, { url: "file:///etc/passwd", expiresInSeconds: 300 },
        { url: "", expiresInSeconds: 300 }, { exportId: "nope", status: "queued", cvRevision: 3, reused: false }, { exportId: EXPORT, status: "weird", cvRevision: 3, reused: false },
        null, undefined, "text", [], {},
      ]) {
        expect(classifyExportResult(success(data)), JSON.stringify(data)).toMatchObject({ kind: "failed", messageKey: "error.unavailable" });
      }
    });

    it("recognises a stale revision (the conflict that is not about an export) without retrying", () => {
      expect(classifyExportResult(failure("CONFLICT", "error.conflict"))).toEqual({ kind: "stale" });
    });

    it("recognises an export already in progress", () => {
      expect(classifyExportResult(failure("CONFLICT", "cv.export.error.inProgress"))).toEqual({ kind: "inProgress" });
    });

    it("takes the blockers of a blocked request from the latest record and drops anything else", () => {
      expect(classifyExportResult(failure("VALIDATION", "cv.export.error.blocked", { blockers: [{ code: "ITEM_DELETED", item_id: ITEM }, { code: "NAME_REQUIRED" }] }))).toEqual({
        kind: "blocked", blockers: [{ code: "ITEM_DELETED", item_id: ITEM }, { code: "NAME_REQUIRED" }],
      });
      for (const blockers of [undefined, "x", [{ code: "ITEM_DELETED", text: "WP-SECRET" }], [{ code: "NOPE" }], [null]]) {
        expect(classifyExportResult(failure("VALIDATION", "cv.export.error.blocked", { blockers })), JSON.stringify(blockers)).toEqual({ kind: "blocked", blockers: [] });
      }
    });

    it.each([
      ["NOT_FOUND", "cv.export.error.notFound"],
      ["CONFLICT", "cv.export.error.expired"],
      ["CONFLICT", "cv.export.error.notRetryable"],
      ["CONFLICT", "cv.export.error.notReady"],
    ] as const)("treats %s / %s as an export that is gone or changed (reload and show the reason)", (code, messageKey) => {
      expect(classifyExportResult(failure(code, messageKey))).toEqual({ kind: "gone", messageKey });
    });

    it("sends a signed-out answer back to the server redirect", () => {
      expect(classifyExportResult(failure("UNAUTHENTICATED", "auth.signInRequired"))).toEqual({ kind: "signedOut" });
    });

    it("reports anything else with its message key and correlation id", () => {
      expect(classifyExportResult(failure("UNAVAILABLE", "error.unavailable"))).toEqual({ kind: "failed", messageKey: "error.unavailable", correlationId: uuid(71) });
      expect(classifyExportResult(failure("VALIDATION", "error.validation"))).toMatchObject({ kind: "failed", messageKey: "error.validation" });
      expect(classifyExportResult({ status: "idle" })).toMatchObject({ kind: "failed", messageKey: "error.unavailable" });
    });
  });

  describe("polling", () => {
    it("treats queued and running as active", () => {
      expect(isActiveExport(queued())).toBe(true);
      expect(isActiveExport(running())).toBe(true);
      expect(isActiveExport(row())).toBe(false);
      expect(isActiveExport(row({ status: "failed", error_code: "RENDERER_TIMEOUT", expires_at: null }))).toBe(false);
      expect(isActiveExport(null)).toBe(false);
    });

    it("follows the staged delays and then repeats the last one", () => {
      const delays: number[] = [];
      let index = 0;
      for (let step = 0; step < 9; step += 1) {
        const plan = pollingPlan({ activeId: EXPORT, hidden: false, pollIndex: index })!;
        delays.push(plan.delay);
        index = plan.nextIndex;
      }
      expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000, 30_000]);
    });

    it("stops when nothing is active or the tab is hidden, and copes with a bad index", () => {
      expect(pollingPlan({ activeId: null, hidden: false, pollIndex: 0 })).toBeNull();
      expect(pollingPlan({ activeId: EXPORT, hidden: true, pollIndex: 0 })).toBeNull();
      expect(pollingPlan({ activeId: EXPORT, hidden: false, pollIndex: -4 })).toEqual({ delay: 1_000, nextIndex: 1 });
      expect(pollingPlan({ activeId: EXPORT, hidden: false, pollIndex: Number.NaN })).toEqual({ delay: 1_000, nextIndex: 1 });
      expect(pollingPlan({ activeId: EXPORT, hidden: false, pollIndex: 1e9 })).toEqual({ delay: 30_000, nextIndex: 5 });
    });

    it("notices the moment an active export becomes terminal", () => {
      expect(becameTerminal(queued(), row())).toBe(true);
      expect(becameTerminal(running(), row({ status: "failed", error_code: "EXPORT_TIMEOUT", expires_at: null }))).toBe(true);
      expect(becameTerminal(queued(), running())).toBe(false);
      expect(becameTerminal(row(), row())).toBe(false);
      expect(becameTerminal(null, row())).toBe(false);
    });

    it("parses the status route body and refuses private columns or a missing expired flag", () => {
      const body = { ...row(), expired: false };
      expect(parseStatusResponse(body)).toEqual({ row: row(), expired: false });
      expect(parseStatusResponse({ ...body, expired: true })?.expired).toBe(true);
      for (const bad of [{ ...body, object_key: "x/export/y" }, { ...body, snapshot: {} }, { ...row() }, { ...body, expired: "no" }, null, [], "x", { code: "EXPORT_NOT_FOUND", message: "x", correlationId: "y" }]) {
        expect(parseStatusResponse(bad), JSON.stringify(bad)).toBeNull();
      }
    });
  });

  describe("the recent exports list", () => {
    const at = (index: number) => `2026-10-07T0${index}:00:00.000Z`;
    const make = (index: number, over: Partial<CvExportRow> = {}) => row({ id: uuid(100 + index), created_at: at(index), ...over });

    it("replaces a row with the same id in place", () => {
      const rows = [make(3), make(2), make(1)];
      const next = mergeExportRow(rows, make(2, { status: "failed", error_code: "RENDERER_TIMEOUT", expires_at: null }));
      expect(next.map((r) => r.id)).toEqual([uuid(103), uuid(102), uuid(101)]);
      expect(next[1]).toMatchObject({ status: "failed", error_code: "RENDERER_TIMEOUT" });
      expect(rows[1]!.status).toBe("succeeded");
    });

    it("puts a new row by its creation time, newest first, and keeps at most five", () => {
      const rows = [make(5), make(4), make(3), make(2), make(1)];
      const next = mergeExportRow(rows, make(6));
      expect(next.map((r) => r.id)).toEqual([uuid(106), uuid(105), uuid(104), uuid(103), uuid(102)]);
      expect(next).toHaveLength(EXPORT_HISTORY_LIMIT);
      expect(EXPORT_HISTORY_LIMIT).toBe(5);
      expect(mergeExportRow([], make(1)).map((r) => r.id)).toEqual([uuid(101)]);
    });
  });

  describe("PDF pages", () => {
    it("keeps the page inside 1..total", () => {
      expect(clampPage(0, 5)).toBe(1);
      expect(clampPage(3, 5)).toBe(3);
      expect(clampPage(9, 5)).toBe(5);
      expect(clampPage(Number.NaN, 5)).toBe(1);
      expect(clampPage(2.7, 5)).toBe(2);
      expect(clampPage(4, 0)).toBe(1);
    });

    it("steps one page at a time and stops at both ends", () => {
      expect(stepPage(1, 5, -1)).toBe(1);
      expect(stepPage(1, 5, 1)).toBe(2);
      expect(stepPage(5, 5, 1)).toBe(5);
      expect(stepPage(5, 5, -1)).toBe(4);
      expect(stepPage(1, 1, 1)).toBe(1);
    });
  });

  describe("wording", () => {
    it("has a reason for every failure code a worker may store", () => {
      for (const code of CV_EXPORT_ERROR_CODES) {
        for (const locale of ["en", "id"] as const) {
          const text = t(locale, failureMessageKey(code));
          expect(text.trim(), `${code} ${locale}`).not.toBe("");
          expect(text, `${code} ${locale}`).not.toMatch(/snapshot|token|lease|object|bucket|P0001|CV_EXPORT|EXPORT_/i);
        }
      }
      expect(new Set(CV_EXPORT_ERROR_CODES.map(failureMessageKey)).size).toBe(CV_EXPORT_ERROR_CODES.length);
    });

    it("has a sentence for every blocker code, in both languages", () => {
      for (const code of CV_EXPORT_BLOCKER_CODES) {
        expect(blockerMessageKey(code)).toMatch(/^cv\.export\.blocker\./);
        for (const locale of ["en", "id"] as const) expect(t(locale, blockerMessageKey(code)).trim(), `${code} ${locale}`).not.toBe("");
      }
      expect(new Set(CV_EXPORT_BLOCKER_CODES.map(blockerMessageKey)).size).toBe(CV_EXPORT_BLOCKER_CODES.length);
    });

    it("tells the user a permanent failure needs a change in the CV", () => {
      for (const code of CV_EXPORT_ERROR_CODES.filter((candidate) => isPermanentExportError(candidate))) {
        expect(failureMessageKey(code)).toMatch(/^cv\.exportPage\.failure\./);
      }
    });

    it("shows times in the profile time zone and never throws on a bad zone or date", () => {
      const iso = "2026-10-07T01:00:05.000Z";
      expect(formatExportTime(iso, "en", "Asia/Jakarta")).toMatch(/8:00/);
      expect(formatExportTime(iso, "en", "UTC")).toMatch(/1:00/);
      expect(formatExportTime(iso, "en", "Asia/Jakarta")).toContain("2026");
      expect(formatExportTime(iso, "id", "Asia/Jakarta")).toContain("2026");
      expect(formatExportTime(iso, "en", "Not/AZone")).toContain("2026");
      expect(formatExportTime("garbage", "en", "UTC")).toBe("");
      expect(formatExportTime(null, "en", "UTC")).toBe("");
    });
  });

  describe("T22 S13 link and return path", () => {
    it("is a link only when everything is saved", () => {
      expect(previewLinkState("saved")).toEqual({ disabled: false, reasonKey: null });
    });

    it("is disabled with the visible reason while changes are unsaved, saving or in conflict", () => {
      for (const status of ["unsaved", "saving", "conflict"] as const) {
        expect(previewLinkState(status)).toEqual({ disabled: true, reasonKey: "cv.builder.previewAndExportDisabled" });
      }
      expect(t("en", "cv.builder.previewAndExportDisabled")).toBe("Save your changes first.");
    });

    it("keeps /cv/preview as a safe returnTo and still rejects anything around it", () => {
      expect(sanitizeReturnTo("/cv/preview")).toBe("/cv/preview");
      expect(sanitizeReturnTo("/cv")).toBe("/cv");
      for (const value of ["/cv/preview?x=1", "/cv/preview/", "/cv/preview/extra", "/cv/previews", "//cv/preview", "/cv/preview#frag", "/cv/../cv/preview", "https://evil.example/cv/preview"]) {
        expect(sanitizeReturnTo(value), value).toBe("/dashboard");
      }
    });
  });
});

describe("T22 export domain view helpers", () => {
  const NOW = new Date("2026-10-07T03:00:00.000Z");
  const SAVED = 3;
  const ITEM = uuid(9);

  function row(over: Partial<CvExportRow> = {}): CvExportRow {
    return cvExportRowSchema.parse({
      id: uuid(50), cv_id: uuid(60), cv_revision: SAVED, status: "succeeded", error_code: null, attempt_count: 1,
      page_count: 2, byte_size: 2048, started_at: "2026-10-07T01:00:00.000Z", finished_at: "2026-10-07T01:00:05.000Z",
      expires_at: "2026-10-08T01:00:05.000Z", purged_at: null, created_at: "2026-10-07T01:00:00.000Z",
      updated_at: "2026-10-07T01:00:05.000Z", revision: 2, ...over,
    });
  }
  const queued = (over: Partial<CvExportRow> = {}) => row({
    status: "queued", attempt_count: 0, page_count: null, byte_size: null, started_at: null, finished_at: null, expires_at: null, ...over,
  });
  const running = (over: Partial<CvExportRow> = {}) => row({
    status: "running", attempt_count: 1, page_count: null, byte_size: null, finished_at: null, expires_at: null, ...over,
  });
  const failed = (code: CvExportErrorCode, attempts: number, over: Partial<CvExportRow> = {}) => row({
    status: "failed", error_code: code, attempt_count: attempts, page_count: null, byte_size: null, expires_at: null, ...over,
  });

  const READY: CvExportReadiness = { has_cv: true, cv_revision: SAVED, ready: true, blockers: [] };
  const BLOCKED: CvExportReadiness = { has_cv: true, cv_revision: SAVED, ready: false, blockers: [{ code: "ITEM_DELETED", item_id: ITEM }] };
  const NO_CV: CvExportReadiness = { has_cv: false, cv_revision: null, ready: false, blockers: [{ code: "CV_NOT_FOUND" }] };
  const BLOCKED_REASON = "cv.export.error.blocked";
  const NO_CV_REASON = "cv.export.blocker.cvNotFound";
  const actions = (rowValue: CvExportRow | null, readiness: CvExportReadiness = READY, savedRevision = SAVED) =>
    exportActions({ row: rowValue, savedRevision, readiness, now: NOW });

  describe("T22 export status view", () => {
    it("maps each stored status to its state and copy key", () => {
      expect(exportStatusView(queued(), NOW)).toEqual({ state: "queued", messageKey: "cv.export.status.queued" });
      expect(exportStatusView(running(), NOW)).toEqual({ state: "running", messageKey: "cv.export.status.running" });
      expect(exportStatusView(row(), NOW)).toEqual({ state: "succeeded", messageKey: "cv.export.status.succeeded" });
      expect(exportStatusView(failed("RENDERER_UNAVAILABLE", 1), NOW)).toEqual({ state: "failed", messageKey: "cv.export.status.failed" });
    });

    it("shows a succeeded export as expired when its 24 hours passed, it was purged, or its expiry is unreadable", () => {
      const expired = { state: "expired", messageKey: "cv.export.status.expired" };
      expect(exportStatusView(row({ expires_at: "2026-10-07T02:59:59.000Z" }), NOW)).toEqual(expired);
      expect(exportStatusView(row({ expires_at: NOW.toISOString() }), NOW)).toEqual(expired);
      expect(exportStatusView(row({ purged_at: "2026-10-07T02:00:00.000Z" }), NOW)).toEqual(expired);
      expect(exportStatusView(row({ expires_at: null }), NOW)).toEqual(expired);
      expect(exportStatusView(row({ expires_at: "not a date" }), NOW)).toEqual(expired);
      expect(exportStatusView(row({ expires_at: "2026-10-07T03:00:01.000Z" }), NOW).state).toBe("succeeded");
    });

    it("never reports a non-succeeded export as expired", () => {
      expect(exportStatusView(queued({ expires_at: "2020-01-01T00:00:00.000Z" }), NOW).state).toBe("queued");
      expect(exportStatusView(running({ expires_at: "2020-01-01T00:00:00.000Z" }), NOW).state).toBe("running");
      expect(exportStatusView(failed("EXPORT_TIMEOUT", 1, { expires_at: "2020-01-01T00:00:00.000Z" }), NOW).state).toBe("failed");
    });
  });

  describe("T22 export actions", () => {
    it("offers Export PDF as the one primary action when ready, or explains disabled reason", () => {
      expect(actions(null)).toEqual({ primary: "export", secondary: [], disabledReason: null });
      expect(actions(null, BLOCKED)).toEqual({ primary: "export", secondary: [], disabledReason: BLOCKED_REASON });
      expect(actions(null, NO_CV)).toEqual({ primary: "export", secondary: [], disabledReason: NO_CV_REASON });
    });

    it.each([["queued", queued()], ["running", running()]] as const)("offers no action while %s, whatever the CV state", (_name, active) => {
      for (const readiness of [READY, BLOCKED, NO_CV]) {
        expect(actions(active, readiness)).toEqual({ primary: null, secondary: [], disabledReason: null });
      }
      expect(actions(active, READY, SAVED + 1)).toEqual({ primary: null, secondary: [], disabledReason: null });
    });

    it("offers Download PDF for the saved revision, even when the CV is blocked now", () => {
      expect(actions(row())).toEqual({ primary: "download", secondary: [], disabledReason: null });
      expect(actions(row(), BLOCKED)).toEqual({ primary: "download", secondary: [], disabledReason: null });
    });

    it("offers Regenerate for an export of an earlier revision and keeps the earlier PDF as a secondary download", () => {
      expect(actions(row({ cv_revision: SAVED - 1 }))).toEqual({ primary: "regenerate", secondary: ["download"], disabledReason: null });
      expect(actions(row({ cv_revision: SAVED - 1 }), BLOCKED)).toEqual({ primary: "regenerate", secondary: ["download"], disabledReason: BLOCKED_REASON });
      expect(actions(row({ cv_revision: SAVED - 1 }), NO_CV)).toEqual({ primary: "regenerate", secondary: ["download"], disabledReason: NO_CV_REASON });
    });

    it("offers only Regenerate once the file expired or was purged", () => {
      for (const over of [{ expires_at: "2026-10-07T02:00:00.000Z" }, { purged_at: "2026-10-07T02:00:00.000Z" }, { expires_at: null }]) {
        expect(actions(row(over))).toEqual({ primary: "regenerate", secondary: [], disabledReason: null });
        expect(actions(row(over), BLOCKED)).toEqual({ primary: "regenerate", secondary: [], disabledReason: BLOCKED_REASON });
      }
      expect(actions(row({ cv_revision: SAVED - 1, expires_at: "2026-10-07T02:00:00.000Z" }))).toEqual({ primary: "regenerate", secondary: [], disabledReason: null });
    });

    describe("failed", () => {
      const RETRIABLE = CV_EXPORT_ERROR_CODES.filter((code) => !isPermanentExportError(code));
      const PERMANENT = CV_EXPORT_ERROR_CODES.filter((code) => isPermanentExportError(code));

      it("covers the permanent codes and the retriable codes of the contract", () => {
        expect([...PERMANENT].sort()).toEqual(["ACCOUNT_DELETING", "EXPORT_SNAPSHOT_INVALID", "EXPORT_TOO_LONG"]);
        expect(RETRIABLE.length + PERMANENT.length).toBe(CV_EXPORT_ERROR_CODES.length);
      });

      it("offers Retry (same snapshot) for a retriable failure of the saved revision with attempts left, while the CV is ready", () => {
        for (const code of RETRIABLE) {
          for (const attempts of [1, 2]) {
            expect(actions(failed(code, attempts), READY), `${code} #${attempts}`).toEqual({ primary: "retry", secondary: [], disabledReason: null });
          }
        }
      });

      it("offers Regenerate instead of Retry when blocked, missing, snapshot purged, after third attempt, or earlier revision", () => {
        for (const code of RETRIABLE) {
          expect(actions(failed(code, 1), BLOCKED)).toEqual({ primary: "regenerate", secondary: [], disabledReason: BLOCKED_REASON });
          expect(actions(failed(code, 1), NO_CV)).toEqual({ primary: "regenerate", secondary: [], disabledReason: NO_CV_REASON });
          expect(actions(failed(code, 1, { snapshot_purged_at: "2026-10-08T03:00:00.000Z" })), code).toEqual({ primary: "regenerate", secondary: [], disabledReason: null });
          expect(actions(failed(code, 3))).toEqual({ primary: "regenerate", secondary: [], disabledReason: null });
          expect(actions(failed(code, 3), BLOCKED)).toEqual({ primary: "regenerate", secondary: [], disabledReason: BLOCKED_REASON });
        }
        for (const code of CV_EXPORT_ERROR_CODES) {
          for (const attempts of [1, 2, 3]) {
            expect(actions(failed(code, attempts, { cv_revision: SAVED - 1 })), `${code} #${attempts}`).toEqual({ primary: "regenerate", secondary: [], disabledReason: null });
          }
        }
        expect(actions(failed("RENDERER_TIMEOUT", 1, { cv_revision: SAVED - 1 }), BLOCKED).disabledReason).toBe(BLOCKED_REASON);
      });

      it("sends a permanent failure of the saved revision to the CV builder, with Regenerate as the secondary action", () => {
        for (const code of PERMANENT) {
          for (const attempts of [1, 2, 3]) {
            expect(actions(failed(code, attempts)), `${code} #${attempts}`).toEqual({ primary: "openBuilder", secondary: ["regenerate"], disabledReason: null });
          }
        }
        expect(actions(failed("EXPORT_TOO_LONG", 1), BLOCKED)).toEqual({ primary: "openBuilder", secondary: ["regenerate"], disabledReason: BLOCKED_REASON });
      });
    });

    describe("invariants over the whole matrix", () => {
      const savedRevisions = [SAVED, SAVED + 1];
      const readinesses = [READY, BLOCKED, NO_CV];
      const rows: (CvExportRow | null)[] = [
        null, queued(), running(), row(), row({ cv_revision: SAVED - 1 }), row({ expires_at: "2026-10-07T01:00:00.000Z" }), row({ purged_at: "2026-10-07T01:00:00.000Z" }),
        ...CV_EXPORT_ERROR_CODES.flatMap((code) => [1, 2, 3].flatMap((attempts) => [
          failed(code, attempts), failed(code, attempts, { cv_revision: SAVED - 1 }),
          failed(code, attempts, { snapshot_purged_at: "2026-10-08T03:00:00.000Z" }),
        ])),
      ];

      it("never offers Retry for another revision than the saved one, a permanent code, or a third attempt", () => {
        for (const savedRevision of savedRevisions) {
          for (const readiness of readinesses) {
            for (const candidate of rows) {
              const result = actions(candidate, readiness, savedRevision);
              const all: (ExportAction | null)[] = [result.primary, ...result.secondary];
              if (!all.includes("retry")) continue;
              expect(candidate?.status).toBe("failed");
              expect(candidate?.cv_revision).toBe(savedRevision);
              expect(isPermanentExportError(candidate?.error_code)).toBe(false);
              expect(candidate?.attempt_count).toBeLessThan(3);
              expect(readiness.ready).toBe(true);
              expect(candidate?.snapshot_purged_at).toBeNull();
            }
          }
        }
      });

      it("enforces Download eligibility, action uniqueness, and disabledReason consistency across the matrix", () => {
        for (const savedRevision of savedRevisions) {
          for (const readiness of readinesses) {
            for (const candidate of rows) {
              const result = actions(candidate, readiness, savedRevision);
              const all = [result.primary, ...result.secondary];
              if (all.includes("download")) expect(exportStatusView(candidate!, NOW).state).toBe("succeeded");
              expect(new Set(result.secondary).size).toBe(result.secondary.length);
              if (result.primary !== null) expect(result.secondary).not.toContain(result.primary);
              const needsRequest = all.some((action) => action === "export" || action === "regenerate");
              const expected = needsRequest && !readiness.ready ? (readiness.has_cv ? BLOCKED_REASON : NO_CV_REASON) : null;
              expect(result.disabledReason).toBe(expected);
            }
          }
        }
        for (const candidate of rows) {
          const result = actions(candidate, BLOCKED);
          const onlyLocal = [result.primary, ...result.secondary].every((action) => action === null || ["retry", "download", "openBuilder"].includes(action));
          if (onlyLocal) expect(result.disabledReason).toBeNull();
        }
      });
    });
  });

  describe("T22 blocker links, download filename and polling delays", () => {
    const link = (blocker: CvExportBlocker) => blockerLink(blocker);

    it("links blockers to builder rows, sections, or review fallback", () => {
      for (const code of ["ITEM_CHANGED", "ITEM_DELETED", "ITEM_UNCONFIRMED"] as const) {
        expect(link({ code, item_id: ITEM })).toBe(`/cv#cv-item-${ITEM}`);
      }
      expect(link({ code: "PROFILE_CHANGED" })).toBe("/cv#cv-review");
      expect(link({ code: "NAME_REQUIRED" })).toBe("/cv#cv-profile");
      expect(link({ code: "CONTENT_REQUIRED" })).toBe("/cv");
      expect(link({ code: "CV_NOT_FOUND" })).toBe("/cv");
      expect(link({ code: "ITEM_DELETED" })).toBe("/cv#cv-review");
      expect(link({ code: "ITEM_CHANGED", item_id: "not-a-uuid" })).toBe("/cv#cv-review");
      expect(link({ code: "ITEM_UNCONFIRMED", item_id: `${ITEM}"><script>` })).toBe("/cv#cv-review");
    });

    it("builds a generic UTC-dated safe PDF download name", () => {
      const PATTERN = /^[A-Za-z0-9._-]{1,80}\.pdf$/;
      expect(exportDownloadName("2026-10-07T01:00:05.000Z")).toBe("WorkPulse-CV-2026-10-07.pdf");
      expect(exportDownloadName("2026-10-07T23:59:59-05:00")).toBe("WorkPulse-CV-2026-10-08.pdf");
      expect(exportDownloadName("2026-10-07T00:30:00+07:00")).toBe("WorkPulse-CV-2026-10-06.pdf");
      expect(exportDownloadName("2026-12-31T23:59:59.999Z")).toBe("WorkPulse-CV-2026-12-31.pdf");
      for (const value of [null, undefined, "", "garbage", "2026-13-45T00:00:00Z", "+275760-09-13T00:00:00.000Z"]) {
        expect(exportDownloadName(value), String(value)).toBe("WorkPulse-CV.pdf");
      }
      for (const value of ["2026-10-07T01:00:05.000Z", null, "garbage", "0001-01-01T00:00:00.000Z"]) {
        expect(exportDownloadName(value)).toMatch(PATTERN);
      }
    });

    it("pins the staged sorted polling schedule topping out at 30 seconds", () => {
      expect([...EXPORT_POLL_DELAYS]).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000]);
      expect([...EXPORT_POLL_DELAYS]).toEqual([...EXPORT_POLL_DELAYS].sort((a, b) => a - b));
    });
  });
});

describe("T21 single-column print template", () => {
  const modelFor = (locale: "en" | "id") => {
    const { document, items } = richCvFixture(locale);
    return buildExportRenderModel(cvExportSnapshotSchema.parse(exportSnapshotFrom(document, items)));
  };
  const allEntries = (model: CvPreviewModel): CvPreviewEntry[] =>
    model.sections.flatMap((section) => section.entries.flatMap((entry) => [entry, ...entry.children]));
  const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

  it("renders a complete A4 print document with the CV language and no resource", () => {
    const html = renderCvPrintHtml(modelFor("id"));
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<html lang="id">');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("style-src 'unsafe-inline'");
    expect(renderCvPrintHtml(modelFor("en"))).toContain('<html lang="en">');
  });

  it("carries no script, link, image, frame, form, anchor or external reference", () => {
    const html = renderCvPrintHtml(modelFor("id"));
    expect(html).not.toMatch(/<\s*(script|link|img|iframe|object|embed|form|a|base|svg|video|audio|source|input|button)\b/i);
    expect(html).not.toMatch(/\b(href|src|srcset|action|formaction|poster)\s*=/i);
    expect(html).not.toMatch(/url\s*\(/i);
    expect(html).not.toMatch(/@import|@font-face/i);
    expect(html).not.toMatch(/http-equiv="refresh"/i);
    expect(html).toContain("https://siti.example.com");
  });

  it("escapes every value in every field", () => {
    const payload = `<script>alert("x")</script> & 'q' "d"`;
    const escaped = "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39; &quot;d&quot;";
    const document = documentRow({
      title: payload, summary_override: payload,
      profile_snapshot: {
        display_name: payload, headline: payload, summary: null, contact_email: null, phone: payload, location: payload, website: null,
      },
    });
    const items = [
      itemRow(uuid(1), "achievements", 1, achievementSnapshot(uuid(301), { title: payload, cv_bullet: payload })),
      itemRow(uuid(2), "skills", 1, skillSnapshot(uuid(401), payload)),
    ];
    const html = renderCvPrintHtml(buildCvPreviewModel({ document, items }));
    expect(html).not.toContain("<script");
    expect(html).not.toContain(payload);
    expect(count(html, escaped)).toBeGreaterThanOrEqual(9);
  });

  it("uses the section headings of the CV language", () => {
    const html = renderCvPrintHtml(modelFor("id"));
    for (const heading of Object.values(CV_LABELS.id.sections)) expect(html).toContain(`<h2>${heading}</h2>`);
    expect(renderCvPrintHtml(modelFor("en"))).toContain(`<h2>${CV_LABELS.en.sections.education}</h2>`);
    expect(renderCvPrintHtml(modelFor("en"))).not.toContain(`<h2>${CV_LABELS.id.sections.education}</h2>`);
  });

  it("prints the name, headline, contact line and summary once and in order", () => {
    const html = renderCvPrintHtml(modelFor("id"));
    expect(count(html, "<h1>")).toBe(1);
    expect(html).toContain("<h1>Siti Nurhaliza Ç. Ñuñez</h1>");
    expect(html).toContain("Analis Data Senior");
    expect(html).toContain("siti@example.com · Jakarta · https://siti.example.com");
    expect(html).toContain("Ringkasan buatan sendiri");
    expect(html.indexOf("<h1>")).toBeLessThan(html.indexOf("Analis Data Senior"));
    expect(html.indexOf("Analis Data Senior")).toBeLessThan(html.indexOf("Ringkasan buatan sendiri"));
    expect(html.indexOf("Ringkasan buatan sendiri")).toBeLessThan(html.indexOf("<h2>"));
  });

  it("prints every entry and every nested achievement once, with effective wording and nesting", () => {
    const model = modelFor("id");
    const html = renderCvPrintHtml(model);
    const entries = allEntries(model);
    expect(entries).toHaveLength(7);
    expect(count(html, 'class="entry-title"')).toBe(entries.length);
    for (const entry of entries) expect(count(html, `<h3 class="entry-title">${entry.headline}</h3>`)).toBe(1);
    expect(html).toContain("Pengelolaan anggaran Rp1,5 miliar — “tepat waktu”");
    expect(html).toContain("Bullet yang ditulis ulang");
    expect(html).not.toContain("Bullet 302");

    const enHtml = renderCvPrintHtml(modelFor("en"));
    const project = enHtml.indexOf("Skripsi Sistem Antrian");
    const child = enHtml.indexOf("Title 301");
    const nextSection = enHtml.indexOf("<h2>Achievements</h2>");
    expect(project).toBeGreaterThan(-1);
    expect(child).toBeGreaterThan(project);
    expect(child).toBeLessThan(nextSection);
  });

  it("omits deleted sources and never prints a credential link, item id, or source id", () => {
    const { document, items } = richCvFixture("en");
    const deleted = items.map((item) => (item.id === uuid(4) ? { ...item, source_deleted: true, achievement_id: null } : item));
    const htmlDeleted = renderCvPrintHtml(buildCvPreviewModel({ document, items: deleted }));
    expect(htmlDeleted).not.toContain("Bullet yang ditulis ulang");
    expect(htmlDeleted).not.toContain("Title 302");
    expect(htmlDeleted).toContain("Title 301");

    const withLink = items.map((item) => item.id === uuid(7)
      ? { ...item, source_snapshot: { ...item.source_snapshot, credential_url: "https://example.com/WP-CREDENTIAL" } as typeof item.source_snapshot }
      : item);
    const htmlLink = renderCvPrintHtml(buildCvPreviewModel({ document, items: withLink }));
    expect(htmlLink).not.toContain("WP-CREDENTIAL");
    expect(htmlLink).not.toContain(uuid(1));
    expect(htmlLink).not.toContain(uuid(301));
    expect(htmlLink).not.toContain("evidence");
  });

  it("leaves out empty parts and omits name block when model has no name", () => {
    const docEmptyParts = documentRow({
      summary_override: null,
      profile_snapshot: { display_name: "Ani", headline: null, summary: null, contact_email: null, phone: null, location: null, website: null },
    });
    const html = renderCvPrintHtml(buildCvPreviewModel({ document: docEmptyParts, items: [itemRow(uuid(1), "skills", 1, skillSnapshot(uuid(401)))] }));
    expect(html).not.toContain('class="headline"');
    expect(html).not.toContain('class="contact"');
    expect(html).not.toContain('class="summary"');
    expect(html).not.toContain('class="entry-meta"');
    expect(html).not.toContain('class="entry-text"');
    expect(html).not.toMatch(/<(p|h1|h2|h3|li|ul|section)[^>]*>\s*<\/\1>/);

    const docNoName = documentRow({ profile_snapshot: { display_name: null, headline: null, summary: null } });
    expect(renderCvPrintHtml(buildCvPreviewModel({ document: docNoName, items: [] }))).not.toContain("<h1>");
  });

  it("sets the A4 page, font stack, break rules, overflow-wrap, and is deterministic", () => {
    const html = renderCvPrintHtml(modelFor("en"));
    expect(html).toContain("@page { size: A4; margin: 16mm 18mm; }");
    expect(html).toContain("font-family: 'Noto Sans', sans-serif");
    expect(html).toMatch(/h2\s*\{[^}]*break-after:\s*avoid/);
    expect(html).toMatch(/\.entry\s*\{[^}]*break-inside:\s*avoid/);
    expect(html).toMatch(/\.child\s*\{[^}]*break-inside:\s*avoid/);
    expect(html).toContain("white-space: pre-line");
    expect(html).toMatch(/body\s*\{[^}]*overflow-wrap:\s*anywhere/);
    expect(renderCvPrintHtml(modelFor("id"))).toBe(renderCvPrintHtml(modelFor("id")));
  });

  describe("entries taller than a page (T22 review RV1)", () => {
    const entry = (over: Partial<CvPreviewEntry> = {}): CvPreviewEntry => ({
      itemId: "e", type: "experience", headline: "Kepala Operasional", subline: "PT Contoh", dates: "2016 – Sekarang", text: "Memimpin tim.",
      deleted: false, hasOverride: false, children: [], ...over,
    });
    const child = (index: number, length: number, over: Partial<CvPreviewEntry> = {}): CvPreviewEntry =>
      entry({ itemId: `c${index}`, type: "achievement", headline: `Capaian ${index}`, subline: null, dates: "10 Mei 2023", text: "x ".repeat(length / 2).trim(), ...over });
    const modelWith = (entries: CvPreviewEntry[]): CvPreviewModel => ({
      title: "CV", locale: "id", profile: { display_name: "Rina", headline: null, contact_email: null, phone: null, location: null, website: null },
      summary: null, sections: [{ key: "experience", heading: "Pengalaman", entries }],
    });

    it("keeps an entry that fits a page whole and lets one that cannot fit flow between its children", () => {
      const short = entry({ children: [child(1, 240), child(2, 240)] });
      const long = entry({ itemId: "long", headline: "Manajer", children: Array.from({ length: 12 }, (_, index) => child(index + 1, 240)) });
      expect(entryFlowsAcrossPages(short)).toBe(false);
      expect(entryFlowsAcrossPages(long)).toBe(true);
      const html = renderCvPrintHtml(modelWith([short, long]));
      expect(html).toContain('<li class="entry"><h3 class="entry-title">Kepala Operasional</h3>');
      expect(html).toContain('<li class="entry entry-flow"><h3 class="entry-title">Manajer</h3>');
      expect(html).toMatch(/\.child \{[^}]*break-inside: avoid/);
      expect(html).toMatch(/\.entry-flow \{[^}]*break-inside: auto/);
      expect(html).toMatch(/\.entry-flow > \.entry-meta, \.entry-flow > \.entry-text \{[^}]*break-after: avoid/);
      expect(html).toMatch(/\.entry \{[^}]*break-inside: avoid/);
    });

    it("estimates a lower bound: 120 characters a line, kept line breaks, and nothing for deleted children", () => {
      const lines = (lineCount: number) => lineCount * 14.5;
      expect(minEntryHeightPt(entry({ text: "a".repeat(130), children: [] }))).toBeCloseTo(lines(1) + 9 * 1.45 + 2 + lines(2), 5);
      expect(minEntryHeightPt(entry({ text: "a\nb\nc", children: [] }))).toBeCloseTo(lines(1) + 9 * 1.45 + 2 + lines(3), 5);
      const withChildren = entry({ children: [child(1, 240), child(2, 240, { deleted: true })] });
      const withoutDeleted = entry({ children: [child(1, 240)] });
      expect(minEntryHeightPt(withChildren)).toBe(minEntryHeightPt(withoutDeleted));
      expect(minEntryHeightPt(entry({ deleted: true }))).toBe(0);
    });
  });
});

describe("T21 RV1: the export text check accepts real renderer output for non-Latin names", () => {
  const EXTRACTED = {
    li: "李⼩⻰",
    yamada: "⼭⽥太郎",
    arabic: "ﻪﻠﻟاﺪﺒﻋ ﺪﻤﺤﻣ",
    hebrew: "כהן דוד",
    devanagari: "या शमा",
    ligature: "fiona flores",
  } as const;
  const HEADINGS = ["Education", "Achievements"];
  const page = (nameLine: string, headings: readonly string[] = HEADINGS) =>
    [nameLine, ...headings.flatMap((heading) => [heading, "Universitas Contoh"])].join("\n");

  it.each([
    ["Kangxi radicals that fold back under NFKC", "山田太郎", EXTRACTED.yamada],
    ["Arabic presentation forms in visual order", "محمد عبدالله", EXTRACTED.arabic],
    ["Hebrew words in visual order", "דוד כהן", EXTRACTED.hebrew],
    ["ligature characters typed by the user", "ﬁona ﬂores", EXTRACTED.ligature],
  ])("finds the name: %s", (_label, name, nameLine) => {
    expect(exportTextShowsName(page(nameLine), name, HEADINGS)).toBe(true);
    expect(exportTextShowsName(nameLine, name, [])).toBe(true);
  });

  it.each([
    ["Han characters printed as radicals without a compatibility fold", "李小龙", EXTRACTED.li],
    ["Devanagari whose shaping loses characters", "प्रिया शर्मा", EXTRACTED.devanagari],
  ])("falls back to the localized section headings: %s", (_label, name, nameLine) => {
    expect(exportTextShowsName(page(nameLine), name, HEADINGS)).toBe(true);
    expect(exportTextShowsName(page(nameLine, ["Education"]), name, HEADINGS)).toBe(false);
    expect(exportTextShowsName(nameLine, name, HEADINGS)).toBe(false);
    expect(exportTextShowsName(page(nameLine), name, [])).toBe(false);
  });

  it("keeps the strict check for Latin, Greek and Cyrillic names", () => {
    expect(exportTextShowsName(page("Siti\nNurhaliza   Ç.  Ñuñez"), "Siti Nurhaliza Ç. Ñuñez", HEADINGS)).toBe(true);
    expect(exportTextShowsName(page("Siti Nurhaliza Ç. Ñuñez"), "Siti Nurhaliza Ç. Ñuñez", HEADINGS)).toBe(true);
    expect(exportTextShowsName(page("Someone Else"), "Siti Nurhaliza", HEADINGS)).toBe(false);
    expect(exportTextShowsName(page("azilahruN itiS"), "Siti Nurhaliza", HEADINGS)).toBe(false);
    expect(exportTextShowsName(page("Nurhaliza Siti"), "Siti Nurhaliza", HEADINGS)).toBe(false);
    expect(exportTextShowsName(page("Иван"), "Дмитрий Иванов", HEADINGS)).toBe(false);
    expect(exportTextShowsName(page("Ἀλέξανδρος"), "Ἀλέξανδρος Παπαδόπουλος", HEADINGS)).toBe(false);
  });

  it("rejects empty text and a blank name", () => {
    expect(exportTextShowsName("", "李小龙", HEADINGS)).toBe(false);
    expect(exportTextShowsName(page("x"), "   ", HEADINGS)).toBe(false);
  });
});

describe("T21 export PDF verification kind (pdf-export)", () => {
  const fake: PdfRenderer = new ExplicitTestFakePdfRenderer();
  const signal = () => new AbortController().signal;
  async function pdfOf(html: string): Promise<Uint8Array> {
    const rendered = await fake.render(html, signal());
    if (rendered.status !== "ok") throw new Error("fake renderer failed");
    return rendered.pdf;
  }

  it.concurrent("returns the text of a short CV that the import kind rejects as scanned", async () => {
    const pdf = await pdfOf("<h1>Ani</h1><p>Analis</p>");
    expect(await parseInThread("pdf", pdf)).toEqual({ status: "error", code: "SCANNED_PDF" });
    const verified = await parseInThread("pdf-export", pdf);
    expect(verified.status).toBe("ok");
    if (verified.status !== "ok") return;
    expect(verified.pageCount).toBe(1);
    expect(verified.text).toContain("Ani");
    expect(verified.text).toContain("Analis");
  });

  it.concurrent("reports the page count of an over-long PDF without extracting its text", async () => {
    const body = Array.from({ length: 1100 }, (_, n) => `<p>Baris ${n}</p>`).join("");
    const pdf = await pdfOf(`<h1>Ani</h1>${body}`);
    const verified = await parseInThread("pdf-export", pdf);
    expect(verified.status).toBe("ok");
    if (verified.status !== "ok") return;
    expect(verified.pageCount).toBeGreaterThan(20);
    expect(verified.text).toBe("");
  });

  it.concurrent("rejects bytes that are not a PDF", async () => {
    expect(await parseInThread("pdf-export", new TextEncoder().encode("<html>nope</html>"))).toEqual({ status: "error", code: "CORRUPT_FILE" });
  });

  it.concurrent("leaves the import kinds unchanged", async () => {
    const pdf = await pdfOf(`<h1>Ani</h1><p>${"Pengelolaan anggaran. ".repeat(20)}</p>`);
    expect((await parseInThread("pdf", pdf)).status).toBe("ok");
    expect(await parseInThread("pdf-pages", pdf)).toEqual({ status: "ok", text: null, pageCount: 1 });
  });
});
