import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";

import { ActivityCursorError, decodeActivityCursor, encodeActivityCursor } from "@/domain/activity/activity-cursor";
import { activityDateInTimeZone, isExactActivityDate } from "@/domain/activity/activity-date";
import { activityExcerpt, formatActivityDate, resolveActivityContext } from "@/domain/activity/activity-display";
import { ACTIVITY_FIELD_LIMITS } from "@/domain/activity/contracts";
import {
  activityActionErrorState,
  activityCreateInputFromForm,
  activityUpdateInputFromForm,
} from "@/features/activity/activity-action-contract";
import { ActivityServiceError } from "@/features/activity/activity-service";
import { insertedTextOf } from "@/features/activity/before-input";
import { activityCreateSchema, activityListFilterSchema, activityUpdateSchema } from "@/features/activity/schemas";

describe("Activity form and action boundary", () => {
  function makeForm(entries: Record<string, string>): FormData {
    const form = new FormData();
    for (const [key, value] of Object.entries(entries)) form.set(key, value);
    return form;
  }

  it("preserves source text exactly and excludes owner identity from create input", () => {
    const rawText = "  launch notes\n\nwith spacing  ";
    const input = activityCreateInputFromForm(makeForm({
      operation_key: "bb781741-c3ab-4113-a873-ed0282e8311e",
      capture_mode: "note",
      raw_text: rawText,
      occurred_on: "2026-09-17",
      role: "stale role",
      scope: "stale scope",
      outcome: "stale outcome",
      project_id: "",
      experience_id: "",
      user_id: "attacker-controlled-owner",
    }));

    expect(input.rawText).toBe(rawText);
    expect(input).toMatchObject({ role: null, scope: null, outcome: null, projectId: null, experienceId: null });
    expect(input).not.toHaveProperty("user_id");
  });

  it("reverses only HTML textarea CRLF submission encoding", () => {
    const input = activityCreateInputFromForm(makeForm({
      operation_key: "bb781741-c3ab-4113-a873-ed0282e8311e",
      capture_mode: "note",
      raw_text: "  first line\r\nsecond line\r\n  ",
      occurred_on: "2026-09-17",
    }));

    expect(input.rawText).toBe("  first line\nsecond line\n  ");
  });

  it("keeps optional structured fields for Form and preserves owned fields for Note or Chat edits", () => {
    const formInput = activityCreateInputFromForm(makeForm({
      operation_key: "bb781741-c3ab-4113-a873-ed0282e8311e",
      capture_mode: "form",
      raw_text: "Delivered an update.",
      occurred_on: "2026-09-17",
      role: "  Analyst  ",
      scope: "  Three regions  ",
      outcome: "  Published  ",
      project_id: "d8edc2e3-618e-4f23-a1de-e9ae18cb9740",
      experience_id: "69d5940d-288c-4d5b-a9a7-41954870c1b8",
    }));
    expect(formInput).toMatchObject({ role: "  Analyst  ", scope: "  Three regions  ", outcome: "  Published  " });

    const updateInput = activityUpdateInputFromForm(makeForm({
      activity_id: "bb781741-c3ab-4113-a873-ed0282e8311e",
      expected_revision: "4",
      capture_mode: "form",
      raw_text: "Edited current text.",
      occurred_on: "2026-09-17",
      role: "hidden role",
      scope: "hidden scope",
      outcome: "hidden outcome",
    }), "chat", {
      role: "Canonical role",
      scope: "Canonical scope",
      outcome: "Canonical outcome",
    });
    expect(updateInput).toMatchObject({
      expectedRevision: 4,
      role: "Canonical role",
      scope: "Canonical scope",
      outcome: "Canonical outcome",
      projectId: null,
      experienceId: null,
    });
  });

  it("maps service errors to localized action state without changing their correlation ID", () => {
    const serviceError = new ActivityServiceError("VALIDATION", {
      fieldErrors: { rawText: "error.validation", occurredOn: "error.validation", projectId: "error.validation" },
    });
    const actionState = activityActionErrorState(serviceError);

    expect(actionState).toEqual({
      status: "error",
      error: {
        code: "VALIDATION",
        messageKey: "error.validation",
        correlationId: serviceError.correlationId,
        fieldErrors: {
          raw_text: "error.validation",
          occurred_on: "error.validation",
          project_id: "error.validation",
        },
      },
    });

    const reusedKeyState = activityActionErrorState(new ActivityServiceError("IDEMPOTENCY_KEY_REUSED"));
    expect(reusedKeyState).toMatchObject({
      status: "error",
      error: { code: "CONFLICT", messageKey: "error.operationKeyReused" },
    });
  });
});

