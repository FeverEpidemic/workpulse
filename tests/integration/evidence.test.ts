import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { sha256Hex } from "@/features/evidence/file-inspection";
import { createClamAVScanner } from "@/server/storage/clamav-scanner";
import { resolveMalwareScanner } from "@/server/storage/malware-scanner";
import { SupabaseStorageAdapter } from "@/server/storage/supabase-storage-adapter";

import { runEvidenceWorkerOnce } from "../../workers/evidence-worker.ts";
import { createSupabaseEvidenceWorkerGateway } from "../../workers/supabase-evidence-gateway.ts";
import { docxFixture, DOCX_MIME } from "../evidence-fixtures";
import {
  createAccount,
  getAdmin,
  getAdminConfig,
  required,
  setupHarness,
  teardownHarness,
  type Account,
} from "./support/harness";

type Evidence = { id: string; revision: number; status: string; object_key: string };
type FileRow = {
  id: string;
  user_id: string;
  parent_kind: string;
  parent_id: string;
  parent_revision: number;
  status: string;
  revision: number;
  object_key: string;
  sha256: string | null;
  actual_bytes: number | null;
  scan_job_id: string | null;
  created_at: string;
  updated_at: string;
};
type RpcResult<T> = { data: T; error: { message: string } | null };

const MiB = 1024 * 1024;
const clamdHost = process.env["WORKPULSE_CLAMD_HOST"] ?? "127.0.0.1";
const clamdPort = Number(process.env["WORKPULSE_CLAMD_PORT"] ?? "13310");
const cleanBytes = Buffer.from("%PDF-1.7\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n");
const streamBody = (bytes: Uint8Array) =>
  new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } });

let gateway: ReturnType<typeof createSupabaseEvidenceWorkerGateway>;

