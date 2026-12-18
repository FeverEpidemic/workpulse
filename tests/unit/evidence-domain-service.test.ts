import { createHash, randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/context", () => ({ getRequestContext: vi.fn(async () => ({ user: null, profile: null })) }));
vi.mock("@/server/supabase/admin", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("@/server/supabase/config", () => ({ getTrustedSiteUrl: () => "http://127.0.0.1:3000" }));

import { toPublicEvidenceRecord, type EvidenceRecord } from "@/features/evidence/contracts";
import { describeEvidenceFailure, EvidenceAttachments, EVIDENCE_POLL_DELAYS, evidenceItemActions } from "@/features/evidence/evidence-attachments";
import { createEvidenceService } from "@/features/evidence/evidence-service";
import { inspectEvidenceBytes, readBoundedBody } from "@/features/evidence/file-inspection";
import { evidenceHttp, evidenceJson } from "@/features/evidence/http";
import { getRequestContext } from "@/server/auth/context";
import type { StorageAdapter } from "@/server/storage/adapter";
import type { EvidenceRepository } from "@/server/storage/evidence-repository";
import { runEvidenceWorkerOnce, type EvidenceScanJob, type EvidenceWorkerDatabase, type EvidenceWorkerStorage } from "../../workers/evidence-worker.ts";
import { docxFixture, DOCX_MIME, zipFixture } from "../evidence-fixtures";

describe("Evidence attachment controls", () => {
  function failure(code: string | undefined, serverMessage?: string) {
    return Object.assign(new Error("Evidence request failed"), { code, serverMessage });
  }

  it("limits each action to its supported lifecycle state and parent", () => {
    expect(evidenceItemActions("uploading", "activity", true)).toEqual({ download: false, retry: false, remove: true, move: false });
    expect(evidenceItemActions("scanning", "activity", true)).toEqual({ download: false, retry: false, remove: true, move: false });
    expect(evidenceItemActions("ready", "activity", true)).toEqual({ download: true, retry: false, remove: true, move: true });
    expect(evidenceItemActions("ready", "achievement", true)).toEqual({ download: true, retry: false, remove: true, move: false });
    expect(evidenceItemActions("failed", "activity", true)).toEqual({ download: false, retry: true, remove: true, move: false });
    expect(evidenceItemActions("deleting", "project", true)).toEqual({ download: false, retry: false, remove: false, move: false });
  });

  it("uses a bounded poll schedule", () => {
    expect(EVIDENCE_POLL_DELAYS).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000]);
  });

  it("renders a labelled, keyboard reachable attachment control", () => {
    const html = renderToStaticMarkup(
      createElement(EvidenceAttachments, { locale: "en", parentKind: "activity", parentId: "activity-1", expectedParentRevision: 2 }),
    );

    expect(html).toContain('aria-labelledby="evidence-heading"');
    expect(html).toContain('aria-label="Choose an evidence file"');
    expect(html).toContain('type="file"');
    expect(html).toContain('role="status"');
    expect(html).toContain("Loading evidence");
  });

  it("surfaces actionable server errors instead of generic retry copy", () => {
    const full = describeEvidenceFailure("en", failure("EVIDENCE_SLOT_LIMIT", "This record already has the maximum number of evidence files."), "evidence.reserveFailed");
    expect(full).toEqual({ message: "This record already has the maximum number of evidence files.", stale: false });
    const quota = describeEvidenceFailure("id", failure("EVIDENCE_QUOTA_EXCEEDED", "Unggahan ini akan melewati batas penyimpanan bukti."), "evidence.reserveFailed");
    expect(quota.message).toBe("Unggahan ini akan melewati batas penyimpanan bukti.");
  });

  it("flags conflicts as stale so the host reloads revisions", () => {
    expect(describeEvidenceFailure("en", failure("CONFLICT"), "evidence.moveFailed")).toMatchObject({ stale: true });
  });

  it("falls back to local copy for network failures and unlisted codes", () => {
    expect(describeEvidenceFailure("en", new TypeError("Failed to fetch"), "evidence.reserveFailed").message)
      .toBe("The file could not be added. Check your connection and choose the file again.");
    expect(describeEvidenceFailure("en", failure("IDEMPOTENCY_CONFLICT", "internal detail"), "evidence.moveFailed").message)
      .toBe("This file could not be moved. Refresh and try again.");
  });
});

