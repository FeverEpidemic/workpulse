import { describe, expect, it } from "vitest";

import {
  IMPORT_FIELD_ERROR_CODES,
  IMPORT_ITEM_ACTIONS,
  IMPORT_PATCH_FIELDS,
  IMPORT_PROFILE_SELECTABLE_FIELDS,
  commitImportInput,
  commitResultSchema,
  parseItemErrorsDetail,
  updateImportItemInput,
} from "@/domain/import/commit-contracts";
import { ImportFileError } from "@/domain/import/contracts";
import { validateImportResult } from "@/domain/import/extract-result";
import { toImportView, type ImportBatchRow } from "@/domain/import/import-view";
import { ABANDONED_REVIEW_DAYS, abandonedReviewDeadline, formatAbandonedReviewDate } from "@/domain/import/review-retention";
import { ExplicitTestFakeAIProvider } from "@/server/ai/fake-provider";
import { inspectImportBytes } from "@/server/documents/import-file-inspection";
import { OoxmlZipError, readOoxmlPackage } from "@/server/documents/ooxml-zip";
import {
  CV_LINES,
  cvDocx,
  cvPdf,
  DOCX_MIME,
  emptyDocx,
  encryptedOfficeFile,
  legacyDocFile,
  macroDocx,
  PDF_MIME,
  spreadsheetZip,
  zipBombDocx,
} from "../import-fixtures";

