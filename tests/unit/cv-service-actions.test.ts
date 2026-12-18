import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeRow } from "./helpers/fake-supabase";

const revalidatePath = vi.fn();
const actionRpc = vi.fn();
const actionGetUser = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));
vi.mock("@/server/supabase/server", () => ({
  createSupabaseServerClient: async () =>
    createFakeSupabase({
      rpc: (name, args) => actionRpc(name, args),
      auth: { getUser: () => actionGetUser() },
    }).client,
}));

import {
  ensureCvAction,
  removeCvItemAction,
  reorderCvSectionAction,
  resolveCvFreshnessAction,
  saveCvEditsAction,
  selectCvSourceAction,
  updateCvLayoutAction,
} from "@/features/cv/actions";
import { CvServiceError, mapCvDatabaseError } from "@/features/cv/cv-errors";
import { createCvService } from "@/features/cv/cv-service";

const USER = "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const SOURCE = "a5000000-0000-4000-8000-000000000001";
const ITEM_A = "a7000000-0000-4000-8000-000000000001";
const ITEM_B = "a7000000-0000-4000-8000-000000000002";
const IDLE = { status: "idle" } as const;

describe("T18–T20 CV server actions", () => {
  function form(fields: Record<string, string | string[]>) {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      for (const entry of Array.isArray(value) ? value : [value]) data.append(key, entry);
    }
    return data;
  }

  beforeEach(() => {
    revalidatePath.mockReset();
    actionRpc.mockReset();
    actionGetUser.mockReset();
    actionGetUser.mockResolvedValue({ data: { user: { id: USER } }, error: null });
  });

  it("selects a source, then revalidates /cv only after success", async () => {
    actionRpc.mockResolvedValue({ data: [{ cv_revision: 2, item_ids: [ITEM_A], parent_item_ids: [] }], error: null });
    const state = await selectCvSourceAction(IDLE, form({ expected_revision: "1", source_type: "skill", source_id: SOURCE }));
    expect(state.status).toBe("success");
    expect(actionRpc).toHaveBeenCalledWith("select_cv_source", { p_expected_revision: 1, p_source_type: "skill", p_source_id: SOURCE });
    expect(revalidatePath).toHaveBeenCalledWith("/cv");
  });

  it("opens the CV on ensure", async () => {
    actionRpc.mockResolvedValue({ data: [{ cv_id: SOURCE, revision: 1, created: true }], error: null });
    const state = await ensureCvAction(IDLE);
    expect(state).toMatchObject({ status: "success", data: { cvId: SOURCE, created: true } });
    expect(revalidatePath).toHaveBeenCalledWith("/cv");
  });

  it("rejects malformed input without a database call or revalidation", async () => {
    const results = await Promise.all([
      selectCvSourceAction(IDLE, form({ expected_revision: "1", source_type: "hobby", source_id: SOURCE })),
      selectCvSourceAction(IDLE, form({ expected_revision: "abc", source_type: "skill", source_id: SOURCE })),
      removeCvItemAction(IDLE, form({ expected_revision: "1", item_id: ITEM_A })),
      removeCvItemAction(IDLE, form({ expected_revision: "1", item_id: ITEM_A, remove_children: "maybe" })),
      reorderCvSectionAction(IDLE, form({ expected_revision: "1", section_key: "skills", item_id: [ITEM_A, ITEM_A] })),
      reorderCvSectionAction(IDLE, form({ expected_revision: "1", section_key: "hobbies", item_id: [ITEM_A] })),
      updateCvLayoutAction(IDLE, form({ expected_revision: "1" })),
      updateCvLayoutAction(IDLE, form({ expected_revision: "1", section: ["skills", "education"] })),
    ]);
    for (const state of results) expect(state).toMatchObject({ status: "error", error: { code: "VALIDATION" } });
    expect(actionRpc).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("passes an explicit child decision and item order through", async () => {
    actionRpc.mockResolvedValue({ data: [{ cv_revision: 3, removed_item_ids: [ITEM_A] }], error: null });
    await removeCvItemAction(IDLE, form({ expected_revision: "2", item_id: ITEM_A, remove_children: "true" }));
    expect(actionRpc).toHaveBeenLastCalledWith("remove_cv_item", { p_expected_revision: 2, p_item_id: ITEM_A, p_remove_children: true });
    actionRpc.mockResolvedValue({ data: 4, error: null });
    await reorderCvSectionAction(IDLE, form({ expected_revision: "3", section_key: "skills", item_id: [ITEM_B, ITEM_A] }));
    expect(actionRpc).toHaveBeenLastCalledWith("reorder_cv_section", { p_expected_revision: 3, p_section_key: "skills", p_item_ids: [ITEM_B, ITEM_A] });
    await updateCvLayoutAction(IDLE, form({ expected_revision: "4", locale: "en" }));
    expect(actionRpc).toHaveBeenLastCalledWith("update_cv_layout", { p_expected_revision: 4, p_locale: "en", p_section_order: null });
  });

  it("does not revalidate on failure and returns safe codes", async () => {
    actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "STALE_REVISION" } });
    const stale = await selectCvSourceAction(IDLE, form({ expected_revision: "1", source_type: "skill", source_id: SOURCE }));
    expect(stale).toMatchObject({ status: "error", error: { code: "CONFLICT", messageKey: "error.conflict" } });
    actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "CV_SOURCE_INELIGIBLE" } });
    const draft = await selectCvSourceAction(IDLE, form({ expected_revision: "1", source_type: "achievement", source_id: SOURCE }));
    expect(draft).toMatchObject({ status: "error", error: { code: "VALIDATION", messageKey: "cv.error.sourceIneligible" } });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("reports the child item ids of a parent removal that needs a decision", async () => {
    actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "CV_CHILD_ITEMS_EXIST", details: JSON.stringify([ITEM_B]) } });
    const state = await removeCvItemAction(IDLE, form({ expected_revision: "2", item_id: ITEM_A, remove_children: "false" }));
    expect(state).toMatchObject({ status: "error", error: { code: "CONFLICT", latestRecord: { childItemIds: [ITEM_B] } } });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects an anonymous caller", async () => {
    actionGetUser.mockResolvedValue({ data: { user: null }, error: null });
    const state = await selectCvSourceAction(IDLE, form({ expected_revision: "1", source_type: "skill", source_id: SOURCE }));
    expect(state).toMatchObject({ status: "error", error: { code: "UNAUTHENTICATED" } });
    expect(actionRpc).not.toHaveBeenCalled();
  });

  it("maps an unexpected failure to unavailable", async () => {
    actionRpc.mockRejectedValue(new Error("network down"));
    const state = await ensureCvAction(IDLE);
    expect(state).toMatchObject({ status: "error", error: { code: "UNAVAILABLE" } });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  describe("T19 saveEdits action and correlation ids", () => {
    it("saves the changed fields and revalidates /cv after success only", async () => {
      actionRpc.mockResolvedValue({ data: 6, error: null });
      const state = await saveCvEditsAction(IDLE, form({ expected_revision: "5", edits: JSON.stringify({ title: "CV Ani", item_overrides: [{ item_id: ITEM_A, override_text: null }] }) }));
      expect(state).toMatchObject({ status: "success", data: { cvRevision: 6 } });
      expect(actionRpc).toHaveBeenCalledWith("save_cv_edits", {
        p_expected_revision: 5, p_edits: { title: "CV Ani", item_overrides: [{ item_id: ITEM_A, override_text: null }] },
      });
      expect(revalidatePath).toHaveBeenCalledWith("/cv");
    });

    it("ignores a client-supplied revision inside edits and rejects malformed payloads without a call", async () => {
      actionRpc.mockResolvedValue({ data: 3, error: null });
      await saveCvEditsAction(IDLE, form({ expected_revision: "2", edits: JSON.stringify({ title: "x", expected_revision: 99 }) }));
      expect(actionRpc).toHaveBeenLastCalledWith("save_cv_edits", { p_expected_revision: 2, p_edits: { title: "x" } });
      actionRpc.mockClear();
      revalidatePath.mockClear();
      const results = await Promise.all([
        saveCvEditsAction(IDLE, form({ expected_revision: "2", edits: "not json" })),
        saveCvEditsAction(IDLE, form({ expected_revision: "2", edits: "[]" })),
        saveCvEditsAction(IDLE, form({ expected_revision: "2", edits: "{}" })),
        saveCvEditsAction(IDLE, form({ expected_revision: "abc", edits: JSON.stringify({ title: "x" }) })),
        saveCvEditsAction(IDLE, form({ expected_revision: "2" })),
        saveCvEditsAction(IDLE, form({ expected_revision: "2", edits: JSON.stringify({ user_id: USER, title: "x" }) })),
      ]);
      for (const state of results) expect(state).toMatchObject({ status: "error", error: { code: "VALIDATION" } });
      expect(actionRpc).not.toHaveBeenCalled();
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it("reports a stale save as a conflict and an unsupported override as validation", async () => {
      actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "STALE_REVISION" } });
      const stale = await saveCvEditsAction(IDLE, form({ expected_revision: "1", edits: JSON.stringify({ title: "x" }) }));
      expect(stale).toMatchObject({ status: "error", error: { code: "CONFLICT" } });
      actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "CV_OVERRIDE_UNSUPPORTED" } });
      const unsupported = await saveCvEditsAction(IDLE, form({ expected_revision: "1", edits: JSON.stringify({ item_overrides: [{ item_id: ITEM_A, override_text: "x" }] }) }));
      expect(unsupported).toMatchObject({ status: "error", error: { code: "VALIDATION", messageKey: "cv.error.overrideUnsupported" } });
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it("uses the same correlation id for the service and the returned error (P3 F2)", async () => {
      const service = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const spy = vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(service).mockReturnValue("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
      actionRpc.mockRejectedValue(new Error("network down"));
      const unexpected = await ensureCvAction(IDLE);
      expect(unexpected).toMatchObject({ status: "error", error: { code: "UNAVAILABLE", correlationId: service } });
      spy.mockReturnValueOnce(service).mockReturnValue("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
      actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "STALE_REVISION" } });
      const stale = await selectCvSourceAction(IDLE, form({ expected_revision: "1", source_type: "skill", source_id: SOURCE }));
      expect(stale).toMatchObject({ status: "error", error: { correlationId: service } });
      spy.mockRestore();
    });
  });

  describe("T20 freshness action", () => {
    const ITEM = "a7000000-0000-4000-8000-0000000000f1";
    const RESOLUTIONS = [{ target: "item", item_id: ITEM, source_revision: 4, action: "refresh" }, { target: "profile", source_revision: 2, action: "keep" }];

    it("resolves the batch, reports parent items and revalidates /cv and the dashboard after success only", async () => {
      actionRpc.mockResolvedValue({ data: [{ cv_revision: 7, added_parent_item_ids: [ITEM] }], error: null });
      const state = await resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: JSON.stringify(RESOLUTIONS) }));
      expect(state).toMatchObject({ status: "success", data: { cvRevision: 7, addedParentItemIds: [ITEM] } });
      expect(actionRpc).toHaveBeenCalledWith("resolve_cv_freshness", { p_expected_revision: 6, p_resolutions: RESOLUTIONS });
      expect(revalidatePath).toHaveBeenCalledWith("/cv");
      expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
    });

    it("rejects malformed payloads without a database call or revalidation", async () => {
      const results = await Promise.all([
        resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: "not json" })),
        resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: "{}" })),
        resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: "[]" })),
        resolveCvFreshnessAction(IDLE, form({ expected_revision: "abc", resolutions: JSON.stringify(RESOLUTIONS) })),
        resolveCvFreshnessAction(IDLE, form({ expected_revision: "6" })),
        resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: JSON.stringify([{ ...RESOLUTIONS[0], user_id: USER }]) })),
        resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: JSON.stringify([{ ...RESOLUTIONS[0], action: "merge" }]) })),
      ]);
      for (const state of results) expect(state).toMatchObject({ status: "error", error: { code: "VALIDATION" } });
      expect(actionRpc).not.toHaveBeenCalled();
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it("maps a changed source to a conflict the editor can reload from, and an invalid resolution to validation", async () => {
      actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "CV_SOURCE_CHANGED" } });
      const changed = await resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: JSON.stringify(RESOLUTIONS) }));
      expect(changed).toMatchObject({ status: "error", error: { code: "CONFLICT", messageKey: "cv.error.sourceChanged" } });
      actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "CV_RESOLUTION_INVALID" } });
      const invalid = await resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: JSON.stringify(RESOLUTIONS) }));
      expect(invalid).toMatchObject({ status: "error", error: { code: "VALIDATION", messageKey: "cv.error.resolutionInvalid" } });
      actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "STALE_REVISION" } });
      const stale = await resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: JSON.stringify(RESOLUTIONS) }));
      expect(stale).toMatchObject({ status: "error", error: { code: "CONFLICT", messageKey: "error.conflict" } });
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it("uses the service correlation id for the returned error", async () => {
      const service = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const spy = vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(service).mockReturnValue("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
      actionRpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "CV_SOURCE_CHANGED" } });
      const state = await resolveCvFreshnessAction(IDLE, form({ expected_revision: "6", resolutions: JSON.stringify(RESOLUTIONS) }));
      expect(state).toMatchObject({ status: "error", error: { correlationId: service } });
      spy.mockRestore();
    });
  });
});

