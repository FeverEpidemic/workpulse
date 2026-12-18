import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { toImportReviewView } from "@/domain/import/review-view";
import { createDashboardService } from "@/features/dashboard/dashboard-service";
import { ImportServiceError } from "@/features/import/import-errors";
import { createImportReviewService } from "@/features/import/import-review-service";
import { createImportService } from "@/features/import/import-service";
import { createTimelineService } from "@/features/timeline/timeline-service";
import { ExplicitTestFakeAIProvider, type FakeAIScenario } from "@/server/ai/fake-provider";
import type { AIProvider } from "@/server/ai/provider";
import { resolveDocxRenderer } from "@/server/documents/docx-renderer";
import { parseInThread } from "@/server/documents/parse-in-thread";
import { PRIVATE_STORAGE_BUCKET } from "@/server/storage/constants";
import { resolveMalwareScanner, type MalwareScanner } from "@/server/storage/malware-scanner";
import { SupabaseStorageAdapter } from "@/server/storage/supabase-storage-adapter";

import { runAiWorkerOnce } from "../../workers/ai-worker.ts";
import { runImportWorkerOnce, type ImportWorkerOptions } from "../../workers/import-worker.ts";
import { createSupabaseAiWorkerGateway } from "../../workers/supabase-ai-gateway.ts";
import { createSupabaseImportWorkerGateway } from "../../workers/supabase-import-gateway.ts";
import { CV_LINES, cvPdf, PDF_MIME, rulesCvPdf } from "../import-fixtures";
import {
  createAccount, getAdmin, getAdminConfig, setupHarness, signIn, teardownHarness,
  type Account, type Client,
} from "./support/harness";

const CONTENT_SENTINEL = "WP-PRIVATE-IMPORT-SENTINEL";
const FILENAME_SENTINEL = `cv-WP-FILENAME-SENTINEL-${randomUUID()}.pdf`;

let admin: Client;
let importGateway: ReturnType<typeof createSupabaseImportWorkerGateway>;
let aiGateway: ReturnType<typeof createSupabaseAiWorkerGateway>;
let scanner: MalwareScanner;
/** Everything the suite could print or return besides owner rows: checked for sentinels at the end. */
const observed: string[] = [];
const consoleSpies: Array<ReturnType<typeof vi.spyOn>> = [];

const renderer = resolveDocxRenderer({ mode: "fake", nodeEnv: "test", countPdfPages: async () => ({ status: "error", code: "PAGE_COUNT_UNAVAILABLE" }) });

/** Another session of the same owner: a separate connection for race scenarios. */
async function secondSession(acc: Account): Promise<Account> {
  const res = await signIn(acc);
  if (res.error) throw new Error("import-commit fixture sign-in failed");
  return {
    ...acc,
    client: res.client,
    imports: createImportService({ client: res.client, admin, storage: new SupabaseStorageAdapter(admin), actorId: acc.id }),
    importReview: createImportReviewService({ client: res.client }),
  };
}

function body(bytes: Uint8Array) {
  return new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(bytes)); controller.close(); } });
}

async function upload(acc: Account, bytes: Uint8Array, extractionMode?: string) {
  return acc.imports.upload({
    idempotencyKey: randomUUID(), filename: encodeURIComponent(FILENAME_SENTINEL), contentType: PDF_MIME,
    contentLength: String(bytes.byteLength), body: body(bytes), extractionMode,
  });
}

async function importPass(overrides: Partial<ImportWorkerOptions> = {}) {
  const summary = await runImportWorkerOnce({ ...importGateway, scanner, renderer, parse: parseInThread, ...overrides });
  observed.push(JSON.stringify(summary));
  return summary;
}

async function aiPass(provider: AIProvider) {
  const summary = await runAiWorkerOnce({ database: aiGateway, provider });
  observed.push(JSON.stringify(summary));
  return summary;
}

async function batchRow(id: string) {
  const { data, error } = await admin.from("import_batches").select("*").eq("id", id).single();
  if (error || !data) throw new Error("batch unavailable");
  return data;
}

async function items(id: string) {
  const { data, error } = await admin.from("import_items").select("*").eq("batch_id", id).order("entity_type").order("ordinal");
  if (error) throw new Error("items unavailable");
  return data ?? [];
}

type Item = Awaited<ReturnType<typeof items>>[number];
const payloadOf = (item: Item) => item.payload as Record<string, unknown>;

async function drive(batchId: string, provider: AIProvider = new ExplicitTestFakeAIProvider("valid")) {
  for (let pass = 0; pass < 20; pass += 1) {
    const row = await batchRow(batchId);
    if (!["queued", "running"].includes(row.status) || row.stage === "uploading") return row;
    if (row.stage === "extracting") await aiPass(provider);
    else await importPass();
  }
  return batchRow(batchId);
}