describe("T16 import commit contracts", () => {
  const ID = "1f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";

  it("keeps the patch allowlist identical to the SQL allowlist", () => {
    expect(IMPORT_PATCH_FIELDS).toEqual({
      experience: ["organization", "role_title", "kind", "description", "start_date", "start_precision", "end_date", "end_precision", "is_current"],
      education: ["institution", "qualification", "field_of_study", "description", "start_date", "start_precision", "end_date", "end_precision", "is_current"],
      certification: ["name", "issuer", "issued_date", "issued_precision", "credential_url"],
      skill: ["name"],
      achievement: ["title", "contribution", "outcome", "cv_bullet", "achieved_on", "metrics", "experience_item_id"],
      profile: ["headline", "summary", "contact_email", "phone", "location", "website", "selected_fields", "display_name"],
    });
    expect(IMPORT_PROFILE_SELECTABLE_FIELDS).toEqual(["headline", "summary", "contact_email", "phone", "location", "website"]);
    expect(IMPORT_ITEM_ACTIONS).toEqual(["create", "map", "skip"]);
    expect(IMPORT_FIELD_ERROR_CODES).toEqual(["REQUIRED", "INVALID", "TOO_LONG", "DATE_RANGE", "DUPLICATE", "TARGET_UNAVAILABLE", "INVALID_ACTION"]);
  });

  it("accepts a minimal update and rejects foreign keys, bad ids and non-boolean confirm", () => {
    expect(updateImportItemInput.safeParse({ item_id: ID, expected_revision: 1 }).success).toBe(true);
    expect(updateImportItemInput.safeParse({
      item_id: ID, expected_revision: 3, action: "map", target_id: ID, payload_patch: { role_title: "Lead", is_current: false }, confirm_requested: true,
    }).success).toBe(true);
    expect(updateImportItemInput.safeParse({ item_id: ID, expected_revision: 1, user_id: ID }).success).toBe(false);
    expect(updateImportItemInput.safeParse({ item_id: "nope", expected_revision: 1 }).success).toBe(false);
    expect(updateImportItemInput.safeParse({ item_id: ID, expected_revision: 0 }).success).toBe(false);
    expect(updateImportItemInput.safeParse({ item_id: ID, expected_revision: 1, action: "delete" }).success).toBe(false);
    expect(updateImportItemInput.safeParse({ item_id: ID, expected_revision: 1, confirm_requested: "yes" }).success).toBe(false);
    expect(updateImportItemInput.safeParse({ item_id: ID, expected_revision: 1, target_id: "x" }).success).toBe(false);
  });

  it("validates the commit input and the optional onboarding block", () => {
    expect(commitImportInput.safeParse({ batch_id: ID, expected_revision: 4 }).success).toBe(true);
    expect(commitImportInput.safeParse({
      batch_id: ID, expected_revision: 4, onboarding: { display_name: "Dewi Nyata", locale: "id", timezone: "Asia/Jakarta" },
    }).success).toBe(true);
    expect(commitImportInput.safeParse({ batch_id: ID, expected_revision: 4, onboarding: { display_name: "", locale: "id", timezone: "Asia/Jakarta" } }).success).toBe(false);
    expect(commitImportInput.safeParse({ batch_id: ID, expected_revision: 4, onboarding: { display_name: "Dewi", locale: "fr", timezone: "Asia/Jakarta" } }).success).toBe(false);
    expect(commitImportInput.safeParse({ batch_id: ID, expected_revision: 4, user_id: ID }).success).toBe(false);
  });

  it("parses only the small commit result shape", () => {
    const result = {
      schema_version: "import-commit.v1",
      counts: {
        profile: { created: 1, mapped: 0, skipped: 0 }, experience: { created: 2, mapped: 1, skipped: 0 }, education: { created: 0, mapped: 0, skipped: 0 },
        certification: { created: 0, mapped: 0, skipped: 0 }, skill: { created: 1, mapped: 1, skipped: 1 }, achievement: { created: 2, mapped: 0, skipped: 0 },
      },
      confirmed_achievements: 1, profile_fields_applied: 2, onboarding_completed: false, batch_id: ID, committed_at: "2026-10-01T09:00:00.000000Z",
    };
    expect(commitResultSchema.safeParse(result).success).toBe(true);
    expect(commitResultSchema.safeParse({ ...result, title: "leak" }).success).toBe(false);
    expect(commitResultSchema.safeParse({ ...result, confirmed_achievements: -1 }).success).toBe(false);
  });

  it("accepts item error details with ids and codes only", () => {
    const ok = JSON.stringify([
      { item_id: ID, field: "role_title", code: "REQUIRED" },
      { item_id: ID, field: "name", code: "DUPLICATE", existing_id: ID },
    ]);
    expect(parseItemErrorsDetail(ok)).toEqual([
      { item_id: ID, field: "role_title", code: "REQUIRED" },
      { item_id: ID, field: "name", code: "DUPLICATE", existing_id: ID },
    ]);
    expect(parseItemErrorsDetail(JSON.stringify([{ item_id: ID, field: "role_title", code: "REQUIRED", value: "WP-PRIVATE" }]))).toBeNull();
    expect(parseItemErrorsDetail(JSON.stringify([{ item_id: ID, field: "role_title", code: "OTHER" }]))).toBeNull();
    expect(parseItemErrorsDetail(JSON.stringify([{ item_id: ID, field: "Role Title", code: "REQUIRED" }]))).toBeNull();
    expect(parseItemErrorsDetail("not json")).toBeNull();
    expect(parseItemErrorsDetail(null)).toBeNull();
    expect(parseItemErrorsDetail(undefined)).toBeNull();
  });
});

