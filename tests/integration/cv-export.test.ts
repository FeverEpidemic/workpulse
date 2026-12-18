import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Preview status route reads the session through getRequestContext(); integration tests bind an authenticated Supabase client.
const session = vi.hoisted(() => ({ current: null as null | { id: string; client: unknown } }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/context", () => ({
  getRequestContext: async () =>
    session.current === null
      ? { user: null, client: null, profile: null, profileUnavailable: false }
      : {
          user: { id: session.current.id },
          client: session.current.client,
          profileUnavailable: false,
          profile: { locale: "en", deleting_at: null, onboarding_completed_at: "2026-09-01T00:00:00Z" },
        },
}));

import { GET } from "@/app/api/cv/exports/[id]/route";
import { exportActions } from "@/domain/cv/export-view";
import { resolvePdfRenderer, type PdfRenderer } from "@/server/export/pdf-renderer";

import { parseInThread } from "../../src/server/documents/parse-in-thread.ts";
import {
  BUCKET,
  LONG_TIMEOUT,
  RACE_ROUNDS,
  SENTINEL,
  START_DELAYS_MS,
  achievementRow,
  allSummaries,
  collectedErrors,
  createAccount,
  createAchievement,
  createEducation,
  createExperience,
  createProject,
  createSkill,
  cvFingerprint,
  cvRevision,
  cvView,
  drain,
  editBullet,
  exportCount,
  exportInfo,
  expectExportError,
  expectOutcomes,
  failingRenderer,
  fake,
  getAdmin,
  getAdminConfig,
  newKey,
  objectNames,
  outcomeOf,
  pdfOf,
  raceLog,
  readyAccount,
  request,
  required,
  select,
  setupHarness,
  signedUrlTtlSeconds,
  sql,
  teardownHarness,
  type Account,
  type Client,
  type Ready,
} from "./support/harness";

const NAME = "Siti Nurhaliza Ç. Ñuñez";
const INDONESIAN_BULLET = "Pengelolaan anggaran Rp1,5 miliar — “tepat waktu”";
const SECOND_INDONESIAN_BULLET = "Menyusun laporan triwulan untuk 12 cabang di Yogyakarta & Surabaya";

const normalize = (value: string) => value.normalize("NFC").replace(/\s+/g, " ").trim();

const routeAs = (account: Account | null, id: string) => {
  session.current = account === null ? null : { id: account.id, client: account.clients[0] };
  return GET(new Request(`http://localhost/api/cv/exports/${id}`), { params: Promise.resolve({ id }) });
};

const finishedDay = (exportId: string) =>
  sql(`select to_char(finished_at at time zone 'UTC', 'YYYY-MM-DD') from public.cv_exports where id = '${exportId}'::uuid`);

function longBullet(seed: number, minimum = 640): string {
  const words: string[] = [];
  let length = 0;
  for (let index = 0; length < minimum; index += 1) {
    const word = `kegiatan${seed}-${index}`;
    words.push(word);
    length += word.length + 1;
  }
  return `Capaian ${seed}: ${words.join(" ")}.`;
}

async function pageBoxes(bytes: Uint8Array): Promise<{ width: number; height: number }[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, isOffscreenCanvasSupported: false, verbosity: pdfjs.VerbosityLevel.ERRORS });
  try {
    const document = await task.promise;
    const boxes: { width: number; height: number }[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const [x0, y0, x1, y1] = page.view;
      boxes.push({ width: x1! - x0!, height: y1! - y0! });
      page.cleanup();
    }
    return boxes;
  } finally {
    await task.destroy();
  }
}

function expectA4(boxes: { width: number; height: number }[]) {
  expect(boxes.length).toBeGreaterThanOrEqual(1);
  for (const box of boxes) {
    expect(Math.abs(box.width - 595)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - 842)).toBeLessThanOrEqual(1);
  }
}

async function accountWithCv(label: string, locale: "en" | "id", extraBullets: string[] = []) {
  const account = await createAccount(label, { displayName: NAME });
  await account.cv[0]!.ensure();
  await account.cv[0]!.updateLayout({ expected_revision: await cvRevision(account), locale });
  const education = await createEducation(account, "Universitas Gadjah Mada");
  await select(account, "education", education);
  const experience = await createExperience(account, "PT Contoh Nusantara");
  await select(account, "experience", experience);
  const project = await createProject(account, "Sistem Antrian Terpadu", experience);
  await select(account, "project", project.projectId);
  const achievements: { id: string; bullet: string }[] = [];
  for (const [index, bullet] of [INDONESIAN_BULLET, SECOND_INDONESIAN_BULLET, ...extraBullets].entries()) {
    const created = await createAchievement(account, `Hasil ${index + 1}`, {
      projectId: index === 0 ? project.projectId : null, experienceId: index === 0 ? experience : null, cvBullet: bullet,
    });
    await select(account, "achievement", created.id);
    achievements.push({ id: created.id, bullet });
  }
  return { account, achievements };
}

beforeAll(() => setupHarness());
afterAll(async () => {
  session.current = null;
  await teardownHarness();
});