describe("T18–T20 CV service", () => {
  const SVC_USER = "11111111-1111-4111-8111-111111111111";
  const CV = "22222222-2222-4222-8222-222222222222";
  const CORRELATION = "33333333-3333-4333-8333-333333333333";
  const SENTINEL = "WP-PRIVATE-CV-SENTINEL-4d1f";
  const ID_A = "a5000000-0000-4000-8000-000000000001";
  const ID_B = "a5000000-0000-4000-8000-000000000002";
  const PROJECT = "a6000000-0000-4000-8000-000000000001";

  function serviceClient(options: {
    user?: { id: string } | null;
    tables?: Record<string, FakeRow[]>;
    rpc?: (name: string, args: unknown) => Promise<{ data: unknown; error: unknown }>;
  } = {}) {
    return createFakeSupabase({
      user: options.user === undefined ? { id: SVC_USER } : options.user,
      tables: options.tables,
      rpc: options.rpc ? (name, args) => options.rpc!(name, args) : undefined,
    });
  }

  function service(client: ReturnType<typeof createFakeSupabase>["client"]) {
    return createCvService({ supabase: client, correlationId: CORRELATION });
  }

  const skillSnapshot = (id: string, name: string) => ({ schema_version: "cv-source.v1", source_type: "skill", source_id: id, name });
  const itemRow = (overrides: FakeRow): FakeRow => ({
    id: ID_A, user_id: SVC_USER, cv_id: CV, section_key: "skills", position: 1,
    experience_id: null, project_id: null, achievement_id: null, education_id: null, skill_id: ID_B, certification_id: null,
    source_snapshot: skillSnapshot(ID_B, "SQL"), source_revision: 1, override_text: null, acknowledged_revision: null,
    source_deleted: false, created_at: "2026-10-02T00:00:00Z", updated_at: "2026-10-02T00:00:00Z", revision: 1,
    ...overrides,
  });
  const DOCUMENT: FakeRow = {
    id: CV, user_id: SVC_USER, title: "Master CV", locale: "id", template_key: "single_column_v1", summary_override: null,
    profile_snapshot: { display_name: "Ani" }, profile_source_revision: 1, profile_ack_revision: null,
    section_order: ["experience", "projects", "achievements", "education", "skills", "certifications"],
    created_at: "2026-10-02T00:00:00Z", updated_at: "2026-10-02T00:00:00Z", revision: 3,
  };

  it("reports an anonymous caller as unauthenticated without a database call", async () => {
    const fake = serviceClient({ user: null });
    const svc = service(fake.client);
    await expect(svc.ensure()).rejects.toMatchObject({ code: "UNAUTHENTICATED", messageKey: "auth.signInRequired", correlationId: CORRELATION });
    await expect(svc.select({ expected_revision: 1, source_type: "skill", source_id: ID_B })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it("opens, selects, removes, reorders, and updates layout through RPCs", async () => {
    const ensure = serviceClient({ rpc: async () => ({ data: [{ cv_id: CV, revision: 1, created: true }], error: null }) });
    await expect(service(ensure.client).ensure()).resolves.toEqual({ cvId: CV, revision: 1, created: true });
    expect(ensure.rpc).toHaveBeenCalledWith("ensure_cv_document");

    const select = serviceClient({ rpc: async () => ({ data: [{ cv_revision: 4, item_ids: [ID_A, ID_B], parent_item_ids: [ID_A] }], error: null }) });
    await expect(service(select.client).select({ expected_revision: 3, source_type: "achievement", source_id: ID_B })).resolves.toEqual({
      cvRevision: 4, itemIds: [ID_A, ID_B], parentItemIds: [ID_A],
    });
    expect(select.rpc).toHaveBeenCalledWith("select_cv_source", { p_expected_revision: 3, p_source_type: "achievement", p_source_id: ID_B });

    const remove = serviceClient({ rpc: async () => ({ data: [{ cv_revision: 5, removed_item_ids: [ID_A] }], error: null }) });
    await expect(service(remove.client).remove({ expected_revision: 4, item_id: ID_A, remove_children: true })).resolves.toEqual({
      cvRevision: 5, removedItemIds: [ID_A],
    });
    expect(remove.rpc).toHaveBeenCalledWith("remove_cv_item", { p_expected_revision: 4, p_item_id: ID_A, p_remove_children: true });

    const layout = serviceClient({ rpc: async () => ({ data: 6, error: null }) });
    const svc = service(layout.client);
    await expect(svc.reorder({ expected_revision: 5, section_key: "skills", item_ids: [ID_B, ID_A] })).resolves.toEqual({ cvRevision: 6 });
    expect(layout.rpc).toHaveBeenCalledWith("reorder_cv_section", { p_expected_revision: 5, p_section_key: "skills", p_item_ids: [ID_B, ID_A] });
    await expect(svc.updateLayout({ expected_revision: 6, locale: "en" })).resolves.toEqual({ cvRevision: 6 });
    expect(layout.rpc).toHaveBeenLastCalledWith("update_cv_layout", { p_expected_revision: 6, p_locale: "en", p_section_order: null });
  });

  it("rejects invalid input before any database call", async () => {
    const fake = serviceClient();
    const svc = service(fake.client);
    await expect(svc.select({ expected_revision: 0, source_type: "skill", source_id: ID_B })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(svc.select({ expected_revision: 1, source_type: "skill", source_id: ID_B, user_id: SVC_USER })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(svc.remove({ expected_revision: 1, item_id: "nope", remove_children: false })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(svc.reorder({ expected_revision: 1, section_key: "skills", item_ids: [ID_A, ID_A] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(svc.updateLayout({ expected_revision: 1 })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  describe("database error mapping", () => {
    it.each([
      ["AUTH_REQUIRED", "UNAUTHENTICATED", "auth.signInRequired"],
      ["ONBOARDING_REQUIRED", "ONBOARDING_REQUIRED", "cv.error.onboardingRequired"],
      ["INVALID_CV_INPUT", "VALIDATION", "error.validation"],
      ["CV_NOT_FOUND", "NOT_FOUND", "error.notFound"],
      ["CV_ITEM_NOT_FOUND", "NOT_FOUND", "error.notFound"],
      ["STALE_REVISION", "CONFLICT", "error.conflict"],
      ["CV_SOURCE_NOT_FOUND", "SOURCE_NOT_FOUND", "cv.error.sourceNotFound"],
      ["CV_SOURCE_INELIGIBLE", "SOURCE_INELIGIBLE", "cv.error.sourceIneligible"],
      ["CV_SOURCE_DUPLICATE", "SOURCE_DUPLICATE", "cv.error.sourceDuplicate"],
      ["CV_REORDER_INVALID", "REORDER_INVALID", "cv.error.reorderInvalid"],
      ["CV_CHILD_ITEMS_EXIST", "CHILD_ITEMS_EXIST", "cv.error.childItemsExist"],
      ["CV_ITEM_IMMUTABLE", "UNAVAILABLE", "error.unavailable"],
    ])("maps %s to %s", (message, code, messageKey) => {
      const error = mapCvDatabaseError({ code: "P0001", message }, CORRELATION);
      expect(error).toBeInstanceOf(CvServiceError);
      expect(error).toMatchObject({ code, messageKey, correlationId: CORRELATION });
    });

    it("falls back on the sqlstate and carries child item ids safely without leaking sentinel text", async () => {
      expect(mapCvDatabaseError({ code: "42501", message: "x" }, CORRELATION).code).toBe("UNAUTHENTICATED");
      expect(mapCvDatabaseError({ code: "22023", message: "x" }, CORRELATION).code).toBe("VALIDATION");
      expect(mapCvDatabaseError({ code: "XX000", message: "x" }, CORRELATION).code).toBe("UNAVAILABLE");

      const child = serviceClient({ rpc: async () => ({ data: null, error: { code: "P0001", message: "CV_CHILD_ITEMS_EXIST", details: JSON.stringify([ID_A, ID_B]) } }) });
      await expect(service(child.client).remove({ expected_revision: 2, item_id: PROJECT, remove_children: false })).rejects.toMatchObject({
        code: "CHILD_ITEMS_EXIST", childItemIds: [ID_A, ID_B], correlationId: CORRELATION,
      });
      expect(mapCvDatabaseError({ message: "CV_CHILD_ITEMS_EXIST", details: JSON.stringify([SENTINEL]) }, CORRELATION).childItemIds).toEqual([]);

      const leaky = serviceClient({ rpc: async () => ({ data: null, error: { code: "XX000", message: `boom ${SENTINEL}`, details: SENTINEL, hint: SENTINEL } }) });
      const error = await service(leaky.client).ensure().catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: "UNAVAILABLE" });
      expect(JSON.stringify(error)).not.toContain(SENTINEL);
      expect((error as Error).message).not.toContain(SENTINEL);

      const bad = serviceClient({ rpc: async () => ({ data: [{ cv_revision: "four" }], error: null }) });
      await expect(service(bad.client).select({ expected_revision: 1, source_type: "skill", source_id: ID_B })).rejects.toMatchObject({ code: "UNAVAILABLE" });
    });
  });

  describe("getCv & getSelectionPool", () => {
    it("returns null before the first open, builds outline when present, and rejects malformed rows", async () => {
      await expect(service(serviceClient({ tables: { cv_documents: [] } }).client).getCv()).resolves.toBeNull();
      const valid = serviceClient({
        tables: {
          cv_documents: [DOCUMENT],
          cv_items: [
            itemRow({ id: ID_A, position: 2, skill_id: ID_A, source_snapshot: skillSnapshot(ID_A, "Python") }),
            itemRow({ id: ID_B, position: 1 }),
          ],
        },
      });
      const cv = await service(valid.client).getCv();
      expect(cv?.document.revision).toBe(3);
      expect(cv?.outline.sections.find((section) => section.key === "skills")?.entries.map((e) => e.item.id)).toEqual([ID_B, ID_A]);

      const malformed = serviceClient({ tables: { cv_documents: [{ ...DOCUMENT, locale: "fr" }], cv_items: [] } });
      await expect(service(malformed.client).getCv()).rejects.toMatchObject({ code: "UNAVAILABLE" });
    });

    it("lists only confirmed achievements and marks selected sources without reading private columns", async () => {
      const fake = serviceClient({
        tables: {
          experiences: [{ id: "e1", user_id: SVC_USER, organization: "Org", role_title: "Role" }],
          projects: [], education: [], certifications: [],
          skills: [{ id: ID_B, user_id: SVC_USER, name: "SQL" }, { id: ID_A, user_id: SVC_USER, name: "Python" }],
          achievements: [
            { id: "a-confirmed", user_id: SVC_USER, status: "confirmed", title: "Hasil" },
            { id: "a-draft", user_id: SVC_USER, status: "draft", title: "Draf" },
            { id: "a-dismissed", user_id: SVC_USER, status: "dismissed", title: "Ditolak" },
          ],
          cv_items: [itemRow({ skill_id: ID_B })],
        },
      });
      const pool = await service(fake.client).getSelectionPool();
      expect(pool.achievements.map((entry) => entry.row.id)).toEqual(["a-confirmed"]);
      expect(pool.skills.map((entry) => [entry.row.id, entry.selected])).toEqual([[ID_B, true], [ID_A, false]]);
      expect(pool.experience).toHaveLength(1);
      const achievementColumns = fake.fromCalls.find((call) => call.table === "achievements")?.columns ?? "";
      for (const forbidden of ["contribution", "source_excerpt", "scope", "metrics", "activity_id"]) {
        expect(achievementColumns).not.toContain(forbidden);
      }
    });
  });

  describe("T19 saveEdits service", () => {
    it("sends only the edits, rejects invalid/empty, and maps stale/unsupported/malformed safely", async () => {
      const ok = serviceClient({ rpc: async () => ({ data: 8, error: null }) });
      await expect(
        service(ok.client).saveEdits({
          expected_revision: 7, title: "CV Ani", summary_override: null,
          profile_overrides: { headline: "Analyst" }, item_overrides: [{ item_id: ID_A, override_text: "Custom" }],
        }),
      ).resolves.toEqual({ cvRevision: 8 });
      expect(ok.rpc).toHaveBeenCalledWith("save_cv_edits", {
        p_expected_revision: 7,
        p_edits: { title: "CV Ani", summary_override: null, profile_overrides: { headline: "Analyst" }, item_overrides: [{ item_id: ID_A, override_text: "Custom" }] },
      });

      const empty = serviceClient();
      await expect(service(empty.client).saveEdits({ expected_revision: 1 })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(service(empty.client).saveEdits({ expected_revision: 1, title: "x", user_id: SVC_USER })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(service(empty.client).saveEdits({ expected_revision: 1, item_overrides: [{ item_id: "nope", override_text: "x" }] })).rejects.toMatchObject({ code: "VALIDATION" });
      expect(empty.rpc).not.toHaveBeenCalled();

      const stale = serviceClient({ rpc: async () => ({ data: null, error: { code: "P0001", message: "STALE_REVISION" } }) });
      await expect(service(stale.client).saveEdits({ expected_revision: 1, title: "x" })).rejects.toMatchObject({
        code: "CONFLICT", messageKey: "error.conflict", correlationId: CORRELATION,
      });
      const unsupported = serviceClient({ rpc: async () => ({ data: null, error: { code: "P0001", message: "CV_OVERRIDE_UNSUPPORTED" } }) });
      await expect(service(unsupported.client).saveEdits({ expected_revision: 1, item_overrides: [{ item_id: ID_A, override_text: "x" }] })).rejects.toMatchObject({
        code: "OVERRIDE_UNSUPPORTED", messageKey: "cv.error.overrideUnsupported",
      });

      const leaky = serviceClient({ rpc: async () => ({ data: null, error: { code: "XX000", message: `boom ${SENTINEL}`, details: SENTINEL } }) });
      const err = await service(leaky.client).saveEdits({ expected_revision: 1, title: SENTINEL }).catch((caught: unknown) => caught);
      expect(err).toMatchObject({ code: "UNAVAILABLE" });
      expect(JSON.stringify(err)).not.toContain(SENTINEL);
      const bad = serviceClient({ rpc: async () => ({ data: "eight", error: null }) });
      await expect(service(bad.client).saveEdits({ expected_revision: 1, title: "x" })).rejects.toMatchObject({ code: "UNAVAILABLE" });
    });
  });

  describe("T20 freshness service", () => {
    const ITEM_RESOLUTION = { target: "item", item_id: ID_A, source_revision: 4, action: "refresh" } as const;
    const achievement = {
      schema_version: "cv-source.v1", source_type: "achievement", source_id: ID_B, title: "Hasil", cv_bullet: "Kalimat baru",
      achieved_on: "2024-01-01", experience_id: null, project_id: null,
    };

    it("reads freshness rows, guards anonymous/failing/malformed, and resolves cleanly", async () => {
      const rows = [
        { target: "item", item_id: ID_A, state: "changed", live_revision: 4, live_snapshot: achievement },
        { target: "profile", item_id: null, state: "fresh", live_revision: 2, live_snapshot: null },
      ];
      const ok = serviceClient({ rpc: async () => ({ data: rows, error: null }) });
      await expect(service(ok.client).getFreshness()).resolves.toEqual(rows);
      expect(ok.rpc).toHaveBeenCalledWith("get_cv_freshness");

      const anonymous = serviceClient({ user: null });
      await expect(service(anonymous.client).getFreshness()).rejects.toMatchObject({ code: "UNAUTHENTICATED", correlationId: CORRELATION });
      expect(anonymous.rpc).not.toHaveBeenCalled();
      const failing = serviceClient({ rpc: async () => ({ data: null, error: { code: "XX000", message: `boom ${SENTINEL}` } }) });
      const err = await service(failing.client).getFreshness().catch((caught: unknown) => caught);
      expect(err).toMatchObject({ code: "UNAVAILABLE", correlationId: CORRELATION });
      expect(JSON.stringify(err)).not.toContain(SENTINEL);
      const malformed = serviceClient({ rpc: async () => ({ data: [{ target: "item", item_id: ID_A, state: "stale", live_revision: 1, live_snapshot: null }], error: null }) });
      await expect(service(malformed.client).getFreshness()).rejects.toMatchObject({ code: "UNAVAILABLE" });
      await expect(service(serviceClient({ rpc: async () => ({ data: null, error: null }) }).client).getFreshness()).resolves.toEqual([]);

      const resolve = serviceClient({ rpc: async () => ({ data: [{ cv_revision: 9, added_parent_item_ids: [ID_B] }], error: null }) });
      await expect(
        service(resolve.client).resolveFreshness({ expected_revision: 8, resolutions: [ITEM_RESOLUTION, { target: "profile", source_revision: 3, action: "keep" }] }),
      ).resolves.toEqual({ cvRevision: 9, addedParentItemIds: [ID_B] });
      expect(resolve.rpc).toHaveBeenCalledWith("resolve_cv_freshness", {
        p_expected_revision: 8,
        p_resolutions: [ITEM_RESOLUTION, { target: "profile", source_revision: 3, action: "keep" }],
      });

      const invalid = serviceClient();
      await expect(service(invalid.client).resolveFreshness({ expected_revision: 1, resolutions: [] })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(service(invalid.client).resolveFreshness({ expected_revision: 0, resolutions: [ITEM_RESOLUTION] })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(service(invalid.client).resolveFreshness({ expected_revision: 1, resolutions: [ITEM_RESOLUTION, { ...ITEM_RESOLUTION, action: "keep" }] })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(service(invalid.client).resolveFreshness({ expected_revision: 1, resolutions: [{ ...ITEM_RESOLUTION, user_id: SVC_USER }] })).rejects.toMatchObject({ code: "VALIDATION" });
      expect(invalid.rpc).not.toHaveBeenCalled();

      const badReceipt = serviceClient({ rpc: async () => ({ data: [{ cv_revision: 9 }], error: null }) });
      await expect(service(badReceipt.client).resolveFreshness({ expected_revision: 1, resolutions: [ITEM_RESOLUTION] })).rejects.toMatchObject({ code: "UNAVAILABLE" });
    });

    it.each([
      ["CV_SOURCE_CHANGED", "SOURCE_CHANGED", "cv.error.sourceChanged"],
      ["CV_RESOLUTION_INVALID", "RESOLUTION_INVALID", "cv.error.resolutionInvalid"],
      ["CV_SOURCE_INELIGIBLE", "SOURCE_INELIGIBLE", "cv.error.sourceIneligible"],
      ["CV_ITEM_NOT_FOUND", "NOT_FOUND", "error.notFound"],
      ["CV_SOURCE_NOT_FOUND", "SOURCE_NOT_FOUND", "cv.error.sourceNotFound"],
      ["STALE_REVISION", "CONFLICT", "error.conflict"],
      ["INVALID_CV_INPUT", "VALIDATION", "error.validation"],
    ])("maps %s to %s with a correlation id", async (message, code, messageKey) => {
      const fake = serviceClient({ rpc: async () => ({ data: null, error: { code: "P0001", message, details: SENTINEL } }) });
      const error = await service(fake.client).resolveFreshness({ expected_revision: 1, resolutions: [ITEM_RESOLUTION] }).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code, messageKey, correlationId: CORRELATION });
      expect(JSON.stringify(error)).not.toContain(SENTINEL);
    });
  });
});