describe("T15 import extraction validation & fake provider", () => {
  const TEXT = [
    ...CV_LINES,
    "Riwayat: Jan 2019 - Mar 2022 di PT Sentinel Nusantara sebagai Analis Data.",
    "Portfolio https://example.org/cv dan email nama@example.org, 12 Mei 2021 menang lomba.",
  ].join("\n");

  const empty = { schema_version: "import.v1", profile: null, experiences: [], education: [], certifications: [], skills: [], achievements: [] };
  const date = (year: number, month: number | null = null, day: number | null = null) => ({ year, month, day });

  function experience(overrides: Record<string, unknown> = {}) {
    return {
      ref: "exp-1", organization: "PT Sentinel Nusantara", role_title: "Analis Data", kind: "employment", description: null,
      start: date(2019), end: date(2022), is_current: false, excerpt: "EXP|PT Sentinel Nusantara|Analis Data|2019|2022", ...overrides,
    };
  }

  function achievement(overrides: Record<string, unknown> = {}) {
    return {
      title: "Menurunkan waktu laporan dari 5 ke 2 jam", contribution: null, outcome: null, achieved_on: null,
      experience_ref: "exp-1", cv_bullet: null, metrics: [],
      excerpt: "ACH|Menurunkan waktu laporan dari 5 ke 2 jam|PT Sentinel Nusantara", ...overrides,
    };
  }

  function run(raw: unknown) {
    const result = validateImportResult(raw, TEXT);
    if (!result.ok) throw new Error("expected ok");
    return result;
  }

  describe("import.v1 validation and grounding", () => {
    it("rejects output that fails the schema", () => {
      expect(validateImportResult({ schema_version: "import.v1", unexpected: true }, TEXT)).toEqual({ ok: false });
      expect(validateImportResult({ ...empty, schema_version: "detect.v1" }, TEXT)).toEqual({ ok: false });
      expect(validateImportResult({ ...empty, experiences: [{ ...experience(), extra: 1 }] }, TEXT)).toEqual({ ok: false });
    });

    it("stages grounded candidates with canonical field names and partial dates", () => {
      const result = run({ ...empty, experiences: [experience()], skills: [{ name: "Statistika", excerpt: "SKILL|Statistika" }] });
      expect(result.items).toHaveLength(2);
      expect(result.items[0]).toMatchObject({
        entity_type: "experience", ref: "exp-1", validation_errors: [],
        payload: {
          organization: "PT Sentinel Nusantara", role_title: "Analis Data", kind: "employment",
          start_date: "2019-01-01", start_precision: "year", end_date: "2022-01-01", end_precision: "year", is_current: false,
        },
      });
      expect(result.summary).toEqual({
        schema_version: "import.v1", dropped_ungrounded: 0,
        counts: { profile: 0, experience: 1, education: 0, certification: 0, skill: 1, achievement: 0 },
      });
    });

    it("drops a candidate whose excerpt is not in the text", () => {
      const result = run({ ...empty, experiences: [experience({ excerpt: "EXP|Invented Corp|CEO|2010|2012", organization: "Invented Corp" })] });
      expect(result.items).toHaveLength(0);
      expect(result.summary.dropped_ungrounded).toBe(1);
    });

    it("clears and flags an employer that is not in its own excerpt", () => {
      const result = run({ ...empty, experiences: [experience({ organization: "Fabricated Holdings" })] });
      expect(result.items[0]!.payload.organization).toBeNull();
      expect(result.items[0]!.validation_errors).toContainEqual({ field: "organization", code: "UNGROUNDED" });
    });

    it("keeps partial candidates and flags missing required fields", () => {
      const result = run({ ...empty, experiences: [experience({ role_title: null, kind: null })] });
      expect(result.items[0]!.validation_errors).toEqual(expect.arrayContaining([
        { field: "role_title", code: "REQUIRED" },
        { field: "kind", code: "REQUIRED" },
      ]));
    });

    it("removes invented numbers from achievement wording and metrics", () => {
      const result = run({
        ...empty,
        experiences: [experience()],
        achievements: [achievement({
          title: "Menurunkan waktu laporan untuk 4173 orang",
          cv_bullet: "Menurunkan waktu laporan dari 5 ke 2 jam",
          metrics: [
            { label: "Jam laporan", value: 2, unit: "jam", baseline: 5 },
            { label: "Pengguna", value: 4173, unit: "orang", baseline: null },
          ],
        })],
      });
      const item = result.items.find((row) => row.entity_type === "achievement")!;
      expect(item.payload.title).toBeNull();
      expect(item.payload.cv_bullet).toBe("Menurunkan waktu laporan dari 5 ke 2 jam");
      expect(item.payload.metrics).toEqual([{ label: "Jam laporan", value: 2, unit: "jam", baseline: 5 }]);
      expect(item.validation_errors).toEqual(expect.arrayContaining([
        { field: "title", code: "UNGROUNDED" },
        { field: "metrics", code: "UNGROUNDED" },
      ]));
    });

    it("keeps every achievement a draft, links it to its experience and requires an exact date", () => {
      const result = run({ ...empty, experiences: [experience()], achievements: [achievement()] });
      const item = result.items.find((row) => row.entity_type === "achievement")!;
      expect(item.payload).toMatchObject({ status: "draft", experience_ref: "exp-1", achieved_on: null });
      expect(item.validation_errors).toEqual(expect.arrayContaining([
        { field: "contribution", code: "REQUIRED" },
        { field: "outcome", code: "REQUIRED" },
        { field: "cv_bullet", code: "REQUIRED" },
        { field: "achieved_on", code: "REQUIRED" },
      ]));
      const unknownRef = run({ ...empty, achievements: [achievement({ experience_ref: "exp-9" })] });
      expect(unknownRef.items[0]!.payload).not.toHaveProperty("experience_ref");
    });

    it("never makes a date more precise than its excerpt", () => {
      const excerpt = "Riwayat: Jan 2019 - Mar 2022 di PT Sentinel Nusantara sebagai Analis Data.";
      const grounded = run({ ...empty, experiences: [experience({ excerpt, start: date(2019, 1), end: date(2022, 3, 15) })] });
      expect(grounded.items[0]!.payload).toMatchObject({
        start_date: "2019-01-01", start_precision: "month", end_date: "2022-03-01", end_precision: "month",
      });
      const invented = run({ ...empty, experiences: [experience({ start: date(2019, 6, 3), end: date(2031) })] });
      expect(invented.items[0]!.payload).toMatchObject({ start_date: "2019-01-01", start_precision: "year", end_date: null, end_precision: null });
      const day = run({ ...empty, achievements: [achievement({ excerpt: "Portfolio https://example.org/cv dan email nama@example.org, 12 Mei 2021 menang lomba.", title: "Menang lomba", achieved_on: date(2021, 5, 12), experience_ref: null })] });
      expect(day.items[0]!.payload.achieved_on).toBe("2021-05-12");
    });

    it("accepts overlapping roles and flags only impossible ranges", () => {
      const result = run({
        ...empty,
        experiences: [
          experience(),
          experience({ ref: "exp-2", organization: "WP Labs", role_title: "Data Lead", start: date(2021), end: null, is_current: true, excerpt: "EXP|WP Labs|Data Lead|2021|" }),
        ],
      });
      expect(result.items.every((item) => item.validation_errors.length === 0)).toBe(true);
      const reversed = run({ ...empty, experiences: [experience({ start: date(2022), end: date(2019) })] });
      expect(reversed.items[0]!.validation_errors).toContainEqual({ field: "end_date", code: "DATE_RANGE" });
    });

    it("keeps only http(s) URLs present in the excerpt and removes placeholder names", () => {
      const excerpt = "Portfolio https://example.org/cv dan email nama@example.org, 12 Mei 2021 menang lomba.";
      const result = run({
        ...empty,
        profile: { display_name: "Pending onboarding", headline: null, summary: null, contact_email: "nama@example.org", phone: null, location: null, website: "https://example.org/cv", excerpt },
        certifications: [{ name: "Google Data Analytics", issuer: "Google", issued: date(2020), credential_url: "javascript:alert(1)", excerpt: "CERT|Google Data Analytics|Google|2020" }],
      });
      expect(result.items[0]!.payload).toMatchObject({ display_name: null, contact_email: "nama@example.org", website: "https://example.org/cv" });
      expect(result.items[1]!.payload).toMatchObject({ credential_url: null, issued_date: "2020-01-01", issued_precision: "year" });
      expect(result.items[1]!.validation_errors).toContainEqual({ field: "credential_url", code: "INVALID" });
    });

    it("deduplicates skills and caps each type at 60 items", () => {
      const skills = Array.from({ length: 70 }, () => ({ name: "Statistika", excerpt: "SKILL|Statistika" }));
      expect(run({ ...empty, skills }).items).toHaveLength(1);
      const experiences = Array.from({ length: 70 }, (_, index) => experience({ ref: `exp-${index}` }));
      expect(run({ ...empty, experiences }).items).toHaveLength(60);
    });
  });

  describe("fake import provider", () => {
    it("extracts fixture lines with verbatim excerpts that pass validation", async () => {
      const provider = new ExplicitTestFakeAIProvider("valid");
      const output = await provider.extractImport({ text: TEXT }, AbortSignal.timeout(1_000));
      expect(output.status).toBe("ok");
      if (output.status !== "ok") return;
      const result = run(output.output);
      expect(result.summary.counts).toMatchObject({ experience: 2, education: 1, certification: 1, skill: 2, achievement: 1 });
      expect(result.summary.dropped_ungrounded).toBe(0);
      expect(provider.importCalls).toEqual([{ text: TEXT }]);
    });

    it("covers empty, partial, ungrounded, numbers and malformed scenarios", async () => {
      const extract = async (scenario: ConstructorParameters<typeof ExplicitTestFakeAIProvider>[0]) => {
        const output = await new ExplicitTestFakeAIProvider(scenario).extractImport({ text: TEXT }, AbortSignal.timeout(1_000));
        if (output.status !== "ok") return { ok: false as const, code: output.code };
        return validateImportResult(output.output, TEXT);
      };
      expect(await extract("import_empty")).toMatchObject({ ok: true, items: [] });
      const partial = await extract("import_partial");
      expect(partial.ok && partial.items.filter((item) => item.entity_type === "experience").every((item) =>
        item.validation_errors.some((error) => error.field === "role_title"))).toBe(true);
      const ungrounded = await extract("import_ungrounded");
      expect(ungrounded.ok && ungrounded.summary.dropped_ungrounded).toBe(1);
      const numbers = await extract("import_numbers");
      expect(numbers.ok && numbers.items.find((item) => item.entity_type === "achievement")!.payload.title).toBeNull();
      expect(await extract("malformed")).toEqual({ ok: false });
      expect(await extract("unavailable")).toEqual({ ok: false, code: "AI_PROVIDER_UNAVAILABLE" });
    });
  });
});