describe("evidence file safety", () => {
  it("accepts a bounded DOCX package but rejects generic ZIP and traversal entries", () => {
    expect(inspectEvidenceBytes(docxFixture())).toBe(DOCX_MIME);
    expect(() => inspectEvidenceBytes(zipFixture({ "text.txt": "not a document" }))).toThrow();
    expect(() => inspectEvidenceBytes(docxFixture({ "../escape": "invalid" }))).toThrow();
  });

  it("rejects damaged ZIP payloads and excessive uncompressed data", () => {
    const corrupt = docxFixture();
    corrupt[80] = corrupt[80]! ^ 0xff;
    expect(() => inspectEvidenceBytes(corrupt)).toThrow();
    expect(() => inspectEvidenceBytes(docxFixture({ "large.txt": "x".repeat(51 * 1024 * 1024) }))).toThrow();
  });

  it("rejects oversize and mismatched streams before accepting bytes", async () => {
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(11)); c.close(); } });
    await expect(readBoundedBody(stream, 10)).rejects.toMatchObject({ code: "FILE_SIZE_MISMATCH" });
    await expect(readBoundedBody(null, 10 * 1024 * 1024 + 1)).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("bounds an upload that never finishes", async () => {
    const stream = new ReadableStream<Uint8Array>();
    await expect(readBoundedBody(stream, 1, 20)).rejects.toMatchObject({ code: "FILE_SIZE_MISMATCH" });
  });
});

