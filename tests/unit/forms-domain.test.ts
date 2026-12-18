import { describe, expect, it } from "vitest";

import { conflictDatePrefixes, conflictFieldUpdates } from "@/components/forms/conflict-controls";
import { fieldErrorControlProps, fieldErrorId } from "@/components/forms/field-error-binding";
import { isOperationKey, operationKeyStorageKey } from "@/components/forms/operation-key";
import {
  hasSessionDraft,
  isPersistableDraftField,
  readSessionDraftMetadata,
  removeLegacySessionDrafts,
  removeSessionDraftForForm,
  removeSessionDraftsForOwner,
  sessionDraftMetadataStorageKey,
  sessionDraftStorageKey,
  writeSessionDraftMetadata,
  type SessionDraftStorage,
} from "@/components/forms/session-draft";
import { encodeActivityCursor } from "@/domain/activity/activity-cursor";
import { normalizePartialDate, parsePartialDateForm, PartialDateValidationError } from "@/domain/dates/partial-date";
import { historyEntryIndex, historyStateWithIndex, historyTraversalDelta } from "@/domain/routes/unsaved-navigation";
import {
  activityFilterQuery,
  activityListHref,
  readActivityFilters,
  readActivityQuery,
  setActivityFilter,
} from "@/domain/routes/url-filters";
import { displayNameSchema, onboardingFormSchema, profileFormSchema } from "@/features/profile/schemas";
import { resolveLocale } from "@/i18n/messages";
import { IDLE_ACTION_STATE, actionFailure, actionSuccess } from "@/server/action-result";

