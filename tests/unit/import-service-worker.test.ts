import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { validateImportResult } from "@/domain/import/extract-result";
import { extractImportByRules } from "@/domain/import/rules-extract";
import { ExplicitTestFakeDocxRenderer, UnavailableDocxRenderer } from "@/server/documents/docx-renderer";
import type { ParseResult } from "@/server/documents/parse-in-thread";
import { createFakeSupabase, type FakeResult, type FakeRow } from "./helpers/fake-supabase";

const revalidatePath = vi.fn();
const actionRpc = vi.fn();
const actionGetUser = vi.fn();
const routeGetRequestContext = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));
vi.mock("@/server/auth/context", () => ({ getRequestContext: () => routeGetRequestContext() }));
vi.mock("@/server/supabase/server", () => ({
  createSupabaseServerClient: async () =>
    createFakeSupabase({
      rpc: (name, args) => actionRpc(name, args),
      auth: { getUser: () => actionGetUser() },
    }).client,
}));
vi.mock("@/server/supabase/admin", () => ({ getSupabaseAdminClient: () => ({}) }));
vi.mock("@/server/storage/supabase-storage-adapter", () => ({ SupabaseStorageAdapter: class {} }));
vi.mock("@/server/supabase/config", () => ({ getTrustedSiteUrl: () => "http://localhost" }));

import { GET } from "@/app/api/imports/[id]/review/route";
import { commitImportAction, updateImportItemAction, validateImportAction } from "@/features/import/actions";
import { ImportServiceError, mapImportDatabaseError } from "@/features/import/import-errors";
import { createImportReviewService } from "@/features/import/import-review-service";
import { createImportReviewViewService, REVIEW_TARGET_LIMIT } from "@/features/import/import-review-view-service";
import { createImportService } from "@/features/import/import-service";
import { runImportWorkerOnce, type ImportJob, type ImportWorkerDatabase, type ImportWorkerOptions } from "../../workers/import-worker.ts";
import { CV_LINES, cvDocx, cvPdf, DOCX_MIME, PDF_MIME, RULES_CV_EN } from "../import-fixtures";

const BATCH = "1f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const ITEM = "2f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const OWNER = "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const SENTINEL = "WP-PRIVATE-IMPORT-SENTINEL";

describe("T16 import review actions", () => {
  const RESULT = {
    schema_version: "import-commit.v1",
    counts: {
      profile: { created: 0, mapped: 0, skipped: 0 }, experience: { created: 1, mapped: 0, skipped: 0 }, education: { created: 0, mapped: 0, skipped: 0 },
      certification: { created: 0, mapped: 0, skipped: 0 }, skill: { created: 0, mapped: 0, skipped: 0 }, achievement: { created: 0, mapped: 0, skipped: 0 },
    },
    confirmed_achievements: 0, profile_fields_applied: 0, onboarding_completed: false, batch_id: BATCH, committed_at: "2026-10-01T09:00:00.000000Z",
  };

  function form(fields: Record<string, string>) {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  }

  beforeEach(() => {
    revalidatePath.mockReset();
    actionRpc.mockReset();
    actionGetUser.mockReset();
    actionGetUser.mockResolvedValue({ data: { user: { id: OWNER } }, error: null });
  });

  it("commits with the session identity and revalidates the dashboard only after success", async () => {
    actionRpc.mockResolvedValue({ data: RESULT, error: null });
    const state = await commitImportAction({ status: "idle" }, form({ batch_id: BATCH, expected_revision: "4" }));
    expect(state.status).toBe("success");
    expect(actionRpc).toHaveBeenCalledWith("commit_import_batch", { p_batch_id: BATCH, p_expected_revision: 4, p_onboarding: null });
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
  });

  it("passes onboarding fields through to the commit", async () => {
    actionRpc.mockResolvedValue({ data: RESULT, error: null });
    await commitImportAction({ status: "idle" }, form({
      batch_id: BATCH, expected_revision: "4", onboarding_display_name: "Dewi Nyata", onboarding_locale: "id", onboarding_timezone: "Asia/Jakarta",
    }));
    expect(actionRpc).toHaveBeenCalledWith("commit_import_batch", {
      p_batch_id: BATCH, p_expected_revision: 4, p_onboarding: { display_name: "Dewi Nyata", locale: "id", timezone: "Asia/Jakarta" },
    });
  });

  it("rejects malformed input without a database call or revalidation", async () => {
    const state = await commitImportAction({ status: "idle" }, form({ batch_id: "nope", expected_revision: "4" }));
    expect(state).toMatchObject({ status: "error", error: { code: "VALIDATION" } });
    const other = await updateImportItemAction({ status: "idle" }, form({ item_id: ITEM, expected_revision: "1", payload_patch: "{not json" }));
    expect(other).toMatchObject({ status: "error", error: { code: "VALIDATION" } });
    expect(actionRpc).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("does not revalidate when the commit fails and reports item errors as ids and codes", async () => {
    const detail = JSON.stringify([{ item_id: ITEM, field: "role_title", code: "REQUIRED" }]);
    actionRpc.mockResolvedValue({ data: null, error: { code: "22023", message: "IMPORT_ITEM_INVALID", details: detail } });
    const state = await commitImportAction({ status: "idle" }, form({ batch_id: BATCH, expected_revision: "4" }));
    expect(state).toMatchObject({ status: "error", error: { code: "VALIDATION", latestRecord: { itemErrors: [{ item_id: ITEM, field: "role_title", code: "REQUIRED" }] } } });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects an anonymous caller", async () => {
    actionGetUser.mockResolvedValue({ data: { user: null }, error: null });
    const state = await commitImportAction({ status: "idle" }, form({ batch_id: BATCH, expected_revision: "4" }));
    expect(state).toMatchObject({ status: "error", error: { code: "UNAUTHENTICATED" } });
    expect(actionRpc).not.toHaveBeenCalled();
  });

  it("revalidates the record surfaces a commit changes, never on failure", async () => {
    actionRpc.mockResolvedValue({ data: RESULT, error: null });
    await commitImportAction({ status: "idle" }, form({ batch_id: BATCH, expected_revision: "4" }));
    expect(revalidatePath.mock.calls.map((call) => call[0]).sort()).toEqual(["/dashboard", "/settings/profile", "/timeline"]);
  });

  it("validates a batch as the session user without revalidating anything", async () => {
    actionRpc.mockResolvedValue({ data: [{ item_id: ITEM, field: "role_title", code: "REQUIRED", existing_id: null }], error: null });
    const state = await validateImportAction({ status: "idle" }, form({ batch_id: BATCH }));
    expect(state).toMatchObject({ status: "success", data: [{ item_id: ITEM, field: "role_title", code: "REQUIRED" }] });
    expect(actionRpc).toHaveBeenCalledWith("validate_import_batch", { p_batch_id: BATCH });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(await validateImportAction({ status: "idle" }, form({ batch_id: "nope" }))).toMatchObject({ status: "error", error: { code: "VALIDATION" } });
    actionGetUser.mockResolvedValue({ data: { user: null }, error: null });
    expect(await validateImportAction({ status: "idle" }, form({ batch_id: BATCH }))).toMatchObject({ status: "error", error: { code: "UNAUTHENTICATED" } });
  });

  it("saves one review choice with a parsed payload patch", async () => {
    actionRpc.mockResolvedValue({ data: [{ item_id: ITEM, item_revision: 2, batch_revision: 5 }], error: null });
    const state = await updateImportItemAction({ status: "idle" }, form({
      item_id: ITEM, expected_revision: "1", action: "create", payload_patch: JSON.stringify({ role_title: "Lead" }), confirm_requested: "true",
    }));
    expect(state.status).toBe("success");
    expect(actionRpc).toHaveBeenCalledWith("update_import_item", {
      p_item_id: ITEM, p_expected_revision: 1, p_action: "create", p_target_id: null, p_payload_patch: { role_title: "Lead" }, p_confirm_requested: true,
    });
  });

  it("maps a stale revision to a conflict", async () => {
    actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "STALE_REVISION" } });
    const state = await updateImportItemAction({ status: "idle" }, form({ item_id: ITEM, expected_revision: "1" }));
    expect(state).toMatchObject({ status: "error", error: { code: "CONFLICT" } });
  });
});