/** A batch in review built by the real pipeline (upload, ClamAV, parser, fake AI). */
async function reviewBatch(acc: Account, custom: string[] | null = null, scenario: FakeAIScenario = "valid"): Promise<string> {
  // The parser needs at least 200 readable characters, so custom candidate lines are padded with prose.
  const filler = [CV_LINES[CV_LINES.length - 1]!, "Ringkasan tambahan untuk kebutuhan uji integrasi impor CV berbahasa Indonesia.", "Kemampuan komunikasi lintas tim dan pelaporan berkala kepada pemangku kepentingan."];
  const lines = custom ? [CV_LINES[0]!, ...custom, ...filler] : [...CV_LINES, ...filler];
  const view = await upload(acc, cvPdf(1, lines));
  const row = await drive(view.batchId!, new ExplicitTestFakeAIProvider(scenario));
  if (row.status !== "review") throw new Error(`fixture batch did not reach review: ${row.status} ${row.error_code ?? ""}`);
  return view.batchId!;
}

async function canonicalCountsByTable(acc: Account) {
  const counts = { experiences: 0, education: 0, certifications: 0, skills: 0, achievements: 0 };
  for (const table of ["experiences", "education", "certifications", "skills", "achievements"] as const) {
    const { count, error } = await acc.client.from(table).select("id", { count: "exact", head: true }).eq("user_id", acc.id);
    if (error) throw new Error("count unavailable");
    counts[table] = count ?? 0;
  }
  return counts;
}

async function canonicalCount(acc: Account): Promise<number> {
  let total = 0;
  for (const table of ["experiences", "education", "certifications", "skills", "projects", "activities", "achievements"] as const) {
    const { count, error } = await acc.client.from(table).select("id", { count: "exact", head: true }).eq("user_id", acc.id);
    if (error) throw new Error("count unavailable");
    total += count ?? 0;
  }
  return total;
}

async function profileState(acc: Account) {
  const { data, error } = await acc.client.from("profiles").select("*").eq("id", acc.id).single();
  if (error || !data) throw new Error("profile unavailable");
  return data;
}

async function createExperience(acc: Account, organization: string, roleTitle: string) {
  const { data, error } = await acc.client.rpc("create_experience_idempotent", {
    p_operation_key: randomUUID(), p_organization: organization, p_role_title: roleTitle, p_description: null as never, p_kind: "employment",
    p_start_date: null as never, p_start_precision: null as never, p_end_date: null as never, p_end_precision: null as never, p_is_current: false,
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row) throw new Error("experience fixture failed");
  return row;
}

async function createSkill(acc: Account, name: string) {
  const { data, error } = await acc.client.rpc("create_skill_idempotent", { p_operation_key: randomUUID(), p_name: name });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row) throw new Error("skill fixture failed");
  return row;
}

async function importObjects(userId: string): Promise<string[]> {
  const { data } = await admin.storage.from(PRIVATE_STORAGE_BUCKET).list(`${userId}/import`);
  return (data ?? []).map((object) => object.name);
}

function record(value: unknown) {
  observed.push(typeof value === "string" ? value : JSON.stringify(value));
}

async function failure(promise: Promise<unknown>): Promise<ImportServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ImportServiceError);
    const known = error as ImportServiceError;
    record({ code: known.code, message: known.message, itemErrors: known.itemErrors });
    return known;
  }
  throw new Error("expected a service error");
}

const outcomeCode = (result: PromiseSettledResult<unknown>) =>
  result.status === "fulfilled" ? "ok" : (result.reason instanceof ImportServiceError ? result.reason.code : "UNEXPECTED");

let ownerA: Account;
let ownerB: Account;

beforeAll(async () => {
  setupHarness();
  admin = getAdmin();
  const config = getAdminConfig();
  importGateway = createSupabaseImportWorkerGateway(config);
  aiGateway = createSupabaseAiWorkerGateway(config);
  scanner = resolveMalwareScanner({ mode: "clamav", clamdHost: "127.0.0.1", clamdPort: 13310 });
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    consoleSpies.push(vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { record(args.map(String).join(" ")); }));
  }
});

afterAll(async () => {
  for (const spy of consoleSpies) spy.mockRestore();
  await teardownHarness();
});