describe("T15 import upload inspection & OOXML reader", () => {
  function codeOf(run: () => unknown): string | null {
    try {
      run();
      return null;
    } catch (error) {
      return error instanceof ImportFileError ? error.code : "UNEXPECTED";
    }
  }

  it("accepts a PDF by signature and a real DOCX package", () => {
    expect(inspectImportBytes(cvPdf())).toBe(PDF_MIME);
    expect(inspectImportBytes(cvDocx())).toBe(DOCX_MIME);
    expect(inspectImportBytes(emptyDocx())).toBe(DOCX_MIME);
  });

  it("rejects empty and oversized input before reading content", () => {
    expect(codeOf(() => inspectImportBytes(Buffer.alloc(0)))).toBe("FILE_EMPTY");
    expect(codeOf(() => inspectImportBytes(Buffer.alloc(10 * 1024 * 1024 + 1, 0x25)))).toBe("FILE_TOO_LARGE");
  });

  it("rejects images, plain text and non-Word ZIP packages as unsupported", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    expect(codeOf(() => inspectImportBytes(png))).toBe("UNSUPPORTED_FORMAT");
    expect(codeOf(() => inspectImportBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9])))).toBe("UNSUPPORTED_FORMAT");
    expect(codeOf(() => inspectImportBytes(Buffer.from("Curriculum vitae in plain text")))).toBe("UNSUPPORTED_FORMAT");
    expect(codeOf(() => inspectImportBytes(spreadsheetZip()))).toBe("UNSUPPORTED_FORMAT");
  });

  it("rejects macro-enabled DOCX packages", () => {
    expect(codeOf(() => inspectImportBytes(macroDocx()))).toBe("UNSUPPORTED_FORMAT");
    const macroContentType = cvDocx(undefined, {
      extra: {
        "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>',
      },
    });
    expect(codeOf(() => inspectImportBytes(macroContentType))).toBe("UNSUPPORTED_FORMAT");
  });

  it("distinguishes password-protected Office files from legacy CFB documents", () => {
    expect(codeOf(() => inspectImportBytes(encryptedOfficeFile()))).toBe("ENCRYPTED_FILE");
    expect(codeOf(() => inspectImportBytes(legacyDocFile()))).toBe("UNSUPPORTED_FORMAT");
  });

  it("treats a truncated DOCX as corrupt and a ZIP bomb as too large", () => {
    const docx = cvDocx();
    expect(codeOf(() => inspectImportBytes(docx.subarray(0, docx.length - 10)))).toBe("CORRUPT_FILE");
    expect(codeOf(() => inspectImportBytes(zipBombDocx()))).toBe("FILE_TOO_LARGE");
  });

  it("returns requested parts and all entry names", () => {
    const pkg = readOoxmlPackage(cvDocx(), ["word/document.xml", "missing.xml"]);
    expect(pkg.names.has("docProps/app.xml")).toBe(true);
    expect(pkg.parts.get("word/document.xml")?.toString("utf8")).toContain("PT Sentinel Nusantara");
    expect(pkg.parts.has("missing.xml")).toBe(false);
  });

  it("rejects an entry whose real size exceeds its declared size without inflating it fully", () => {
    const docx = Buffer.from(cvDocx());
    const central = docx.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    docx.writeUInt32LE(1, central + 24);
    expect(() => readOoxmlPackage(docx, [])).toThrow(OoxmlZipError);
  });
});

