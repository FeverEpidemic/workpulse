import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const revalidatePath = vi.fn();
const issueDownload = vi.fn();
const storageFactory = vi.fn();
const getRequestContext = vi.fn();
let currentServerClient: unknown = null;
let statusRouteStorageGuard = false;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));
vi.mock("@/server/supabase/server", () => ({
  createSupabaseServerClient: async () => currentServerClient,
}));
vi.mock("@/server/auth/context", () => ({ getRequestContext: () => getRequestContext() }));
vi.mock("@/server/storage/request-service", () => ({
  createRequestPrivateStorageService: () => {
    if (statusRouteStorageGuard) throw new Error("the status route never needs storage");
    storageFactory();
    return { issueDownload: (...args: unknown[]) => issueDownload(...args), deleteObject: async () => undefined };
  },
}));

import { GET } from "@/app/api/cv/exports/[id]/route";
import { CV_EXPORT_MAX_BYTES, buildExportRenderModel, cvExportSnapshotSchema } from "@/domain/cv/export";
import { CvServiceError, mapCvDatabaseError } from "@/features/cv/cv-errors";
import { issueCvExportDownloadAction, requestCvExportAction, retryCvExportAction } from "@/features/cv/actions";
import { createCvExportService } from "@/features/cv/export-service";
import { ExplicitTestFakePdfRenderer, type PdfRenderer, type PdfRenderResult } from "@/server/export/pdf-renderer";
import { PrivateStorageError, type PrivateStorageService } from "@/server/storage/private-storage-service";
import { parseInThread, type ParseKind, type ParseResult } from "../../src/server/documents/parse-in-thread.ts";
import {
  runExportWorkerOnce,
  type ExportCleanupJob,
  type ExportJob,
  type ExportWorkerDatabase,
  type ExportWorkerOptions,
  type ExportWorkerStorage,
} from "../../workers/export-worker.ts";

import { documentRow, exportSnapshotFrom, graduateItems, richCvFixture } from "./cv-fixtures";
import { createFakeSupabase, type FakeSupabaseOptions } from "./helpers/fake-supabase";

const USER = "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const CV = "22222222-2222-4222-8222-222222222222";
const CORRELATION = "33333333-3333-4333-8333-333333333333";
const EXPORT = "44444444-4444-4444-8444-444444444444";
const ITEM = "a5000000-0000-4000-8000-0000000000a1";
const TOKEN = "55555555-5555-4555-8555-555555555555";
const OBJECT_KEY = `${USER}/export/${TOKEN}`;
const SENTINEL = "WP-PRIVATE-CV-SENTINEL-9c2e";

type Row = Record<string, unknown>;

const exportRow = (overrides: Row = {}): Row => ({
  id: EXPORT, cv_id: CV, cv_revision: 4, status: "queued", error_code: null, attempt_count: 0, page_count: null, byte_size: null,
  started_at: null, finished_at: null, expires_at: null, purged_at: null, created_at: "2026-10-06T10:00:00Z", updated_at: "2026-10-06T10:00:00Z", revision: 1,
  ...overrides,
});

const EXPORT_DB_ERROR_CASES: readonly (readonly [string, string, string, ("CONFLICT" | "NOT_FOUND")?])[] = [
  ["CV_EXPORT_BLOCKED", "EXPORT_BLOCKED", "cv.export.error.blocked", undefined],
  ["CV_EXPORT_IN_PROGRESS", "EXPORT_IN_PROGRESS", "cv.export.error.inProgress", "CONFLICT"],
  ["CV_EXPORT_NOT_FOUND", "EXPORT_NOT_FOUND", "cv.export.error.notFound", "NOT_FOUND"],
  ["CV_EXPORT_NOT_RETRYABLE", "EXPORT_NOT_RETRYABLE", "cv.export.error.notRetryable", "CONFLICT"],
  ["CV_EXPORT_NOT_READY", "EXPORT_NOT_READY", "cv.export.error.notReady", "CONFLICT"],
  ["CV_EXPORT_EXPIRED", "EXPORT_EXPIRED", "cv.export.error.expired", "CONFLICT"],
  ["IDEMPOTENCY_KEY_REUSED", "CONFLICT", "error.conflict", "CONFLICT"],
  ["STALE_REVISION", "CONFLICT", "error.conflict", "CONFLICT"],
  ["CV_NOT_FOUND", "NOT_FOUND", "error.notFound", undefined],
  ["ONBOARDING_REQUIRED", "ONBOARDING_REQUIRED", "cv.error.onboardingRequired", undefined],
  ["INVALID_CV_INPUT", "VALIDATION", "error.validation", undefined],
  ["AUTH_REQUIRED", "UNAUTHENTICATED", "auth.signInRequired", undefined],
  ["CV_EXPORT_IMMUTABLE", "UNAVAILABLE", "error.unavailable", undefined],
] as const;