describe("evidence HTTP boundary", () => {
  it("rejects cross-origin mutation before reading session or invoking service", async () => {
    const action = vi.fn();
    vi.mocked(getRequestContext).mockClear();
    const response = await evidenceHttp(new Request("http://127.0.0.1:3000/api/evidence", { method: "POST", headers: { origin: "https://foreign.test" } }), true, action);
    expect(response.status).toBe(400);
    expect(action).not.toHaveBeenCalled();
    expect(getRequestContext).not.toHaveBeenCalled();
  });

  it("returns safe correlated auth error with no-cache", async () => {
    const response = await evidenceHttp(new Request("http://127.0.0.1:3000/api/evidence"), false, vi.fn());
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ code: "AUTH_REQUIRED", correlationId: expect.any(String) });
  });

  it("rejects metadata over 4 KiB and non-JSON bodies", async () => {
    await expect(evidenceJson(new Request("http://localhost", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "a".repeat(4096) }) }))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(evidenceJson(new Request("http://localhost", { method: "POST", body: "{}" }))).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("Evidence lifecycle service", () => {
  const ownerId = "11111111-1111-4111-8111-111111111111";
  const activityId = "22222222-2222-4222-8222-222222222222";
  const achievementId = "33333333-3333-4333-8333-333333333333";
  const evidenceId = "44444444-4444-4444-8444-444444444444";

  const source: EvidenceRecord = {
    id: evidenceId, userId: ownerId, parentKind: "activity", parentId: activityId,
    filename: "proof.pdf", contentType: "application/pdf", expectedBytes: 100, actualBytes: 100,
    sha256: "a".repeat(64), objectKey: `${ownerId}/evidence/${evidenceId}`, status: "ready",
    revision: 3, parentRevision: 1, reservationExpiresAt: null, createdAt: "2026-09-25T00:00:00.000Z",
    updatedAt: "2026-09-25T00:01:00.000Z", failureCode: null, scanJobId: achievementId,
  };

  function makeService(repository: Partial<EvidenceRepository>) {
    return createEvidenceService({
      repository: repository as EvidenceRepository,
      storage: {} as StorageAdapter,
      resolveActor: async () => ({ id: ownerId }),
    });
  }

  it("lists only records matching the requested owner and exact direct parent", async () => {
    const list = vi.fn(async () => [source]);
    const service = makeService({ list });
    const result = await service.list("activity", activityId);
    expect(list).toHaveBeenCalledWith(ownerId, "activity", activityId);
    expect(result).toEqual([source]);
    const publicRecord = toPublicEvidenceRecord(result[0]!);
    expect(publicRecord).not.toHaveProperty("userId");
    expect(publicRecord).not.toHaveProperty("objectKey");
    expect(publicRecord).not.toHaveProperty("sha256");
  });

  it("passes the authenticated owner and optimistic revisions to the move repository call", async () => {
    const moveToAchievement = vi.fn(async () => ({ ...source, parentKind: "achievement" as const, parentId: achievementId, parentRevision: 4, revision: 4 }));
    const service = makeService({ moveToAchievement });
    const result = await service.moveToAchievement(evidenceId, { targetAchievementId: achievementId, expectedRevision: 3, expectedTargetRevision: 4 });
    expect(moveToAchievement).toHaveBeenCalledWith(ownerId, evidenceId, { targetAchievementId: achievementId, expectedRevision: 3, expectedTargetRevision: 4 });
    expect(result.parentId).toBe(achievementId);
    await expect(service.moveToAchievement(evidenceId, { targetAchievementId: achievementId, expectedRevision: 3, expectedTargetRevision: -1 })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(moveToAchievement).toHaveBeenCalledTimes(1);
  });
});

describe("evidence worker fences", () => {
  function harness() {
    const bytes = Buffer.from("%PDF-1.7\nfixture\n");
    const user = randomUUID();
    const evidence = randomUUID();
    const job: EvidenceScanJob = {
      id: randomUUID(), user_id: user, evidence_id: evidence, object_key: `${user}/evidence/${evidence}`,
      expected_bytes: bytes.length, content_type: "application/pdf", sha256: createHash("sha256").update(bytes).digest("hex"),
      attempt_count: 1, attempt_token: randomUUID(), lease_expires_at: new Date(Date.now() + 120_000).toISOString(),
    };
    const database = {
      isEvidenceScanCurrent: vi.fn(async () => true),
      claimEvidenceScanJobs: vi.fn(async () => [job]),
      completeEvidenceScanJob: vi.fn(async () => true),
      retryEvidenceScanJob: vi.fn(async () => true),
      claimEvidenceCleanupJobs: vi.fn(async () => []),
      completeEvidenceCleanupJob: vi.fn(async () => true),
      failEvidenceCleanupJob: vi.fn(async () => true),
      retryEvidenceCleanupJob: vi.fn(async () => true),
      expireEvidenceUploads: vi.fn(async () => 0),
      reconcileOrphanEvidenceObjects: vi.fn(async () => 0),
    } satisfies EvidenceWorkerDatabase;
    const storage = {
      downloadObject: vi.fn(async () => bytes),
      getObjectMetadata: vi.fn(async (): Promise<unknown | null> => null),
      removeObject: vi.fn(async () => undefined),
    } satisfies EvidenceWorkerStorage;
    const scanner = { scan: vi.fn(async () => ({ status: "clean" as const })) };
    return { job, database, storage, scanner };
  }

  it("does not read or scan after source/account becomes unavailable", async () => {
    const h = harness();
    h.database.isEvidenceScanCurrent.mockResolvedValue(false);
    expect((await runEvidenceWorkerOnce(h)).scanJobsRejected).toBe(1);
    expect(h.storage.downloadObject).not.toHaveBeenCalled();
    expect(h.scanner.scan).not.toHaveBeenCalled();
  });

  it("detects changed object bytes before calling scanner", async () => {
    const h = harness();
    h.storage.downloadObject.mockResolvedValue(Buffer.from("different bytes"));
    expect((await runEvidenceWorkerOnce(h)).scanJobsRejected).toBe(1);
    expect(h.scanner.scan).not.toHaveBeenCalled();
    expect(h.database.completeEvidenceScanJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "OBJECT_CONTENT_MISMATCH", attemptToken: h.job.attempt_token }));
  });

  it("rechecks authorization after download and before scanner submission", async () => {
    const h = harness();
    h.database.isEvidenceScanCurrent.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await runEvidenceWorkerOnce(h);
    expect(h.scanner.scan).not.toHaveBeenCalled();
  });

  it("persists transient retry and never reports stale completion as clean", async () => {
    const h = harness();
    const unavailable = { scan: async () => ({ status: "unavailable" as const, errorCode: "SCANNER_UNAVAILABLE" as const }) };
    expect((await runEvidenceWorkerOnce({ ...h, scanner: unavailable })).scanJobsRetried).toBe(1);
    expect(h.database.retryEvidenceScanJob).toHaveBeenCalledWith(expect.objectContaining({ attemptToken: h.job.attempt_token, errorCode: "SCANNER_UNAVAILABLE" }));
    h.database.completeEvidenceScanJob.mockResolvedValue(false);
    const stale = await runEvidenceWorkerOnce(h);
    expect(stale.scanJobsClean).toBe(0);
    expect(stale.staleCompletions).toBe(1);
  });

  it("requires confirmed object absence before cleanup completion", async () => {
    const h = harness();
    h.database.claimEvidenceScanJobs.mockResolvedValue([]);
    const database: EvidenceWorkerDatabase = { ...h.database, claimEvidenceCleanupJobs: async () => [h.job] };
    h.storage.getObjectMetadata.mockResolvedValue({ size: 1 });
    const result = await runEvidenceWorkerOnce({ ...h, database });
    expect(result.cleanupJobsRetried).toBe(1);
    expect(h.database.completeEvidenceCleanupJob).not.toHaveBeenCalled();
    expect(h.database.retryEvidenceCleanupJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "OBJECT_DELETE_UNVERIFIED" }));
  });
});