describe("Gate M4: the text a before-input event is about to insert", () => {
  it("reads the character from the React event when the native event is a textInput or keypress event without inputType", () => {
    expect(() => insertedTextOf({ data: "a" }, {})).not.toThrow();
    expect(insertedTextOf({ data: "a" }, {})).toBe("a");
    expect(insertedTextOf({}, { data: "b" })).toBe("b");
  });

  it("ignores deletions", () => {
    expect(insertedTextOf({}, { inputType: "deleteContentBackward" })).toBeNull();
    expect(insertedTextOf({ data: "x" }, { inputType: "deleteByCut" })).toBeNull();
  });

  it("counts a line break or paragraph as one newline", () => {
    expect(insertedTextOf({}, { inputType: "insertLineBreak" })).toBe("\n");
    expect(insertedTextOf({}, { inputType: "insertParagraph" })).toBe("\n");
  });

  it("returns null when nothing is being inserted", () => {
    expect(insertedTextOf({}, {})).toBeNull();
    expect(insertedTextOf({ data: null }, { data: null, inputType: "insertText" })).toBeNull();
  });
});

describe("Activity keyset cursor", () => {
  const cursor = {
    occurredOn: "2026-02-28",
    id: "22222222-2222-4222-8222-222222222222",
  };

  it("round trips the exact date and UUID in a versioned opaque token", () => {
    const token = encodeActivityCursor(cursor);
    expect(token).not.toContain(cursor.id);
    expect(decodeActivityCursor(token)).toEqual(cursor);
  });

  it("rejects malformed, oversized, tampered, and unsupported payloads", () => {
    expect(() => decodeActivityCursor("%%%")).toThrow(ActivityCursorError);
    expect(() => decodeActivityCursor("x".repeat(257))).toThrow(ActivityCursorError);

    const unsupported = Buffer.from(JSON.stringify({ version: 2, ...cursor }), "utf8").toString("base64url");
    expect(() => decodeActivityCursor(unsupported)).toThrow(ActivityCursorError);

    const unknownField = Buffer.from(JSON.stringify({
      version: 1,
      ...cursor,
      ownerId: "33333333-3333-4333-8333-333333333333",
    }), "utf8").toString("base64url");
    expect(() => decodeActivityCursor(unknownField)).toThrow(ActivityCursorError);

    const invalidDate = Buffer.from(JSON.stringify({
      version: 1,
      ...cursor,
      occurredOn: "2026-02-30",
    }), "utf8").toString("base64url");
    expect(() => decodeActivityCursor(invalidDate)).toThrow(ActivityCursorError);
  });

  it("refuses to encode invalid cursor fields", () => {
    expect(() => encodeActivityCursor({ ...cursor, occurredOn: "2026-02-30" })).toThrow(ActivityCursorError);
    expect(() => encodeActivityCursor({ ...cursor, id: "not-a-uuid" })).toThrow(ActivityCursorError);
  });
});

describe("exact Activity calendar dates", () => {
  it("accepts real ISO calendar dates and rejects overflow", () => {
    expect(isExactActivityDate("2024-02-29")).toBe(true);
    expect(isExactActivityDate("2026-02-28")).toBe(true);
    expect(isExactActivityDate("2026-02-29")).toBe(false);
    expect(isExactActivityDate("2026-02-30")).toBe(false);
    expect(isExactActivityDate("2026-13-01")).toBe(false);
    expect(isExactActivityDate("0000-01-01")).toBe(false);
    expect(isExactActivityDate("2026-2-01")).toBe(false);
    expect(isExactActivityDate("2026-02-01T00:00:00Z")).toBe(false);
  });

  it("uses the profile timezone at a date boundary without reading the machine timezone", () => {
    const instant = new Date("2026-01-01T00:30:00.000Z");
    expect(activityDateInTimeZone(instant, "Asia/Bangkok")).toBe("2026-01-01");
    expect(activityDateInTimeZone(instant, "America/Los_Angeles")).toBe("2025-12-31");
  });

  it("rejects invalid instants and timezone names", () => {
    expect(() => activityDateInTimeZone(new Date(Number.NaN), "UTC")).toThrow(RangeError);
    expect(() => activityDateInTimeZone(new Date(), "Mars/Phobos")).toThrow(RangeError);
  });
});