describe("T21 CV export actions", () => {
  const IDLE = { status: "idle" } as const;
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.append(key, value);
    return data;
  };
  let rpcMock: ReturnType<typeof createFakeSupabase>["rpc"];
  let userValue: { id: string } | null = { id: USER };

  beforeEach(() => {
    statusRouteStorageGuard = false;
    userValue = { id: USER };
    for (const mock of [revalidatePath, issueDownload, storageFactory]) mock.mockReset();
    issueDownload.mockResolvedValue({ url: "https://storage.example/signed", expiresInSeconds: 300 });
    const fake = createFakeSupabase({
      user: { id: USER },
      rpc: async () => ({ data: null, error: null }),
    });
    fake.getUser.mockImplementation(async () => ({ data: { user: userValue }, error: null }));
    rpcMock = fake.rpc;
    currentServerClient = fake.client;
  });

  it("requests an export and revalidates /cv only after success", async () => {
    rpcMock.mockResolvedValue({ data: [{ export_id: EXPORT, status: "queued", cv_revision: 4, reused: false }], error: null });
    const state = await requestCvExportAction(IDLE, form({ expected_revision: "4", idempotency_key: "req-1" }));
    expect(state).toMatchObject({ status: "success", data: { exportId: EXPORT, status: "queued", cvRevision: 4, reused: false } });
    expect(rpcMock).toHaveBeenCalledWith("request_cv_export", { p_expected_revision: 4, p_idempotency_key: "req-1" });
    expect(revalidatePath).toHaveBeenCalledWith("/cv");
    expect(storageFactory).not.toHaveBeenCalled();
  });

  it("retries an export and revalidates /cv only after success", async () => {
    rpcMock.mockResolvedValue({ data: [{ export_id: EXPORT, status: "queued", attempt_count: 2 }], error: null });
    const state = await retryCvExportAction(IDLE, form({ export_id: EXPORT }));
    expect(state).toMatchObject({ status: "success", data: { exportId: EXPORT, attemptCount: 2 } });
    expect(rpcMock).toHaveBeenCalledWith("retry_cv_export", { p_export_id: EXPORT });
    expect(revalidatePath).toHaveBeenCalledWith("/cv");
  });

  it("issues an attachment download URL by default, without object key or extra form overrides", async () => {
    rpcMock.mockResolvedValue({ data: OBJECT_KEY, error: null });
    const state = await issueCvExportDownloadAction(IDLE, form({ export_id: EXPORT }));
    expect(state).toMatchObject({ status: "success", data: { url: "https://storage.example/signed", expiresInSeconds: 300 } });
    expect(issueDownload).toHaveBeenCalledWith(OBJECT_KEY, 300, { disposition: "attachment", filename: "WorkPulse-CV.pdf" });
    expect(JSON.stringify(state)).not.toContain(OBJECT_KEY);
    expect(revalidatePath).not.toHaveBeenCalled();

    issueDownload.mockClear();
    await issueCvExportDownloadAction(IDLE, form({ export_id: EXPORT, filename: "Ani-Contoh.pdf", object_key: `${USER}/export/${EXPORT}` }));
    expect(issueDownload).toHaveBeenCalledWith(OBJECT_KEY, 300, { disposition: "attachment", filename: "WorkPulse-CV.pdf" });
  });

  it("issues an inline URL and validates dispositions strictly", async () => {
    rpcMock.mockResolvedValue({ data: OBJECT_KEY, error: null });
    const inline = await issueCvExportDownloadAction(IDLE, form({ export_id: EXPORT, disposition: "inline" }));
    expect(inline).toMatchObject({ status: "success", data: { url: "https://storage.example/signed", expiresInSeconds: 300 } });
    expect(issueDownload).toHaveBeenCalledWith(OBJECT_KEY, 300, { disposition: "inline" });

    await issueCvExportDownloadAction(IDLE, form({ export_id: EXPORT, disposition: "attachment" }));
    expect(issueDownload).toHaveBeenLastCalledWith(OBJECT_KEY, 300, { disposition: "attachment", filename: "WorkPulse-CV.pdf" });

    rpcMock.mockClear();
    issueDownload.mockClear();
    for (const disposition of ["download", "INLINE", "", "inline; filename=evil.pdf"]) {
      const state = await issueCvExportDownloadAction(IDLE, form({ export_id: EXPORT, disposition }));
      expect(state, disposition).toMatchObject({ status: "error", error: { code: "VALIDATION", messageKey: "error.validation" } });
    }
    expect(rpcMock).not.toHaveBeenCalled();
    expect(issueDownload).not.toHaveBeenCalled();
  });

  it("rejects malformed inputs and ignores unknown form fields", async () => {
    const results = await Promise.all([
      requestCvExportAction(IDLE, form({ expected_revision: "abc", idempotency_key: "k" })),
      requestCvExportAction(IDLE, form({ expected_revision: "0", idempotency_key: "k" })),
      requestCvExportAction(IDLE, form({ expected_revision: "1" })),
      requestCvExportAction(IDLE, form({ expected_revision: "1", idempotency_key: "bad key" })),
      retryCvExportAction(IDLE, form({ export_id: "nope" })),
      retryCvExportAction(IDLE, form({})),
      issueCvExportDownloadAction(IDLE, form({ export_id: "nope" })),
      issueCvExportDownloadAction(IDLE, form({})),
    ]);
    for (const state of results) expect(state).toMatchObject({ status: "error", error: { code: "VALIDATION", messageKey: "error.validation" } });
    expect(rpcMock).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();

    rpcMock.mockResolvedValue({ data: [{ export_id: EXPORT, status: "queued", cv_revision: 4, reused: false }], error: null });
    await requestCvExportAction(IDLE, form({ expected_revision: "4", idempotency_key: "req-1", user_id: "someone-else", object_key: OBJECT_KEY }));
    expect(rpcMock).toHaveBeenCalledWith("request_cv_export", { p_expected_revision: 4, p_idempotency_key: "req-1" });
  });

  it("returns the blockers of a blocked request without revalidating and uses one correlation ID", async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "P0001", message: "CV_EXPORT_BLOCKED", details: JSON.stringify({ blockers: [{ code: "ITEM_CHANGED", item_id: ITEM }] }) },
    });
    const blocked = await requestCvExportAction(IDLE, form({ expected_revision: "4", idempotency_key: "req-1" }));
    expect(blocked).toMatchObject({
      status: "error",
      error: { code: "VALIDATION", messageKey: "cv.export.error.blocked", latestRecord: { blockers: [{ code: "ITEM_CHANGED", item_id: ITEM }] } },
    });
    expect(revalidatePath).not.toHaveBeenCalled();

    const fixed = "99999999-9999-4999-8999-999999999999";
    const spy = vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValueOnce(fixed);
    rpcMock.mockResolvedValue({ data: null, error: { code: "P0001", message: "CV_EXPORT_IN_PROGRESS" } });
    const withCorr = await requestCvExportAction(IDLE, form({ expected_revision: "4", idempotency_key: "req-1" }));
    spy.mockRestore();
    expect(withCorr).toMatchObject({ status: "error", error: { correlationId: fixed } });
  });

  it.each(EXPORT_DB_ERROR_CASES.filter((c): c is readonly [string, string, string, "CONFLICT" | "NOT_FOUND"] => c[3] !== undefined))(
    "maps %s in retry action to action code %s",
    async (message, _serviceCode, messageKey, actionCode) => {
      rpcMock.mockResolvedValue({ data: null, error: { code: "P0001", message } });
      const state = await retryCvExportAction(IDLE, form({ export_id: EXPORT }));
      expect(state).toMatchObject({ status: "error", error: { code: actionCode, messageKey } });
      expect(revalidatePath).not.toHaveBeenCalled();
    },
  );

  it("rejects anonymous callers and hides storage error text", async () => {
    userValue = null;
    for (const state of [
      await requestCvExportAction(IDLE, form({ expected_revision: "1", idempotency_key: "k" })),
      await retryCvExportAction(IDLE, form({ export_id: EXPORT })),
      await issueCvExportDownloadAction(IDLE, form({ export_id: EXPORT })),
    ]) {
      expect(state).toMatchObject({ status: "error", error: { code: "UNAUTHENTICATED" } });
    }
    expect(rpcMock).not.toHaveBeenCalled();
    expect(issueDownload).not.toHaveBeenCalled();

    userValue = { id: USER };
    rpcMock.mockResolvedValue({ data: OBJECT_KEY, error: null });
    issueDownload.mockRejectedValue(new Error("provider WP-SECRET"));
    const failed = await issueCvExportDownloadAction(IDLE, form({ export_id: EXPORT }));
    expect(failed).toMatchObject({ status: "error", error: { code: "UNAVAILABLE", messageKey: "error.unavailable" } });
    expect(JSON.stringify(failed)).not.toContain("WP-SECRET");
  });
});