describe("T16 import commit against local Supabase, Storage and ClamAV", () => {
  beforeAll(async () => {
    ownerA = await createAccount("a", { onboard: true, locale: "id", consent: true, aiPlan: "unlimited", prefix: "import-commit" });
    ownerB = await createAccount("b", { onboard: true, locale: "id", consent: true, aiPlan: "unlimited", prefix: "import-commit" });
  });

  it("1. Indonesian CV with overlapping employment: edit, map, confirm once, then commit atomically and idempotently", async () => {
    const existingSkill = await createSkill(ownerA, "SQL");
    const lines = [...CV_LINES, "ACH|Menyusun dashboard operasional|WP Labs"];
    const view = await upload(ownerA, cvPdf(1, lines));
    expect((await drive(view.batchId!)).status).toBe("review");
    const batchId = view.batchId!;
    const staged = await items(batchId);
    const experience = (organization: string) => staged.find((item) => item.entity_type === "experience" && payloadOf(item).organization === organization)!;
    const skill = (name: string) => staged.find((item) => item.entity_type === "skill" && payloadOf(item).name === name)!;
    const achievements = staged.filter((item) => item.entity_type === "achievement");
    expect(achievements).toHaveLength(2);
    const confirmTarget = achievements.find((item) => String(payloadOf(item).title).startsWith("Menurunkan"))!;
    const draftTarget = achievements.find((item) => String(payloadOf(item).title).startsWith("Menyusun"))!;

    await ownerA.importReview.updateItem({ item_id: experience("PT Sentinel Nusantara").id, expected_revision: 1, payload_patch: { role_title: "Analis Data Senior" } });
    await ownerA.importReview.updateItem({ item_id: skill("SQL").id, expected_revision: 1, action: "map", target_id: existingSkill.id });
    await ownerA.importReview.updateItem({
      item_id: confirmTarget.id, expected_revision: 1, action: "create", confirm_requested: true,
      payload_patch: { contribution: "Menyusun laporan otomatis", outcome: "Waktu laporan turun dari 5 ke 2 jam", achieved_on: "2021-06-15" },
    });
    // Persisted review choices survive a fresh read.
    const reread = (await items(batchId)).find((item) => item.id === skill("SQL").id)!;
    expect(reread).toMatchObject({ action: "map", target_id: existingSkill.id });
    expect(await ownerA.importReview.validate(batchId)).toEqual([]);

    const before = await canonicalCount(ownerA);
    const revision = (await batchRow(batchId)).revision;
    const result = await ownerA.importReview.commit({ batch_id: batchId, expected_revision: revision });
    record(result);
    expect(result.counts).toMatchObject({
      experience: { created: 2, mapped: 0, skipped: 0 }, education: { created: 1, mapped: 0, skipped: 0 },
      certification: { created: 1, mapped: 0, skipped: 0 }, skill: { created: 1, mapped: 1, skipped: 0 },
      achievement: { created: 2, mapped: 0, skipped: 0 },
    });
    expect(result).toMatchObject({ confirmed_achievements: 1, onboarding_completed: false, profile_fields_applied: 0 });
    // 2 experiences + 1 education + 1 certification + 1 skill + 2 achievements.
    expect(await canonicalCount(ownerA)).toBe(before + 7);

    const { data: experiences } = await ownerA.client.from("experiences").select("*").eq("user_id", ownerA.id).in("organization", ["PT Sentinel Nusantara", "WP Labs"]);
    const sentinel = experiences!.find((row) => row.organization === "PT Sentinel Nusantara")!;
    const labs = experiences!.find((row) => row.organization === "WP Labs")!;
    expect(sentinel).toMatchObject({ role_title: "Analis Data Senior", start_precision: "year", end_precision: "year", is_current: false });
    expect(labs).toMatchObject({ role_title: "Data Lead", start_precision: "year", end_date: null, end_precision: null, is_current: true });
    expect(new Date(labs.start_date!).getTime()).toBeLessThan(new Date(sentinel.end_date!).getTime());

    const { data: created } = await ownerA.client.from("achievements").select("*").eq("user_id", ownerA.id).eq("origin", "import");
    const confirmed = created!.find((row) => row.status === "confirmed")!;
    const draft = created!.find((row) => row.status === "draft")!;
    expect(created).toHaveLength(2);
    expect(confirmed).toMatchObject({ experience_id: sentinel.id, achieved_on: "2021-06-15", source_activity_revision: null, activity_id: null });
    expect(confirmed.cv_bullet).toBe("Menyusun laporan otomatis. Waktu laporan turun dari 5 ke 2 jam");
    expect(confirmed.source_excerpt).toBe(confirmTarget.source_excerpt);
    expect(draft).toMatchObject({ experience_id: labs.id, cv_bullet: null });
    const { data: skills } = await ownerA.client.from("skills").select("id, name").eq("user_id", ownerA.id);
    expect(skills!.filter((row) => row.name.toLowerCase() === "sql")).toHaveLength(1);
    expect(skills!.some((row) => row.name === "Statistika")).toBe(true);
    void draftTarget;

    const dashboard = await createDashboardService(ownerA.client).getDashboard();
    expect(dashboard.summary).toMatchObject({ confirmedAchievementCount: 1, hasCareerRecords: true });
    const timeline = await createTimelineService(ownerA.client).getTimeline({ type: "", project: "" });
    const titles = timeline.groups.flatMap((group) => group.events.map((event) => event.title));
    expect(titles).toEqual(expect.arrayContaining(["Analis Data Senior", "Data Lead", "S1 Statistika"]));
    expect(titles).toContain(confirmed.title);
    expect(titles).not.toContain(draft.title);

    const again = await ownerA.importReview.commit({ batch_id: batchId, expected_revision: 1 });
    expect(again).toEqual(result);
    expect(await canonicalCount(ownerA)).toBe(before + 7);
    expect(await batchRow(batchId)).toMatchObject({ status: "committed" });
  });

  it("2. three parallel commits from three sessions create one set of rows and return one result", async () => {
    const batchId = await reviewBatch(ownerA, ["EXP|Paralel Nusantara|Analis|2020|2021", "SKILL|Rust", "ACH|Membangun layanan paralel|Paralel Nusantara"]);
    const sessions = await Promise.all([1, 2, 3].map(() => secondSession(ownerA)));
    const before = await canonicalCount(ownerA);
    const revision = (await batchRow(batchId)).revision;
    const settled = await Promise.allSettled(sessions.map((session) => session.importReview.commit({ batch_id: batchId, expected_revision: revision })));
    expect(settled.map(outcomeCode)).toEqual(["ok", "ok", "ok"]);
    const results = settled.map((entry) => (entry as PromiseFulfilledResult<unknown>).value);
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
    record(results[0]);
    expect(await canonicalCount(ownerA)).toBe(before + 3);
  });

  it("3. one invalid selected item rolls everything back; fixing it lets the commit succeed", async () => {
    const batchId = await reviewBatch(ownerA, ["EXP|Rollback Nusantara|Analis|2018|2019", "SKILL|Elixir"], "import_partial");
    const staged = await items(batchId);
    const before = { count: await canonicalCount(ownerA), profile: await profileState(ownerA) };
    const revision = (await batchRow(batchId)).revision;
    const error = await failure(ownerA.importReview.commit({ batch_id: batchId, expected_revision: revision }));
    expect(error.code).toBe("ITEM_INVALID");
    const experienceItem = staged.find((item) => item.entity_type === "experience")!;
    expect(error.itemErrors).toContainEqual({ item_id: experienceItem.id, field: "role_title", code: "REQUIRED" });
    expect(await canonicalCount(ownerA)).toBe(before.count);
    const profile = await profileState(ownerA);
    expect({ revision: profile.revision, onboarding: profile.onboarding_completed_at }).toEqual({ revision: before.profile.revision, onboarding: before.profile.onboarding_completed_at });
    expect(await batchRow(batchId)).toMatchObject({ status: "review", committed_at: null, commit_result: null });
    expect((await items(batchId)).every((item) => item.committed_id === null)).toBe(true);
    expect(await ownerA.importReview.validate(batchId)).toEqual(error.itemErrors);

    const skipped = await ownerA.importReview.updateItem({ item_id: experienceItem.id, expected_revision: experienceItem.revision, payload_patch: { role_title: "Analis Tambahan" } });
    const result = await ownerA.importReview.commit({ batch_id: batchId, expected_revision: skipped.batchRevision });
    expect(result.counts.experience.created).toBe(1);
    expect(await canonicalCount(ownerA)).toBe(before.count + 2);
  });

  it("4. map reuses only the owner's rows, never changes them, and a deleted target blocks the commit", async () => {
    const foreign = await createSkill(ownerB, "B Private Skill");
    const mine = await createExperience(ownerA, "PT Lama Sentosa", "Staf");
    const batchId = await reviewBatch(ownerA, ["EXP|Target Nusantara|Analis|2016|2017", "SKILL|Kotlin"]);
    const staged = await items(batchId);
    const skillItem = staged.find((item) => item.entity_type === "skill")!;
    const experienceItem = staged.find((item) => item.entity_type === "experience")!;
    expect((await failure(ownerA.importReview.updateItem({ item_id: skillItem.id, expected_revision: 1, action: "map", target_id: foreign.id }))).code).toBe("TARGET_INVALID");
    expect((await failure(ownerA.importReview.updateItem({ item_id: skillItem.id, expected_revision: 1, action: "map", target_id: randomUUID() }))).code).toBe("TARGET_INVALID");
    expect((await failure(ownerA.importReview.updateItem({ item_id: skillItem.id, expected_revision: 1, action: "map", target_id: mine.id }))).code).toBe("TARGET_INVALID");

    const mapped = await ownerA.importReview.updateItem({ item_id: experienceItem.id, expected_revision: 1, action: "map", target_id: mine.id });
    await ownerA.client.rpc("delete_experience", { p_experience_id: mine.id, p_expected_revision: mine.revision });
    const before = await canonicalCount(ownerA);
    const blocked = await failure(ownerA.importReview.commit({ batch_id: batchId, expected_revision: mapped.batchRevision }));
    expect(blocked.code).toBe("ITEM_INVALID");
    expect(blocked.itemErrors).toContainEqual({ item_id: experienceItem.id, field: "target_id", code: "TARGET_UNAVAILABLE" });
    expect(await canonicalCount(ownerA)).toBe(before);

    const target = await createExperience(ownerA, "PT Target Tetap", "Staf");
    const remapped = await ownerA.importReview.updateItem({ item_id: experienceItem.id, expected_revision: mapped.itemRevision, action: "map", target_id: target.id });
    const result = await ownerA.importReview.commit({ batch_id: batchId, expected_revision: remapped.batchRevision });
    expect(result.counts.experience).toEqual({ created: 0, mapped: 1, skipped: 0 });
    const { data: after } = await ownerA.client.from("experiences").select("*").eq("id", target.id).single();
    expect(after).toEqual(target);
  });

  it("5. a new user completes onboarding through the commit, and only with a real name", async () => {
    const fresh = await createAccount("new", { onboard: false, consent: true, aiPlan: "unlimited", prefix: "import-commit" });
    const batchId = await reviewBatch(fresh, ["EXP|Onboarding Nusantara|Analis|2020|2021"]);
    const revision = (await batchRow(batchId)).revision;
    expect((await failure(fresh.importReview.commit({ batch_id: batchId, expected_revision: revision }))).code).toBe("ONBOARDING_REQUIRED");
    expect((await failure(fresh.importReview.commit({
      batch_id: batchId, expected_revision: revision, onboarding: { display_name: "Pending Onboarding", locale: "id", timezone: "Asia/Jakarta" },
    }))).code).toBe("ONBOARDING_INVALID");
    expect((await profileState(fresh)).onboarding_completed_at).toBeNull();
    expect(await canonicalCount(fresh)).toBe(0);

    const result = await fresh.importReview.commit({
      batch_id: batchId, expected_revision: revision, onboarding: { display_name: "Dewi Nyata", locale: "id", timezone: "Asia/Jakarta" },
    });
    expect(result.onboarding_completed).toBe(true);
    const { data: profile } = await fresh.client.from("profiles").select("display_name, locale, timezone, onboarding_completed_at").eq("id", fresh.id).single();
    // The workspace guard redirects to onboarding only while onboarding_completed_at is empty.
    expect(profile).toMatchObject({ display_name: "Dewi Nyata", locale: "id", timezone: "Asia/Jakarta" });
    expect(profile!.onboarding_completed_at).not.toBeNull();
    expect(await canonicalCount(fresh)).toBe(1);
  });

  it("6a. commit racing an item update serialises: one wins, the other gets a clear conflict", async () => {
    const batchId = await reviewBatch(ownerA, ["EXP|Balapan Satu|Analis|2015|2016", "SKILL|Scala"]);
    const experienceItem = (await items(batchId)).find((item) => item.entity_type === "experience")!;
    const revision = (await batchRow(batchId)).revision;
    const [committer, editor] = await Promise.all([secondSession(ownerA), secondSession(ownerA)]);
    const before = await canonicalCount(ownerA);
    const settled = await Promise.allSettled([
      committer.importReview.commit({ batch_id: batchId, expected_revision: revision }),
      editor.importReview.updateItem({ item_id: experienceItem.id, expected_revision: 1, action: "skip" }),
    ]);
    const codes = settled.map(outcomeCode);
    const allowed = [["ok", "NOT_REVIEWABLE"], ["STALE", "ok"]];
    expect(allowed).toContainEqual(codes);
    const after = await canonicalCount(ownerA);
    expect(after).toBe(codes[0] === "ok" ? before + 2 : before);
  });

  it("6b. commit racing a cancel serialises without leaving rows behind a cancelled batch", async () => {
    const batchId = await reviewBatch(ownerA, ["EXP|Balapan Dua|Analis|2014|2015", "SKILL|Haskell"]);
    const revision = (await batchRow(batchId)).revision;
    const [committer, canceller] = await Promise.all([secondSession(ownerA), secondSession(ownerA)]);
    const before = await canonicalCount(ownerA);
    const settled = await Promise.allSettled([
      committer.importReview.commit({ batch_id: batchId, expected_revision: revision }),
      canceller.imports.cancel(batchId),
    ]);
    const codes = settled.map(outcomeCode);
    expect([["ok", "NOT_CANCELLABLE"], ["NOT_COMMITTABLE", "ok"]]).toContainEqual(codes);
    const row = await batchRow(batchId);
    expect(row.status).toBe(codes[0] === "ok" ? "committed" : "cancelled");
    expect(await canonicalCount(ownerA)).toBe(codes[0] === "ok" ? before + 2 : before);
  });

  it("6c. commit racing a delete of its map target leaves no orphan and no deadlock", async () => {
    const target = await createExperience(ownerA, "PT Balapan Tiga", "Staf");
    const batchId = await reviewBatch(ownerA, ["EXP|Balapan Tiga|Analis|2013|2014", "ACH|Membangun sistem balapan|Balapan Tiga"]);
    const staged = await items(batchId);
    const experienceItem = staged.find((item) => item.entity_type === "experience")!;
    const mapped = await ownerA.importReview.updateItem({ item_id: experienceItem.id, expected_revision: 1, action: "map", target_id: target.id });
    const [committer, deleter] = await Promise.all([secondSession(ownerA), secondSession(ownerA)]);
    const settled = await Promise.allSettled([
      committer.importReview.commit({ batch_id: batchId, expected_revision: mapped.batchRevision }),
      (async () => {
        const { error } = await deleter.client.rpc("delete_experience", { p_experience_id: target.id, p_expected_revision: target.revision });
        if (error) throw new ImportServiceError("UNAVAILABLE");
      })(),
    ]);
    const codes = settled.map(outcomeCode);
    expect([["ok", "ok"], ["ITEM_INVALID", "ok"]]).toContainEqual(codes);
    expect((await ownerA.client.from("experiences").select("id").eq("id", target.id)).data).toEqual([]);
    const { data: dangling } = await ownerA.client.from("achievements").select("id, experience_id").eq("user_id", ownerA.id).eq("origin", "import").eq("experience_id", target.id);
    expect(dangling).toEqual([]);
  });

  it("7. after commit the purge clears staged text but keeps mappings, and the achievement keeps its excerpt", async () => {
    const batchId = await reviewBatch(ownerA, ["EXP|Retensi Nusantara|Analis|2012|2013", "ACH|Menyusun arsip retensi|Retensi Nusantara"]);
    const revision = (await batchRow(batchId)).revision;
    const result = await ownerA.importReview.commit({ batch_id: batchId, expected_revision: revision });
    expect(result.counts.achievement.created).toBe(1);
    const committedRows = (await items(batchId)).filter((item) => item.committed_id !== null);
    const achievementItem = committedRows.find((item) => item.entity_type === "achievement")!;
    const excerpt = achievementItem.source_excerpt!;
    expect(await importObjects(ownerA.id)).toContain(batchId);
    for (let pass = 0; pass < 3; pass += 1) await importPass();
    const row = await batchRow(batchId);
    expect(row).toMatchObject({ status: "committed", extracted_text: null, file_key: null });
    expect(row.purged_at).not.toBeNull();
    expect(row.commit_result).not.toBeNull();
    const after = await items(batchId);
    expect(after.every((item) => item.payload === null && item.source_excerpt === null && item.purged_at !== null)).toBe(true);
    expect(after.filter((item) => item.committed_id !== null).map((item) => item.committed_id).sort())
      .toEqual(committedRows.map((item) => item.committed_id).sort());
    expect(await importObjects(ownerA.id)).not.toContain(batchId);
    const { data: achievement } = await ownerA.client.from("achievements").select("source_excerpt, origin").eq("id", achievementItem.committed_id!).single();
    expect(achievement).toEqual({ source_excerpt: excerpt, origin: "import" });
    // A repeated commit after the purge still answers with the first result.
    expect(await ownerA.importReview.commit({ batch_id: batchId, expected_revision: 1 })).toEqual(result);
  });

  it("8. another account cannot update, validate or commit a batch, and clients cannot write import tables", async () => {
    const batchId = await reviewBatch(ownerA, ["EXP|Isolasi Nusantara|Analis|2011|2012"]);
    const staged = await items(batchId);
    const revision = (await batchRow(batchId)).revision;
    expect((await failure(ownerB.importReview.commit({ batch_id: batchId, expected_revision: revision }))).code).toBe("NOT_FOUND");
    expect((await failure(ownerB.importReview.validate(batchId))).code).toBe("NOT_FOUND");
    expect((await failure(ownerB.importReview.updateItem({ item_id: staged[0]!.id, expected_revision: 1, action: "skip" }))).code).toBe("NOT_FOUND");
    expect((await ownerA.client.from("import_items").update({ action: "skip" }).eq("id", staged[0]!.id)).error).not.toBeNull();
    expect((await ownerA.client.from("import_batches").update({ status: "committed" }).eq("id", batchId)).error).not.toBeNull();
    expect((await ownerA.client.from("import_items").insert({ user_id: ownerA.id, batch_id: batchId, entity_type: "skill", ordinal: 99 })).error).not.toBeNull();
    expect((await ownerA.client.from("import_items").delete().eq("id", staged[0]!.id)).error).not.toBeNull();
    expect(await items(batchId)).toHaveLength(staged.length);
    // The owner's own view of the result is readable but not writable.
    await ownerA.imports.cancel(batchId);
  });

  it("T26. a rules batch without consent: review, edit, commit with onboarding, then purge text and object", async () => {
    const fresh = await createAccount("rules", { onboard: false, consent: false, aiPlan: "unlimited", prefix: "import-commit" });
    const view = await upload(fresh, rulesCvPdf(), "rules");
    const row = await drive(view.batchId!);
    expect(row).toMatchObject({ status: "review", extraction_mode: "rules" });
    const staged = await items(view.batchId!);
    const experienceItem = staged.find((item) => item.entity_type === "experience")!;
    // Rules never guess the kind of employment, so the user picks it in review.
    expect(payloadOf(experienceItem).kind).toBeNull();
    const saved = await fresh.importReview.updateItem({ item_id: experienceItem.id, expected_revision: 1, payload_patch: { kind: "employment" } });
    expect(await fresh.importReview.validate(view.batchId!)).toEqual([]);
    const result = await fresh.importReview.commit({
      batch_id: view.batchId!, expected_revision: saved.batchRevision,
      onboarding: { display_name: "Rina Fiktif", locale: "en", timezone: "Asia/Jakarta" },
    });
    record(result);
    expect(result).toMatchObject({ onboarding_completed: true });
    expect(result.counts).toMatchObject({
      experience: { created: 1 }, education: { created: 1 }, skill: { created: 2 }, achievement: { created: 0 }, certification: { created: 0 },
    });
    expect(await canonicalCount(fresh)).toBe(4);
    expect((await admin.from("ai_jobs").select("id").eq("import_batch_id", view.batchId!)).data).toEqual([]);
    const { data: profile } = await fresh.client.from("profiles").select("ai_consent_at").eq("id", fresh.id).single();
    expect(profile!.ai_consent_at).toBeNull();

    expect(await importObjects(fresh.id)).toContain(view.batchId);
    for (let pass = 0; pass < 3; pass += 1) await importPass();
    expect(await batchRow(view.batchId!)).toMatchObject({ status: "committed", extracted_text: null, file_key: null });
    expect(await importObjects(fresh.id)).not.toContain(view.batchId);
  });

  it("9. log hygiene: errors, details, results and console output never carry CV text or file names", () => {
    const joined = observed.join("\n");
    expect(observed.length).toBeGreaterThan(10);
    expect(joined).not.toContain(CONTENT_SENTINEL);
    expect(joined).not.toContain(FILENAME_SENTINEL);
    expect(joined).not.toContain("PT Sentinel Nusantara");
    expect(joined).not.toContain("Menurunkan waktu laporan");
    expect(joined).not.toMatch(/cv-WP-FILENAME/);
    expect(joined).not.toContain("WP-RULES-PRIVATE-SENTINEL");
    expect(joined).not.toContain("PT Contoh Rekaan");
  });
});