describe("T17 GET /api/imports/[id]/review", () => {
  const call = (id: string) => GET(new Request(`http://localhost/api/imports/${id}/review`), { params: Promise.resolve({ id }) });

  beforeEach(() => routeGetRequestContext.mockReset());

  it("answers 401 with a generic body when signed out", async () => {
    routeGetRequestContext.mockResolvedValue({ user: null, client: null, profile: null });
    const response = await call(BATCH);
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["code", "correlationId", "message"]);
  });

  it("answers the same 404 for a foreign, missing or malformed id, without candidate text", async () => {
    const fake = createFakeSupabase({
      tables: {
        import_batches: () => ({ data: null, error: null }),
      },
      rpc: () => ({ data: [], error: null }),
    });
    routeGetRequestContext.mockResolvedValue({ user: { id: OWNER }, client: fake.client, profile: { locale: "en" } });
    for (const id of [BATCH, "not-a-uuid"]) {
      const response = await call(id);
      expect(response.status).toBe(404);
      const text = await response.text();
      expect(text).not.toContain(SENTINEL);
      expect(JSON.parse(text)).toMatchObject({ code: "NOT_FOUND" });
    }
  });

  it("returns the owner's saved review state with no-store caching", async () => {
    const batch = { id: BATCH, filename: "cv.pdf", status: "committed", stage: "done", error_code: null, revision: 3, commit_result: null };
    const profile = { onboarding_completed_at: "2026-09-01T00:00:00Z", headline: null };
    const fake = createFakeSupabase({
      tables: {
        import_batches: () => ({ data: batch, error: null }),
        profiles: () => ({ data: profile, error: null }),
      },
      rpc: () => ({ data: [], error: null }),
    });
    routeGetRequestContext.mockResolvedValue({ user: { id: OWNER }, client: fake.client, profile: { locale: "id" } });
    const response = await call(BATCH);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).batch).toMatchObject({ id: BATCH, status: "committed" });
  });
});