async function rawRpc<T>(name: string, args: Record<string, unknown>): Promise<RpcResult<T>> {
  const client = getAdmin() as unknown as {
    rpc: (functionName: string, rpcArgs: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  };
  const result = await client.rpc(name, args);
  return { data: result.data as T, error: result.error as RpcResult<T>["error"] };
}

async function createProject(account: Account, title = "Evidence acceptance") {
  const result = await account.projects.createProject({
    operationKey: randomUUID(), title, description: null, userRole: null, outcome: null, status: "active",
    experienceId: null, startDate: null, startPrecision: null, endDate: null, endPrecision: null, isCurrent: false,
  });
  return result.projectId;
}

function reserveArgs(userId: string, parentId: string, parentKind: "project" | "activity" | "achievement" = "project", bytes = 20, key = randomUUID()) {
  return {
    p_user_id: userId, p_parent_kind: parentKind, p_parent_id: parentId, p_filename: "fixture.pdf",
    p_content_type: "application/pdf", p_expected_bytes: bytes, p_idempotency_key: key, p_expected_revision: 1,
  };
}

async function reserve(userId: string, parentId: string, parentKind: "project" | "activity" | "achievement" = "project", bytes = 20) {
  const { data, error } = await getAdmin().rpc("reserve_evidence_upload", reserveArgs(userId, parentId, parentKind, bytes));
  if (error || !data?.[0]) throw new Error(`Reservation failed: ${error?.message ?? "missing receipt"}`);
  return data[0] as Evidence;
}

async function getFile(userId: string, id: string) {
  const { data, error } = await getAdmin().rpc("get_evidence_file", { p_user_id: userId, p_evidence_id: id });
  if (error) throw new Error(`Evidence read failed: ${error.message}`);
  return data?.[0] as Evidence | undefined;
}

beforeAll(() => {
  setupHarness();
  gateway = createSupabaseEvidenceWorkerGateway(getAdminConfig());
});

afterAll(async () => teardownHarness());

describe("T10 real PostgreSQL evidence boundaries", () => {
  let owner: Account;
  let other: Account;

  beforeAll(async () => {
    owner = await createAccount("ev-bound-owner", { prefix: "evidence" });
    other = await createAccount("ev-bound-other", { prefix: "evidence" });
  });

  it("serializes competing last-slot uploads and preserves idempotency", async () => {
    const parent = await createProject(owner);
    await reserve(owner.id, parent);
    await reserve(owner.id, parent);
    const races = await Promise.all(Array.from({ length: 6 }, () => getAdmin().rpc("reserve_evidence_upload", reserveArgs(owner.id, parent))));
    expect(races.filter((r) => !r.error && r.data?.length === 1)).toHaveLength(1);
    expect(races.filter((r) => r.error?.message.includes("EVIDENCE_SLOT_LIMIT"))).toHaveLength(5);

    const freshParent = await createProject(owner);
    const args = reserveArgs(owner.id, freshParent);
    const first = await getAdmin().rpc("reserve_evidence_upload", args);
    const duplicate = await getAdmin().rpc("reserve_evidence_upload", args);
    expect(first.error).toBeNull();
    expect(duplicate.error).toBeNull();
    expect(duplicate.data?.[0]?.id).toBe(first.data?.[0]?.id);
    const changed = await getAdmin().rpc("reserve_evidence_upload", { ...args, p_expected_bytes: 21 });
    expect(changed.error?.message).toContain("IDEMPOTENCY_KEY_REUSED");
  });

  it("serializes the 50 MiB account boundary across different parents and returns failed quota", async () => {
    const quotaOwner = await createAccount("ev-quota", { prefix: "evidence" });
    const parents = await Promise.all(Array.from({ length: 4 }, () => createProject(quotaOwner, "Quota project")));
    await reserve(quotaOwner.id, parents[0]!, "project", 10 * MiB);
    await reserve(quotaOwner.id, parents[0]!, "project", 10 * MiB);
    await reserve(quotaOwner.id, parents[1]!, "project", 10 * MiB);
    await reserve(quotaOwner.id, parents[1]!, "project", 10 * MiB);
    const results = await Promise.all(
      parents.slice(2).map((p) => getAdmin().rpc("reserve_evidence_upload", reserveArgs(quotaOwner.id, p, "project", 10 * MiB))),
    );
    const success = results.find((r) => !r.error)?.data?.[0] as Evidence;
    expect(success).toBeDefined();
    expect(results.filter((r) => r.error?.message.includes("EVIDENCE_QUOTA_EXCEEDED"))).toHaveLength(1);
    const failed = await getAdmin().rpc("fail_evidence_upload", {
      p_user_id: quotaOwner.id, p_evidence_id: success.id, p_expected_revision: success.revision, p_error_code: "UPLOAD_FAILED",
    });
    expect(failed.error).toBeNull();
    expect((await reserve(quotaOwner.id, await createProject(quotaOwner, "After failed"), "project", 10 * MiB)).status).toBe("uploading");
  });

  it("rejects client lifecycle writes, foreign parents and cross-account reads", async () => {
    const parent = await createProject(owner);
    const file = await reserve(owner.id, parent);
    const ownRead = await owner.client.from("evidence_files").select("id").eq("id", file.id);
    expect(ownRead.error).toBeNull();
    expect(ownRead.data).toHaveLength(1);
    const foreignRead = await other.client.from("evidence_files").select("id").eq("id", file.id);
    expect(foreignRead.error).toBeNull();
    expect(foreignRead.data).toHaveLength(0);
    expect(await getFile(other.id, file.id)).toBeUndefined();
    const direct = await owner.client.rpc("reserve_evidence_upload", reserveArgs(owner.id, parent));
    expect(direct.error).not.toBeNull();
    const write = await owner.client.from("evidence_files").update({ status: "ready" }).eq("id", file.id);
    expect(write.error).not.toBeNull();
    expect((await getFile(owner.id, file.id))?.status).toBe("uploading");
    const foreignParent = await getAdmin().rpc("reserve_evidence_upload", reserveArgs(owner.id, await createProject(other, "Foreign parent")));
    expect(Boolean(foreignParent.error) || foreignParent.data?.length === 0).toBe(true);
  });

  it("guards finalize revision and actual bytes, then rejects clean completion from an invalid token", async () => {
    const file = await reserve(owner.id, await createProject(owner));
    const args = { p_user_id: owner.id, p_evidence_id: file.id, p_expected_revision: file.revision, p_actual_bytes: 20, p_verified_content_type: "application/pdf", p_sha256: "a".repeat(64) };
    expect((await getAdmin().rpc("finalize_evidence_upload", { ...args, p_expected_revision: 999 })).error?.message).toContain("STALE_REVISION");
    const mismatched = await reserve(owner.id, await createProject(owner));
    const invalidSize = await getAdmin().rpc("finalize_evidence_upload", { ...args, p_evidence_id: mismatched.id, p_actual_bytes: 21 });
    expect(invalidSize.error).toBeNull();
    expect(invalidSize.data?.[0]?.status).toBe("failed");
    const finalized = await getAdmin().rpc("finalize_evidence_upload", args);
    expect(finalized.error).toBeNull();
    expect(finalized.data?.[0]?.status).toBe("scanning");
    const repeated = await getAdmin().rpc("finalize_evidence_upload", args);
    expect(repeated.error).toBeNull();
    expect(repeated.data?.[0]?.id).toBe(file.id);
    const invalid = await getAdmin().rpc("complete_evidence_scan_job", {
      p_job_id: required(finalized.data?.[0]?.scan_job_id, finalized.error, "scan job"),
      p_attempt_token: randomUUID(),
      p_result: "clean",
    });
    expect(invalid.error).toBeNull();
    expect(invalid.data).toBe(false);
    expect((await getFile(owner.id, file.id))?.status).toBe("scanning");
  });

  it("blocks writes for deleting accounts and closes access when a parent is deleted", async () => {
    const deleting = await createAccount("ev-del", { prefix: "evidence" });
    const parent = await createProject(deleting);
    const file = await reserve(deleting.id, parent);
    const deletion = await deleting.client.rpc("delete_project", { p_project_id: parent, p_expected_revision: 1 });
    expect(deletion.error).toBeNull();
    expect(await getFile(deleting.id, file.id)).toBeUndefined();
    const remaining = await createProject(deleting);
    expect((await getAdmin().from("profiles").update({ deleting_at: new Date().toISOString() }).eq("id", deleting.id)).error).toBeNull();
    expect((await getAdmin().rpc("reserve_evidence_upload", reserveArgs(deleting.id, remaining))).error).not.toBeNull();
  });

  it("reclaims abandoned reservations without allowing a concurrent late finalize", async () => {
    const parent = await createProject(owner);
    const file = await reserve(owner.id, parent);
    await reserve(owner.id, parent);
    await reserve(owner.id, parent);
    execFileSync(
      "docker",
      ["exec", process.env["WORKPULSE_TEST_DB_CONTAINER"] ?? "supabase_db_WorkPulse", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `update public.evidence_files set reserved_until=now()-interval '1 minute' where id='${file.id}'::uuid`],
      { stdio: "pipe" },
    );
    const [sweep, finalize] = await Promise.all([
      getAdmin().rpc("expire_evidence_uploads", { p_limit: 100 }),
      getAdmin().rpc("finalize_evidence_upload", { p_user_id: owner.id, p_evidence_id: file.id, p_expected_revision: file.revision, p_actual_bytes: 20, p_verified_content_type: "application/pdf", p_sha256: "a".repeat(64) }),
    ]);
    expect(sweep.error).toBeNull();
    expect(Boolean(finalize.error) || finalize.data?.[0]?.status === "failed").toBe(true);
    expect((await reserve(owner.id, parent)).status).toBe("uploading");
    expect((await getFile(owner.id, file.id))?.status).not.toBe("ready");
  });

  it("serializes parent deletion racing reservation without an orphan canonical row", async () => {
    const parent = await createProject(owner);
    const [reservation, deletion] = await Promise.all([
      getAdmin().rpc("reserve_evidence_upload", reserveArgs(owner.id, parent)),
      owner.client.rpc("delete_project", { p_project_id: parent, p_expected_revision: 1 }),
    ]);
    expect(deletion.error).toBeNull();
    const rows = await getAdmin().from("evidence_files").select("id").eq("project_id", parent);
    expect(rows.error).toBeNull();
    expect(rows.data).toHaveLength(0);
    if (!reservation.error && reservation.data?.[0]) {
      expect(await getFile(owner.id, reservation.data[0].id)).toBeUndefined();
    }
  });
});

describe("T11 evidence listing and parent movement", () => {
  let owner: Account;
  let other: Account;

  beforeAll(async () => {
    owner = await createAccount("ev-life-owner", { prefix: "evidence-lifecycle" });
    other = await createAccount("ev-life-other", { prefix: "evidence-lifecycle" });
  });

  async function activity(acc: Account, rawText: string) {
    return acc.activities.createActivity({
      operationKey: randomUUID(), captureMode: "note", rawText, occurredOn: "2026-09-25",
      role: null, scope: null, outcome: null, experienceId: null, projectId: null,
    });
  }

  async function derivedAchievement(acc: Account, activityId: string) {
    return acc.achievements[0]!.createAchievement({ operationKey: randomUUID(), activityId, projectId: null, experienceId: null });
  }

  async function readyActivityFile(acc: Account, parentId: string) {
    const file = await reserve(acc.id, parentId, "activity");
    const finalized = await rawRpc<Array<{ scan_job_id: string }>>("finalize_evidence_upload", {
      p_user_id: acc.id, p_evidence_id: file.id, p_expected_revision: file.revision, p_actual_bytes: 20, p_verified_content_type: "application/pdf", p_sha256: "a".repeat(64),
    });
    const scanId = required(finalized.data?.[0]?.scan_job_id, finalized.error, "scan finalize");
    const claimed = await rawRpc<Array<{ id: string; attempt_token: string }>>("claim_evidence_scan_jobs", { p_limit: 100 });
    const job = required(claimed.data?.find((row) => row.id === scanId), claimed.error, "scan claim");
    const completed = await rawRpc<boolean>("complete_evidence_scan_job", { p_job_id: scanId, p_attempt_token: job.attempt_token, p_result: "clean" });
    if (completed.error || completed.data !== true) throw new Error("Evidence lifecycle setup failed: scan completion");
    return required((await rawRpc<FileRow[]>("get_evidence_file", { p_user_id: acc.id, p_evidence_id: file.id })).data?.[0], null, "ready evidence");
  }

  it("lists only exact direct children and hides cross-owner parent queries", async () => {
    const a = await activity(owner, "evidence list A");
    const b = await activity(owner, "evidence list B");
    const files = [await reserve(owner.id, a.activityId, "activity"), await reserve(owner.id, a.activityId, "activity")];
    const exact = await rawRpc<Array<{ id: string; created_at: string }>>("list_evidence_files", { p_user_id: owner.id, p_parent_kind: "activity", p_parent_id: a.activityId });
    expect(exact.error).toBeNull();
    expect(exact.data).toHaveLength(2);
    expect(exact.data).toEqual([...exact.data!].sort((left, right) => left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id)));
    expect(exact.data?.map((row) => row.id).sort()).toEqual(files.map((file) => file.id).sort());
    const unrelated = await rawRpc<Array<{ id: string }>>("list_evidence_files", { p_user_id: owner.id, p_parent_kind: "activity", p_parent_id: b.activityId });
    expect(unrelated.error).toBeNull();
    expect(unrelated.data).toEqual([]);
    const foreign = await rawRpc<Array<{ id: string }>>("list_evidence_files", { p_user_id: other.id, p_parent_kind: "activity", p_parent_id: a.activityId });
    expect(foreign.error).toBeNull();
    expect(foreign.data).toEqual([]);
  });

  it("moves ready evidence to the Activity's derived Achievement and preserves its immutable storage receipt", async () => {
    const source = await activity(owner, "move evidence source");
    const target = await derivedAchievement(owner, source.activityId);
    const file = await readyActivityFile(owner, source.activityId);
    const moved = await rawRpc<FileRow[]>("move_activity_evidence_to_achievement", {
      p_user_id: owner.id, p_evidence_id: file.id, p_target_achievement_id: target.achievementId,
      p_expected_revision: file.revision, p_expected_target_revision: target.revision,
    });
    expect(moved.error).toBeNull();
    expect(moved.data?.[0]).toMatchObject({
      parent_kind: "achievement", parent_id: target.achievementId, parent_revision: target.revision, revision: file.revision + 1,
      status: "ready", object_key: file.object_key, sha256: file.sha256, actual_bytes: file.actual_bytes, scan_job_id: file.scan_job_id, created_at: file.created_at,
    });
    const repeated = await rawRpc<FileRow[]>("move_activity_evidence_to_achievement", {
      p_user_id: owner.id, p_evidence_id: file.id, p_target_achievement_id: target.achievementId,
      p_expected_revision: file.revision, p_expected_target_revision: target.revision,
    });
    expect(Boolean(repeated.error) || repeated.data?.length === 0).toBe(true);
  });

  it("rejects stale revisions, a full destination, and a foreign Achievement without changing the source", async () => {
    const source = await activity(owner, "move evidence rejection source");
    const target = await derivedAchievement(owner, source.activityId);
    await owner.achievements[0]!.saveAchievement({
      achievementId: target.achievementId, expectedRevision: target.revision, action: "save_draft",
      changes: { title: "Destination", contribution: "Moved evidence", scope: "", outcome: "Ready for review", achievedOn: "2026-09-25", cvBullet: "", metrics: [] }, skillNames: [],
    });
    const targetRevision = 2;
    const file = await readyActivityFile(owner, source.activityId);
    const stale = await rawRpc<FileRow[]>("move_activity_evidence_to_achievement", { p_user_id: owner.id, p_evidence_id: file.id, p_target_achievement_id: target.achievementId, p_expected_revision: 99, p_expected_target_revision: target.revision });
    expect(stale.error?.message).toContain("STALE_REVISION");
    const staleTarget = await rawRpc<FileRow[]>("move_activity_evidence_to_achievement", { p_user_id: owner.id, p_evidence_id: file.id, p_target_achievement_id: target.achievementId, p_expected_revision: file.revision, p_expected_target_revision: target.revision });
    expect(staleTarget.error?.message).toContain("STALE_REVISION");

    const otherActivity = await activity(other, "owner boundary target");
    const foreignTarget = await derivedAchievement(other, otherActivity.activityId);
    const foreign = await rawRpc<FileRow[]>("move_activity_evidence_to_achievement", { p_user_id: owner.id, p_evidence_id: file.id, p_target_achievement_id: foreignTarget.achievementId, p_expected_revision: file.revision, p_expected_target_revision: foreignTarget.revision });
    expect(foreign.error).toBeNull();
    expect(foreign.data).toEqual([]);

    const uploadingSource = await activity(owner, "uploading evidence move source");
    const uploadingTarget = await derivedAchievement(owner, uploadingSource.activityId);
    const uploadingFile = await reserve(owner.id, uploadingSource.activityId, "activity");
    const notReady = await rawRpc<FileRow[]>("move_activity_evidence_to_achievement", { p_user_id: owner.id, p_evidence_id: uploadingFile.id, p_target_achievement_id: uploadingTarget.achievementId, p_expected_revision: uploadingFile.revision, p_expected_target_revision: uploadingTarget.revision });
    expect(notReady.error?.message).toContain("EVIDENCE_MOVE_STATE_CONFLICT");
    expect((await rawRpc<FileRow[]>("get_evidence_file", { p_user_id: owner.id, p_evidence_id: uploadingFile.id })).data?.[0]).toMatchObject({ parent_kind: "activity", parent_id: uploadingSource.activityId, revision: uploadingFile.revision });

    const fillers = await Promise.all(Array.from({ length: 3 }, () => rawRpc<FileRow[]>("reserve_evidence_upload", { p_user_id: owner.id, p_parent_kind: "achievement", p_parent_id: target.achievementId, p_filename: "filler.pdf", p_content_type: "application/pdf", p_expected_bytes: 20, p_idempotency_key: randomUUID(), p_expected_revision: targetRevision })));
    expect(fillers.every((row) => !row.error && row.data?.length === 1)).toBe(true);
    const full = await rawRpc<FileRow[]>("move_activity_evidence_to_achievement", { p_user_id: owner.id, p_evidence_id: file.id, p_target_achievement_id: target.achievementId, p_expected_revision: file.revision, p_expected_target_revision: targetRevision });
    expect(full.error?.message).toContain("EVIDENCE_SLOT_LIMIT");
    const unchanged = await rawRpc<FileRow[]>("get_evidence_file", { p_user_id: owner.id, p_evidence_id: file.id });
    expect(unchanged.data?.[0]).toMatchObject({ parent_kind: "activity", parent_id: source.activityId, revision: file.revision, object_key: file.object_key, sha256: file.sha256, status: "ready" });
  });

  it("serializes concurrent moves competing for the final destination slot", async () => {
    const source = await activity(owner, "concurrent move source");
    const target = await derivedAchievement(owner, source.activityId);
    const fileA = await readyActivityFile(owner, source.activityId);
    const fileB = await readyActivityFile(owner, source.activityId);
    await Promise.all(Array.from({ length: 2 }, () => rawRpc<FileRow[]>("reserve_evidence_upload", { p_user_id: owner.id, p_parent_kind: "achievement", p_parent_id: target.achievementId, p_filename: "filler.pdf", p_content_type: "application/pdf", p_expected_bytes: 20, p_idempotency_key: randomUUID(), p_expected_revision: target.revision })));
    const moves = await Promise.all([fileA, fileB].map((file) => rawRpc<FileRow[]>("move_activity_evidence_to_achievement", { p_user_id: owner.id, p_evidence_id: file.id, p_target_achievement_id: target.achievementId, p_expected_revision: file.revision, p_expected_target_revision: target.revision })));
    expect(moves.filter((result) => !result.error && result.data.length === 1)).toHaveLength(1);
    expect(moves.filter((result) => result.error?.message.includes("EVIDENCE_SLOT_LIMIT"))).toHaveLength(1);
  });

  it("keeps source deletion and movement atomic under the shared parent lock order", async () => {
    const source = await activity(owner, "move deletion race");
    const target = await derivedAchievement(owner, source.activityId);
    const file = await readyActivityFile(owner, source.activityId);
    const [move, deletion] = await Promise.all([
      rawRpc<FileRow[]>("move_activity_evidence_to_achievement", { p_user_id: owner.id, p_evidence_id: file.id, p_target_achievement_id: target.achievementId, p_expected_revision: file.revision, p_expected_target_revision: target.revision }),
      owner.activities.deleteActivity({ activityId: source.activityId, expectedRevision: 1 }),
    ]);
    expect(deletion.retainedAchievementCount).toBe(1);
    expect(move.error).toBeNull();
    const current = await rawRpc<FileRow[]>("get_evidence_file", { p_user_id: owner.id, p_evidence_id: file.id });
    if (move.data.length === 1) {
      expect(current.data?.[0]).toMatchObject({ parent_kind: "achievement", parent_id: target.achievementId });
    } else {
      expect(current.data).toEqual([]);
    }
  });
});