describe("mutation result contract", () => {
  it("returns a discriminated success with a correlation id", () => {
    const result = actionSuccess("profile.saved");
    expect(result.status).toBe("success");
    if (result.status === "success") expect(result.correlationId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("returns localized error keys and field errors without raw messages", () => {
    const result = actionFailure("VALIDATION", "error.validation", {
      fieldErrors: { display_name: "validation.displayName" },
    });
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.error.messageKey).toBe("error.validation");
      expect(result.error.fieldErrors?.display_name).toBe("validation.displayName");
      expect(result.error.correlationId).toMatch(/^[0-9a-f-]{36}$/i);
      expect(result.error).not.toHaveProperty("message");
    }
  });
});

describe("conflict reload field mapping", () => {
  it("copies only editable profile fields and excludes server identity", () => {
    const latest = {
      id: "foreign-or-current-row",
      user_id: "account-id",
      display_name: "Server name",
      headline: "Server headline",
      summary: null,
      revision: 8,
      created_at: "2026-01-01T00:00:00Z",
      unexpected: "must not reach the form",
    };

    expect(conflictFieldUpdates("profile", latest)).toEqual({
      display_name: "Server name",
      headline: "Server headline",
      summary: null,
    });
  });

  it("maps the experience kind to its editable select and preserves date-field routing", () => {
    const latest = {
      id: "experience-id",
      user_id: "account-id",
      kind: "internship",
      revision: 5,
      organization: "Server Org",
      role_title: "Server Role",
      is_current: false,
      description: null,
      start_date: "2022-01-01",
      start_precision: "year",
      end_date: null,
      end_precision: null,
      created_at: "2026-01-01T00:00:00Z",
    };

    expect(conflictFieldUpdates("experience", latest)).toEqual({
      organization: "Server Org",
      role_title: "Server Role",
      experience_kind: "internship",
      is_current: false,
      description: null,
    });
    expect(conflictDatePrefixes("experience")).toEqual(["start", "end"]);
  });

  it("uses the exact editor-specific allowlist for education, certification, skill, and delete", () => {
    const latest = {
      id: "record-id",
      user_id: "account-id",
      kind: "experience",
      revision: 4,
      name: "Name",
      issuer: "Issuer",
      credential_url: null,
      institution: "Institution",
      qualification: "Qualification",
      field_of_study: "Field",
      status: "completed",
      updated_at: "2026-01-01T00:00:00Z",
    };

    expect(conflictFieldUpdates("education", latest)).toEqual({
      institution: "Institution",
      qualification: "Qualification",
      field_of_study: "Field",
    });
    expect(conflictFieldUpdates("certification", latest)).toEqual({
      name: "Name",
      issuer: "Issuer",
      credential_url: null,
    });
    expect(conflictFieldUpdates("skill", latest)).toEqual({ name: "Name" });
    expect(conflictFieldUpdates("delete", latest)).toEqual({});
    expect(conflictDatePrefixes("certification")).toEqual(["issued"]);
    expect(conflictDatePrefixes("profile")).toEqual([]);
  });
});

describe("field error bindings", () => {
  it("creates stable IDs scoped to both form and field", () => {
    expect(fieldErrorId("profile-settings-form", "start_year")).toBe("wp-profile-settings-form-start_year-error");
    expect(fieldErrorId("profile-settings-form", "start_year")).not.toBe(fieldErrorId("foundation-experience-new", "start_year"));
  });

  it("always preserves help and error references and marks only invalid fields", () => {
    const errorId = fieldErrorId("onboarding-profile-form", "timezone");
    expect(fieldErrorControlProps(IDLE_ACTION_STATE, "timezone", errorId, ["timezone-help", errorId])).toEqual({
      "aria-describedby": `timezone-help ${errorId}`,
      "aria-invalid": undefined,
    });

    const invalidState = actionFailure("VALIDATION", "error.validation", {
      fieldErrors: { timezone: "validation.timezone" },
    });
    expect(fieldErrorControlProps(invalidState, "timezone", errorId, ["timezone-help"])).toEqual({
      "aria-describedby": `timezone-help ${errorId}`,
      "aria-invalid": true,
    });
    expect(fieldErrorControlProps(invalidState, "display_name", errorId)["aria-invalid"]).toBeUndefined();
  });
});

describe("foundation create operation keys", () => {
  it("requires and namespaces an owner and form key", () => {
    expect(operationKeyStorageKey(null, "foundation-experience-new")).toBeNull();
    expect(operationKeyStorageKey("user-a", null)).toBeNull();
    expect(operationKeyStorageKey("user-a", "foundation-experience-new")).toBe(
      "workpulse:operation:v1:user-a:foundation-experience-new",
    );
    expect(operationKeyStorageKey("user-a", "foundation-experience-new")).not.toBe(
      operationKeyStorageKey("user-b", "foundation-experience-new"),
    );
    expect(operationKeyStorageKey("user-a", "foundation-experience-new")).not.toBe(
      operationKeyStorageKey("user-a", "foundation-education-new"),
    );
  });

  it("accepts UUIDs and rejects missing or malformed retry keys", () => {
    expect(isOperationKey("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isOperationKey("not-a-uuid")).toBe(false);
    expect(isOperationKey(null)).toBe(false);
    expect(isOperationKey(undefined)).toBe(false);
  });
});

describe("canonical partial dates", () => {
  it("stores an unknown date as two nulls", () => {
    expect(normalizePartialDate({ precision: "unknown", year: "", month: "", day: "" })).toEqual({
      date: null,
      precision: null,
    });
  });

  it("normalizes year and month precision to the first calendar day", () => {
    expect(normalizePartialDate({ precision: "year", year: "2020" })).toEqual({
      date: "2020-01-01",
      precision: "year",
    });
    expect(normalizePartialDate({ precision: "month", year: "2020", month: "9" })).toEqual({
      date: "2020-09-01",
      precision: "month",
    });
  });

  it("validates full dates including leap years", () => {
    expect(normalizePartialDate({ precision: "day", year: "2024", month: "2", day: "29" })).toEqual({
      date: "2024-02-29",
      precision: "day",
    });
    expect(() => normalizePartialDate({ precision: "day", year: "2023", month: "2", day: "29" })).toThrow(
      new PartialDateValidationError("day"),
    );
  });

  it("reads the same canonical input shape and maps validation errors to form controls", () => {
    const valid = new FormData();
    valid.set("start_precision", "month");
    valid.set("start_year", "2022");
    valid.set("start_month", "4");
    expect(parsePartialDateForm(valid, "start")).toEqual({ date: "2022-04-01", precision: "month" });

    const invalid = new FormData();
    invalid.set("end_precision", "day");
    invalid.set("end_year", "2023");
    invalid.set("end_month", "2");
    invalid.set("end_day", "29");

    try {
      parsePartialDateForm(invalid, "end");
      throw new Error("Expected the invalid date to fail validation");
    } catch (error) {
      expect(error).toMatchObject({ field: "day", inputName: "end_day" });
    }
  });
});

describe("profile validation and locale resolution", () => {
  it("requires only the onboarding display name among career and profile information", () => {
    expect(onboardingFormSchema.safeParse({
      display_name: "Sam",
      locale: "en",
      timezone: "UTC",
      expected_revision: "1",
    }).success).toBe(true);
    expect(displayNameSchema.safeParse(" Pending onboarding ").success).toBe(false);
    expect(displayNameSchema.safeParse("   ").success).toBe(false);
  });

  it("normalizes empty optional profile fields to null", () => {
    const result = profileFormSchema.parse({
      display_name: "Sam",
      headline: "",
      summary: "",
      contact_email: "",
      phone: "",
      location: "",
      website: "",
      locale: "id",
      timezone: "Asia/Jakarta",
      expected_revision: "4",
    });
    expect(result).toMatchObject({
      headline: null,
      summary: null,
      contact_email: null,
      phone: null,
      location: null,
      website: null,
      locale: "id",
      expected_revision: 4,
    });
  });

  it("uses a completed profile locale first and a valid cookie before login", () => {
    expect(resolveLocale("id", "en")).toBe("id");
    expect(resolveLocale(null, "id")).toBe("id");
    expect(resolveLocale(null, "unknown")).toBe("en");
  });
});

describe("owner-scoped session drafts", () => {
  class MemoryStorage implements SessionDraftStorage {
    private readonly values = new Map<string, string>();
    get length(): number { return this.values.size; }
    key(index: number): string | null { return [...this.values.keys()][index] ?? null; }
    getItem(key: string): string | null { return this.values.get(key) ?? null; }
    setItem(key: string, value: string): void { this.values.set(key, value); }
    removeItem(key: string): void { this.values.delete(key); }
    keys(): string[] { return [...this.values.keys()]; }
  }

  it("requires an owner and separates drafts by owner and form", () => {
    expect(sessionDraftStorageKey(null, "profile-settings")).toBeNull();
    expect(sessionDraftStorageKey("  ", "profile-settings")).toBeNull();
    expect(sessionDraftStorageKey("user-a", "")).toBeNull();
    expect(sessionDraftStorageKey("user-a", "profile-settings")).toBe("workpulse:draft:v2:user-a:profile-settings");
    expect(sessionDraftStorageKey("user-a", "profile-settings")).not.toBe(sessionDraftStorageKey("user-b", "profile-settings"));
    expect(sessionDraftStorageKey("user-a", "profile-settings")).not.toBe(sessionDraftStorageKey("user-a", "new"));
  });

  it("removes legacy unscoped drafts and scopes clears by owner or owner+form", () => {
    const legacy = new MemoryStorage();
    legacy.setItem("workpulse:draft:profile-settings", "old profile");
    legacy.setItem("workpulse:draft:onboarding-profile", "old onboarding");
    legacy.setItem("workpulse:draft:v2:user-a:profile-settings", "user a");
    legacy.setItem("another:key", "other data");
    removeLegacySessionDrafts(legacy);
    expect(legacy.keys()).toEqual(["workpulse:draft:v2:user-a:profile-settings", "another:key"]);

    const multi = new MemoryStorage();
    multi.setItem("workpulse:draft:v2:user-a:profile-settings", "a profile");
    multi.setItem("workpulse:draft:v2:user-a:experience-new", "a experience");
    multi.setItem("workpulse:draft:v2:user-ab:profile-settings", "ab profile");
    multi.setItem("workpulse:draft:v2:user-b:profile-settings", "b profile");
    removeSessionDraftsForOwner(multi, "user-a");
    expect(multi.keys()).toEqual(["workpulse:draft:v2:user-ab:profile-settings", "workpulse:draft:v2:user-b:profile-settings"]);

    const perForm = new MemoryStorage();
    perForm.setItem("workpulse:draft:v2:user-a:profile-settings", "profile draft");
    perForm.setItem("workpulse:draft:v2:user-a:profile-settings:metadata:v1", "profile metadata");
    perForm.setItem("workpulse:draft:v2:user-a:foundation-skill-new", "skill draft");
    perForm.setItem("workpulse:draft:v2:user-b:profile-settings", "other user draft");
    removeSessionDraftForForm(perForm, "user-a", "profile-settings");
    expect(perForm.keys()).toEqual(["workpulse:draft:v2:user-a:foundation-skill-new", "workpulse:draft:v2:user-b:profile-settings"]);
  });

  it("stores activity base revision metadata separately and validates invalid metadata", () => {
    const storage = new MemoryStorage();
    const metadataKey = sessionDraftMetadataStorageKey("user-a", "activity-edit:one");
    expect(metadataKey).toBe("workpulse:draft:v2:user-a:activity-edit%3Aone:metadata:v1");
    expect(readSessionDraftMetadata(storage, "user-a", "activity-edit:one")).toEqual({ status: "missing" });

    storage.setItem(sessionDraftStorageKey("user-a", "activity-edit:one")!, JSON.stringify({ raw_text: "local" }));
    writeSessionDraftMetadata(storage, "user-a", "activity-edit:one", 4);
    expect(hasSessionDraft(storage, "user-a", "activity-edit:one")).toBe(true);
    expect(readSessionDraftMetadata(storage, "user-a", "activity-edit:one")).toEqual({
      status: "valid",
      metadata: { schemaVersion: 1, baseRevision: 4 },
    });
    expect(JSON.parse(storage.getItem(metadataKey!)!)).toEqual({ schemaVersion: 1, baseRevision: 4 });

    const invalidKey = sessionDraftMetadataStorageKey("user-a", "activity-edit");
    storage.setItem(invalidKey!, JSON.stringify({ schemaVersion: 1, baseRevision: "latest private source" }));
    expect(readSessionDraftMetadata(storage, "user-a", "activity-edit")).toEqual({ status: "invalid" });
  });

  it("persists only named, enabled, editable fields with safe control types", () => {
    expect(isPersistableDraftField("display_name", "text", "input")).toBe(true);
    expect(isPersistableDraftField("locale", "", "select")).toBe(true);
    expect(isPersistableDraftField("summary", "", "textarea")).toBe(true);
    expect(isPersistableDraftField("is_current", "checkbox", "input")).toBe(true);

    for (const name of ["id", "kind", "expected_revision", "user_id", "owner_id", "revision", "created_at"]) {
      expect(isPersistableDraftField(name, "text", "input")).toBe(false);
    }
    for (const type of ["password", "hidden", "file", "submit", "button", "reset", "image"]) {
      expect(isPersistableDraftField("value", type, "input")).toBe(false);
    }
    expect(isPersistableDraftField("value", "text", "input", true)).toBe(false);
    expect(isPersistableDraftField("value", "text", "input", false, true)).toBe(false);
    expect(isPersistableDraftField("", "text", "input")).toBe(false);
    expect(isPersistableDraftField("action", "", "button")).toBe(false);
  });
});

describe("same-document history guard state", () => {
  it("adds a stable index without dropping App Router state and computes deltas", () => {
    const state = historyStateWithIndex({ __NA: true, tree: ["root"] }, 4);
    expect(state).toEqual({ __NA: true, tree: ["root"], __workpulse_history_index: 4 });
    expect(historyEntryIndex(state)).toBe(4);
    expect(historyTraversalDelta(5, { __workpulse_history_index: 2 })).toBe(-3);
    expect(historyTraversalDelta(2, { __workpulse_history_index: 5 })).toBe(3);
    expect(historyTraversalDelta(0, null)).toBe(-1);
  });
});

describe("Activity filters and cursor in the URL", () => {
  const PROJECT_ID = "d8edc2e3-618e-4f23-a1de-e9ae18cb9740";
  const CURSOR = encodeActivityCursor({
    occurredOn: "2025-02-01",
    id: "69d5940d-288c-4d5b-a9a7-41954870c1b8",
  });

  it("reads exact dates, project UUID, and separate opaque cursor while retaining fixable invalid inputs", () => {
    expect(readActivityQuery(
      `?from=2024-02-29&to=2024-03-01&project=${PROJECT_ID}&cursor=${CURSOR}&unknown=1`,
    )).toEqual({
      filters: { from: "2024-02-29", to: "2024-03-01", project: PROJECT_ID },
      cursor: CURSOR,
      errors: {},
      isValid: true,
    });

    const invalidDate = readActivityQuery({ from: "2023-02-29", to: "", project: "not-an-id" });
    expect(invalidDate.filters).toEqual({ from: "2023-02-29", to: "", project: "not-an-id" });
    expect(invalidDate.errors).toEqual({ from: "invalid", project: "invalid" });
    expect(invalidDate.isValid).toBe(false);

    expect(readActivityQuery("from=2025-03-02&to=2025-03-01").errors).toEqual({ to: "range" });
    expect(readActivityQuery("from=2025-01-01&from=2025-01-02").errors).toEqual({ from: "invalid" });
    expect(readActivityQuery("cursor=bad").errors).toEqual({ cursor: "invalid" });
  });

  it("changes allowlisted filters, drops invalid dates, and serializes cursor only in list href", () => {
    const first = setActivityFilter("from=2025-01-01&to=2025-02-01&unknown=true", "from", "");
    expect(new URLSearchParams(first).get("from")).toBeNull();
    expect(new URLSearchParams(first).get("to")).toBe("2025-02-01");
    expect(setActivityFilter("from=2025-01-01", "from", "2025-02-30")).toBe("");

    const filters = readActivityFilters(`from=2025-01-01&project=${PROJECT_ID}&cursor=${CURSOR}&admin=true`);
    expect(activityFilterQuery(filters)).toBe(`from=2025-01-01&project=${PROJECT_ID}`);
    expect(activityListHref(filters, CURSOR)).toBe(
      `/activity?from=2025-01-01&project=${PROJECT_ID}&cursor=${CURSOR}`,
    );
    expect(activityListHref({ from: "", to: "", project: "" })).toBe("/activity");
  });
});