describe("T16 import review service", () => {
  const COMMIT_RESULT = {
    schema_version: "import-commit.v1",
    counts: {
      profile: { created: 0, mapped: 0, skipped: 0 }, experience: { created: 2, mapped: 0, skipped: 0 }, education: { created: 0, mapped: 0, skipped: 0 },
      certification: { created: 0, mapped: 0, skipped: 0 }, skill: { created: 1, mapped: 0, skipped: 0 }, achievement: { created: 1, mapped: 0, skipped: 0 },
    },
    confirmed_achievements: 1, profile_fields_applied: 0, onboarding_completed: false, batch_id: BATCH, committed_at: "2026-10-01T09:00:00.000000Z",
  };

  function setup(reply: { data?: unknown; error?: { code?: string; message?: string; details?: string } | null }) {
    const fake = createFakeSupabase({ rpc: () => ({ data: reply.data ?? null, error: reply.error ?? null }) });
    return { rpc: fake.rpc, service: createImportReviewService({ client: fake.client }) };
  }

  async function failure(promise: Promise<unknown>): Promise<ImportServiceError> {
    try { await promise; } catch (error) { if (error instanceof ImportServiceError) return error; throw error; }
    throw new Error("expected failure");
  }

  it("rejects malformed input before any RPC", async () => {
    const { rpc, service } = setup({});
    expect((await failure(service.updateItem({ item_id: "x", expected_revision: 1 }))).code).toBe("VALIDATION");
    expect((await failure(service.updateItem({ item_id: ITEM, expected_revision: 1, user_id: ITEM }))).code).toBe("VALIDATION");
    expect((await failure(service.commit({ batch_id: BATCH, expected_revision: 0 }))).code).toBe("VALIDATION");
    expect((await failure(service.validate("../etc"))).code).toBe("NOT_FOUND");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes review choices to update_import_item with nulls for omitted values", async () => {
    const { rpc, service } = setup({ data: [{ item_id: ITEM, item_revision: 3, batch_revision: 7 }] });
    const result = await service.updateItem({
      item_id: ITEM, expected_revision: 2, action: "create", payload_patch: { role_title: "Lead" }, confirm_requested: true,
    });
    expect(result).toEqual({ itemId: ITEM, itemRevision: 3, batchRevision: 7 });
    expect(rpc).toHaveBeenCalledWith("update_import_item", {
      p_item_id: ITEM, p_expected_revision: 2, p_action: "create", p_target_id: null,
      p_payload_patch: { role_title: "Lead" }, p_confirm_requested: true,
    });
  });

  it("returns validation errors as ids and codes only", async () => {
    const rows = [{ item_id: ITEM, field: "role_title", code: "REQUIRED", existing_id: null }];
    const { service } = setup({ data: rows });
    expect(await service.validate(BATCH)).toEqual([{ item_id: ITEM, field: "role_title", code: "REQUIRED" }]);
  });

  it("commits with the expected revision and optional onboarding, and repeats the same result", async () => {
    const { rpc, service } = setup({ data: COMMIT_RESULT });
    const onboarding = { display_name: "Dewi Nyata", locale: "id", timezone: "Asia/Jakarta" };
    const first = await service.commit({ batch_id: BATCH, expected_revision: 5, onboarding });
    const second = await service.commit({ batch_id: BATCH, expected_revision: 5, onboarding });
    expect(second).toEqual(first);
    expect(first.counts.experience.created).toBe(2);
    expect(rpc).toHaveBeenCalledWith("commit_import_batch", { p_batch_id: BATCH, p_expected_revision: 5, p_onboarding: onboarding });
    await service.commit({ batch_id: BATCH, expected_revision: 5 });
    expect(rpc).toHaveBeenLastCalledWith("commit_import_batch", { p_batch_id: BATCH, p_expected_revision: 5, p_onboarding: null });
  });

  it("treats a result of an unexpected shape as unavailable", async () => {
    const { service } = setup({ data: { schema_version: "other" } });
    expect((await failure(service.commit({ batch_id: BATCH, expected_revision: 1 }))).code).toBe("UNAVAILABLE");
  });

  it("maps every database code to a stable service code, message key and correlation id", () => {
    const expectations: Array<[string, string, number]> = [
      ["AUTH_REQUIRED", "UNAUTHENTICATED", 401],
      ["IMPORT_NOT_FOUND", "NOT_FOUND", 404],
      ["STALE_REVISION", "STALE", 409],
      ["IMPORT_NOT_COMMITTABLE", "NOT_COMMITTABLE", 409],
      ["IMPORT_NOT_REVIEWABLE", "NOT_REVIEWABLE", 409],
      ["IMPORT_TARGET_INVALID", "TARGET_INVALID", 422],
      ["INVALID_IMPORT_ITEM_INPUT", "VALIDATION", 400],
      ["ONBOARDING_REQUIRED", "ONBOARDING_REQUIRED", 422],
      ["INVALID_DISPLAY_NAME", "ONBOARDING_INVALID", 422],
      ["INVALID_LOCALE", "ONBOARDING_INVALID", 422],
      ["INVALID_TIMEZONE", "ONBOARDING_INVALID", 422],
      ["IMPORT_ITEM_INVALID", "ITEM_INVALID", 422],
    ];
    for (const [message, code, status] of expectations) {
      const error = mapImportDatabaseError({ message });
      expect(error.code, message).toBe(code);
      expect(error.status, message).toBe(status);
      expect(error.messageKey.length).toBeGreaterThan(0);
      expect(error.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(mapImportDatabaseError({ code: "40001", message: `raw ${SENTINEL}` }).code).toBe("UNAVAILABLE");
  });

  it("attaches item errors to IMPORT_ITEM_INVALID and drops details with extra properties", async () => {
    const good = JSON.stringify([{ item_id: ITEM, field: "role_title", code: "REQUIRED" }]);
    const { service } = setup({ error: { code: "22023", message: "IMPORT_ITEM_INVALID", details: good } });
    const error = await failure(service.commit({ batch_id: BATCH, expected_revision: 1 }));
    expect(error.code).toBe("ITEM_INVALID");
    expect(error.itemErrors).toEqual([{ item_id: ITEM, field: "role_title", code: "REQUIRED" }]);

    const leaky = JSON.stringify([{ item_id: ITEM, field: "role_title", code: "REQUIRED", value: SENTINEL }]);
    const { service: other } = setup({ error: { code: "22023", message: "IMPORT_ITEM_INVALID", details: leaky } });
    const second = await failure(other.commit({ batch_id: BATCH, expected_revision: 1 }));
    expect(second.code).toBe("ITEM_INVALID");
    expect(second.itemErrors).toEqual([]);
    expect(JSON.stringify(second)).not.toContain(SENTINEL);
    expect(second.message).not.toContain(SENTINEL);
  });

  it("never echoes database text in service errors", async () => {
    const { service } = setup({ error: { code: "XX000", message: `boom ${SENTINEL} cv-WP-FILENAME.pdf`, details: SENTINEL } });
    const error = await failure(service.commit({ batch_id: BATCH, expected_revision: 1 }));
    expect(error.code).toBe("UNAVAILABLE");
    expect(JSON.stringify({ code: error.code, message: error.message, key: error.messageKey })).not.toMatch(/WP-PRIVATE|WP-FILENAME/);
  });
});

describe("T17 import review view service", () => {
  const SKILL = "4f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
  type Reply = FakeResult<FakeRow[] | FakeRow | null>;

  function setup(replies: { batch?: { data: FakeRow | null; error?: unknown }; items?: { data: FakeRow[]; error?: unknown }; profile?: { data: FakeRow | null; error?: unknown }; targets?: Record<string, { data: FakeRow[]; error?: unknown }>; rpc?: Reply }) {
    const table = (reply?: { data: FakeRow[] | FakeRow | null; error?: unknown }): FakeResult<FakeRow[] | FakeRow | null> => ({
      data: reply?.data ?? [],
      error: reply?.error ?? null,
    });
    const fake = createFakeSupabase({
      rpc: () => ({ data: replies.rpc?.data ?? [], error: replies.rpc?.error ?? null }),
      tables: {
        import_batches: () => ({ data: replies.batch?.data ?? null, error: replies.batch?.error ?? null }),
        import_items: () => table(replies.items),
        profiles: () => ({ data: replies.profile ? replies.profile.data : { onboarding_completed_at: "2026-09-01T00:00:00Z" }, error: replies.profile?.error ?? null }),
        experiences: () => table(replies.targets?.experiences),
        education: () => table(replies.targets?.education),
        certifications: () => table(replies.targets?.certifications),
        skills: () => table(replies.targets?.skills),
        achievements: () => table(replies.targets?.achievements),
      },
    });
    return {
      from: fake.from,
      rpc: fake.rpc,
      selects: fake.fromCalls,
      limitCalls: fake.limitCalls,
      service: createImportReviewViewService({ client: fake.client, actorId: OWNER }),
    };
  }

  const batchRow = (status: string, extra: Record<string, unknown> = {}) => ({
    id: BATCH, filename: "cv.pdf", status, stage: "done", error_code: null, revision: 4, commit_result: null, ...extra,
  });
  const itemRow = (extra: Record<string, unknown> = {}) => ({
    id: ITEM, entity_type: "skill", ordinal: 1, action: "create", target_id: null, confirm_requested: false,
    payload: { name: "SQL" }, source_excerpt: "SKILL|SQL", revision: 1, ...extra,
  });

  async function failure(promise: Promise<unknown>): Promise<ImportServiceError> {
    try { await promise; } catch (error) { if (error instanceof ImportServiceError) return error; throw error; }
    throw new Error("expected failure");
  }

  it("treats a non-UUID or missing batch as the same generic NOT_FOUND without touching other tables", async () => {
    const { service, from } = setup({ batch: { data: null } });
    expect((await failure(service.getReviewView("../etc"))).code).toBe("NOT_FOUND");
    expect(from).not.toHaveBeenCalled();
    expect((await failure(service.getReviewView(BATCH))).code).toBe("NOT_FOUND");
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("reports unreadable or malformed rows as UNAVAILABLE, never a crash", async () => {
    expect((await failure(setup({ batch: { data: null, error: { message: "boom" } } }).service.getReviewView(BATCH))).code).toBe("UNAVAILABLE");
    expect((await failure(setup({ batch: { data: batchRow("bogus") } }).service.getReviewView(BATCH))).code).toBe("UNAVAILABLE");
    const badItem = setup({ batch: { data: batchRow("review") }, items: { data: [itemRow({ action: "explode" })] } });
    expect((await failure(badItem.service.getReviewView(BATCH))).code).toBe("UNAVAILABLE");
    const noProfile = setup({ batch: { data: batchRow("review") }, profile: { data: null } });
    expect((await failure(noProfile.service.getReviewView(BATCH))).code).toBe("UNAVAILABLE");
  });

  it("loads targets and validation only for a batch in review, limited to 200 owned rows per type", async () => {
    const { service, rpc, limitCalls, selects } = setup({
      batch: { data: batchRow("review") },
      items: { data: [itemRow()] },
      targets: { skills: { data: [{ id: SKILL, name: "SQL", normalized_name: "sql" }] } },
      rpc: { data: [{ item_id: ITEM, field: "name", code: "DUPLICATE", existing_id: SKILL }], error: null },
    });
    const snapshot = await service.getReviewView(BATCH);
    expect(REVIEW_TARGET_LIMIT).toBe(200);
    expect(limitCalls.map((c) => c.limit)).toEqual([200, 200, 200, 200, 200]);
    expect(rpc).toHaveBeenCalledWith("validate_import_batch", { p_batch_id: BATCH });
    expect(snapshot.targets.skill).toEqual([{ id: SKILL, label: "SQL", match: null }]);
    expect(snapshot.errors).toEqual([{ item_id: ITEM, field: "name", code: "DUPLICATE", existing_id: SKILL }]);
    expect(snapshot.profile.onboarded).toBe(true);
    expect(selects.find((s) => s.table === "import_batches")!.columns).toBe("id, filename, status, stage, error_code, revision, commit_result, updated_at, extraction_mode");
    expect(selects.find((s) => s.table === "experiences")!.columns).toBe("id, organization, role_title, start_date, start_precision");
    expect(selects.find((s) => s.table === "skills")!.columns).toBe("id, name, normalized_name");
  });

  it("reports the latest of the batch and item update times as the last activity, and keeps item timestamps out of the snapshot", async () => {
    const { service } = setup({
      batch: { data: batchRow("review", { updated_at: "2026-09-01T10:00:00Z" }) },
      items: { data: [itemRow({ updated_at: "2026-09-20T08:30:00Z" }), itemRow({ id: "5f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f", updated_at: "2026-09-10T08:30:00Z" })] },
      targets: { skills: { data: [] } },
      rpc: { data: [], error: null },
    });
    const snapshot = await service.getReviewView(BATCH);
    expect(snapshot.batch.last_activity_at).toBe("2026-09-20T08:30:00Z");
    expect(snapshot.items.every((item) => !("updated_at" in item))).toBe(true);
  });

  it("falls back to the batch time, and to null when no time is readable", async () => {
    const batchOnly = await setup({ batch: { data: batchRow("committed", { updated_at: "2026-09-01T10:00:00Z" }) }, items: { data: [] } }).service.getReviewView(BATCH);
    expect(batchOnly.batch.last_activity_at).toBe("2026-09-01T10:00:00Z");
    const none = await setup({ batch: { data: batchRow("committed", { updated_at: "not a date" }) }, items: { data: [] } }).service.getReviewView(BATCH);
    expect(none.batch.last_activity_at).toBeNull();
  });

  it("skips targets and validation for committed batches and reads the stored result", async () => {
    const stored = {
      schema_version: "import-commit.v1",
      counts: Object.fromEntries(["profile", "experience", "education", "certification", "skill", "achievement"].map((t) => [t, { created: 1, mapped: 0, skipped: 0 }])),
      confirmed_achievements: 0, profile_fields_applied: 0, onboarding_completed: true,
    };
    const { service, rpc, limitCalls } = setup({ batch: { data: batchRow("committed", { commit_result: stored }) }, items: { data: [] } });
    const snapshot = await service.getReviewView(BATCH);
    expect(rpc).not.toHaveBeenCalled();
    expect(limitCalls).toEqual([]);
    expect(snapshot.batch.commit_result).toEqual(stored);
    const legacy = await setup({ batch: { data: batchRow("committed") } }).service.getReviewView(BATCH);
    expect(legacy.batch.commit_result).toBeNull();
    const garbled = await setup({ batch: { data: batchRow("committed", { commit_result: { counts: "x" } }) } }).service.getReviewView(BATCH);
    expect(garbled.batch.commit_result).toBeNull();
  });

  it("labels owned records without ids or unrelated columns and builds duplicate keys", async () => {
    const { service } = setup({
      batch: { data: batchRow("review") },
      items: { data: [] },
      targets: {
        experiences: { data: [{ id: SKILL, organization: "PT Lama", role_title: "Staf", start_date: "2020-01-01", start_precision: "year", secret: SENTINEL }] },
        certifications: { data: [{ id: SKILL, name: "AWS", issuer: null }] },
      },
    });
    const snapshot = await service.getReviewView(BATCH);
    expect(snapshot.targets.experience).toEqual([{ id: SKILL, label: "Staf · PT Lama", match: "pt lama\u0000staf" }]);
    expect(snapshot.targets.certification).toEqual([{ id: SKILL, label: "AWS", match: "aws\u0000" }]);
    expect(JSON.stringify(snapshot)).not.toContain(SENTINEL);
  });

  it("never puts candidate text in a thrown error", async () => {
    const { service } = setup({ batch: { data: batchRow("review") }, items: { data: [itemRow({ payload: { name: SENTINEL }, source_excerpt: SENTINEL, action: "explode" })] } });
    const error = await failure(service.getReviewView(BATCH));
    expect(JSON.stringify({ message: error.message, code: error.code, key: error.messageKey })).not.toContain(SENTINEL);
  });
});

describe("T15 import service boundary", () => {
  function makeService() {
    const client = createFakeSupabase({ rpc: () => ({ data: null, error: { message: "UNEXPECTED" } }) });
    const admin = createFakeSupabase({ rpc: () => ({ data: null, error: { message: "UNEXPECTED" } }) });
    const storage = { uploadObject: vi.fn(), getObjectMetadata: vi.fn(), createSignedDownloadUrl: vi.fn(), removeObject: vi.fn() };
    return {
      client, admin, storage,
      service: createImportService({ client: client.client, admin: admin.client, storage, actorId: "1f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f" }),
    };
  }

  const stream = (bytes: Uint8Array) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes); c.close(); } });

  async function code(promise: Promise<unknown>) {
    try { await promise; } catch (error) { return error instanceof ImportServiceError ? error.code : "UNEXPECTED"; }
    return null;
  }

  it("rejects bad requests before any RPC or storage call", async () => {
    const { client, admin, storage, service: s } = makeService();
    const pdf = cvPdf();
    const base = { idempotencyKey: "8f14e45f-ea5e-4a0b-9c2b-000000000001", filename: "cv.pdf", contentType: PDF_MIME, contentLength: String(pdf.length) };
    expect(await code(s.upload({ ...base, idempotencyKey: "not-a-uuid", body: stream(pdf) }))).toBe("VALIDATION");
    expect(await code(s.upload({ ...base, filename: "%E0%A4%A", body: stream(pdf) }))).toBe("VALIDATION");
    expect(await code(s.upload({ ...base, filename: encodeURIComponent("\u0007"), body: stream(pdf) }))).toBe("VALIDATION");
    expect(await code(s.upload({ ...base, contentType: "text/plain", body: stream(pdf) }))).toBe("UNSUPPORTED_FORMAT");
    expect(await code(s.upload({ ...base, contentLength: "0", body: stream(pdf) }))).toBe("FILE_EMPTY");
    expect(await code(s.upload({ ...base, contentLength: String(11 * 1024 * 1024), body: stream(pdf) }))).toBe("FILE_TOO_LARGE");
    expect(await code(s.upload({ ...base, contentLength: "abc", body: stream(pdf) }))).toBe("UPLOAD_INCOMPLETE");
    expect(await code(s.upload({ ...base, contentType: DOCX_MIME, body: stream(pdf) }))).toBe("FILE_TYPE_MISMATCH");
    const docx = cvDocx();
    expect(await code(s.upload({ ...base, contentType: DOCX_MIME, contentLength: String(docx.length + 3), body: stream(docx) }))).toBe("UPLOAD_INCOMPLETE");
    expect(client.rpc).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(storage.uploadObject).not.toHaveBeenCalled();
  });

  it("T26: rejects an unknown extraction mode before any RPC and forwards a known one", async () => {
    const pdf = cvPdf();
    const base = { idempotencyKey: "8f14e45f-ea5e-4a0b-9c2b-000000000001", filename: "cv.pdf", contentType: PDF_MIME, contentLength: String(pdf.length) };
    for (const bad of ["ocr", "AI", "", " rules"]) {
      const { client, storage, service: s } = makeService();
      expect(await code(s.upload({ ...base, extractionMode: bad, body: stream(pdf) }))).toBe("VALIDATION");
      expect(client.rpc).not.toHaveBeenCalled();
      expect(storage.uploadObject).not.toHaveBeenCalled();
    }
    for (const [header, mode] of [["rules", "rules"], ["ai", "ai"], [null, "ai"], [undefined, "ai"]] as const) {
      const { client, service: s } = makeService();
      await code(s.upload({ ...base, extractionMode: header, body: stream(pdf) }));
      expect(client.rpc).toHaveBeenCalledWith("begin_import_batch", expect.objectContaining({ p_extraction_mode: mode }));
    }
  });

  it("rejects malformed batch ids as not found without querying", async () => {
    const { client, service: s } = makeService();
    expect(await code(s.getView("../etc"))).toBe("NOT_FOUND");
    expect(await code(s.cancel("x"))).toBe("NOT_FOUND");
    expect(await code(s.retry(""))).toBe("NOT_FOUND");
    expect(client.from).not.toHaveBeenCalled();
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("maps database codes without distinguishing a foreign batch from a missing one", () => {
    expect(mapImportDatabaseError({ message: "IMPORT_NOT_FOUND" }).code).toBe("NOT_FOUND");
    expect(mapImportDatabaseError({ message: "CONSENT_REQUIRED" }).code).toBe("CONSENT_REQUIRED");
    expect(mapImportDatabaseError({ message: "IDEMPOTENCY_KEY_REUSED" }).code).toBe("CONFLICT");
    expect(mapImportDatabaseError({ message: "IMPORT_RETRY_EXHAUSTED" }).code).toBe("RETRY_EXHAUSTED");
    expect(mapImportDatabaseError({ message: "IMPORT_EXPIRED" }).code).toBe("EXPIRED");
    expect(mapImportDatabaseError({ message: "IMPORT_NOT_RETRIABLE" }).code).toBe("NOT_RETRIABLE");
    expect(mapImportDatabaseError({ message: "IMPORT_NOT_CANCELLABLE" }).code).toBe("NOT_CANCELLABLE");
    expect(mapImportDatabaseError({ code: "42501" }).code).toBe("UNAUTHENTICATED");
    expect(mapImportDatabaseError({ message: "something else with cv-secret.pdf" }).code).toBe("UNAVAILABLE");
    const error = new ImportServiceError("NOT_FOUND");
    expect(error.status).toBe(404);
    expect(error.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(error.message).not.toContain("cv");
  });
});

describe("T15 & T26 import worker", () => {
  const WORKER_USER = "1f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
  const WORKER_BATCH = "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";

  function jobFor(bytes: Uint8Array, mime = "application/pdf", attempt = 1, mode: ImportJob["extraction_mode"] = "ai"): ImportJob {
    return {
      id: "0f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f", user_id: WORKER_USER, batch_id: WORKER_BATCH, object_key: `${WORKER_USER}/import/${WORKER_BATCH}`,
      expected_bytes: bytes.byteLength, mime_type: mime, sha256: createHash("sha256").update(bytes).digest("hex"),
      attempt_count: attempt, attempt_token: "2f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f", extraction_mode: mode,
    };
  }

  function database(job: ImportJob | null, overrides: Partial<ImportWorkerDatabase> = {}) {
    return {
      expireImportUploads: vi.fn(async () => 0),
      expireAbandonedImportReviews: vi.fn(async () => 0),
      purgeExpiredImportBatches: vi.fn(async () => 0),
      reconcileOrphanImportObjects: vi.fn(async () => 0),
      claimImportJobs: vi.fn(async () => (job ? [job] : [])),
      advanceImportJob: vi.fn(async () => true),
      completeImportParse: vi.fn(async () => "succeeded"),
      failImportJob: vi.fn(async () => true),
      claimImportCleanupJobs: vi.fn(async () => []),
      completeImportCleanupJob: vi.fn(async () => true),
      retryImportCleanupJob: vi.fn(async () => true),
      failImportCleanupJob: vi.fn(async () => true),
      ...overrides,
    } satisfies ImportWorkerDatabase;
  }

  function options(bytes: Uint8Array, db: ImportWorkerDatabase, overrides: Partial<ImportWorkerOptions> = {}): ImportWorkerOptions {
    return {
      database: db,
      storage: { downloadObject: vi.fn(async () => bytes), getObjectMetadata: vi.fn(async () => null), removeObject: vi.fn(async () => undefined) },
      scanner: { scan: vi.fn(async () => ({ status: "clean" as const })) },
      parse: vi.fn(async (): Promise<ParseResult> => ({ status: "ok", text: CV_LINES.join("\n"), pageCount: 2 })),
      renderer: new ExplicitTestFakeDocxRenderer(),
      ...overrides,
    };
  }

  it("cancels abandoned reviews before the purge so one pass removes their file and text", async () => {
    const bytes = cvPdf();
    const db = database(null, { expireAbandonedImportReviews: vi.fn(async () => 2), purgeExpiredImportBatches: vi.fn(async () => 2) });
    const summary = await runImportWorkerOnce(options(bytes, db, { housekeepingLimit: 9 }));
    expect(db.expireAbandonedImportReviews).toHaveBeenCalledWith(9);
    expect(vi.mocked(db.expireAbandonedImportReviews).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(db.purgeExpiredImportBatches).mock.invocationCallOrder[0]!);
    expect(summary).toMatchObject({ importReviewsExpired: 2, importPurged: 2 });
  });

  it("scans before parsing, then stores text and page count", async () => {
    const bytes = cvPdf();
    const db = database(jobFor(bytes));
    const opts = options(bytes, db);
    const summary = await runImportWorkerOnce(opts);
    expect(summary).toMatchObject({ importJobsClaimed: 1, importParsed: 1, importFailed: {} });
    expect(vi.mocked(opts.scanner.scan).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(opts.parse).mock.invocationCallOrder[0]!);
    expect(db.completeImportParse).toHaveBeenCalledWith(expect.any(String), expect.any(String), CV_LINES.join("\n"), 2);
    expect(JSON.stringify(summary)).not.toContain("Sentinel");
  });

  it("uses the renderer page count for DOCX and rejects more than 20 pages", async () => {
    const small = cvDocx(CV_LINES, { pages: 3, appPages: 1 });
    const db = database(jobFor(small, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
    await runImportWorkerOnce(options(small, db, { parse: vi.fn(async (): Promise<ParseResult> => ({ status: "ok", text: "x", pageCount: null })) }));
    expect(db.completeImportParse).toHaveBeenCalledWith(expect.any(String), expect.any(String), "x", 3);

    const large = cvDocx(CV_LINES, { pages: 21, appPages: 1 });
    const db2 = database(jobFor(large, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
    const summary = await runImportWorkerOnce(options(large, db2, { parse: vi.fn(async (): Promise<ParseResult> => ({ status: "ok", text: "x", pageCount: null })) }));
    expect(summary.importFailed).toEqual({ TOO_MANY_PAGES: 1 });
    expect(db2.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "TOO_MANY_PAGES", final: true }));
  });

  it("treats an unavailable renderer as transient", async () => {
    const docx = cvDocx();
    const db = database(jobFor(docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
    const summary = await runImportWorkerOnce(options(docx, db, {
      renderer: new UnavailableDocxRenderer(),
      parse: vi.fn(async (): Promise<ParseResult> => ({ status: "ok", text: "x", pageCount: null })),
    }));
    expect(summary.importRetried).toBe(1);
    expect(db.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "PAGE_COUNT_UNAVAILABLE", final: false }));
  });

  it("never parses infected or unscanned bytes", async () => {
    const bytes = cvPdf();
    for (const [scan, code, final] of [
      [{ status: "infected", errorCode: "MALWARE_DETECTED" }, "MALWARE_DETECTED", true],
      [{ status: "unavailable", errorCode: "SCANNER_UNAVAILABLE" }, "SCANNER_UNAVAILABLE", false],
    ] as const) {
      const db = database(jobFor(bytes));
      const opts = options(bytes, db, { scanner: { scan: vi.fn(async () => scan) } });
      await runImportWorkerOnce(opts);
      expect(opts.parse).not.toHaveBeenCalled();
      expect(db.advanceImportJob).not.toHaveBeenCalled();
      expect(db.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: code, final }));
    }
  });

  it("rejects changed bytes and invalid claims, and stops when the lease moved on", async () => {
    const bytes = cvPdf();
    const tampered = Buffer.from(bytes); tampered.writeUInt8(tampered.readUInt8(20) ^ 1, 20);
    const db = database(jobFor(bytes));
    await runImportWorkerOnce(options(tampered, db));
    expect(db.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "CORRUPT_FILE", final: true }));

    const invalid = database({ ...jobFor(bytes), object_key: `${WORKER_USER}/evidence/${WORKER_BATCH}` });
    await runImportWorkerOnce(options(bytes, invalid));
    expect(invalid.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "INVALID_IMPORT_JOB", final: true }));

    const stale = database(jobFor(bytes), { advanceImportJob: vi.fn(async () => false) });
    const opts = options(bytes, stale);
    expect((await runImportWorkerOnce(opts)).importStale).toBe(1);
    expect(opts.parse).not.toHaveBeenCalled();
  });

  it("maps parser failures to final codes and storage outages to retries", async () => {
    const bytes = cvPdf();
    const db = database(jobFor(bytes));
    await runImportWorkerOnce(options(bytes, db, { parse: vi.fn(async (): Promise<ParseResult> => ({ status: "error", code: "ENCRYPTED_FILE" })) }));
    expect(db.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "ENCRYPTED_FILE", final: true }));

    const outage = database(jobFor(bytes));
    const summary = await runImportWorkerOnce(options(bytes, outage, {
      storage: { downloadObject: vi.fn(async () => { throw new Error("down"); }), getObjectMetadata: vi.fn(async () => null), removeObject: vi.fn() },
    }));
    expect(summary.importRetried).toBe(1);
    expect(outage.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "STORAGE_UNAVAILABLE", final: false }));
  });

  it("T26: an ai job parses without extraction and completes with four arguments", async () => {
    const bytes = cvPdf();
    const db = database(jobFor(bytes));
    const opts = options(bytes, db);
    const summary = await runImportWorkerOnce(opts);
    expect(opts.parse).toHaveBeenCalledWith("pdf", bytes);
    expect(vi.mocked(db.completeImportParse).mock.calls[0]).toHaveLength(4);
    expect(summary.importRulesStaged).toBe(0);
  });

  it("deletes import objects and verifies absence before completing cleanup", async () => {
    const bytes = cvPdf();
    const cleanup = { id: "4f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f", user_id: WORKER_USER, object_key: `${WORKER_USER}/import/${WORKER_BATCH}`, attempt_count: 1, attempt_token: "5f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f" };
    const db = database(null, { claimImportCleanupJobs: vi.fn(async () => [cleanup]) });
    let present = true;
    const storage = {
      downloadObject: vi.fn(async () => bytes),
      getObjectMetadata: vi.fn(async () => (present ? { size: 1 } : null)),
      removeObject: vi.fn(async () => { present = false; }),
    };
    expect((await runImportWorkerOnce(options(bytes, db, { storage }))).importCleanupCompleted).toBe(1);
    expect(storage.removeObject).toHaveBeenCalledWith(cleanup.object_key);

    const stuck = database(null, { claimImportCleanupJobs: vi.fn(async () => [cleanup]) });
    const sticky = { ...storage, getObjectMetadata: vi.fn(async () => ({ size: 1 })), removeObject: vi.fn(async () => undefined) };
    expect((await runImportWorkerOnce(options(bytes, stuck, { storage: sticky }))).importCleanupRetried).toBe(1);
    expect(stuck.completeImportCleanupJob).not.toHaveBeenCalled();
  });

  describe("rules extraction", () => {
    const text = RULES_CV_EN;
    const rulesParse = (extraction: unknown, extractionFailed = false) =>
      vi.fn(async (): Promise<ParseResult> => ({ status: "ok", text, pageCount: 1, extraction, extractionFailed }));

    it("asks the thread to extract, validates, and stages the items with the text without an AI step", async () => {
      const bytes = cvPdf();
      const db = database(jobFor(bytes, "application/pdf", 1, "rules"));
      const opts = options(bytes, db, { parse: rulesParse(extractImportByRules(text)) });
      const summary = await runImportWorkerOnce(opts);
      expect(opts.parse).toHaveBeenCalledWith("pdf", bytes, { extract: true });
      expect(summary).toMatchObject({ importParsed: 1, importRulesStaged: 1, importFailed: {} });
      const call = vi.mocked(db.completeImportParse).mock.calls[0]!;
      expect(call.slice(0, 4)).toEqual([expect.any(String), expect.any(String), text, 1]);
      const items = call[4] as Array<{ entity_type: string; source_excerpt: string }>;
      const expected = validateImportResult(extractImportByRules(text), text);
      expect(expected.ok && items).toEqual(expected.ok ? expected.items : null);
      expect(new Set(items.map((item) => item.entity_type))).toEqual(new Set(["profile", "experience", "education", "skill"]));
      expect(JSON.stringify(summary)).not.toContain("Rina");
    });

    it("fails the batch for good with IMPORT_RULES_FAILED when the extractor threw", async () => {
      const bytes = cvPdf();
      const db = database(jobFor(bytes, "application/pdf", 1, "rules"));
      const summary = await runImportWorkerOnce(options(bytes, db, { parse: rulesParse(null, true) }));
      expect(db.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "IMPORT_RULES_FAILED", final: true }));
      expect(db.completeImportParse).not.toHaveBeenCalled();
      expect(summary.importFailed).toEqual({ IMPORT_RULES_FAILED: 1 });
      expect(summary.importRulesStaged).toBe(0);
    });

    it("fails the same way when the extractor output does not validate or is missing", async () => {
      const bytes = cvPdf();
      for (const extraction of [{ schema_version: "import.v1", profile: "x" }, undefined]) {
        const db = database(jobFor(bytes, "application/pdf", 1, "rules"));
        await runImportWorkerOnce(options(bytes, db, { parse: rulesParse(extraction) }));
        expect(db.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "IMPORT_RULES_FAILED", final: true }));
        expect(db.completeImportParse).not.toHaveBeenCalled();
      }
    });

    it("still checks pages and text length before staging", async () => {
      const docx = cvDocx(CV_LINES, { pages: 21, appPages: 1 });
      const db = database(jobFor(docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 1, "rules"));
      const summary = await runImportWorkerOnce(options(docx, db, { parse: rulesParse(extractImportByRules(text)) }));
      expect(summary.importFailed).toEqual({ TOO_MANY_PAGES: 1 });
      expect(db.completeImportParse).not.toHaveBeenCalled();
    });

    it("counts a database refusal of rules items as a failure", async () => {
      const bytes = cvPdf();
      const db = database(jobFor(bytes, "application/pdf", 1, "rules"), {
        completeImportParse: vi.fn(async () => "failed:IMPORT_RULES_FAILED"),
      });
      const summary = await runImportWorkerOnce(options(bytes, db, { parse: rulesParse(extractImportByRules(text)) }));
      expect(summary).toMatchObject({ importParsed: 0, importRulesStaged: 0, importFailed: { IMPORT_RULES_FAILED: 1 } });
    });

    it("rejects a claim with an unknown mode as an invalid job", async () => {
      const bytes = cvPdf();
      const db = database({ ...jobFor(bytes), extraction_mode: "ocr" as never });
      const opts = options(bytes, db);
      await runImportWorkerOnce(opts);
      expect(db.failImportJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "INVALID_IMPORT_JOB", final: true }));
      expect(opts.parse).not.toHaveBeenCalled();
    });
  });
});