describe("T17 import review read model against local Supabase, Storage and ClamAV", () => {
  let revA: Account;
  let revB: Account;

  beforeAll(async () => {
    revA = await createAccount("rev-a", { onboard: true, locale: "id", consent: true, aiPlan: "unlimited", prefix: "import-review" });
    revB = await createAccount("rev-b", { onboard: true, locale: "id", consent: true, aiPlan: "unlimited", prefix: "import-review" });
  });

  it("1. loads groups, excerpts and revisions; map options are only the owner's records", async () => {
    const skillA = await createSkill(revA, "SQL");
    const experienceA = await createExperience(revA, "PT Lama Sentosa", "Staf");
    const skillB = await createSkill(revB, "SQL");
    const experienceB = await createExperience(revB, "B-ONLY-ORG", "Staf B");
    const batchId = await reviewBatch(revA);

    const snapshot = await revA.importViews.getReviewView(batchId);
    const view = toImportReviewView(snapshot);
    expect(view.state).toBe("review");
    expect(view.groups.map((group) => group.type)).toEqual(["experience", "education", "certification", "skill", "achievement"]);
    expect(view.groups[0]!.candidates.map((candidate) => candidate.excerpt)).toEqual([
      "EXP|PT Sentinel Nusantara|Analis Data|2019|2022", "EXP|WP Labs|Data Lead|2021|",
    ]);
    expect(view.groups[0]!.candidates.every((candidate) => candidate.revision >= 1 && candidate.action === "create")).toBe(true);
    expect(view.summary.byType.experience.create).toBe(2);
    expect(view.revision).toBe((await batchRow(batchId)).revision);

    // Existing SQL: blocking duplicate from validation with a Map target; the owner's records only.
    const sql = view.groups.find((group) => group.type === "skill")!.candidates.find((candidate) => candidate.fields[0]!.value === "SQL")!;
    expect(sql.duplicate).toMatchObject({ source: "validation", targetId: skillA.id, blocking: true });
    const ids = JSON.stringify(snapshot.targets);
    expect(ids).toContain(skillA.id);
    expect(ids).toContain(experienceA.id);
    expect(ids).not.toContain(skillB.id);
    expect(ids).not.toContain(experienceB.id);
    expect(ids).not.toContain("B-ONLY-ORG");
    expect(view.canCommit).toBe(false);
    expect(view.commitBlockers).toEqual([{ kind: "validation", count: 1 }]);
    await revA.importReview.updateItem({ item_id: sql.id, expected_revision: sql.revision, action: "skip" });
  });

  it("2. persists action, map target, patch and confirm: a fresh read shows the same choices and a higher batch revision", async () => {
    const skillA = await createSkill(revA, "Kotlin");
    const batchId = await reviewBatch(revA);
    const first = toImportReviewView(await revA.importViews.getReviewView(batchId));
    const candidates = first.groups.flatMap((group) => group.candidates);
    const role = candidates.find((candidate) => candidate.type === "experience")!;
    const achievement = candidates.find((candidate) => candidate.type === "achievement")!;
    const stat = candidates.find((candidate) => candidate.type === "skill" && candidate.fields[0]!.value === "Statistika")!;

    await revA.importReview.updateItem({ item_id: role.id, expected_revision: role.revision, payload_patch: { role_title: "Analis Senior" } });
    await revA.importReview.updateItem({ item_id: stat.id, expected_revision: stat.revision, action: "map", target_id: skillA.id });
    expect(achievement.confirm.canConfirm).toBe(false);
    await revA.importReview.updateItem({
      item_id: achievement.id, expected_revision: achievement.revision, confirm_requested: true,
      payload_patch: { contribution: "Menyusun laporan otomatis", outcome: "Waktu laporan turun", achieved_on: "2021-06-15" },
    });

    const second = toImportReviewView(await revA.importViews.getReviewView(batchId));
    const again = second.groups.flatMap((group) => group.candidates);
    expect(again.find((c) => c.id === role.id)!.fields.find((f) => f.name === "role_title")!.value).toBe("Analis Senior");
    expect(again.find((c) => c.id === stat.id)).toMatchObject({ action: "map", targetId: skillA.id });
    expect(again.find((c) => c.id === achievement.id)).toMatchObject({ confirmRequested: true, confirm: { canConfirm: true, requested: true } });
    expect(second.revision).toBeGreaterThan(first.revision);
    expect(second.summary.confirmedAchievements).toBe(1);
    // The pre-existing SQL skill of owner A is still a validation error until it is mapped or skipped.
    for (const error of second.errorSummary) expect(error.field).toBe("name");
  });

  it("3. two edits on the same revision: the second is STALE and the saved value is not overwritten", async () => {
    const batchId = await reviewBatch(revA);
    const view = toImportReviewView(await revA.importViews.getReviewView(batchId));
    const role = view.groups[0]!.candidates[0]!;
    await revA.importReview.updateItem({ item_id: role.id, expected_revision: role.revision, payload_patch: { role_title: "Pertama" } });
    const stale = await failure(revA.importReview.updateItem({ item_id: role.id, expected_revision: role.revision, payload_patch: { role_title: "Kedua" } }));
    expect(stale.code).toBe("STALE");
    const saved = toImportReviewView(await revA.importViews.getReviewView(batchId)).groups[0]!.candidates[0]!;
    expect(saved.fields.find((f) => f.name === "role_title")!.value).toBe("Pertama");
    expect(saved.revision).toBe(role.revision + 1);
  });

  it("4. commit shows the stored result equal to real row counts, is idempotent and leaves a mapped target untouched", async () => {
    const skillA = await createSkill(revA, "Scala");
    const batchId = await reviewBatch(revA);
    let view = toImportReviewView(await revA.importViews.getReviewView(batchId));
    for (const candidate of view.groups.flatMap((group) => group.candidates)) {
      if (candidate.type === "skill" && candidate.fields[0]!.value === "SQL") {
        await revA.importReview.updateItem({ item_id: candidate.id, expected_revision: candidate.revision, action: "skip" });
      }
      if (candidate.type === "skill" && candidate.fields[0]!.value === "Statistika") {
        await revA.importReview.updateItem({ item_id: candidate.id, expected_revision: candidate.revision, action: "map", target_id: skillA.id });
      }
    }
    view = toImportReviewView(await revA.importViews.getReviewView(batchId));
    expect(view.canCommit).toBe(true);
    const targetBefore = JSON.stringify((await revA.client.from("skills").select("*").eq("id", skillA.id).single()).data);
    const before = await canonicalCountsByTable(revA);

    const result = await revA.importReview.commit({ batch_id: batchId, expected_revision: view.revision });
    const after = await canonicalCountsByTable(revA);
    expect(after.experiences - before.experiences).toBe(result.counts.experience.created);
    expect(after.education - before.education).toBe(result.counts.education.created);
    expect(after.certifications - before.certifications).toBe(result.counts.certification.created);
    expect(after.skills - before.skills).toBe(result.counts.skill.created);
    expect(after.achievements - before.achievements).toBe(result.counts.achievement.created);
    expect(result.counts.skill).toEqual({ created: 0, mapped: 1, skipped: 1 });

    const committed = toImportReviewView(await revA.importViews.getReviewView(batchId));
    expect(committed.state).toBe("committed");
    expect(committed.groups).toEqual([]);
    const { batch_id: _batchId, committed_at: _committedAt, ...stored } = result;
    void _batchId; void _committedAt;
    expect(committed.result).toEqual(stored);

    expect(await revA.importReview.commit({ batch_id: batchId, expected_revision: 1 })).toEqual(result);
    expect(await canonicalCountsByTable(revA)).toEqual(after);
    expect(JSON.stringify((await revA.client.from("skills").select("*").eq("id", skillA.id).single()).data)).toBe(targetBefore);
  });

  it("5. another account cannot read the view of a batch it does not own", async () => {
    const batchId = await reviewBatch(revA);
    const foreign = await failure(revB.importViews.getReviewView(batchId));
    const missing = await failure(revB.importViews.getReviewView(randomUUID()));
    expect(foreign.code).toBe("NOT_FOUND");
    expect(missing.code).toBe("NOT_FOUND");
    expect(foreign.messageKey).toBe(missing.messageKey);
    expect((await failure(revB.importViews.getReviewView("not-a-uuid"))).code).toBe("NOT_FOUND");
  });

  it("6. log hygiene: errors, results and console output never carry CV text or file names", () => {
    const dump = observed.join("\n");
    expect(dump).not.toContain(CONTENT_SENTINEL);
    expect(dump).not.toContain("FILENAME-SENTINEL");
    expect(dump).not.toContain("Sentinel Nusantara");
  });
});