describe("T21/T22 CV export service", () => {
  function fakeSvcClient(options: FakeSupabaseOptions & { rows?: Row[] } = {}) {
    const rows = options.rows;
    return createFakeSupabase({
      user: options.user === undefined ? { id: USER } : options.user,
      authError: options.authError,
      tables: rows ? { cv_exports: () => ({ data: rows, error: null }) } : options.tables,
      rpc: options.rpc,
    });
  }
  function storageStub(overrides: Partial<PrivateStorageService> = {}): PrivateStorageService {
    return {
      issueDownload: vi.fn(async () => ({ url: "https://storage.example/signed?token=abc", expiresInSeconds: 300 })),
      deleteObject: vi.fn(async () => undefined),
      ...overrides,
    };
  }
  function service(client: ReturnType<typeof fakeSvcClient>["client"], storage: PrivateStorageService = storageStub()) {
    return createCvExportService({ supabase: client, getStorage: () => storage, correlationId: CORRELATION });
  }

  describe("auth and validation", () => {
    it("reports anonymous caller as unauthenticated and rejects malformed input without DB calls", async () => {
      const anon = fakeSvcClient({ user: null });
      const anonSvc = service(anon.client);
      for (const call of [
        () => anonSvc.getReadiness(),
        () => anonSvc.listExports(),
        () => anonSvc.requestExport({ expected_revision: 1, idempotency_key: "k" }),
        () => anonSvc.retryExport({ export_id: EXPORT }),
        () => anonSvc.issueDownload({ export_id: EXPORT }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: "UNAUTHENTICATED", messageKey: "auth.signInRequired", correlationId: CORRELATION });
      }
      expect(anon.rpc).not.toHaveBeenCalled();
      expect(anon.fromCalls).toEqual([]);

      const valid = fakeSvcClient();
      const svc = service(valid.client);
      await expect(svc.requestExport({ expected_revision: 0, idempotency_key: "k" })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(svc.requestExport({ expected_revision: 1, idempotency_key: "bad key" })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(svc.requestExport({ expected_revision: 1, idempotency_key: "k", user_id: USER })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(svc.retryExport({ export_id: "nope" })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(svc.issueDownload({ export_id: "nope" })).rejects.toMatchObject({ code: "VALIDATION" });
      expect(valid.rpc).not.toHaveBeenCalled();
    });
  });

  describe("readiness and listing", () => {
    it("reads the readiness through the RPC and handles empty/broken/failing responses", async () => {
      const ok = fakeSvcClient({
        rpc: async () => ({ data: [{ has_cv: true, cv_revision: 8, ready: false, blockers: [{ code: "ITEM_CHANGED", item_id: ITEM }, { code: "NAME_REQUIRED" }] }], error: null }),
      });
      await expect(service(ok.client).getReadiness()).resolves.toEqual({
        has_cv: true, cv_revision: 8, ready: false, blockers: [{ code: "ITEM_CHANGED", item_id: ITEM }, { code: "NAME_REQUIRED" }],
      });
      expect(ok.rpc).toHaveBeenCalledWith("get_cv_export_readiness");

      const empty = fakeSvcClient({ rpc: async () => ({ data: [], error: null }) });
      await expect(service(empty.client).getReadiness()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
      const broken = fakeSvcClient({ rpc: async () => ({ data: [{ has_cv: true, cv_revision: 8, ready: true, blockers: [{ code: "ITEM_CHANGED" }] }], error: null }) });
      await expect(service(broken.client).getReadiness()).rejects.toMatchObject({ code: "UNAVAILABLE", messageKey: "error.unavailable" });
      const failing = fakeSvcClient({ rpc: async () => ({ data: null, error: { code: "XX000", message: `boom ${SENTINEL}` } }) });
      const error = await service(failing.client).getReadiness().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(CvServiceError);
      expect(JSON.stringify({ message: (error as Error).message, code: (error as CvServiceError).code })).not.toContain(SENTINEL);
    });

    it("lists at most ten exports newest first with safe columns and rejects private columns", async () => {
      const fake = fakeSvcClient({
        rows: [exportRow(), exportRow({ id: "66666666-6666-4666-8666-666666666666", status: "failed", attempt_count: 1, error_code: "RENDERER_TIMEOUT", finished_at: "2026-10-06T10:01:00Z" })],
      });
      const rows = await service(fake.client).listExports(50);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ id: EXPORT, status: "queued" });
      expect(fake.fromCalls[0]!.table).toBe("cv_exports");
      expect(fake.eqCalls.map((c) => [c.column, c.value])).toEqual([["user_id", USER]]);
      expect(fake.orderCalls[0]!.column).toBe("created_at");
      expect(fake.limitCalls[0]!.limit).toBe(10);
      for (const forbidden of ["snapshot", "object_key", "attempt_token", "lease_expires_at", "idempotency_key", "user_id"]) {
        expect(fake.fromCalls[0]!.columns!.split(",").map((column) => column.trim())).not.toContain(forbidden);
      }
      await service(fake.client).listExports(3);
      expect(fake.limitCalls[1]!.limit).toBe(3);

      const leaked = fakeSvcClient({ rows: [exportRow({ object_key: OBJECT_KEY })] });
      await expect(service(leaked.client).listExports()).rejects.toMatchObject({ code: "UNAVAILABLE" });
    });
  });

  describe("request, retry and database error mapping", () => {
    it("requests an export, retries the same snapshot, and rejects malformed receipt", async () => {
      const req = fakeSvcClient({ rpc: async () => ({ data: [{ export_id: EXPORT, status: "queued", cv_revision: 4, reused: false }], error: null }) });
      await expect(service(req.client).requestExport({ expected_revision: 4, idempotency_key: "  req-1  " })).resolves.toEqual({
        exportId: EXPORT, status: "queued", cvRevision: 4, reused: false,
      });
      expect(req.rpc).toHaveBeenCalledWith("request_cv_export", { p_expected_revision: 4, p_idempotency_key: "req-1" });

      const bad = fakeSvcClient({ rpc: async () => ({ data: [{ export_id: "nope", status: "queued", cv_revision: 4, reused: false }], error: null }) });
      await expect(service(bad.client).requestExport({ expected_revision: 4, idempotency_key: "k" })).rejects.toMatchObject({ code: "UNAVAILABLE" });

      const retry = fakeSvcClient({ rpc: async () => ({ data: [{ export_id: EXPORT, status: "queued", attempt_count: 2 }], error: null }) });
      await expect(service(retry.client).retryExport({ export_id: EXPORT })).resolves.toEqual({ exportId: EXPORT, status: "queued", attemptCount: 2 });
      expect(retry.rpc).toHaveBeenCalledWith("retry_cv_export", { p_export_id: EXPORT });
    });

    it.each(EXPORT_DB_ERROR_CASES)("maps %s to %s with message key %s", (message, code, messageKey) => {
      const error = mapCvDatabaseError({ code: "P0001", message }, CORRELATION);
      expect(error).toMatchObject({ code, messageKey, correlationId: CORRELATION });
    });

    it("carries blockers cleanly, rejects malformed blocker details, and never leaks private text", async () => {
      const detail = JSON.stringify({ blockers: [{ code: "ITEM_DELETED", item_id: ITEM }, { code: "NAME_REQUIRED" }] });
      const blocked = fakeSvcClient({ rpc: async () => ({ data: null, error: { code: "P0001", message: "CV_EXPORT_BLOCKED", details: detail } }) });
      const err = await service(blocked.client).requestExport({ expected_revision: 4, idempotency_key: "k" }).catch((caught: unknown) => caught);
      expect(err).toMatchObject({ code: "EXPORT_BLOCKED", messageKey: "cv.export.error.blocked", correlationId: CORRELATION });
      expect((err as CvServiceError).blockers).toEqual([{ code: "ITEM_DELETED", item_id: ITEM }, { code: "NAME_REQUIRED" }]);

      for (const details of [null, undefined, "not json", JSON.stringify({ blockers: [{ code: "ITEM_CHANGED", text: SENTINEL }] }), JSON.stringify({ blockers: [{ code: SENTINEL }] }), JSON.stringify([SENTINEL])]) {
        const mapped = mapCvDatabaseError({ code: "P0001", message: "CV_EXPORT_BLOCKED", details }, CORRELATION);
        expect(mapped).toMatchObject({ code: "EXPORT_BLOCKED", blockers: [] });
        expect(JSON.stringify(mapped.blockers)).not.toContain(SENTINEL);
      }

      for (const error of [
        mapCvDatabaseError({ code: "XX000", message: `fail ${SENTINEL}`, details: SENTINEL }, CORRELATION),
        mapCvDatabaseError({ code: "P0001", message: "CV_EXPORT_BLOCKED", details: SENTINEL }, CORRELATION),
      ]) {
        expect(error.message).not.toContain(SENTINEL);
        expect(JSON.stringify(error.blockers)).not.toContain(SENTINEL);
      }
    });
  });

  describe("download, one export, and disposition naming", () => {
    const rpcKey = (key: unknown = OBJECT_KEY) => async () => ({ data: key, error: null });
    const finished = [exportRow({ status: "succeeded", page_count: 2, byte_size: 2048, finished_at: "2026-10-07T23:30:00-05:00", expires_at: "2026-10-09T01:00:00Z" })];

    it("issues a 300s attachment URL without returning key, and validates RPC errors & key ownership", async () => {
      const storage = storageStub();
      const ok = fakeSvcClient({ rpc: rpcKey() });
      const result = await service(ok.client, storage).issueDownload({ export_id: EXPORT });
      expect(ok.rpc).toHaveBeenCalledWith("get_cv_export_download", { p_export_id: EXPORT });
      expect(storage.issueDownload).toHaveBeenCalledWith(OBJECT_KEY, 300, { disposition: "attachment", filename: "WorkPulse-CV.pdf" });
      expect(result).toEqual({ url: "https://storage.example/signed?token=abc", expiresInSeconds: 300 });
      expect(JSON.stringify(result)).not.toContain(OBJECT_KEY);
      expect(JSON.stringify(result)).not.toContain(TOKEN);

      for (const [message, code] of [["CV_EXPORT_EXPIRED", "EXPORT_EXPIRED"], ["CV_EXPORT_NOT_READY", "EXPORT_NOT_READY"], ["CV_EXPORT_NOT_FOUND", "EXPORT_NOT_FOUND"]] as const) {
        const errStorage = storageStub();
        const errClient = fakeSvcClient({ rpc: async () => ({ data: null, error: { code: "P0001", message } }) });
        await expect(service(errClient.client, errStorage).issueDownload({ export_id: EXPORT })).rejects.toMatchObject({ code, correlationId: CORRELATION });
        expect(errStorage.issueDownload).not.toHaveBeenCalled();
      }

      for (const key of [null, "", 5, `${USER}/evidence/${TOKEN}`, `${USER}/import/${TOKEN}`, `22222222-2222-4222-8222-222222222223/export/${TOKEN}`, "not a key", `${OBJECT_KEY}.pdf`]) {
        const badStorage = storageStub();
        await expect(service(fakeSvcClient({ rpc: rpcKey(key) }).client, badStorage).issueDownload({ export_id: EXPORT })).rejects.toMatchObject({ code: "UNAVAILABLE" });
        expect(badStorage.issueDownload).not.toHaveBeenCalled();
      }

      const failStorage = storageStub({ issueDownload: vi.fn(async () => { throw new PrivateStorageError("STORAGE_PROVIDER_UNAVAILABLE"); }) });
      const err = await service(fakeSvcClient({ rpc: rpcKey() }).client, failStorage).issueDownload({ export_id: EXPORT }).catch((caught: unknown) => caught);
      expect(err).toMatchObject({ code: "UNAVAILABLE", messageKey: "error.unavailable", correlationId: CORRELATION });
      expect(String((err as Error).message)).not.toContain(OBJECT_KEY);
    });

    it("only builds the storage service when a download is requested", async () => {
      const getStorage = vi.fn(() => storageStub());
      const req = fakeSvcClient({ rpc: async () => ({ data: [{ export_id: EXPORT, status: "queued", cv_revision: 4, reused: false }], error: null }) });
      await createCvExportService({ supabase: req.client, getStorage, correlationId: CORRELATION }).requestExport({ expected_revision: 4, idempotency_key: "k" });
      expect(getStorage).not.toHaveBeenCalled();
      const failing = createCvExportService({
        supabase: fakeSvcClient({ rpc: rpcKey() }).client,
        getStorage: () => { throw new PrivateStorageError("STORAGE_PROVIDER_UNAVAILABLE"); },
        correlationId: CORRELATION,
      });
      await expect(failing.issueDownload({ export_id: EXPORT })).rejects.toMatchObject({ code: "UNAVAILABLE" });
    });

    it("reads one export with safe columns, ignores bad UUIDs, returns null for missing, and fails closed on private/broken/anon", async () => {
      const invalidCheck = fakeSvcClient({ rows: [exportRow()] });
      for (const id of ["nope", "", "4444", `${EXPORT}x`, "../../etc/passwd"]) {
        await expect(service(invalidCheck.client).getExport(id)).resolves.toBeNull();
      }
      expect(invalidCheck.fromCalls).toEqual([]);
      expect(invalidCheck.rpc).not.toHaveBeenCalled();

      const validCheck = fakeSvcClient({ rows: [exportRow({ status: "succeeded", page_count: 2, byte_size: 2048, finished_at: "2026-10-07T01:00:05Z", expires_at: "2026-10-08T01:00:05Z" })] });
      await expect(service(validCheck.client).getExport(EXPORT)).resolves.toMatchObject({ id: EXPORT, status: "succeeded", page_count: 2, cv_revision: 4 });
      expect(validCheck.fromCalls[0]!.table).toBe("cv_exports");
      expect(validCheck.eqCalls.map((c) => [c.column, c.value])).toEqual([["id", EXPORT], ["user_id", USER]]);
      expect(validCheck.limitCalls[0]!.limit).toBe(1);
      for (const forbidden of ["snapshot", "object_key", "attempt_token", "lease_expires_at", "idempotency_key", "user_id"]) {
        expect(validCheck.fromCalls[0]!.columns!.split(",").map((column) => column.trim())).not.toContain(forbidden);
      }

      await expect(service(fakeSvcClient({ rows: [] }).client).getExport(EXPORT)).resolves.toBeNull();
      await expect(service(fakeSvcClient({ rows: [exportRow({ object_key: OBJECT_KEY })] }).client).getExport(EXPORT)).rejects.toMatchObject({ code: "UNAVAILABLE" });
      await expect(service(fakeSvcClient({ rows: [exportRow({ status: "failed" })] }).client).getExport(EXPORT)).rejects.toMatchObject({ code: "UNAVAILABLE" });
      const anon = fakeSvcClient({ user: null, rows: [exportRow()] });
      await expect(service(anon.client).getExport(EXPORT)).rejects.toMatchObject({ code: "UNAUTHENTICATED", correlationId: CORRELATION });
      expect(anon.fromCalls).toEqual([]);
    });

    it("handles attachment UTC date names, inline without row query, fallback name, invalid dispositions, and no PII", async () => {
      const storage = storageStub();
      const fake = fakeSvcClient({ rpc: rpcKey(), rows: finished });
      const result = await service(fake.client, storage).issueDownload({ export_id: EXPORT });
      expect(storage.issueDownload).toHaveBeenLastCalledWith(OBJECT_KEY, 300, { disposition: "attachment", filename: "WorkPulse-CV-2026-10-08.pdf" });
      expect(fake.fromCalls[0]!.table).toBe("cv_exports");
      expect(fake.eqCalls.map((c) => [c.column, c.value])).toEqual([["id", EXPORT], ["user_id", USER]]);
      expect(fake.limitCalls[0]!.limit).toBe(1);

      await service(fake.client, storage).issueDownload({ export_id: EXPORT, disposition: "attachment" });
      expect(storage.issueDownload).toHaveBeenLastCalledWith(OBJECT_KEY, 300, { disposition: "attachment", filename: "WorkPulse-CV-2026-10-08.pdf" });

      const inlineFake = fakeSvcClient({ rpc: rpcKey(), rows: finished });
      const inlineStorage = storageStub();
      await expect(service(inlineFake.client, inlineStorage).issueDownload({ export_id: EXPORT, disposition: "inline" })).resolves.toEqual({
        url: "https://storage.example/signed?token=abc", expiresInSeconds: 300,
      });
      expect(inlineStorage.issueDownload).toHaveBeenCalledWith(OBJECT_KEY, 300, { disposition: "inline" });
      expect(inlineFake.fromCalls).toEqual([]);

      const failing = fakeSvcClient({ rpc: rpcKey() });
      (failing.client as unknown as { from: () => never }).from = () => { throw new Error(`boom ${SENTINEL}`); };
      await service(failing.client, storage).issueDownload({ export_id: EXPORT });
      expect(storage.issueDownload).toHaveBeenLastCalledWith(OBJECT_KEY, 300, { disposition: "attachment", filename: "WorkPulse-CV.pdf" });

      const unreadable = fakeSvcClient({ rpc: rpcKey(), rows: [exportRow({ object_key: OBJECT_KEY })] });
      await service(unreadable.client, storage).issueDownload({ export_id: EXPORT });
      expect(storage.issueDownload).toHaveBeenLastCalledWith(OBJECT_KEY, 300, { disposition: "attachment", filename: "WorkPulse-CV.pdf" });

      const rejected = fakeSvcClient({ rpc: rpcKey() });
      const rejStorage = storageStub();
      for (const disposition of ["download", "ATTACHMENT", "", "inline; filename=x"]) {
        await expect(service(rejected.client, rejStorage).issueDownload({ export_id: EXPORT, disposition })).rejects.toMatchObject({ code: "VALIDATION" });
      }
      await expect(service(rejected.client, rejStorage).issueDownload({ export_id: EXPORT, filename: "x.pdf" })).rejects.toMatchObject({ code: "VALIDATION" });
      expect(rejected.rpc).not.toHaveBeenCalled();
      expect(rejected.fromCalls).toEqual([]);
      expect(rejStorage.issueDownload).not.toHaveBeenCalled();

      const options = (storage.issueDownload as ReturnType<typeof vi.fn>).mock.calls[0]![2] as { filename: string };
      expect(options.filename).toMatch(/^[A-Za-z0-9._-]{1,80}\.pdf$/);
      expect(JSON.stringify(result)).not.toContain(OBJECT_KEY);
      expect(JSON.stringify(result)).not.toContain(options.filename);
    });
  });
});

describe("T22 GET /api/cv/exports/[id]", () => {
  const OWNER = USER;
  const OTHER = TOKEN;
  const routeRow = (over: Row = {}): Row => ({
    id: EXPORT, cv_id: CV, cv_revision: 4, status: "succeeded", error_code: null, attempt_count: 1,
    page_count: 2, byte_size: 2048, started_at: "2026-10-07T01:00:00Z", finished_at: "2026-10-07T01:00:05Z", expires_at: "2099-01-01T00:00:00Z",
    purged_at: null, created_at: "2026-10-07T01:00:00Z", updated_at: "2026-10-07T01:00:05Z", revision: 2, ...over,
  });
  const profile = (over: Row = {}) => ({ locale: "en", deleting_at: null, onboarding_completed_at: "2026-09-01T00:00:00Z", ...over });
  const call = (id: string) => GET(new Request(`http://localhost/api/cv/exports/${id}`), { params: Promise.resolve({ id }) });

  function signedIn(rows: Row[] | { error: true }, over: Row = {}) {
    const fake = createFakeSupabase({
      user: { id: OWNER },
      tables: {
        cv_exports: () =>
          "error" in rows ? { data: null, error: { code: "XX000", message: `boom ${SENTINEL}` } } : { data: rows, error: null },
      },
    });
    getRequestContext.mockResolvedValue({ user: { id: OWNER }, client: fake.client, profile: profile(), profileUnavailable: false, ...over });
    return fake;
  }

  beforeEach(() => {
    statusRouteStorageGuard = true;
    getRequestContext.mockReset();
  });
  afterEach(() => {
    statusRouteStorageGuard = false;
  });

  it("answers 401 with a generic body and no-store when signed out or the account is deleting", async () => {
    getRequestContext.mockResolvedValue({ user: null, client: null, profile: null, profileUnavailable: false });
    const anonymous = await call(EXPORT);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("cache-control")).toBe("no-store");
    expect(Object.keys(await anonymous.json()).sort()).toEqual(["code", "correlationId", "message"]);

    signedIn([routeRow()], { profile: profile({ deleting_at: "2026-10-07T00:00:00Z" }) });
    expect((await call(EXPORT)).status).toBe(401);
    signedIn([routeRow()], { profile: null });
    expect((await call(EXPORT)).status).toBe(401);
  });

  it("answers 503 when the profile cannot be read, on DB error, or on private column row", async () => {
    signedIn([routeRow()], { profileUnavailable: true });
    const unavail = await call(EXPORT);
    expect(unavail.status).toBe(503);
    expect(await unavail.json()).toMatchObject({ code: "UNAVAILABLE" });

    signedIn({ error: true });
    const dbErr = await call(EXPORT);
    expect(dbErr.status).toBe(503);
    const dbErrText = await dbErr.text();
    expect(dbErrText).not.toContain(SENTINEL);
    expect(JSON.parse(dbErrText)).toMatchObject({ code: "UNAVAILABLE" });

    signedIn([routeRow({ object_key: `${OWNER}/export/${OTHER}`, snapshot: { title: SENTINEL } })]);
    const priv = await call(EXPORT);
    expect(priv.status).toBe(503);
    const privText = await priv.text();
    expect(privText).not.toContain(SENTINEL);
    expect(privText).not.toContain("object_key");
  });

  it("returns the owner's export with only the safe columns plus expired, never cached", async () => {
    const fake = signedIn([routeRow()]);
    const response = await call(EXPORT);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual([
      "attempt_count", "byte_size", "created_at", "cv_id", "cv_revision", "error_code", "expired", "expires_at", "finished_at", "id",
      "page_count", "purged_at", "revision", "snapshot_purged_at", "started_at", "status", "updated_at",
    ]);
    expect(body).toMatchObject({ id: EXPORT, status: "succeeded", expired: false, cv_revision: 4, page_count: 2 });
    expect(fake.eqCalls.map((c) => [c.column, c.value])).toEqual([["id", EXPORT], ["user_id", OWNER]]);
  });

  it("reports expired by 24h clock or purge only for succeeded exports", async () => {
    signedIn([routeRow({ expires_at: "2020-01-01T00:00:00Z" })]);
    expect((await (await call(EXPORT)).json()).expired).toBe(true);
    signedIn([routeRow({ purged_at: "2026-10-07T02:00:00Z" })]);
    expect((await (await call(EXPORT)).json()).expired).toBe(true);
    signedIn([routeRow({ status: "queued", attempt_count: 0, page_count: null, byte_size: null, started_at: null, finished_at: null, expires_at: null })]);
    expect((await (await call(EXPORT)).json()).expired).toBe(false);
  });

  it("answers the same localized 404 for foreign, missing, or malformed id with distinct correlationId", async () => {
    signedIn([]);
    const bodies: Record<string, unknown>[] = [];
    for (const id of [EXPORT, OTHER, "not-a-uuid", "../../x", "4444"]) {
      const response = await call(id);
      expect(response.status, id).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const text = await response.text();
      expect(text).not.toContain(SENTINEL);
      expect(text).not.toContain(EXPORT);
      bodies.push(JSON.parse(text) as Record<string, unknown>);
    }
    expect(bodies[0]).toMatchObject({ code: "EXPORT_NOT_FOUND", message: "This export is no longer available." });
    for (const body of bodies) {
      expect(Object.keys(body).sort()).toEqual(["code", "correlationId", "message"]);
      expect({ ...body, correlationId: null }).toEqual({ ...bodies[0], correlationId: null });
    }
    expect(new Set(bodies.map((body) => body.correlationId)).size).toBe(bodies.length);

    signedIn([], { profile: profile({ locale: "id" }) });
    expect(await (await call(EXPORT)).json()).toMatchObject({ code: "EXPORT_NOT_FOUND", message: "Ekspor ini sudah tidak tersedia." });
  });
});

describe("T21 export worker", () => {
  const WORKER_USER = "11111111-1111-4111-8111-111111111111";
  const NAME = "Siti Nurhaliza Ç. Ñuñez";
  const fake: PdfRenderer = new ExplicitTestFakePdfRenderer();

  const snapshotOf = (locale: "en" | "id" = "id") => {
    const { document, items } = richCvFixture(locale);
    return exportSnapshotFrom(document, items);
  };
  const job = (overrides: Partial<ExportJob> = {}): ExportJob => ({
    id: randomUUID(), user_id: WORKER_USER, cv_revision: 1, attempt_count: 1, attempt_token: randomUUID(), ...overrides,
  });

  type Calls = {
    complete: { exportId: string; attemptToken: string; objectKey: string; pageCount: number; byteSize: number }[];
    fail: { exportId: string; attemptToken: string; errorCode: string }[];
    uploads: { key: string; size: number; contentType: string; metadata: Record<string, string> }[];
    removed: string[];
    cleanupRetry: { errorCode: string; nextAttemptAt: string }[];
    cleanupFail: string[];
    cleanupComplete: string[];
    housekeeping: string[];
  };
  type Setup = {
    jobs?: ExportJob[];
    input?: (job: ExportJob) => { snapshot: unknown; cv_revision: number } | null;
    complete?: (call: Calls["complete"][number]) => string | Promise<string>;
    failResult?: boolean;
    cleanups?: ExportCleanupJob[];
    metadata?: (key: string, removed: boolean) => unknown | null;
    uploadError?: boolean;
    removeError?: boolean;
    expired?: number;
    redacted?: number;
    orphans?: number;
  };

  function harness(setup: Setup = {}) {
    const calls: Calls = { complete: [], fail: [], uploads: [], removed: [], cleanupRetry: [], cleanupFail: [], cleanupComplete: [], housekeeping: [] };
    const jobs = setup.jobs ?? [job()];
    const database: ExportWorkerDatabase = {
      async expireCvExports(limit) { calls.housekeeping.push(`expire:${limit}`); return setup.expired ?? 0; },
      async redactCvExportSnapshots(limit) { calls.housekeeping.push(`redact:${limit}`); return setup.redacted ?? 0; },
      async reconcileOrphanExportObjects(minAge, limit) { calls.housekeeping.push(`orphans:${minAge}:${limit}`); return setup.orphans ?? 0; },
      async claimCvExportJobs(limit) { calls.housekeeping.push(`claim:${limit}`); return jobs; },
      async getCvExportInput(exportId) {
        const found = jobs.find((candidate) => candidate.id === exportId)!;
        return setup.input ? setup.input(found) : { snapshot: snapshotOf(), cv_revision: found.cv_revision };
      },
      async completeCvExport(input) {
        calls.complete.push(input);
        return setup.complete ? setup.complete(input) : "succeeded";
      },
      async failCvExport(exportId, attemptToken, errorCode) { calls.fail.push({ exportId, attemptToken, errorCode }); return setup.failResult ?? true; },
      async claimExportCleanupJobs() { return setup.cleanups ?? []; },
      async completeExportCleanupJob(jobId) { calls.cleanupComplete.push(jobId); return true; },
      async retryExportCleanupJob(input) { calls.cleanupRetry.push({ errorCode: input.errorCode, nextAttemptAt: input.nextAttemptAt }); return true; },
      async failExportCleanupJob(_jobId, _token, errorCode) { calls.cleanupFail.push(errorCode); return true; },
    };
    const storage: ExportWorkerStorage = {
      async uploadObject(key, bytes, options) {
        if (setup.uploadError) throw new Error("boom WP-SECRET-STORAGE");
        calls.uploads.push({ key, size: bytes.byteLength, contentType: options.contentType, metadata: options.metadata });
      },
      async getObjectMetadata(key) {
        return setup.metadata ? setup.metadata(key, calls.removed.includes(key)) : (calls.removed.includes(key) ? null : { size: 1 });
      },
      async removeObject(key) {
        if (setup.removeError) throw new Error("boom");
        calls.removed.push(key);
      },
    };
    return { calls, database, storage };
  }

  const rendererReturning = (result: PdfRenderResult, htmlSink: string[] = []): PdfRenderer => ({
    kind: "fake",
    async render(html) { htmlSink.push(html); return result; },
  });
  const pdfBytes = (size = 64) => {
    const bytes = new Uint8Array(size);
    bytes.set(new TextEncoder().encode("%PDF-1.4\n"));
    return bytes;
  };
  const parseReturning = (result: ParseResult) => async (_kind: ParseKind, _bytes: Uint8Array): Promise<ParseResult> => result;
  const options = (h: ReturnType<typeof harness>, overrides: Partial<ExportWorkerOptions> = {}): ExportWorkerOptions => ({
    database: h.database, storage: h.storage, renderer: fake, parse: parseInThread, now: () => new Date("2026-10-06T12:00:00Z"), ...overrides,
  });

  describe("success path", () => {
    it("claims, reads only the snapshot, renders, verifies, uploads under the attempt key and completes", async () => {
      const claimed = job();
      const h = harness({ jobs: [claimed] });
      const summary = await runExportWorkerOnce(options(h));
      expect(summary).toMatchObject({ exportJobsClaimed: 1, exportSucceeded: 1, exportStale: 0, exportFailed: {} });
      expect(h.calls.uploads).toHaveLength(1);
      const upload = h.calls.uploads[0]!;
      expect(upload.key).toBe(`${WORKER_USER}/export/${claimed.attempt_token}`);
      expect(upload.contentType).toBe("application/pdf");
      expect(JSON.stringify(upload.metadata)).not.toContain(NAME);
      expect(h.calls.complete).toEqual([{
        exportId: claimed.id, attemptToken: claimed.attempt_token, objectKey: upload.key, pageCount: 1, byteSize: upload.size,
      }]);
      expect(h.calls.fail).toEqual([]);
      expect(h.calls.removed).toEqual([]);
    });

    it("renders the HTML of the stored snapshot, never anything read later", async () => {
      const html: string[] = [];
      const h = harness();
      const renderer: PdfRenderer = { kind: "fake", async render(source, signal) { html.push(source); return fake.render(source, signal); } };
      await runExportWorkerOnce(options(h, { renderer, parse: parseReturning({ status: "ok", text: NAME, pageCount: 1 }) }));
      expect(html).toHaveLength(1);
      expect(html[0]).toContain("<h1>Siti Nurhaliza Ç. Ñuñez</h1>");
      expect(html[0]).toContain("Bullet yang ditulis ulang");
      expect(html[0]).toContain('<html lang="id">');
    });

    it("runs housekeeping before claiming, rejects invalid limits, and calls onRendered before complete", async () => {
      const h = harness({ jobs: [], expired: 2, redacted: 4, orphans: 3 });
      const summary = await runExportWorkerOnce(options(h, { claimLimit: 2, housekeepingLimit: 7, orphanMinAgeSeconds: 1800 }));
      expect(h.calls.housekeeping).toEqual(["expire:7", "redact:7", "orphans:1800:7", "claim:2"]);
      expect(summary).toEqual({
        exportExpired: 2, exportSnapshotsRedacted: 4, exportOrphansQueued: 3, exportJobsClaimed: 0, exportSucceeded: 0, exportFailed: {}, exportStale: 0, exportErrored: 0,
        exportCleanupClaimed: 0, exportCleanupCompleted: 0, exportCleanupRetried: 0,
      });

      await expect(runExportWorkerOnce(options(h, { claimLimit: 0 }))).rejects.toThrow("INVALID_WORKER_CLAIM_LIMIT");
      await expect(runExportWorkerOnce(options(h, { claimLimit: 11 }))).rejects.toThrow("INVALID_WORKER_CLAIM_LIMIT");
      await expect(runExportWorkerOnce(options(h, { housekeepingLimit: 0 }))).rejects.toThrow("INVALID_WORKER_HOUSEKEEPING_LIMIT");
      await expect(runExportWorkerOnce(options(h, { housekeepingLimit: 101 }))).rejects.toThrow("INVALID_WORKER_HOUSEKEEPING_LIMIT");

      const order: string[] = [];
      const hOrder = harness();
      const original = hOrder.database.completeCvExport;
      hOrder.database.completeCvExport = async (input) => { order.push("complete"); return original(input); };
      await runExportWorkerOnce(options(hOrder, {
        parse: parseReturning({ status: "ok", text: NAME, pageCount: 1 }),
        onRendered: () => { order.push("rendered"); },
      }));
      expect(order).toEqual(["rendered", "complete"]);
    });
  });

  describe("failures keep the CV and use safe codes", () => {
    const failedWith = async (h: ReturnType<typeof harness>, overrides: Partial<ExportWorkerOptions> = {}) => {
      const summary = await runExportWorkerOnce(options(h, overrides));
      expect(h.calls.complete).toEqual([]);
      return summary;
    };

    it("fails invalid snapshots, mismatched revision, or missing name without rendering", async () => {
      const html: string[] = [];
      const h = harness({ input: (found) => ({ snapshot: { ...snapshotOf(), evidence: ["x"] }, cv_revision: found.cv_revision }) });
      const summary = await failedWith(h, { renderer: rendererReturning({ status: "ok", pdf: pdfBytes() }, html) });
      expect(h.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_SNAPSHOT_INVALID"]);
      expect(summary.exportFailed).toEqual({ EXPORT_SNAPSHOT_INVALID: 1 });
      expect(html).toEqual([]);

      const mismatch = harness({ input: (found) => ({ snapshot: snapshotOf(), cv_revision: found.cv_revision + 1 }) });
      await failedWith(mismatch);
      expect(mismatch.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_SNAPSHOT_INVALID"]);

      const nameless = exportSnapshotFrom(documentRow({ profile_snapshot: { display_name: " " } }), graduateItems());
      const hName = harness({ input: (found) => ({ snapshot: nameless, cv_revision: found.cv_revision }) });
      await failedWith(hName);
      expect(hName.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_SNAPSHOT_INVALID"]);
    });

    it("treats missing input as stale and ignores malformed claim or non-UUID user", async () => {
      const html: string[] = [];
      const missing = harness({ input: () => null });
      const summary = await failedWith(missing, { renderer: rendererReturning({ status: "ok", pdf: pdfBytes() }, html) });
      expect(summary).toMatchObject({ exportJobsClaimed: 1, exportStale: 1, exportSucceeded: 0 });
      expect(missing.calls.fail).toEqual([]);
      expect(html).toEqual([]);

      const malformed = harness({ jobs: [job({ id: "nope" }), job({ attempt_token: "nope" })] });
      const malSummary = await runExportWorkerOnce(options(malformed, { claimLimit: 2 }));
      expect(malSummary).toMatchObject({ exportJobsClaimed: 2, exportStale: 2 });
      expect(malformed.calls.fail).toEqual([]);
      expect(malformed.calls.uploads).toEqual([]);

      const foreignUser = harness({ jobs: [job({ user_id: "not-a-uuid" })] });
      await runExportWorkerOnce(options(foreignUser));
      expect(foreignUser.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_SNAPSHOT_INVALID"]);
    });

    it.each(["RENDERER_UNAVAILABLE", "RENDERER_TIMEOUT", "EXPORT_RENDER_INVALID"] as const)("passes the renderer code %s through", async (code) => {
      const h = harness();
      const summary = await failedWith(h, { renderer: rendererReturning({ status: "error", code }) });
      expect(h.calls.fail.map((call) => call.errorCode)).toEqual([code]);
      expect(summary.exportFailed).toEqual({ [code]: 1 });
      expect(h.calls.uploads).toEqual([]);
    });

    it("rejects bad PDF output, > 20 pages, missing name, and parser failure", async () => {
      for (const pdf of [new TextEncoder().encode("<html>no</html>"), new Uint8Array(0), pdfBytes(CV_EXPORT_MAX_BYTES + 1)]) {
        const h = harness();
        await failedWith(h, { renderer: rendererReturning({ status: "ok", pdf }), parse: parseReturning({ status: "ok", text: NAME, pageCount: 1 }) });
        expect(h.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_RENDER_INVALID"]);
        expect(h.calls.uploads).toEqual([]);
      }

      const ok = harness();
      await runExportWorkerOnce(options(ok, { renderer: rendererReturning({ status: "ok", pdf: pdfBytes() }), parse: parseReturning({ status: "ok", text: NAME, pageCount: 20 }) }));
      expect(ok.calls.complete[0]!.pageCount).toBe(20);
      const tooLong = harness();
      const summary = await failedWith(tooLong, { renderer: rendererReturning({ status: "ok", pdf: pdfBytes() }), parse: parseReturning({ status: "ok", text: NAME, pageCount: 21 }) });
      expect(tooLong.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_TOO_LONG"]);
      expect(summary.exportFailed).toEqual({ EXPORT_TOO_LONG: 1 });

      const noName = harness();
      await failedWith(noName, { renderer: rendererReturning({ status: "ok", pdf: pdfBytes() }), parse: parseReturning({ status: "ok", text: "Pengalaman\nProyek", pageCount: 1 }) });
      expect(noName.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_RENDER_INVALID"]);
      const broken = harness();
      await failedWith(broken, { renderer: rendererReturning({ status: "ok", pdf: pdfBytes() }), parse: parseReturning({ status: "error", code: "CORRUPT_FILE" }) });
      expect(broken.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_RENDER_INVALID"]);
    });

    it("handles wrapped/normalized names and non-Latin radicals with heading fallback (RV1)", async () => {
      const h = harness();
      await runExportWorkerOnce(options(h, {
        renderer: rendererReturning({ status: "ok", pdf: pdfBytes() }),
        parse: parseReturning({ status: "ok", text: "Siti\nNurhaliza   Ç.  Ñuñez\nPengalaman", pageCount: 1 }),
      }));
      expect(h.calls.complete).toHaveLength(1);

      const snapshot = exportSnapshotFrom(documentRow({ profile_snapshot: { ...documentRow().profile_snapshot, display_name: "李小龙" } }), graduateItems());
      const headings = buildExportRenderModel(cvExportSnapshotSchema.parse(snapshot)).sections
        .filter((section) => section.entries.some((entry) => !entry.deleted))
        .map((section) => section.heading);
      expect(headings.length).toBeGreaterThan(0);
      const input = (found: ExportJob) => ({ snapshot, cv_revision: found.cv_revision });

      const accepted = harness({ input });
      await runExportWorkerOnce(options(accepted, {
        renderer: rendererReturning({ status: "ok", pdf: pdfBytes() }),
        parse: parseReturning({ status: "ok", text: ["李⼩⻰", ...headings].join("\n"), pageCount: 1 }),
      }));
      expect(accepted.calls.fail).toEqual([]);
      expect(accepted.calls.complete).toHaveLength(1);

      const missing = harness({ input });
      await failedWith(missing, {
        renderer: rendererReturning({ status: "ok", pdf: pdfBytes() }),
        parse: parseReturning({ status: "ok", text: ["李⼩⻰", ...headings.slice(1)].join("\n"), pageCount: 1 }),
      });
      expect(missing.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_RENDER_INVALID"]);
    });

    it("handles storage errors, stale/deleting cleanup, completion throw, stale fail count, and multi-job isolation", async () => {
      const parseOk = parseReturning({ status: "ok", text: NAME, pageCount: 1 });
      const uploadErr = harness({ uploadError: true });
      const uploadSummary = await failedWith(uploadErr, { parse: parseOk });
      expect(uploadErr.calls.fail.map((call) => call.errorCode)).toEqual(["STORAGE_UNAVAILABLE"]);
      expect(uploadSummary.exportFailed).toEqual({ STORAGE_UNAVAILABLE: 1 });

      const stale = harness({ complete: () => "stale" });
      const staleSummary = await runExportWorkerOnce(options(stale, { parse: parseOk }));
      expect(staleSummary).toMatchObject({ exportSucceeded: 0, exportStale: 1 });
      expect(stale.calls.removed).toEqual([stale.calls.uploads[0]!.key]);

      const deleting = harness({ complete: () => "failed:ACCOUNT_DELETING" });
      const deletingSummary = await runExportWorkerOnce(options(deleting, { parse: parseOk }));
      expect(deletingSummary.exportFailed).toEqual({ ACCOUNT_DELETING: 1 });
      expect(deleting.calls.removed).toEqual([deleting.calls.uploads[0]!.key]);

      const completeErr = harness({ complete: () => { throw new Error("network WP-SECRET"); } });
      const errSummary = await runExportWorkerOnce(options(completeErr, { parse: parseOk }));
      expect(errSummary).toMatchObject({ exportJobsClaimed: 1, exportErrored: 1, exportSucceeded: 0 });
      expect(completeErr.calls.removed).toEqual([]);
      expect(JSON.stringify(errSummary)).not.toContain("WP-SECRET");

      const staleFail = harness({ failResult: false });
      const staleFailSummary = await runExportWorkerOnce(options(staleFail, { renderer: rendererReturning({ status: "error", code: "RENDERER_UNAVAILABLE" }) }));
      expect(staleFailSummary).toMatchObject({ exportStale: 1, exportFailed: {} });

      const first = job();
      const second = job();
      const isolated = harness({ jobs: [first, second] });
      let calls = 0;
      const renderer: PdfRenderer = {
        kind: "fake",
        async render(html, signal) {
          calls += 1;
          return calls === 1 ? { status: "error", code: "RENDERER_TIMEOUT" } : fake.render(html, signal);
        },
      };
      const isoSummary = await runExportWorkerOnce(options(isolated, { renderer, parse: parseOk, claimLimit: 2 }));
      expect(isoSummary).toMatchObject({ exportJobsClaimed: 2, exportSucceeded: 1, exportFailed: { RENDERER_TIMEOUT: 1 } });
      expect(isolated.calls.complete.map((call) => call.exportId)).toEqual([second.id]);
    });
  });

  describe("real parser and fake renderer", () => {
    it.concurrent("verifies a short CV that the import parser would call scanned", async () => {
      const short = exportSnapshotFrom(documentRow({ profile_snapshot: { display_name: "Ani", headline: null, summary: null } }), graduateItems().slice(4));
      const h = harness({ input: (found) => ({ snapshot: short, cv_revision: found.cv_revision }) });
      const summary = await runExportWorkerOnce(options(h));
      expect(summary.exportSucceeded).toBe(1);
      expect(h.calls.complete[0]!.pageCount).toBe(1);
    });

    it.concurrent("fails a document over 20 pages with EXPORT_TOO_LONG", async () => {
      const lines = Array.from({ length: 1100 }, (_, n) => `Baris ${n}`);
      const renderer: PdfRenderer = { kind: "fake", async render(_html, signal) { return fake.render(`<p>${NAME}</p>${lines.map((line) => `<p>${line}</p>`).join("")}`, signal); } };
      const h = harness();
      const summary = await runExportWorkerOnce(options(h, { renderer }));
      expect(h.calls.fail.map((call) => call.errorCode)).toEqual(["EXPORT_TOO_LONG"]);
      expect(summary.exportFailed).toEqual({ EXPORT_TOO_LONG: 1 });
    });
  });

  describe("cleanup & summary hygiene", () => {
    const key = `${WORKER_USER}/export/${randomUUID()}`;
    const cleanup = (overrides: Partial<ExportCleanupJob> = {}): ExportCleanupJob => ({
      id: randomUUID(), user_id: WORKER_USER, object_key: key, attempt_count: 1, attempt_token: randomUUID(), ...overrides,
    });

    it("removes objects, handles missing objects, retries on failure, and rejects invalid keys", async () => {
      const claimed = cleanup();
      const removed = harness({ jobs: [], cleanups: [claimed] });
      const summary = await runExportWorkerOnce(options(removed));
      expect(removed.calls.removed).toEqual([key]);
      expect(removed.calls.cleanupComplete).toEqual([claimed.id]);
      expect(summary).toMatchObject({ exportCleanupClaimed: 1, exportCleanupCompleted: 1, exportCleanupRetried: 0 });

      const gone = harness({ jobs: [], cleanups: [cleanup()], metadata: () => null });
      await runExportWorkerOnce(options(gone));
      expect(gone.calls.removed).toEqual([]);
      expect(gone.calls.cleanupComplete).toHaveLength(1);

      const stuck = harness({ jobs: [], cleanups: [cleanup()], metadata: () => ({ size: 1 }) });
      const stuckSummary = await runExportWorkerOnce(options(stuck));
      expect(stuck.calls.cleanupRetry.map((call) => call.errorCode)).toEqual(["OBJECT_DELETE_UNVERIFIED"]);
      expect(stuck.calls.cleanupRetry[0]!.nextAttemptAt).toBe("2026-10-06T12:00:01.000Z");
      expect(stuckSummary.exportCleanupRetried).toBe(1);

      const down = harness({ jobs: [], cleanups: [cleanup({ attempt_count: 3 })], removeError: true });
      await runExportWorkerOnce(options(down));
      expect(down.calls.cleanupRetry.map((call) => call.errorCode)).toEqual(["STORAGE_UNAVAILABLE"]);
      expect(down.calls.cleanupRetry[0]!.nextAttemptAt).toBe("2026-10-06T12:00:04.000Z");

      for (const bad of [cleanup({ object_key: `${WORKER_USER}/import/${randomUUID()}` }), cleanup({ user_id: randomUUID() })]) {
        const invalid = harness({ jobs: [], cleanups: [bad] });
        await runExportWorkerOnce(options(invalid));
        expect(invalid.calls.cleanupFail).toEqual(["INVALID_OBJECT_KEY"]);
        expect(invalid.calls.removed).toEqual([]);
      }
    });

    it("never carries CV text, names, object keys or tokens in summary", async () => {
      const claimed = job();
      const h = harness({ jobs: [claimed], complete: () => "stale" });
      const summary = await runExportWorkerOnce(options(h, { parse: parseReturning({ status: "ok", text: NAME, pageCount: 1 }) }));
      const text = JSON.stringify(summary);
      for (const secret of [NAME, "Siti", "Bullet", claimed.attempt_token, claimed.id, WORKER_USER, "/export/", ".pdf"]) {
        expect(text).not.toContain(secret);
      }
    });
  });
});