describe("local CV export backend integration", () => {
  it("exports a ready CV end to end: readiness, request, worker, stored object, signed URL of at most five minutes", async () => {
    const { account, bullet } = await readyAccount("main", { displayName: `Siti ${SENTINEL}` });
    const service = account.exports[0]!;
    const revision = await cvRevision(account);
    expect(await service.getReadiness()).toEqual({ has_cv: true, cv_revision: revision, ready: true, blockers: [] });

    const requested = await service.requestExport({ expected_revision: revision, idempotency_key: newKey() });
    expect(requested).toMatchObject({ status: "queued", cvRevision: revision, reused: false });
    expect(exportInfo(requested.exportId)).toMatchObject({ status: "queued", cv_revision: revision, attempt_count: 0, object_key: null });

    const run = await drain();
    expect(run).toMatchObject({ claimed: 1, succeeded: 1, stale: 0, errored: 0, failed: {} });
    const info = exportInfo(requested.exportId);
    expect(info).toMatchObject({ status: "succeeded", error_code: null, attempt_count: 1, ttl_ok: true });
    expect(info.page_count).toBeGreaterThanOrEqual(1);
    expect(info.byte_size).toBeGreaterThan(100);

    const names = await objectNames(account.id);
    expect(names).toHaveLength(1);
    expect(info.object_key).toBe(`${account.id}/export/${names[0]}`);
    expect(info.object_key).toBe(`${account.id}/export/${info.attempt_token}`);

    const pdf = await pdfOf(requested.exportId);
    expect(pdf.pageCount).toBe(info.page_count);
    expect(pdf.text).toContain(`Siti ${SENTINEL}`);
    expect(pdf.text).toContain(bullet);

    const listed = await service.listExports();
    expect(listed.map((row) => row.id)).toEqual([requested.exportId]);
    expect(listed[0]).toMatchObject({ status: "succeeded", page_count: info.page_count });

    const issued = await service.issueDownload({ export_id: requested.exportId });
    expect(issued.expiresInSeconds).toBe(300);
    expect(signedUrlTtlSeconds(issued.url)).toBeLessThanOrEqual(305);
    expect(Object.keys(issued).sort()).toEqual(["expiresInSeconds", "url"]);
    const response = await fetch(issued.url);
    expect(response.status).toBe(200);
    const downloaded = new Uint8Array(await response.arrayBuffer());
    expect(Buffer.from(downloaded.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(downloaded.byteLength).toBe(info.byte_size);

    const again = await service.requestExport({ expected_revision: revision, idempotency_key: newKey() });
    expect(again).toMatchObject({ exportId: requested.exportId, status: "succeeded", reused: true });
    expect(exportCount(account.id)).toBe(1);
  }, LONG_TIMEOUT);

  it("release scenario: an edited source blocks export until Keep saved wording, a deleted source blocks until the item is removed", async () => {
    const { account, achievement, itemId, bullet } = await readyAccount("release", { clientCount: 2 });
    const service = account.exports[0]!;
    await account.cv[0]!.saveEdits({ expected_revision: await cvRevision(account), item_overrides: [{ item_id: itemId, override_text: `Wording saya ${SENTINEL}` }] });
    expect((await service.getReadiness()).ready).toBe(true);

    await editBullet(account, achievement.id, "Kalimat sumber versi dua");
    const blocked = await service.getReadiness();
    expect(blocked).toMatchObject({ ready: false, blockers: [{ code: "ITEM_CHANGED", item_id: itemId }] });
    const before = cvFingerprint(account.id);
    const error = await expectExportError(request(account), "EXPORT_BLOCKED");
    expect(error.blockers).toEqual([{ code: "ITEM_CHANGED", item_id: itemId }]);
    expect(exportCount(account.id)).toBe(0);
    expect(cvFingerprint(account.id)).toBe(before);

    const freshness = (await account.cv[0]!.getFreshness()).find((row) => row.target === "item" && row.item_id === itemId);
    await account.cv[0]!.resolveFreshness({
      expected_revision: await cvRevision(account),
      resolutions: [{ target: "item", item_id: itemId, source_revision: required(freshness?.live_revision, null, "live revision"), action: "keep" }],
    });
    expect((await service.getReadiness()).ready).toBe(true);
    const kept = await request(account);
    expect((await drain()).succeeded).toBe(1);
    const keptPdf = await pdfOf(kept.exportId);
    expect(keptPdf.text).toContain(`Wording saya ${SENTINEL}`);
    expect(keptPdf.text).not.toContain("Kalimat sumber versi dua");
    expect(keptPdf.text).not.toContain(bullet);

    const row = await achievementRow(account, achievement.id);
    const deleted = await account.clients[1]!.rpc("delete_achievement", { p_achievement_id: achievement.id, p_expected_revision: row.revision });
    expect(deleted.error).toBeNull();
    expect(await service.getReadiness()).toMatchObject({ ready: false, blockers: [{ code: "ITEM_DELETED", item_id: itemId }] });
    const deletedError = await expectExportError(request(account), "EXPORT_BLOCKED");
    expect(deletedError.blockers).toEqual([{ code: "ITEM_DELETED", item_id: itemId }]);

    await account.cv[0]!.remove({ expected_revision: await cvRevision(account), item_id: itemId, remove_children: false });
    expect((await service.getReadiness()).ready).toBe(true);
    const finalExport = await request(account);
    expect(finalExport.exportId).not.toBe(kept.exportId);
    expect((await drain()).succeeded).toBe(1);
    const finalPdf = await pdfOf(finalExport.exportId);
    expect(finalPdf.text).not.toContain(`Wording saya ${SENTINEL}`);
    expect(exportCount(account.id)).toBe(2);
  }, LONG_TIMEOUT);

  it("graduate scenario: no employment still exports a useful CV; skills alone are blocked", async () => {
    const graduate = await createAccount("graduate");
    await graduate.cv[0]!.ensure();
    const education = await createEducation(graduate, "Universitas Akademik");
    await select(graduate, "education", education);
    const project = await createProject(graduate, "Skripsi Akademik");
    await select(graduate, "project", project.projectId);
    const achievement = await createAchievement(graduate, "Hasil Skripsi", { projectId: project.projectId, cvBullet: "Menyelesaikan skripsi tepat waktu" });
    await select(graduate, "achievement", achievement.id);
    expect((await graduate.exports[0]!.getReadiness()).ready).toBe(true);
    const graduateExport = await request(graduate);
    expect((await drain()).succeeded).toBe(1);
    const pdf = await pdfOf(graduateExport.exportId);
    expect(pdf.text).toContain("Universitas Akademik");
    expect(pdf.text).toContain("Skripsi Akademik");
    expect(pdf.text).toContain("Menyelesaikan skripsi tepat waktu");
    expect(pdf.text).not.toContain("Experience");

    const skillsOnly = await createAccount("skills-only");
    await skillsOnly.cv[0]!.ensure();
    await select(skillsOnly, "skill", await createSkill(skillsOnly, "SQL"));
    expect(await skillsOnly.exports[0]!.getReadiness()).toMatchObject({ ready: false, blockers: [{ code: "CONTENT_REQUIRED" }] });
    const error = await expectExportError(request(skillsOnly), "EXPORT_BLOCKED");
    expect(error.blockers).toEqual([{ code: "CONTENT_REQUIRED" }]);
    expect(exportCount(skillsOnly.id)).toBe(0);
  }, LONG_TIMEOUT);

  it("exports selected skills, certifications and an achievement with skills; the credential URL is never printed (gate review N1)", async () => {
    const { account } = await readyAccount("skills-certs");
    await select(account, "skill", await createSkill(account, "Analisis Data"));
    const certification = await account.clients[0]!.rpc("create_certification_idempotent", {
      p_operation_key: randomUUID(), p_name: "Sertifikasi Uji", p_issuer: "Lembaga Uji",
      p_credential_url: "https://credentials.example.org/abc", p_issued_date: "2025-03-01", p_issued_precision: "month",
    });
    await select(account, "certification", required(certification.data?.[0]?.id, certification.error, "certification"));
    const service = account.achievements[0]!;
    const created = await service.createAchievement({ operationKey: randomUUID(), activityId: null, projectId: null, experienceId: null });
    const changes = { title: "Capaian Berskill", contribution: "Kontribusi uji", scope: "", outcome: "Hasil uji", cvBullet: "Bullet berskill uji", achievedOn: "2026-09-20", metrics: [] };
    const draft = await service.saveAchievement({ achievementId: created.achievementId, expectedRevision: 1, action: "save_draft", changes, skillNames: ["Kepemimpinan"] });
    await service.saveAchievement({ achievementId: created.achievementId, expectedRevision: draft.revision, action: "confirm", changes, skillNames: ["Kepemimpinan"] });
    await select(account, "achievement", created.achievementId);

    expect((await account.exports[0]!.getReadiness()).ready).toBe(true);
    const requested = await request(account);
    expect(await drain()).toMatchObject({ succeeded: 1, failed: {} });
    const pdf = await pdfOf(requested.exportId);
    expect(pdf.text).toContain("Analisis Data");
    expect(pdf.text).toContain("Sertifikasi Uji");
    expect(pdf.text).toContain("Bullet berskill uji");
    expect(pdf.text).not.toContain("credentials.example.org");
  }, LONG_TIMEOUT);

  it("renders the snapshot, not the career rows: an edit after the request does not reach the PDF", async () => {
    const { account, achievement, bullet } = await readyAccount("snapshot");
    const requested = await request(account);
    const later = `WP-LATER-EDIT-${randomUUID().slice(0, 8)}`;
    await editBullet(account, achievement.id, later);
    await account.cv[0]!.saveEdits({ expected_revision: await cvRevision(account), title: `Judul baru ${later}` });
    expect((await drain()).succeeded).toBe(1);
    const pdf = await pdfOf(requested.exportId);
    expect(pdf.text).toContain(bullet);
    expect(pdf.text).not.toContain(later);
    expect(exportInfo(requested.exportId).cv_revision).toBeLessThan(await cvRevision(account));
  }, LONG_TIMEOUT);

  it("is not affected by a source edit that lands after rendering but before completion", async () => {
    const { account, achievement, bullet } = await readyAccount("after-render");
    const requested = await request(account);
    const later = `WP-AFTER-RENDER-${randomUUID().slice(0, 8)}`;
    await drain(fake, { onRendered: async () => { await editBullet(account, achievement.id, later); } });
    expect(exportInfo(requested.exportId).status).toBe("succeeded");
    const pdf = await pdfOf(requested.exportId);
    expect(pdf.text).toContain(bullet);
    expect(pdf.text).not.toContain(later);
  }, LONG_TIMEOUT);

  describe("real concurrency of a request against a mutation (each scenario runs several rounds on fresh accounts)", () => {
    interface Scenario {
      name: string;
      allowedRequest: readonly string[];
      prepare: (ready: Ready, client: Client, round: number) => Promise<() => PromiseLike<unknown>>;
      checkExported: (ready: Ready, pdfText: string, round: number) => void;
      blocker?: string;
    }

    const scenarios: Scenario[] = [
      {
        name: "(a) edit of a selected source",
        allowedRequest: ["CV_EXPORT_BLOCKED"],
        blocker: "ITEM_CHANGED",
        async prepare(ready, client, round) {
          const row = await achievementRow(ready.account, ready.achievement.id);
          return () => client.rpc("save_achievement", {
            p_achievement_id: ready.achievement.id, p_expected_revision: row.revision, p_action: "save_changes",
            p_changes: { title: row.title, contribution: row.contribution, outcome: row.outcome, achieved_on: row.achieved_on, cv_bullet: `NEW-A-${round}` },
            p_skill_names: [],
          });
        },
        checkExported(ready, text, round) {
          expect(text).toContain(ready.bullet);
          expect(text).not.toContain(`NEW-A-${round}`);
        },
      },
      {
        name: "(b) deletion of a selected source",
        allowedRequest: ["STALE_REVISION", "CV_EXPORT_BLOCKED"],
        async prepare(ready, client) {
          const row = await achievementRow(ready.account, ready.achievement.id);
          return () => client.rpc("delete_achievement", { p_achievement_id: ready.achievement.id, p_expected_revision: row.revision });
        },
        checkExported(ready, text) {
          expect(text).toContain(ready.bullet);
        },
      },
      {
        name: "(c) reopening a confirmed achievement to draft",
        allowedRequest: ["CV_EXPORT_BLOCKED"],
        blocker: "ITEM_UNCONFIRMED",
        async prepare(ready, client) {
          const row = await achievementRow(ready.account, ready.achievement.id);
          return () => client.rpc("save_achievement", {
            p_achievement_id: ready.achievement.id, p_expected_revision: row.revision, p_action: "reopen", p_changes: {}, p_skill_names: [],
          });
        },
        checkExported(ready, text) {
          expect(text).toContain(ready.bullet);
        },
      },
      {
        name: "(d) saving CV edits",
        allowedRequest: ["STALE_REVISION"],
        async prepare(ready, client, round) {
          const revision = await cvRevision(ready.account);
          return () => client.rpc("save_cv_edits", {
            p_expected_revision: revision,
            p_edits: { item_overrides: [{ item_id: ready.itemId, override_text: `OVR-D-${round}` }] },
          });
        },
        checkExported(ready, text, round) {
          expect(text).toContain(ready.bullet);
          expect(text).not.toContain(`OVR-D-${round}`);
        },
      },
      {
        name: "(e) renaming the profile",
        allowedRequest: ["CV_EXPORT_BLOCKED"],
        blocker: "PROFILE_CHANGED",
        async prepare(ready, client, round) {
          const profile = await client.from("profiles").select("revision").eq("id", ready.account.id).single();
          const revision = required(profile.data?.revision, profile.error, "profile revision");
          return () => client.rpc("update_profile", { p_expected_revision: revision, p_changes: { display_name: `Nama Baru ${round}` } });
        },
        checkExported(ready, text, round) {
          expect(text).toContain(ready.account.name);
          expect(text).not.toContain(`Nama Baru ${round}`);
        },
      },
    ];

    it.each(scenarios.map((scenario) => [scenario.name, scenario] as const))("%s never deadlocks and ends consistent", async (_name, scenario) => {
      for (let round = 0; round < RACE_ROUNDS; round += 1) {
        const ready = await readyAccount(`race-${scenario.name.slice(1, 2)}-${round}`, { clientCount: 2 });
        const revision = await cvRevision(ready.account);
        const fire = await scenario.prepare(ready, ready.account.clients[1]!, round);
        const delayMs = START_DELAYS_MS[round % START_DELAYS_MS.length]!;
        const mutationFirst = delayMs > 0;
        const requestCall = async () => {
          if (mutationFirst) await new Promise((resolve) => setTimeout(resolve, delayMs));
          return ready.account.clients[0]!.rpc("request_cv_export", { p_expected_revision: revision, p_idempotency_key: newKey() });
        };
        const mutationCall = async () => fire();
        const settled = (await Promise.allSettled(mutationFirst ? [mutationCall(), requestCall()] : [requestCall(), mutationCall()])).map(outcomeOf);
        const requestOutcome = settled[mutationFirst ? 1 : 0]!;
        const mutationOutcome = settled[mutationFirst ? 0 : 1]!;
        expectOutcomes([requestOutcome], scenario.allowedRequest);
        expect(mutationOutcome, `mutation outcome of ${scenario.name} round ${round}`).toEqual({ code: null, message: null, details: null });

        if (requestOutcome.message === null) {
          const found = sql(`select id from public.cv_exports where user_id = '${ready.account.id}'::uuid`);
          expect(found).toMatch(/^[0-9a-f-]{36}$/);
          expect((await drain()).succeeded).toBe(1);
          scenario.checkExported(ready, (await pdfOf(found)).text, round);
          raceLog.push(`${scenario.name} round ${round} (${mutationFirst ? "mutation" : "request"} sent first): exported (snapshot before the mutation)`);
        } else {
          expect(exportCount(ready.account.id)).toBe(0);
          if (requestOutcome.message === "CV_EXPORT_BLOCKED" && scenario.blocker) {
            expect(requestOutcome.details ?? "").toContain(scenario.blocker);
          }
          raceLog.push(`${scenario.name} round ${round} (${mutationFirst ? "mutation" : "request"} sent first): ${requestOutcome.message}`);
        }
        collectedErrors.push(requestOutcome);
      }
    }, LONG_TIMEOUT);
  });

  it("never creates a second job: parallel requests, reused keys and a newer revision while one is active", async () => {
    const { account } = await readyAccount("dedup", { clientCount: 2 });
    const revision = await cvRevision(account);
    const [first, second] = await Promise.all([
      account.exports[0]!.requestExport({ expected_revision: revision, idempotency_key: newKey() }),
      account.exports[1]!.requestExport({ expected_revision: revision, idempotency_key: newKey() }),
    ]);
    expect(first.exportId).toBe(second.exportId);
    expect([first.reused, second.reused].sort()).toEqual([false, true]);
    expect(exportCount(account.id)).toBe(1);
    const keyA = sql(`select idempotency_key from public.cv_exports where id = '${first.exportId}'::uuid`);

    const education = await createEducation(account, "Kampus Dua");
    await select(account, "education", education);
    const newer = await cvRevision(account);
    expect(newer).toBeGreaterThan(revision);
    const reused = outcomeOf(await Promise.allSettled([account.clients[0]!.rpc("request_cv_export", { p_expected_revision: newer, p_idempotency_key: keyA })]).then((r) => r[0]!));
    expect(reused.message).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(await account.exports[0]!.requestExport({ expected_revision: revision, idempotency_key: keyA })).toMatchObject({ exportId: first.exportId, reused: true });
    await expectExportError(account.exports[0]!.requestExport({ expected_revision: newer, idempotency_key: newKey() }), "EXPORT_IN_PROGRESS");
    expect(exportCount(account.id)).toBe(1);

    expect((await drain()).succeeded).toBe(1);
    const next = await account.exports[0]!.requestExport({ expected_revision: newer, idempotency_key: newKey() });
    expect(next.exportId).not.toBe(first.exportId);
    expect(next.reused).toBe(false);
    expect((await drain()).succeeded).toBe(1);
    expect(exportCount(account.id)).toBe(2);
  }, LONG_TIMEOUT);

  it("lease: a worker that loses its lease cannot complete and removes its own object; the job times out and a retry succeeds with the same snapshot", async () => {
    const { account } = await readyAccount("lease");
    const requested = await request(account);
    const hashBefore = exportInfo(requested.exportId).snapshot_hash;

    const stale = await drain(fake, {
      onRendered: () => { sql(`update public.cv_exports set lease_expires_at = clock_timestamp() - interval '1 second' where id = '${requested.exportId}'::uuid`); },
    });
    expect(stale).toMatchObject({ claimed: 1, succeeded: 0 });
    await drain();
    expect(exportInfo(requested.exportId)).toMatchObject({ status: "failed", error_code: "EXPORT_TIMEOUT", attempt_count: 1 });
    expect(await objectNames(account.id)).toEqual([]);

    const retried = await account.exports[0]!.retryExport({ export_id: requested.exportId });
    expect(retried).toMatchObject({ exportId: requested.exportId, status: "queued", attemptCount: 1 });
    expect((await drain()).succeeded).toBe(1);
    const info = exportInfo(requested.exportId);
    expect(info).toMatchObject({ status: "succeeded", attempt_count: 2, snapshot_hash: hashBefore });
    expect(info.object_key).toBe(`${account.id}/export/${info.attempt_token}`);
    expect(await objectNames(account.id)).toEqual([info.attempt_token]);
  }, LONG_TIMEOUT);

  it("render failures keep the CV, retry the same snapshot, stop after three attempts and allow a new request", async () => {
    const { account } = await readyAccount("render-fail");
    const fingerprint = cvFingerprint(account.id);
    const revision = await cvRevision(account);
    const requested = await request(account);
    const snapshotHash = exportInfo(requested.exportId).snapshot_hash;

    const first = await drain(failingRenderer("RENDERER_UNAVAILABLE"));
    expect(first).toMatchObject({ claimed: 1, succeeded: 0, failed: { RENDERER_UNAVAILABLE: 1 } });
    expect(exportInfo(requested.exportId)).toMatchObject({ status: "failed", error_code: "RENDERER_UNAVAILABLE", attempt_count: 1, object_key: null });
    expect(cvFingerprint(account.id)).toBe(fingerprint);
    expect(await cvRevision(account)).toBe(revision);
    expect(await objectNames(account.id)).toEqual([]);

    await account.exports[0]!.retryExport({ export_id: requested.exportId });
    expect((await drain(failingRenderer("RENDERER_TIMEOUT"))).failed).toEqual({ RENDERER_TIMEOUT: 1 });
    await account.exports[0]!.retryExport({ export_id: requested.exportId });
    expect((await drain(failingRenderer("EXPORT_RENDER_INVALID"))).failed).toEqual({ EXPORT_RENDER_INVALID: 1 });
    expect(exportInfo(requested.exportId)).toMatchObject({ status: "failed", attempt_count: 3, snapshot_hash: snapshotHash });
    await expectExportError(account.exports[0]!.retryExport({ export_id: requested.exportId }), "EXPORT_NOT_RETRYABLE");
    expect(cvFingerprint(account.id)).toBe(fingerprint);

    const fresh = await account.exports[0]!.requestExport({ expected_revision: revision, idempotency_key: newKey() });
    expect(fresh.exportId).not.toBe(requested.exportId);
    expect((await drain()).succeeded).toBe(1);
    expect(exportInfo(fresh.exportId)).toMatchObject({ status: "succeeded", attempt_count: 1 });
    expect(exportInfo(requested.exportId).status).toBe("failed");
  }, LONG_TIMEOUT);

  it("a permanent failure is not retryable: an over-long document ends in EXPORT_TOO_LONG", async () => {
    const { account } = await readyAccount("too-long");
    const requested = await request(account);
    const lines = Array.from({ length: 1100 }, (_, n) => `<p>Baris ${n}</p>`).join("");
    const longRenderer: PdfRenderer = {
      kind: "fake",
      async render(html, signal) { return fake.render(`${html}${lines}`, signal); },
    };
    expect((await drain(longRenderer)).failed).toEqual({ EXPORT_TOO_LONG: 1 });
    expect(exportInfo(requested.exportId)).toMatchObject({ status: "failed", error_code: "EXPORT_TOO_LONG", object_key: null });
    expect(await objectNames(account.id)).toEqual([]);
    await expectExportError(account.exports[0]!.retryExport({ export_id: requested.exportId }), "EXPORT_NOT_RETRYABLE");
  }, LONG_TIMEOUT);

  it("expires after 24 hours: the object is deleted, the download is refused, a new request builds a new export, the CV stays", async () => {
    const { account } = await readyAccount("expiry");
    const requested = await request(account);
    expect((await drain()).succeeded).toBe(1);
    expect(await objectNames(account.id)).toHaveLength(1);
    const revision = await cvRevision(account);
    const fingerprint = cvFingerprint(account.id);

    sql(`update public.cv_exports set expires_at = clock_timestamp() - interval '1 minute' where id = '${requested.exportId}'::uuid`);
    await expectExportError(account.exports[0]!.issueDownload({ export_id: requested.exportId }), "EXPORT_EXPIRED");
    const housekeeping = await drain();
    expect(housekeeping).toMatchObject({ expired: 1, cleanupCompleted: 1 });
    expect(exportInfo(requested.exportId).purged_at).not.toBeNull();
    expect(await objectNames(account.id)).toEqual([]);
    await expectExportError(account.exports[0]!.issueDownload({ export_id: requested.exportId }), "EXPORT_EXPIRED");

    expect(cvFingerprint(account.id)).toBe(fingerprint);
    expect(await cvRevision(account)).toBe(revision);

    const regenerated = await account.exports[0]!.requestExport({ expected_revision: revision, idempotency_key: newKey() });
    expect(regenerated.exportId).not.toBe(requested.exportId);
    expect(regenerated).toMatchObject({ status: "queued", reused: false });
    expect((await drain()).succeeded).toBe(1);
    expect(exportCount(account.id)).toBe(2);
  }, LONG_TIMEOUT);

  it("queues old orphan export objects for deletion and leaves new ones alone", async () => {
    const account = await createAccount("orphan");
    const oldKey = `${account.id}/export/${randomUUID()}`;
    const newObjectKey = `${account.id}/export/${randomUUID()}`;
    const bytes = new TextEncoder().encode("%PDF-1.4\n%%EOF");
    for (const key of [oldKey, newObjectKey]) {
      const { error } = await getAdmin().storage.from(BUCKET).upload(key, bytes, { contentType: "application/pdf", upsert: false });
      expect(error).toBeNull();
    }
    sql(`update storage.objects set created_at = now() - interval '2 hours' where bucket_id = '${BUCKET}' and name = '${oldKey}'`);
    const run = await drain();
    expect(run.orphansQueued).toBeGreaterThanOrEqual(1);
    expect(run.cleanupCompleted).toBeGreaterThanOrEqual(1);
    const left = await objectNames(account.id);
    expect(left).toEqual([newObjectKey.split("/")[2]]);
  }, LONG_TIMEOUT);

  it("isolates owners, fails jobs of a deleting account without an object, and never echoes private text", async () => {
    const owner = await readyAccount("owner-a", { bullet: `Bullet ${SENTINEL}`, displayName: `Siti ${SENTINEL}` });
    const other = await readyAccount("owner-b");
    const ownerExport = await request(owner.account);
    expect((await drain()).succeeded).toBe(1);

    const strangerErrors = [
      await expectExportError(other.account.exports[0]!.retryExport({ export_id: ownerExport.exportId }), "EXPORT_NOT_FOUND"),
      await expectExportError(other.account.exports[0]!.retryExport({ export_id: randomUUID() }), "EXPORT_NOT_FOUND"),
      await expectExportError(other.account.exports[0]!.issueDownload({ export_id: ownerExport.exportId }), "EXPORT_NOT_FOUND"),
      await expectExportError(other.account.exports[0]!.issueDownload({ export_id: randomUUID() }), "EXPORT_NOT_FOUND"),
    ];
    expect(new Set(strangerErrors.map((error) => error.messageKey)).size).toBe(1);
    expect(await other.account.exports[0]!.listExports()).toEqual([]);
    const direct = await other.account.clients[0]!.from("cv_exports").select("*");
    expect(direct.data).toEqual([]);
    const writes = await Promise.all([
      other.account.clients[0]!.from("cv_exports").update({ status: "queued" }).eq("id", ownerExport.exportId),
      other.account.clients[0]!.from("cv_exports").delete().eq("id", ownerExport.exportId),
      owner.account.clients[0]!.from("cv_exports").update({ snapshot: {} }).eq("id", ownerExport.exportId),
    ]);
    for (const result of writes) expect(result.error).not.toBeNull();
    expect(exportInfo(ownerExport.exportId).status).toBe("succeeded");

    const deleting = await readyAccount("deleting");
    const queued = await request(deleting.account);
    sql(`update public.profiles set deleting_at = now() where id = '${deleting.account.id}'::uuid`);
    await drain();
    expect(exportInfo(queued.exportId)).toMatchObject({ status: "failed", error_code: "ACCOUNT_DELETING", object_key: null });
    await expectExportError(deleting.account.exports[0]!.requestExport({ expected_revision: 1, idempotency_key: newKey() }), "UNAUTHENTICATED");
    expect(await objectNames(deleting.account.id)).toEqual([]);

    const midway = await readyAccount("deleting-midway");
    const midwayExport = await request(midway.account);
    const run = await drain(fake, { onRendered: () => { sql(`update public.profiles set deleting_at = now() where id = '${midway.account.id}'::uuid`); } });
    expect(run.failed).toEqual({ ACCOUNT_DELETING: 1 });
    expect(exportInfo(midwayExport.exportId)).toMatchObject({ status: "failed", error_code: "ACCOUNT_DELETING", object_key: null });
    expect(await objectNames(midway.account.id)).toEqual([]);
  }, LONG_TIMEOUT);

  it("keeps private text out of every error, detail, summary and worker output", () => {
    const text = JSON.stringify({ errors: collectedErrors, summaries: allSummaries, races: raceLog });
    expect(text).not.toContain(SENTINEL);
    expect(text).not.toContain("Kontribusi");
    expect(text).not.toContain("/export/");
    expect(allSummaries.length).toBeGreaterThan(0);
    for (const summary of allSummaries) {
      expect(Object.keys(summary).sort()).toEqual([
        "exportCleanupClaimed", "exportCleanupCompleted", "exportCleanupRetried", "exportErrored", "exportExpired", "exportFailed",
        "exportJobsClaimed", "exportOrphansQueued", "exportSnapshotsRedacted", "exportStale", "exportSucceeded",
      ]);
    }
  });

  it("uses only workers' RPC surface: no export or CV table is readable with the service key", async () => {
    for (const table of ["cv_exports", "cv_documents", "cv_items", "achievements"] as const) {
      const result = await getAdmin().from(table).select("id").limit(1);
      expect(result.error, `${table} must not be readable by the worker credential`).not.toBeNull();
    }
    expect(getAdminConfig().url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):/);
  });
});

describe("T22 export status route and downloads (real Supabase, real Storage)", () => {
  it("serves status and named or inline downloads to the owner only, with owner-scoped short URLs and no private data", async () => {
    const { account: owner, bullet } = await readyAccount("pva", { displayName: `Ani ${SENTINEL}`, bullet: `${SENTINEL} bullet` });
    const other = await createAccount("pvb", { displayName: "Budi Contoh" });
    const requested = await request(owner);
    expect(requested.status).toBe("queued");

    const queued = await routeAs(owner, requested.exportId);
    expect(queued.status).toBe(200);
    expect(queued.headers.get("cache-control")).toBe("no-store");
    expect(await queued.json()).toMatchObject({ id: requested.exportId, status: "queued", expired: false, cv_revision: requested.cvRevision, page_count: null });

    await drain(fake);
    const done = await routeAs(owner, requested.exportId);
    const body = (await done.json()) as Record<string, unknown>;
    expect(done.status).toBe(200);
    expect(body).toMatchObject({ id: requested.exportId, status: "succeeded", expired: false, error_code: null });
    expect(typeof body.page_count).toBe("number");
    for (const forbidden of ["snapshot", "object_key", "attempt_token", "lease_expires_at", "idempotency_key", "user_id"]) {
      expect(Object.keys(body), forbidden).not.toContain(forbidden);
    }
    expect(JSON.stringify(body)).not.toContain(SENTINEL);
    expect(JSON.stringify(body)).not.toContain(bullet);
    expect(JSON.stringify(body)).not.toContain(owner.id);

    const results = [
      await routeAs(other, requested.exportId),
      await routeAs(other, randomUUID()),
      await routeAs(other, "not-a-uuid"),
      await routeAs(owner, randomUUID()),
    ];
    const texts: string[] = [];
    const parsed: Record<string, unknown>[] = [];
    for (const response of results) {
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const text = await response.text();
      texts.push(text);
      parsed.push(JSON.parse(text) as Record<string, unknown>);
    }
    for (const entry of parsed) {
      expect(Object.keys(entry).sort()).toEqual(["code", "correlationId", "message"]);
      expect({ ...entry, correlationId: null }).toEqual({ ...parsed[0], correlationId: null });
    }
    expect(parsed[0]).toMatchObject({ code: "EXPORT_NOT_FOUND" });
    const anonymous = await routeAs(null, requested.exportId);
    expect(anonymous.status).toBe(401);
    texts.push(await anonymous.text());

    const foreign = other.exports[0]!;
    const downloadError = await expectExportError(foreign.issueDownload({ export_id: requested.exportId, disposition: "inline" }), "EXPORT_NOT_FOUND");
    const retryError = await expectExportError(foreign.retryExport({ export_id: requested.exportId }), "EXPORT_NOT_FOUND");
    await expect(foreign.getExport(requested.exportId)).resolves.toBeNull();
    await expect(foreign.listExports()).resolves.toEqual([]);
    texts.push(JSON.stringify({ downloadError: downloadError.message, retryError: retryError.message }));

    const day = finishedDay(requested.exportId);
    expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const named = await owner.exports[0]!.issueDownload({ export_id: requested.exportId, disposition: "attachment" });
    const dflt = await owner.exports[0]!.issueDownload({ export_id: requested.exportId });
    expect(Object.keys(named).sort()).toEqual(["expiresInSeconds", "url"]);
    for (const issued of [named, dflt]) {
      expect(issued.expiresInSeconds).toBeLessThanOrEqual(300);
      const ttl = signedUrlTtlSeconds(issued.url);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(305);
      expect(issued.url).not.toContain(SENTINEL);
      expect(decodeURIComponent(issued.url)).not.toMatch(/Ani|Budi|Contoh/);
      const response = await fetch(issued.url);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-disposition")).toContain(`attachment; filename=WorkPulse-CV-${day}.pdf`);
      expect(Buffer.from((await response.arrayBuffer()).slice(0, 5)).toString("latin1")).toBe("%PDF-");
    }

    const inline = await owner.exports[0]!.issueDownload({ export_id: requested.exportId, disposition: "inline" });
    expect(signedUrlTtlSeconds(inline.url)).toBeLessThanOrEqual(305);
    expect(new URL(inline.url).searchParams.has("download")).toBe(false);
    const inlineResponse = await fetch(inline.url, { headers: { Origin: "http://127.0.0.1:3014" } });
    expect(inlineResponse.status).toBe(200);
    expect(inlineResponse.headers.get("content-disposition") ?? "").not.toContain("attachment");
    expect(inlineResponse.headers.get("access-control-allow-origin")).toBe("*");
    expect(inlineResponse.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from((await inlineResponse.arrayBuffer()).slice(0, 5)).toString("latin1")).toBe("%PDF-");
    const preflight = await fetch(inline.url, { method: "OPTIONS", headers: { Origin: "http://127.0.0.1:3014", "Access-Control-Request-Method": "GET" } });
    expect(preflight.status).toBe(200);

    sql(`update public.cv_exports set expires_at = clock_timestamp() - interval '1 minute' where id = '${requested.exportId}'::uuid`);
    const expired = (await (await routeAs(owner, requested.exportId)).json()) as Record<string, unknown>;
    expect(expired).toMatchObject({ status: "succeeded", expired: true });
    await expectExportError(owner.exports[0]!.issueDownload({ export_id: requested.exportId, disposition: "inline" }), "EXPORT_EXPIRED");

    const everything = [...texts, JSON.stringify(collectedErrors)].join("\n");
    expect(everything).not.toContain(SENTINEL);
    expect(everything).not.toContain(bullet);
  }, LONG_TIMEOUT);

  it("lets the status route follow an export from queued through running to succeeded", async () => {
    const { account } = await readyAccount("pvc");
    const requested = await request(account);
    const statusOf = async () => ((await (await routeAs(account, requested.exportId)).json()) as { status: string; page_count: number | null }).status;
    const seen = [await statusOf()];
    await drain(fake, { onRendered: async () => { seen.push(await statusOf()); } });
    seen.push(await statusOf());
    expect(seen).toEqual(["queued", "running", "succeeded"]);
  }, LONG_TIMEOUT);

  it("offers Download for the saved revision, and Regenerate (as a new request) once the CV changed", async () => {
    const { account } = await readyAccount("pvd");
    const service = account.exports[0]!;
    const requested = await request(account);
    await drain(fake);
    const saved = await cvRevision(account);
    expect(requested.cvRevision).toBe(saved);

    const [first] = await service.listExports(5);
    const sameRevision = exportActions({ row: first!, savedRevision: saved, readiness: await service.getReadiness(), now: new Date() });
    expect(sameRevision).toEqual({ primary: "download", secondary: [], disabledReason: null });

    await account.cv[0]!.saveEdits({ expected_revision: saved, title: `Judul baru ${randomUUID().slice(0, 8)}` });
    const savedAgain = await cvRevision(account);
    expect(savedAgain).toBe(saved + 1);
    const earlier = exportActions({ row: first!, savedRevision: savedAgain, readiness: await service.getReadiness(), now: new Date() });
    expect(earlier).toEqual({ primary: "regenerate", secondary: ["download"], disabledReason: null });

    const regenerated = await service.requestExport({ expected_revision: savedAgain, idempotency_key: newKey() });
    expect(regenerated.exportId).not.toBe(requested.exportId);
    expect(regenerated).toMatchObject({ reused: false, cvRevision: savedAgain, status: "queued" });
    expect(exportInfo(requested.exportId).cv_revision).toBe(saved);
    await drain(fake);
  }, LONG_TIMEOUT);

  it("offers Retry for a failure of the saved revision with attempts left, and Regenerate after the third attempt or a CV change", async () => {
    const { account } = await readyAccount("pve");
    const service = account.exports[0]!;
    const requested = await request(account);
    const now = () => new Date();
    const newest = async () => (await service.listExports(5))[0]!;

    await drain(failingRenderer("RENDERER_UNAVAILABLE"));
    let row = await newest();
    expect(row).toMatchObject({ id: requested.exportId, status: "failed", error_code: "RENDERER_UNAVAILABLE", attempt_count: 1 });
    const saved = await cvRevision(account);
    expect(exportActions({ row, savedRevision: saved, readiness: await service.getReadiness(), now: now() }).primary).toBe("retry");

    for (let attempt = 2; attempt <= 3; attempt += 1) {
      await service.retryExport({ export_id: requested.exportId });
      await drain(failingRenderer("RENDERER_UNAVAILABLE"));
    }
    row = await newest();
    expect(row).toMatchObject({ status: "failed", attempt_count: 3 });
    expect(exportActions({ row, savedRevision: saved, readiness: await service.getReadiness(), now: now() }))
      .toEqual({ primary: "regenerate", secondary: [], disabledReason: null });
    await expectExportError(service.retryExport({ export_id: requested.exportId }), "EXPORT_NOT_RETRYABLE");

    const other = await readyAccount("pvf");
    const failedEarlier = await request(other.account);
    await drain(failingRenderer("RENDERER_TIMEOUT"));
    const earlierRow = (await other.account.exports[0]!.listExports(5))[0]!;
    expect(earlierRow).toMatchObject({ id: failedEarlier.exportId, status: "failed", attempt_count: 1 });
    await other.account.cv[0]!.saveEdits({ expected_revision: await cvRevision(other.account), title: `Judul ${randomUUID().slice(0, 8)}` });
    const readiness = await other.account.exports[0]!.getReadiness();
    expect(exportActions({ row: earlierRow, savedRevision: await cvRevision(other.account), readiness, now: now() }))
      .toEqual({ primary: "regenerate", secondary: [], disabledReason: null });
  }, LONG_TIMEOUT);

  it("never makes two jobs for two clicks on the same saved revision", async () => {
    const { account } = await readyAccount("pvg");
    const service = account.exports[0]!;
    const revision = await cvRevision(account);
    const [one, two] = await Promise.all([
      service.requestExport({ expected_revision: revision, idempotency_key: newKey() }),
      service.requestExport({ expected_revision: revision, idempotency_key: newKey() }),
    ]);
    expect(one.exportId).toBe(two.exportId);
    expect([one.reused, two.reused].sort()).toEqual([false, true]);
    expect(exportCount(account.id)).toBe(1);
    await drain(fake);
  }, LONG_TIMEOUT);

  it("regenerates an expired export as a new request after validating the saved CV", async () => {
    const { account } = await readyAccount("pvh");
    const service = account.exports[0]!;
    const requested = await request(account);
    await drain(fake);
    sql(`update public.cv_exports set expires_at = clock_timestamp() - interval '1 minute' where id = '${requested.exportId}'::uuid`);
    const [row] = await service.listExports(5);
    const saved = await cvRevision(account);
    expect(exportActions({ row: row!, savedRevision: saved, readiness: await service.getReadiness(), now: new Date() }))
      .toEqual({ primary: "regenerate", secondary: [], disabledReason: null });
    const regenerated = await service.requestExport({ expected_revision: saved, idempotency_key: newKey() });
    expect(regenerated).toMatchObject({ reused: false, status: "queued" });
    expect(regenerated.exportId).not.toBe(requested.exportId);
    await drain(fake);
  }, LONG_TIMEOUT);

  it("blocks Export and Regenerate while the saved CV is blocked, but keeps Download of a finished PDF", async () => {
    const { account, achievement, itemId } = await readyAccount("pvi");
    const service = account.exports[0]!;
    const requested = await request(account);
    await drain(fake);
    const source = await achievementRow(account, achievement.id);
    const deleted = await account.clients[0]!.rpc("delete_achievement", { p_achievement_id: achievement.id, p_expected_revision: source.revision });
    expect(deleted.error).toBeNull();
    const readiness = await service.getReadiness();
    expect(readiness).toMatchObject({ ready: false, blockers: [{ code: "ITEM_DELETED", item_id: itemId }] });
    const [row] = await service.listExports(5);
    expect(row!.id).toBe(requested.exportId);
    const actions = exportActions({ row: row!, savedRevision: await cvRevision(account), readiness, now: new Date() });
    expect(actions).toEqual({ primary: "regenerate", secondary: ["download"], disabledReason: "cv.export.error.blocked" });
    const before = exportCount(account.id);
    await expectExportError(service.requestExport({ expected_revision: await cvRevision(account), idempotency_key: newKey() }), "EXPORT_BLOCKED");
    expect(exportCount(account.id)).toBe(before);
  }, LONG_TIMEOUT);

  it("serves, from the real Chromium renderer, the stored PDF through an inline URL: same bytes, same page count, readable text", async () => {
    const url = process.env["WORKPULSE_PDF_GOTENBERG_URL"];
    if (!url) throw new Error("Set WORKPULSE_PDF_GOTENBERG_URL (docs/verification/T21-pdf-renderer-runbook.md); this test never falls back to the fake renderer");
    const health = await fetch(`${url.replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!health?.ok) throw new Error("The PDF renderer is not reachable: start workpulse-t21-pdf; this test never falls back to the fake renderer");
    const renderer = resolvePdfRenderer({ mode: "gotenberg", baseUrl: url, nodeEnv: "test" });
    expect(renderer.kind).toBe("gotenberg");

    const bullet = "Pengelolaan anggaran Rp1,5 miliar — “tepat waktu”";
    const { account } = await readyAccount("pvj", { displayName: "Siti Nurhaliza Ç. Ñuñez", bullet });
    const requested = await request(account);
    expect(await drain(renderer)).toMatchObject({ succeeded: 1, failed: {}, errored: 0 });

    const status = (await (await routeAs(account, requested.exportId)).json()) as { status: string; page_count: number };
    expect(status.status).toBe("succeeded");
    const inline = await account.exports[0]!.issueDownload({ export_id: requested.exportId, disposition: "inline" });
    const response = await fetch(inline.url, { headers: { Origin: "http://127.0.0.1:3014" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const served = new Uint8Array(await response.arrayBuffer());
    const stored = (await pdfOf(requested.exportId)).bytes;
    const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
    expect(hash(served)).toBe(hash(stored));
    const parsed = await parseInThread("pdf-export", served);
    expect(parsed.status).toBe("ok");
    if (parsed.status !== "ok") return;
    expect(parsed.pageCount).toBe(status.page_count);
    expect((parsed.text ?? "").normalize("NFKC")).toContain(bullet.normalize("NFKC"));
    expect((parsed.text ?? "").normalize("NFKC")).toContain("Siti Nurhaliza Ç. Ñuñez".normalize("NFKC"));
  }, LONG_TIMEOUT);
});

describe("local CV export with the real Chromium renderer", () => {
  let renderer: PdfRenderer;

  beforeAll(async () => {
    const url = process.env["WORKPULSE_PDF_GOTENBERG_URL"];
    if (!url) throw new Error("Set WORKPULSE_PDF_GOTENBERG_URL (see docs/verification/T21-pdf-renderer-runbook.md); this suite never falls back to the fake renderer");
    const health = await fetch(`${url.replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!health || !health.ok) throw new Error("The PDF renderer is not reachable: start workpulse-t21-pdf (docs/verification/T21-pdf-renderer-runbook.md); this suite never falls back to the fake renderer");
    renderer = resolvePdfRenderer({ mode: "gotenberg", baseUrl: url, nodeEnv: "test" });
    if (renderer.kind !== "gotenberg") throw new Error("The real renderer suite must use the Gotenberg renderer");
  });

  async function exportAndRead(account: Account) {
    const requested = await request(account);
    const run = await drain(renderer);
    expect(run).toMatchObject({ succeeded: 1, failed: {}, errored: 0, stale: 0 });
    const info = exportInfo(requested.exportId);
    expect(info).toMatchObject({ status: "succeeded", error_code: null, ttl_ok: true });
    const pdf = await pdfOf(requested.exportId);
    return { requested, info, pdf, boxes: await pageBoxes(pdf.bytes) };
  }

  it.each(["en", "id"] as const)("renders a searchable A4 PDF with Indonesian text, an override and a long bullet (CV language %s)", async (locale) => {
    const { account, achievements } = await accountWithCv(`real-${locale}`, locale, [longBullet(1)]);
    const view = await cvView(account);
    const standalone = view.items.find((item) => item.achievement_id === achievements[1]!.id)!;
    const override = `Wording saya untuk ${locale}: Pemberdayaan 3.500 pelaku UMKM — “berkelanjutan”`;
    await account.cv[0]!.saveEdits({
      expected_revision: await cvRevision(account),
      summary_override: `Analis data berpengalaman (${locale}) dengan karakter Indonesia: Ç, Ñ, ñ, —, “”.`,
      item_overrides: [{ item_id: standalone.id, override_text: override }],
    });

    const { requested, info, pdf, boxes } = await exportAndRead(account);
    expectA4(boxes);
    expect(boxes).toHaveLength(info.page_count!);
    const text = normalize(pdf.text);
    expect(text.length).toBeGreaterThan(200);
    expect(text).toContain(normalize(NAME));
    expect(text).toContain(locale === "id" ? "Pengalaman" : "Experience");
    expect(text).toContain(locale === "id" ? "Pendidikan" : "Education");
    expect(text).toContain(normalize(INDONESIAN_BULLET));
    expect(text).toContain(normalize(override));
    expect(text).not.toContain(normalize(SECOND_INDONESIAN_BULLET));
    expect(text).toContain(normalize(achievements[2]!.bullet));
    expect(text).toContain("Universitas Gadjah Mada");
    expect(text).toContain("Analis data berpengalaman");

    const lower = text.toLowerCase();
    expect(lower).not.toContain("evidence");
    expect(lower).not.toContain("http");
    for (const item of view.items) expect(text).not.toContain(item.id);
    expect(text).not.toContain(account.id);
    expect(text).not.toContain(requested.exportId);
    expect(text).not.toContain("/export/");
    expect(text).not.toContain(info.object_key!);
  }, LONG_TIMEOUT);

  it("paginates a long CV into several A4 pages without losing the first or the last bullet", async () => {
    const extra = Array.from({ length: 12 }, (_, index) => longBullet(index + 10));
    const { account, achievements } = await accountWithCv("real-long", "id", extra);
    const { info, pdf, boxes } = await exportAndRead(account);
    expect(pdf.pageCount).toBeGreaterThan(1);
    expect(pdf.pageCount).toBeLessThanOrEqual(20);
    expect(pdf.pageCount).toBe(info.page_count);
    expectA4(boxes);
    expect(boxes).toHaveLength(pdf.pageCount);
    const text = normalize(pdf.text);
    for (const achievement of achievements) {
      expect(text).toContain(normalize(achievement.bullet.slice(0, 60)));
      expect(text).toContain(normalize(achievement.bullet.slice(-60)));
    }
    expect(text.indexOf(normalize(NAME))).toBe(0);
  }, LONG_TIMEOUT);

  it.each([
    ["Han", "李小龙"],
    ["Arabic", "محمد عبدالله"],
    ["Devanagari", "प्रिया शर्मा"],
  ])("exports a CV whose name is written in %s script (gate review RV1)", async (_script, name) => {
    const account = await createAccount(`real-name-${_script.toLowerCase()}`, { displayName: name });
    await account.cv[0]!.ensure();
    await select(account, "education", await createEducation(account, "Universitas Gadjah Mada"));
    await select(account, "experience", await createExperience(account, "PT Contoh Nusantara"));
    const { info, pdf, boxes } = await exportAndRead(account);
    expectA4(boxes);
    expect(pdf.pageCount).toBe(info.page_count);
    const text = normalize(pdf.text);
    expect(text).toContain("Universitas Gadjah Mada");
    expect(text).toContain("Education");
    expect(text).toContain("Experience");
  }, LONG_TIMEOUT);

  it("never falls back to the fake renderer: an unreachable renderer fails the job and stores nothing", async () => {
    const { account } = await accountWithCv("real-down", "en");
    const down = resolvePdfRenderer({ mode: "gotenberg", baseUrl: "http://127.0.0.1:9", nodeEnv: "test", timeoutMs: 2_000 });
    expect(down.kind).toBe("gotenberg");
    const requested = await request(account);
    const run = await drain(down);
    expect(run).toMatchObject({ succeeded: 0, failed: { RENDERER_UNAVAILABLE: 1 } });
    expect(exportInfo(requested.exportId)).toMatchObject({ status: "failed", error_code: "RENDERER_UNAVAILABLE", object_key: null });
    expect(await objectNames(account.id)).toEqual([]);
    await account.exports[0]!.retryExport({ export_id: requested.exportId });
    expect(await drain(renderer)).toMatchObject({ succeeded: 1 });
    expect(exportInfo(requested.exportId)).toMatchObject({ status: "succeeded", attempt_count: 2 });
    expect(allSummaries.every((summary) => !("pdfRenderer" in summary))).toBe(true);
    expect(getAdmin()).toBeDefined();
    expect(sql(`select count(*) from public.cv_exports where id = '${requested.exportId}'::uuid`)).toBe("1");
    expect(newKey()).toMatch(/^[0-9a-f-]{36}$/);
  }, LONG_TIMEOUT);
});