describe("T23 abandoned review deadline", () => {
  it("is 30 days after the last activity, in UTC", () => {
    expect(ABANDONED_REVIEW_DAYS).toBe(30);
    expect(abandonedReviewDeadline("2026-10-01T10:00:00.000Z")?.toISOString()).toBe("2026-10-31T10:00:00.000Z");
    expect(abandonedReviewDeadline(new Date("2026-02-01T00:00:00.000Z"))?.toISOString()).toBe("2026-03-03T00:00:00.000Z");
  });

  it("formats the day in UTC so the server and the browser agree", () => {
    const deadline = new Date("2026-10-31T23:30:00.000Z");
    expect(formatAbandonedReviewDate(deadline, "en")).toBe("Oct 31, 2026");
    expect(formatAbandonedReviewDate(deadline, "id")).toBe("31 Okt 2026");
  });

  it("returns null for a missing or unreadable time", () => {
    expect(abandonedReviewDeadline(null)).toBeNull();
    expect(abandonedReviewDeadline(undefined)).toBeNull();
    expect(abandonedReviewDeadline("not a date")).toBeNull();
    expect(abandonedReviewDeadline("")).toBeNull();
  });
});

describe("T15 & T26 S02 import view model", () => {
  const now = new Date("2026-09-29T10:00:00Z");

  function batch(overrides: Partial<ImportBatchRow> = {}): ImportBatchRow {
    return {
      id: "8f14e45f-ea5e-4a0b-9c2b-000000000001", filename: "cv.pdf", status: "queued", stage: "screening",
      error_code: null, retry_count: 0, page_count: null, expires_at: null, purged_at: null,
      created_at: "2026-09-29T09:00:00Z", revision: 3, ...overrides,
    };
  }

  it("shows the chooser without a batch", () => {
    expect(toImportView({ batch: null, consent: false })).toMatchObject({ state: "choose", polling: false, canCancel: false });
  });

  it("maps each saved state to an honest progress state that keeps polling", () => {
    const cases: Array<[Partial<ImportBatchRow>, string]> = [
      [{ status: "queued", stage: "uploading" }, "uploading"],
      [{ status: "queued", stage: "screening" }, "waiting"],
      [{ status: "running", stage: "screening" }, "screening"],
      [{ status: "running", stage: "parsing" }, "parsing"],
      [{ status: "running", stage: "extracting" }, "extracting"],
    ];
    for (const [row, state] of cases) {
      expect(toImportView({ batch: batch(row), consent: true, now })).toMatchObject({ state, polling: true, canCancel: true, canRetry: false });
    }
  });

  it("separates review with candidates from an empty extraction and stops polling", () => {
    const ready = toImportView({ batch: batch({ status: "review", stage: "done", page_count: 2 }), counts: { experience: 2, skill: 3 }, consent: true, now });
    expect(ready).toMatchObject({ state: "review_ready", total: 5, polling: false, canCancel: true });
    expect(ready.counts).toMatchObject({ experience: 2, skill: 3, education: 0 });
    expect(toImportView({ batch: batch({ status: "review", stage: "done", page_count: 1 }), consent: true, now }).state).toBe("review_empty");
  });

  it("never offers retry for permanent file failures", () => {
    for (const code of ["ENCRYPTED_FILE", "SCANNED_PDF", "CORRUPT_FILE", "TOO_MANY_PAGES", "MALWARE_DETECTED", "UNSUPPORTED_FORMAT"]) {
      const view = toImportView({ batch: batch({ status: "failed", error_code: code, expires_at: "2026-09-29T09:30:00Z" }), consent: true, now });
      expect(view).toMatchObject({ state: "failed_permanent", canRetry: false, errorCode: code, polling: false, canCancel: false });
    }
    expect(toImportView({ batch: batch({ status: "failed", stage: "uploading", error_code: "UPLOAD_INCOMPLETE" }), consent: true, now }).state)
      .toBe("failed_permanent");
  });

  it("offers retry for transient failures and explains why it is blocked", () => {
    const failed = { status: "failed" as const, stage: "extracting" as const, error_code: "AI_UNAVAILABLE", expires_at: "2026-09-30T08:00:00Z" };
    expect(toImportView({ batch: batch(failed), consent: true, now })).toMatchObject({ state: "failed_retriable", canRetry: true, retryBlockReason: null });
    expect(toImportView({ batch: batch({ ...failed, retry_count: 3 }), consent: true, now })).toMatchObject({ canRetry: false, retryBlockReason: "exhausted" });
    expect(toImportView({ batch: batch({ ...failed, expires_at: "2026-09-29T09:59:00Z" }), consent: true, now })).toMatchObject({ canRetry: false, retryBlockReason: "expired" });
    expect(toImportView({ batch: batch({ ...failed, purged_at: "2026-09-29T09:59:00Z" }), consent: true, now })).toMatchObject({ retryBlockReason: "expired" });
    expect(toImportView({ batch: batch(failed), consent: false, now })).toMatchObject({ canRetry: false, retryBlockReason: "consent" });
  });

  it("marks cancelled and committed batches as final and carries the duplicate warning", () => {
    expect(toImportView({ batch: batch({ status: "cancelled" }), consent: true, now })).toMatchObject({ state: "cancelled", canCancel: false, polling: false });
    const duplicate = { createdAt: "2026-09-20T09:00:00Z", status: "committed" };
    expect(toImportView({ batch: batch(), consent: true, duplicate, now }).duplicate).toEqual(duplicate);
  });

  it("reads a batch without an explicit mode as ai and carries rules", () => {
    expect(toImportView({ batch: batch(), consent: true, now }).extractionMode).toBe("ai");
    expect(toImportView({ batch: batch({ extraction_mode: "rules" }), consent: false, now }).extractionMode).toBe("rules");
    expect(toImportView({ batch: null, consent: false }).extractionMode).toBeNull();
  });

  it("offers retry of a transient rules failure without consent", () => {
    const failed = { status: "failed" as const, stage: "screening" as const, error_code: "SCANNER_UNAVAILABLE", expires_at: "2026-09-30T08:00:00Z" };
    expect(toImportView({ batch: batch({ ...failed, extraction_mode: "rules" }), consent: false, now }))
      .toMatchObject({ canRetry: true, retryBlockReason: null });
    expect(toImportView({ batch: batch({ ...failed, extraction_mode: "ai" }), consent: false, now }))
      .toMatchObject({ canRetry: false, retryBlockReason: "consent" });
  });

  it("treats IMPORT_RULES_FAILED as permanent", () => {
    const view = toImportView({ batch: batch({ status: "failed", stage: "parsing", error_code: "IMPORT_RULES_FAILED", extraction_mode: "rules" }), consent: false, now });
    expect(view).toMatchObject({ state: "failed_permanent", canRetry: false, errorCode: "IMPORT_RULES_FAILED" });
  });
});