describe("Activity display helpers", () => {
  const EXPERIENCE_ID = "69d5940d-288c-4d5b-a9a7-41954870c1b8";
  const PROJECT_ID = "d8edc2e3-618e-4f23-a1de-e9ae18cb9740";

  it("formats exact calendar dates for English and Indonesian without timezone shifts", () => {
    expect(formatActivityDate("2025-12-31", "en")).toBe("Dec 31, 2025");
    expect(formatActivityDate("2025-12-31", "id")).toBe("31 Des 2025");
    expect(formatActivityDate("2025-02-30", "en")).toBe("2025-02-30");
  });

  it("creates a compact presentation excerpt by code point without editing the source", () => {
    const source = "  First line\n\nSecond line " + "🌱".repeat(5);
    const excerpt = activityExcerpt(source, 18);
    expect(excerpt).toBe("First line Second…");
    expect(source).toBe("  First line\n\nSecond line " + "🌱".repeat(5));
    expect(Array.from(activityExcerpt("🌱🌱🌱", 2))).toEqual(["🌱", "🌱", "…"]);
  });

  it("resolves owned labels while representing missing or foreign context uniformly", () => {
    const options = {
      projects: [{ id: PROJECT_ID, title: "Launch", experience_id: EXPERIENCE_ID }],
      experiences: [{ id: EXPERIENCE_ID, role_title: "Analyst", organization: "North" }],
    };
    expect(resolveActivityContext({ project_id: PROJECT_ID, experience_id: EXPERIENCE_ID }, options)).toEqual({
      projectLabel: "Launch",
      experienceLabel: "Analyst · North",
      projectUnavailable: false,
      experienceUnavailable: false,
    });
    expect(resolveActivityContext({ project_id: "foreign", experience_id: "missing" }, options)).toEqual({
      projectLabel: null,
      experienceLabel: null,
      projectUnavailable: true,
      experienceUnavailable: true,
    });
  });
});

describe("Activity input validation", () => {
  const baseCreate = {
    operationKey: "11111111-1111-4111-8111-111111111111",
    captureMode: "note" as const,
    rawText: "  Kept exactly\n😀  ",
    occurredOn: "2026-02-28",
  };

  it("preserves raw text exactly while canonicalizing optional fields", () => {
    const parsed = activityCreateSchema.parse({
      ...baseCreate,
      role: "  Engineer  ",
      scope: " \n ",
      outcome: null,
    });

    expect(parsed.rawText).toBe(baseCreate.rawText);
    expect(parsed.role).toBe("Engineer");
    expect(parsed.scope).toBeNull();
    expect(parsed.outcome).toBeNull();
    expect(parsed.experienceId).toBeNull();
    expect(parsed.projectId).toBeNull();
  });

  it("rejects blank text, 10,001 Unicode code points, invalid dates, and unknown fields", () => {
    expect(activityCreateSchema.safeParse({ ...baseCreate, rawText: " \t\n " }).success).toBe(false);
    expect(activityCreateSchema.safeParse({
      ...baseCreate,
      rawText: "😀".repeat(ACTIVITY_FIELD_LIMITS.rawText + 1),
    }).success).toBe(false);
    expect(activityCreateSchema.safeParse({ ...baseCreate, occurredOn: "2026-02-30" }).success).toBe(false);
    expect(activityCreateSchema.safeParse({ ...baseCreate, userId: "22222222-2222-4222-8222-222222222222" }).success).toBe(false);
  });

  it("accepts 10,000 Unicode code points, including astral symbols", () => {
    const result = activityCreateSchema.safeParse({
      ...baseCreate,
      rawText: "😀".repeat(ACTIVITY_FIELD_LIMITS.rawText),
    });
    expect(result.success).toBe(true);
    if (result.success) expect(Array.from(result.data.rawText)).toHaveLength(10_000);
  });

  it("enforces the structured field limits consistently", () => {
    expect(activityCreateSchema.safeParse({ ...baseCreate, role: "r".repeat(201) }).success).toBe(false);
    expect(activityCreateSchema.safeParse({ ...baseCreate, scope: "s".repeat(5_001) }).success).toBe(false);
    expect(activityCreateSchema.safeParse({ ...baseCreate, outcome: "o".repeat(5_001) }).success).toBe(false);
  });

  it("requires complete canonical editable state and a positive expected revision", () => {
    const valid = {
      activityId: "22222222-2222-4222-8222-222222222222",
      expectedRevision: 2,
      rawText: "Updated note",
      occurredOn: "2026-03-01",
      role: null,
      scope: null,
      outcome: null,
      experienceId: null,
      projectId: null,
    };
    expect(activityUpdateSchema.safeParse(valid).success).toBe(true);
    expect(activityUpdateSchema.safeParse({ ...valid, expectedRevision: 0 }).success).toBe(false);
    expect(activityUpdateSchema.safeParse({ ...valid, captureMode: "chat" }).success).toBe(false);
  });

  it("validates inclusive date filters, owner project UUIDs, and cursors before queries", () => {
    expect(activityListFilterSchema.safeParse({
      from: "2026-02-01",
      to: "2026-02-28",
      projectId: "33333333-3333-4333-8333-333333333333",
    }).success).toBe(true);
    expect(activityListFilterSchema.safeParse({ from: "2026-03-01", to: "2026-02-28" }).success).toBe(false);
    expect(activityListFilterSchema.safeParse({ limit: 500 }).success).toBe(false);
    expect(activityListFilterSchema.safeParse({ projectId: "invalid" }).success).toBe(false);
    expect(activityListFilterSchema.safeParse({ cursor: "tampered" }).success).toBe(false);
  });
});