describe("T10 real ClamAV INSTREAM", () => {
  const scanner = createClamAVScanner({ host: clamdHost, port: clamdPort, timeoutMs: 15_000 });

  it("accepts clean document bytes and detects the standard harmless EICAR test signature", async () => {
    const clean = Buffer.from("%PDF-1.7\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n");
    expect(await scanner.scan({ bytes: clean, contentType: "application/pdf" })).toEqual({ status: "clean" });
    const testSignature = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join("");
    expect(await scanner.scan({ bytes: Buffer.from(testSignature), contentType: "application/pdf" })).toEqual({ status: "infected", errorCode: "MALWARE_DETECTED" });
  });

  it("never accepts an unavailable scanner as clean", async () => {
    const offline = createClamAVScanner({ host: "127.0.0.1", port: 1, timeoutMs: 200 });
    expect(await offline.scan({ bytes: Buffer.from("%PDF-1.7\n%%EOF\n"), contentType: "application/pdf" })).toEqual({ status: "unavailable", errorCode: "SCANNER_UNAVAILABLE" });
  });
});

describe("T10 real Storage -> finalize -> ClamAV -> download -> cleanup", () => {
  const scanner = resolveMalwareScanner({ mode: "clamav", clamdHost, clamdPort });
  let owner: Account;
  let storage: SupabaseStorageAdapter;

  async function drain() {
    for (let n = 0; n < 150; n++) {
      const result = await runEvidenceWorkerOnce({ ...gateway, scanner });
      if (!result.scanJobsClaimed && !result.cleanupJobsClaimed) return;
    }
    throw new Error("Evidence fixture queue did not drain");
  }

  async function reserveService(bytes: Buffer = cleanBytes, contentType = "application/pdf") {
    const parent = await owner.projects.createProject({
      operationKey: randomUUID(), title: "Evidence pipeline", description: null, userRole: null, outcome: null, status: "active",
      experienceId: null, startDate: null, startPrecision: null, endDate: null, endPrecision: null, isCurrent: false,
    });
    const file = await owner.evidence.reserve({
      parentKind: "project", parentId: parent.projectId, filename: contentType === DOCX_MIME ? "fixture.docx" : "fixture.pdf",
      contentType, expectedBytes: bytes.length, idempotencyKey: randomUUID(), expectedRevision: parent.revision,
    });
    return { file, parent };
  }

  beforeAll(async () => {
    owner = await createAccount("pipeline", { prefix: "evidence-pipe" });
    storage = new SupabaseStorageAdapter(getAdmin());
    await drain();
  });

  afterAll(async () => {
    await drain().catch(() => undefined);
  });

  it("blocks quarantine download, survives upload replay and restart, and downloads exact clean bytes", async () => {
    const { file } = await reserveService();
    await expect(owner.evidence.download(file.id)).rejects.toMatchObject({ code: "EVIDENCE_NOT_FOUND" });
    const uploaded = await owner.evidence.upload(file.id, file.revision, "application/pdf", streamBody(cleanBytes));
    expect(uploaded.status).toBe("scanning");
    expect((await owner.evidence.upload(file.id, file.revision, "application/pdf", streamBody(cleanBytes))).id).toBe(file.id);
    await expect(owner.evidence.download(file.id)).rejects.toMatchObject({ code: "EVIDENCE_NOT_FOUND" });
    gateway = createSupabaseEvidenceWorkerGateway(getAdminConfig());
    await drain();
    expect((await owner.evidence.get(file.id)).status).toBe("ready");
    const link = await owner.evidence.download(file.id, 3);
    const response = await fetch(link.url);
    expect(response.ok).toBe(true);
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(cleanBytes);
    const foreign = await createAccount("pipeline-foreign", { prefix: "evidence-pipe" });
    await expect(foreign.evidence.download(file.id)).rejects.toMatchObject({ code: "EVIDENCE_NOT_FOUND" });
    await expect(owner.evidence.download(file.id, 301)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("recovers an immutable object uploaded before a lost finalize response", async () => {
    const { file } = await reserveService();
    await storage.uploadObject(file.objectKey, cleanBytes, { contentType: "application/pdf", metadata: { sha256: sha256Hex(cleanBytes) } });
    expect((await owner.evidence.upload(file.id, file.revision, "application/pdf", streamBody(cleanBytes))).status).toBe("scanning");
    await drain();
    expect((await owner.evidence.get(file.id)).status).toBe("ready");
  });

  it("rejects MIME spoofing before object upload and persists failure", async () => {
    const bytes = Buffer.from("not-a-pdf");
    const { file } = await reserveService(bytes);
    await expect(owner.evidence.upload(file.id, file.revision, "application/pdf", streamBody(bytes))).rejects.toMatchObject({ code: "FILE_TYPE_INVALID" });
    expect((await owner.evidence.get(file.id)).status).toBe("failed");
    expect(await storage.getObjectMetadata(file.objectKey)).toBeNull();
    await drain();
  });

  it("real malware screening prevents ready and physically cleans the rejected file", async () => {
    const signature = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join("");
    const bytes = docxFixture({ "test-signature.txt": signature });
    const { file } = await reserveService(bytes, DOCX_MIME);
    await owner.evidence.upload(file.id, file.revision, DOCX_MIME, streamBody(bytes));
    const scan = await runEvidenceWorkerOnce({ ...gateway, scanner });
    expect(scan.scanJobsRejected).toBe(1);
    await expect(owner.evidence.download(file.id)).rejects.toMatchObject({ code: "EVIDENCE_NOT_FOUND" });
    await drain();
    expect(await storage.getObjectMetadata(file.objectKey)).toBeNull();
  });

  it("persists outage retry and cleans files after parent removal", async () => {
    const { file, parent } = await reserveService();
    await owner.evidence.upload(file.id, file.revision, "application/pdf", streamBody(cleanBytes));
    const result = await runEvidenceWorkerOnce({ ...gateway, scanner: resolveMalwareScanner({ mode: "unavailable" }) });
    expect(result.scanJobsRetried).toBe(1);
    expect((await owner.evidence.get(file.id)).status).toBe("scanning");
    await owner.projects.deleteProject({ projectId: parent.projectId, expectedRevision: parent.revision });
    await expect(owner.evidence.download(file.id)).rejects.toMatchObject({ code: "EVIDENCE_NOT_FOUND" });
    await drain();
    expect(await storage.getObjectMetadata(file.objectKey)).toBeNull();
  });
});
