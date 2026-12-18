import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { createAccountDeletionService } from "@/features/account/deletion-service";
import { createAchievementService } from "@/features/achievement/achievement-service";
import { createActivityService } from "@/features/activity/activity-service";
import { createAiConsentService } from "@/features/ai/consent-service";
import { createAiJobService } from "@/features/ai/ai-job-service";
import { createAiReviewService } from "@/features/ai/ai-review-service";
import { createAiUsageService } from "@/features/ai/ai-usage-service";
import { CvServiceError } from "@/features/cv/cv-errors";
import { createCvService } from "@/features/cv/cv-service";
import { createCvExportService, type CvExportService } from "@/features/cv/export-service";
import { createDashboardService } from "@/features/dashboard/dashboard-service";
import { createEvidenceService } from "@/features/evidence/evidence-service";
import { createImportReviewService } from "@/features/import/import-review-service";
import { createImportReviewViewService } from "@/features/import/import-review-view-service";
import { createImportService } from "@/features/import/import-service";
import { createProjectService } from "@/features/project/project-service";
import { createTimelineService } from "@/features/timeline/timeline-service";
import { createAuthAdapter } from "@/server/auth/adapter";
import { verifyAccountPassword } from "@/server/auth/reauthenticate";
import { ExplicitTestFakeDocxRenderer } from "@/server/documents/docx-renderer";
import { ExplicitTestFakePdfRenderer, type PdfRenderer, type PdfRenderResult } from "@/server/export/pdf-renderer";
import { PRIVATE_STORAGE_BUCKET } from "@/server/storage/constants";
import { SupabaseEvidenceRepository } from "@/server/storage/evidence-repository";
import type { MalwareScanner } from "@/server/storage/malware-scanner";
import { createPrivateStorageService } from "@/server/storage/private-storage-service";
import { SupabaseStorageAdapter } from "@/server/storage/supabase-storage-adapter";
import { getSupabaseAdminConfig, getSupabasePublicConfig } from "@/server/supabase/config";
import type { Database } from "@/server/supabase/database.types";
import { parseInThread } from "../../../src/server/documents/parse-in-thread.ts";
import {
  runAccountDeletionWorkerOnce,
  type AccountDeletionWorkerOptions,
  type AccountDeletionWorkerSummary,
} from "../../../workers/account-deletion-worker.ts";
import { runEvidenceWorkerOnce } from "../../../workers/evidence-worker.ts";
import {
  runExportWorkerOnce,
  type ExportWorkerOptions,
  type ExportWorkerSummary,
} from "../../../workers/export-worker.ts";
import { runImportWorkerOnce } from "../../../workers/import-worker.ts";
import { createSupabaseAccountDeletionWorkerGateway } from "../../../workers/supabase-account-deletion-gateway.ts";
import { createSupabaseEvidenceWorkerGateway } from "../../../workers/supabase-evidence-gateway.ts";
import { createSupabaseExportWorkerGateway } from "../../../workers/supabase-export-gateway.ts";
import { createSupabaseImportWorkerGateway } from "../../../workers/supabase-import-gateway.ts";

export type Client = SupabaseClient<Database>;

export const BUCKET = PRIVATE_STORAGE_BUCKET;
export const SENTINEL = `WP-PRIVATE-SENTINEL-${randomUUID()}`;
export const LONG_TIMEOUT = 150_000;
export const RACE_ROUNDS = Number(process.env["WORKPULSE_CV_EXPORT_RACE_ROUNDS"] ?? 3);
export const START_DELAYS_MS = [0, 5, 12, 20, 3, 8, 0, 15];

const CONTAINER = process.env["WORKPULSE_TEST_DB_CONTAINER"] ?? "supabase_db_WorkPulse";
const clientOptions = { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } };
const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\nwp-integration-test\n");
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanScanner: MalwareScanner = { scan: async () => ({ status: "clean" }) } as MalwareScanner;
const nul = null as never;

let admin: Client;
let adminConfig: NonNullable<ReturnType<typeof getSupabaseAdminConfig>>;
let publicConfig: NonNullable<ReturnType<typeof getSupabasePublicConfig>>;
let exportGateway: ReturnType<typeof createSupabaseExportWorkerGateway>;
let deletionGateway: ReturnType<typeof createSupabaseAccountDeletionWorkerGateway>;
let cachedTables: string[] | null = null;

const createdUserIds: string[] = [];
const openedClients: Client[] = [];
const uploadedKeys: string[] = [];

export const allSummaries: ExportWorkerSummary[] = [];
export const raceLog: string[] = [];
export const collectedErrors: unknown[] = [];
export const fake: PdfRenderer = new ExplicitTestFakePdfRenderer();

export interface Account {
  id: string;
  email: string;
  password: string;
  name: string;
  label: string;
  client: Client;
  clients: Client[];
  cv: ReturnType<typeof createCvService>[];
  achievements: ReturnType<typeof createAchievementService>[];
  exports: CvExportService[];
  activities: ReturnType<typeof createActivityService>;
  projects: ReturnType<typeof createProjectService>;
  dashboard: ReturnType<typeof createDashboardService>;
  timeline: ReturnType<typeof createTimelineService>;
  consent: ReturnType<typeof createAiConsentService>;
  jobs: ReturnType<typeof createAiJobService>;
  aiReview: ReturnType<typeof createAiReviewService>;
  aiUsage: ReturnType<typeof createAiUsageService>;
  imports: ReturnType<typeof createImportService>;
  importReview: ReturnType<typeof createImportReviewService>;
  importViews: ReturnType<typeof createImportReviewViewService>;
  evidence: ReturnType<typeof createEvidenceService>;
}

export interface CreateAccountOptions {
  clientCount?: number;
  displayName?: string;
  onboard?: boolean;
  locale?: "en" | "id";
  timezone?: string;
  consent?: boolean;
  aiPlan?: "free" | "unlimited";
  prefix?: string;
}

export function required<T>(value: T | null | undefined, error: unknown, label: string): T {
  if (error || value === null || value === undefined) throw new Error(`Integration setup failed: ${label}`);
  return value;
}

/** Runs SQL as database owner for internal tables, storage objects, clocks, and catalog checks. */
export function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", statement],
    { stdio: "pipe", encoding: "utf8" },
  ).trim();
}

export const usageSql = sql;

export function assignAiPlan(userId: string, plan: "free" | "unlimited"): void {
  sql(
    `insert into internal.ai_plan_assignments (user_id, plan) values ('${userId}'::uuid, '${plan}') ` +
    `on conflict (user_id) do update set plan = excluded.plan, assigned_at = clock_timestamp()`,
  );
}

export function setupHarness(): void {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const adminCfg = getSupabaseAdminConfig();
  const pubCfg = getSupabasePublicConfig();
  if (!adminCfg || !pubCfg) throw new Error("Set local Supabase URL, publishable key, and server secret key before running this test");
  adminConfig = adminCfg;
  publicConfig = pubCfg;
  admin = createClient<Database>(adminCfg.url, adminCfg.secretKey, clientOptions);
  exportGateway = createSupabaseExportWorkerGateway({ url: adminCfg.url, secretKey: adminCfg.secretKey });
  deletionGateway = createSupabaseAccountDeletionWorkerGateway({ url: adminCfg.url, secretKey: adminCfg.secretKey });
  allSummaries.length = 0;
  raceLog.length = 0;
  collectedErrors.length = 0;
}

export const getAdmin = (): Client => admin;
export const getAdminConfig = () => adminConfig;
export const getPublicConfig = () => publicConfig;
export const getGateway = () => exportGateway;
export const getDeletionGateway = () => deletionGateway;

export function exportServiceFor(client: Client, userId: string): CvExportService {
  return createCvExportService({
    supabase: client,
    getStorage: () => createPrivateStorageService(new SupabaseStorageAdapter(admin), async () => ({ id: userId })),
  });
}

export function signedInClient(): Client {
  const client = createClient<Database>(publicConfig.url, publicConfig.publishableKey, clientOptions);
  openedClients.push(client);
  return client;
}

export async function signIn(account: Pick<Account, "email" | "password">) {
  const client = signedInClient();
  const result = await client.auth.signInWithPassword({ email: account.email, password: account.password });
  return { client, ...result };
}

function assertUuid(id: string): string {
  if (!UUID_PATTERN.test(id)) throw new Error(`Invalid UUID: ${id}`);
  return id;
}

function buildServicesFor(client: Client, id: string) {
  return {
    activities: createActivityService(client),
    projects: createProjectService(client),
    dashboard: createDashboardService(client),
    timeline: createTimelineService(client),
    consent: createAiConsentService(client),
    jobs: createAiJobService(client),
    aiReview: createAiReviewService(client),
    aiUsage: createAiUsageService(client),
    imports: createImportService({ client, admin, storage: new SupabaseStorageAdapter(admin), actorId: id }),
    importReview: createImportReviewService({ client }),
    importViews: createImportReviewViewService({ client, actorId: id }),
    evidence: createEvidenceService({
      repository: new SupabaseEvidenceRepository(admin),
      storage: new SupabaseStorageAdapter(admin),
      resolveActor: async () => ({ id }),
    }),
  };
}

/** Creates a real Auth user with N signed-in clients and optional onboarding/AI plan/consent. */
export async function createAccount(label: string, options: CreateAccountOptions = {}): Promise<Account> {
  const suffix = randomUUID().replaceAll("-", "");
  const prefix = options.prefix ?? "it";
  const email = `${prefix}-${label}-${suffix}@workpulse.test`;
  const password = randomBytes(18).toString("base64url") + "Aa1!";
  const id = required((await admin.auth.admin.createUser({ email, password, email_confirm: true })).data.user?.id, null, `${label} user`);
  createdUserIds.push(id);
  if (options.aiPlan) assignAiPlan(id, options.aiPlan);

  const count = options.clientCount ?? 1;
  const clients: Client[] = [];
  for (let index = 0; index < count; index += 1) {
    const client = signedInClient();
    const res = await client.auth.signInWithPassword({ email, password });
    required(res.data.user, res.error, `${label} sign-in ${index}`);
    clients.push(client);
  }

  const name = options.displayName ?? `Ani ${label}`;
  const primary = clients[0]!;
  if (options.onboard !== false) {
    const profile = await primary.from("profiles").select("revision").eq("id", id).single();
    const onboarded = await primary.rpc("complete_onboarding", {
      p_display_name: name,
      p_expected_revision: required(profile.data?.revision, profile.error, `${label} profile`),
      p_locale: options.locale ?? "en",
      p_timezone: options.timezone ?? "Asia/Jakarta",
    });
    required(onboarded.data, onboarded.error, `${label} onboarding`);
  } else if (options.locale || options.timezone) {
    const upd = await admin.from("profiles").update({
      ...(options.locale ? { locale: options.locale } : {}),
      ...(options.timezone ? { timezone: options.timezone } : {}),
    }).eq("id", id);
    if (upd.error) throw new Error(`Integration setup failed: ${label} locale`);
  }

  if (options.consent) {
    const profile = await primary.from("profiles").select("revision").eq("id", id).single();
    const allowed = await createAiConsentService(primary).setConsent({
      expectedRevision: required(profile.data?.revision, profile.error, `${label} consent profile`),
      consented: true,
    });
    if (!allowed) throw new Error(`Integration setup failed: ${label} consent`);
  }

  return {
    id,
    email,
    password,
    name,
    label,
    client: primary,
    clients,
    cv: clients.map((client) => createCvService({ supabase: client })),
    achievements: clients.map((client) => createAchievementService(client)),
    exports: clients.map((client) => exportServiceFor(client, id)),
    ...buildServicesFor(primary, id),
  };
}

export function trackUser(userId: string): void {
  if (!createdUserIds.includes(userId)) createdUserIds.push(userId);
}

export function untrackUser(userId: string): void {
  const index = createdUserIds.indexOf(userId);
  if (index >= 0) createdUserIds.splice(index, 1);
}

export async function createEducation(account: Account, institution = "Universitas Contoh"): Promise<string> {
  const { data, error } = await account.clients[0]!.rpc("create_education_idempotent", {
    p_operation_key: randomUUID(), p_institution: institution, p_qualification: "S1", p_field_of_study: nul,
    p_description: nul, p_start_date: "2019-01-01" as never, p_start_precision: "year" as never,
    p_end_date: "2023-01-01" as never, p_end_precision: "year" as never, p_is_current: false,
  });
  return required(data?.[0]?.id, error, "education");
}

export async function createExperience(account: Account, organization: string, roleTitle = "Analis"): Promise<string> {
  const { data, error } = await account.clients[0]!.rpc("create_experience_idempotent", {
    p_operation_key: randomUUID(), p_organization: organization, p_role_title: roleTitle, p_kind: "employment",
    p_description: nul, p_start_date: "2024-01-01" as never, p_start_precision: "month" as never,
    p_end_date: nul, p_end_precision: nul, p_is_current: false,
  });
  return required(data?.[0]?.id, error, `experience ${organization}`);
}

export async function createCertification(account: Account, name = "Sertifikat Tanpa Tanggal"): Promise<string> {
  const { data, error } = await account.clients[0]!.rpc("create_certification_idempotent", {
    p_operation_key: randomUUID(), p_name: name, p_issuer: nul, p_issued_date: nul, p_issued_precision: nul, p_credential_url: nul,
  });
  return required(data?.[0]?.id, error, `certification ${name}`);
}

export async function createSkill(account: Account, name: string): Promise<string> {
  const { data, error } = await account.clients[0]!.rpc("create_skill_idempotent", { p_operation_key: randomUUID(), p_name: name });
  return required(data?.[0]?.id, error, `skill ${name}`);
}

export async function createProject(account: Account, title: string, experienceId: string | null = null) {
  return account.projects.createProject({
    operationKey: randomUUID(), title, description: null, userRole: null, outcome: null, status: "completed",
    experienceId, startDate: null, startPrecision: null, endDate: null, endPrecision: null, isCurrent: false,
  });
}

export const CHANGES = (title: string, cvBullet = "") => ({
  title, contribution: `Kontribusi ${title}`, scope: "", outcome: `Hasil ${title}`, cvBullet, achievedOn: "2026-09-20", metrics: [],
});

export async function createAchievement(
  account: Account,
  title: string,
  options: { projectId?: string | null; experienceId?: string | null; activityId?: string | null; confirm?: boolean; cvBullet?: string } = {},
): Promise<{ id: string; revision: number }> {
  const service = account.achievements[0]!;
  const created = await service.createAchievement({
    operationKey: randomUUID(), activityId: options.activityId ?? null, projectId: options.projectId ?? null, experienceId: options.experienceId ?? null,
  });
  const draft = await service.saveAchievement({
    achievementId: created.achievementId, expectedRevision: 1, action: "save_draft", changes: CHANGES(title, options.cvBullet), skillNames: [],
  });
  if (options.confirm === false) return { id: created.achievementId, revision: draft.revision };
  const confirmed = await service.saveAchievement({
    achievementId: created.achievementId, expectedRevision: draft.revision, action: "confirm", changes: CHANGES(title, options.cvBullet), skillNames: [],
  });
  return { id: created.achievementId, revision: confirmed.revision };
}

export async function achievementRow(account: Account, id: string) {
  return required((await account.clients[0]!.from("achievements").select("*").eq("id", id).single()).data, null, `achievement ${id}`);
}

export async function editBullet(account: Account, id: string, bullet: string): Promise<void> {
  const row = await achievementRow(account, id);
  await account.achievements[0]!.saveAchievement({
    achievementId: id, expectedRevision: row.revision, action: "save_changes",
    changes: { title: row.title ?? "", contribution: row.contribution ?? "", scope: row.scope ?? "", outcome: row.outcome ?? "", cvBullet: bullet, achievedOn: row.achieved_on, metrics: [] },
    skillNames: [],
  });
}

export async function cvView(account: Account) {
  return required(await account.cv[0]!.getCv(), null, "CV view");
}

export async function cvRevision(account: Account): Promise<number> {
  return (await cvView(account)).document.revision;
}

export async function select(account: Account, type: "experience" | "project" | "achievement" | "education" | "skill" | "certification", id: string) {
  return account.cv[0]!.select({ expected_revision: await cvRevision(account), source_type: type, source_id: id });
}

export async function itemFor(account: Account, column: "achievement_id" | "education_id" | "project_id" | "experience_id", sourceId: string) {
  const view = await cvView(account);
  return required(view.items.find((item) => item[column] === sourceId), null, `item for ${sourceId}`);
}

export interface Ready {
  account: Account;
  achievement: { id: string; revision: number };
  itemId: string;
  bullet: string;
}

export async function readyAccount(
  label: string,
  options: { clientCount?: number; displayName?: string; bullet?: string; prefix?: string } = {},
): Promise<Ready> {
  const account = await createAccount(label, options);
  await account.cv[0]!.ensure();
  const education = await createEducation(account);
  await select(account, "education", education);
  const experience = await createExperience(account, "PT Contoh");
  await select(account, "experience", experience);
  const project = await createProject(account, "Proyek Contoh", experience);
  await select(account, "project", project.projectId);
  const bullet = options.bullet ?? `Bullet dasar ${randomUUID().slice(0, 8)}`;
  const achievement = await createAchievement(account, "Hasil Contoh", { projectId: project.projectId, experienceId: experience, cvBullet: bullet });
  await select(account, "achievement", achievement.id);
  const item = await itemFor(account, "achievement_id", achievement.id);
  return { account, achievement, itemId: item.id, bullet };
}

export function workerOptions(renderer: PdfRenderer, extra: Partial<ExportWorkerOptions> = {}): ExportWorkerOptions {
  return { ...exportGateway, renderer, parse: parseInThread, claimLimit: 10, ...extra };
}

export async function drain(renderer: PdfRenderer = fake, extra: Partial<ExportWorkerOptions> = {}) {
  const total = { claimed: 0, succeeded: 0, stale: 0, errored: 0, failed: {} as Record<string, number>, cleanupCompleted: 0, orphansQueued: 0, expired: 0 };
  for (let pass = 0; pass < 6; pass += 1) {
    const summary = await runExportWorkerOnce(workerOptions(renderer, extra));
    allSummaries.push(summary);
    total.claimed += summary.exportJobsClaimed;
    total.succeeded += summary.exportSucceeded;
    total.stale += summary.exportStale;
    total.errored += summary.exportErrored;
    total.cleanupCompleted += summary.exportCleanupCompleted;
    total.orphansQueued += summary.exportOrphansQueued;
    total.expired += summary.exportExpired;
    for (const [code, count] of Object.entries(summary.exportFailed)) total.failed[code] = (total.failed[code] ?? 0) + (count ?? 0);
    if (summary.exportJobsClaimed === 0) break;
  }
  return total;
}

export const failingRenderer = (code: Extract<PdfRenderResult, { status: "error" }>["code"]): PdfRenderer => ({
  kind: "fake",
  async render() { return { status: "error", code }; },
});

export interface ExportInfo {
  status: string; error_code: string | null; attempt_count: number; page_count: number | null; byte_size: number | null; object_key: string | null;
  cv_revision: number; attempt_token: string | null; purged_at: string | null; user_id: string; ttl_ok: boolean | null; snapshot_hash: string;
}

export function exportInfo(id: string): ExportInfo {
  assertUuid(id);
  return JSON.parse(sql(
    `select row_to_json(x) from (select status, error_code, attempt_count, page_count, byte_size, object_key, cv_revision, attempt_token, purged_at, user_id, ` +
    `(expires_at = finished_at + interval '24 hours') as ttl_ok, md5(snapshot::text) as snapshot_hash from public.cv_exports where id = '${id}'::uuid) x`,
  )) as ExportInfo;
}

export function exportCount(userId: string): number {
  assertUuid(userId);
  return Number(sql(`select count(*) from public.cv_exports where user_id = '${userId}'::uuid`));
}

export function cvFingerprint(userId: string): string {
  assertUuid(userId);
  return sql(
    `select md5(coalesce((select string_agg(d::text, '|' order by d.id) from public.cv_documents d where d.user_id = '${userId}'::uuid), '') ` +
    `|| coalesce((select string_agg(i::text, '|' order by i.id) from public.cv_items i where i.user_id = '${userId}'::uuid), ''))`,
  );
}

export async function objectNames(userId: string, category: "evidence" | "import" | "export" = "export"): Promise<string[]> {
  const { data, error } = await admin.storage.from(BUCKET).list(`${userId}/${category}`);
  if (error) throw new Error("Integration storage listing failed");
  return (data ?? []).map((object) => object.name);
}

export async function downloadObject(key: string): Promise<Uint8Array> {
  const { data, error } = await admin.storage.from(BUCKET).download(key);
  if (error || !data) throw new Error("Integration download failed");
  return new Uint8Array(await data.arrayBuffer());
}

export async function pdfOf(exportId: string) {
  const info = exportInfo(exportId);
  const bytes = await downloadObject(required(info.object_key, null, "export object key"));
  expect(Buffer.from(bytes.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
  const parsed = await parseInThread("pdf-export", bytes);
  if (parsed.status !== "ok") throw new Error("Integration could not read the PDF");
  return { text: parsed.text ?? "", pageCount: parsed.pageCount ?? 0, bytes };
}

export async function expectExportError(promise: Promise<unknown>, code: string): Promise<CvServiceError> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(CvServiceError);
  expect((error as CvServiceError).code).toBe(code);
  collectedErrors.push({ code: (error as CvServiceError).code, message: (error as Error).message, blockers: (error as CvServiceError).blockers });
  return error as CvServiceError;
}

export const newKey = () => randomUUID();

export async function request(account: Account, client = 0) {
  const revision = await cvRevision(account);
  return account.exports[client]!.requestExport({ expected_revision: revision, idempotency_key: newKey() });
}

export interface RpcOutcome { code: string | null; message: string | null; details: string | null }

export function outcomeOf(result: PromiseSettledResult<unknown>): RpcOutcome {
  if (result.status === "rejected") return { code: "REJECTED", message: String(result.reason), details: null };
  const error = (result.value as { error: { code?: string; message?: string; details?: string } | null }).error;
  return error ? { code: error.code ?? null, message: error.message ?? null, details: error.details ?? null } : { code: null, message: null, details: null };
}

export function expectOutcomes(outcomes: RpcOutcome[], allowed: readonly string[]) {
  for (const outcome of outcomes) {
    expect(outcome.code, `unexpected SQLSTATE ${outcome.code}: ${outcome.message}`).not.toBe("40P01");
    expect(outcome.code, `unexpected SQLSTATE ${outcome.code}: ${outcome.message}`).not.toBe("40001");
    if (outcome.message !== null) expect(allowed, `unexpected error ${outcome.message}`).toContain(outcome.message);
  }
}

export function signedUrlTtlSeconds(url: string): number {
  const token = new URL(url).searchParams.get("token") ?? "";
  const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { exp?: number };
  return required(payload.exp, null, "signed url exp") - Math.floor(Date.now() / 1000);
}

export async function putObject(key: string): Promise<void> {
  const { error } = await admin.storage.from(BUCKET).upload(key, PDF_BYTES, { contentType: "application/pdf", upsert: false });
  if (error) throw new Error("Integration could not store a test object");
  uploadedKeys.push(key);
}

export function objectCount(userId: string): number {
  assertUuid(userId);
  return Number(sql(`select count(*) from storage.objects where bucket_id = '${BUCKET}' and starts_with(name, '${userId}/')`));
}

export interface Seeded {
  evidenceKey: string;
  importKey: string;
  exportKey: string;
  orphanKey: string;
  exportId: string;
  batchId: string;
  activityId: string;
  cvId: string;
  cvRevision: number;
}

export async function seedAccount(account: Account): Promise<Seeded> {
  const { id, client } = account;
  const activityId = randomUUID();
  const evidenceId = randomUUID();
  const batchId = randomUUID();
  const exportId = randomUUID();
  const exportObject = randomUUID();
  const orphanId = randomUUID();
  const education = required((await client.rpc("create_education_idempotent", {
    p_operation_key: randomUUID(), p_institution: "Universitas Contoh", p_qualification: "S1", p_field_of_study: "Informatika" as never,
    p_description: nul, p_start_date: "2019-01-01" as never, p_start_precision: "year" as never,
    p_end_date: "2023-01-01" as never, p_end_precision: "year" as never, p_is_current: false,
  })).data?.[0]?.id, null, "education");
  required((await client.rpc("create_skill_idempotent", { p_operation_key: randomUUID(), p_name: `Skill ${SENTINEL}`.slice(0, 60) })).data, null, "skill");
  required((await client.rpc("ensure_cv_document")).data, null, "cv");
  const created = required((await client.from("cv_documents").select("id, revision").eq("user_id", id).single()).data, null, "cv row");
  required((await client.rpc("select_cv_source", { p_expected_revision: created.revision, p_source_type: "education", p_source_id: education })).data, null, "cv item");
  const cv = required((await client.from("cv_documents").select("id, revision").eq("user_id", id).single()).data, null, "saved cv row");

  sql(`insert into public.activities (id, user_id, raw_text, occurred_on, capture_mode) values ('${activityId}', '${id}', '${SENTINEL} aktivitas', current_date, 'note')`);
  sql(
    `insert into public.evidence_files (id, user_id, activity_id, object_key, original_name, mime_type, bytes, status, reserved_until, parent_revision, idempotency_key, payload_hash) ` +
    `values ('${evidenceId}', '${id}', '${activityId}', '${id}/evidence/${evidenceId}', '${SENTINEL}.pdf', 'application/pdf', 10, 'uploading', now() + interval '1 hour', 1, gen_random_uuid(), decode(repeat('ab', 32), 'hex'))`,
  );
  sql(
    `insert into public.import_batches (id, user_id, idempotency_key, payload_hash, file_key, filename, mime_type, bytes, sha256, status, stage, page_count, extracted_text) ` +
    `values ('${batchId}', '${id}', gen_random_uuid(), decode(repeat('ab', 32), 'hex'), '${id}/import/${batchId}', 'cv.pdf', 'application/pdf', 10, repeat('a', 64), 'review', 'done', 1, '${SENTINEL} teks')`,
  );
  sql(
    `insert into public.cv_exports (id, user_id, cv_id, cv_revision, snapshot, status, idempotency_key, attempt_count, attempt_token, finished_at, object_key, page_count, byte_size, expires_at) ` +
    `values ('${exportId}', '${id}', '${cv.id}', ${cv.revision + 0}, '{"title":"${SENTINEL}"}'::jsonb, 'succeeded', 'acd-${exportId}', 1, gen_random_uuid(), now(), ` +
    `'${id}/export/${exportObject}', 1, 100, now() + interval '24 hours')`,
  );
  const keys = {
    evidenceKey: `${id}/evidence/${evidenceId}`,
    importKey: `${id}/import/${batchId}`,
    exportKey: `${id}/export/${exportObject}`,
    orphanKey: `${id}/evidence/${orphanId}`,
  };
  for (const key of Object.values(keys)) await putObject(key);
  return { ...keys, exportId, batchId, activityId, cvId: cv.id, cvRevision: cv.revision };
}

/** Every table with a `user_id` column outside the receipt queues, cached from catalog once per run. */
export function ownerTables(): string[] {
  if (cachedTables === null) {
    const rows = sql(
      `select table_schema || '.' || table_name from information_schema.columns where column_name = 'user_id' and table_schema in ('public', 'internal') ` +
      `and table_name not in ('storage_jobs', 'account_deletions') order by 1`,
    );
    cachedTables = rows.split("\n").filter((line) => line !== "");
  }
  return cachedTables;
}

/** Single UNION ALL SQL roundtrip returning non-zero row counts per owner table. */
export function rowsLeft(userId: string): Record<string, number> {
  assertUuid(userId);
  const parts = ownerTables().map(
    (table) => `select '${table}' as tbl, (select count(*) from ${table} where user_id = '${userId}'::uuid) as cnt`,
  );
  if (parts.length === 0) return {};
  const raw = sql(`select coalesce(jsonb_object_agg(tbl, cnt), '{}'::jsonb)::text from (${parts.join(" union all ")}) s where cnt > 0`);
  return JSON.parse(raw || "{}") as Record<string, number>;
}

/** Single UNION ALL SQL roundtrip checking public tables + profiles for a text sentinel. */
export function sentinelHits(sentinel: string = SENTINEL): number {
  const escaped = sentinel.replaceAll("'", "''");
  const tables = ownerTables().filter((name) => name.startsWith("public.")).concat("public.profiles");
  const parts = tables.map((table) => `select count(*) as cnt from ${table} t where position('${escaped}' in t::text) > 0`);
  return Number(sql(`select coalesce(sum(cnt), 0) from (${parts.join(" union all ")}) s`));
}

export interface Receipt {
  status: string;
  attempt_count: number;
  has_token: boolean;
  last_error_code: string | null;
  requested_at: string | null;
  objects_enqueued_at: string | null;
  rows_purged_at: string | null;
  auth_deleted_at: string | null;
  completed_at: string | null;
  seconds: number | null;
}

export function receipt(userId: string): Receipt | null {
  assertUuid(userId);
  const raw = sql(
    `select row_to_json(x) from (select status, attempt_count, (attempt_token is not null) as has_token, last_error_code, requested_at, objects_enqueued_at, ` +
    `rows_purged_at, auth_deleted_at, completed_at, extract(epoch from (completed_at - requested_at))::float8 as seconds ` +
    `from internal.account_deletions where user_id = '${userId}'::uuid) x`,
  );
  return raw === "" ? null : (JSON.parse(raw) as Receipt);
}

export function authUserExists(userId: string): boolean {
  assertUuid(userId);
  return Number(sql(`select count(*) from auth.users where id = '${userId}'::uuid`)) > 0;
}

export function profileExists(userId: string): boolean {
  assertUuid(userId);
  return Number(sql(`select count(*) from public.profiles where id = '${userId}'::uuid`)) > 0;
}

export function storageJobs(userId: string): { total: number; open: number } {
  assertUuid(userId);
  const [total, open] = sql(
    `select count(*) || ',' || count(*) filter (where status in ('queued', 'running', 'failed')) from internal.storage_jobs where user_id = '${userId}'::uuid`,
  ).split(",").map(Number);
  return { total: total ?? 0, open: open ?? 0 };
}

export function expireLease(userId: string): void {
  assertUuid(userId);
  sql(`update internal.account_deletions set lease_expires_at = now() - interval '1 second' where user_id = '${userId}'::uuid and status = 'running'`);
}

export async function runPasses(extra: Partial<AccountDeletionWorkerOptions> = {}): Promise<AccountDeletionWorkerSummary> {
  const cfg = { url: adminConfig.url, secretKey: adminConfig.secretKey };
  const summary = await runAccountDeletionWorkerOnce({ ...deletionGateway, ...extra });
  await runEvidenceWorkerOnce({ ...createSupabaseEvidenceWorkerGateway(cfg), scanner: cleanScanner });
  await runImportWorkerOnce({
    ...createSupabaseImportWorkerGateway(cfg), scanner: cleanScanner, renderer: new ExplicitTestFakeDocxRenderer(), parse: parseInThread,
  });
  await runExportWorkerOnce({ ...createSupabaseExportWorkerGateway(cfg), renderer: new ExplicitTestFakePdfRenderer(), parse: parseInThread });
  return summary;
}

export async function runUntilCompleted(userId: string, max = 12): Promise<number> {
  for (let round = 1; round <= max; round += 1) {
    await runPasses();
    if (receipt(userId)?.status === "completed") return round;
  }
  return max;
}

export async function deleteThroughService(account: Account) {
  const service = createAccountDeletionService({
    client: account.client,
    admin,
    auth: createAuthAdapter(account.client),
    verifyPassword: (input) => verifyAccountPassword(input),
    readAmr: async () => (await account.client.auth.getClaims()).data?.claims.amr ?? null,
  });
  return service.deleteAccount({ password: account.password, confirmation: account.email });
}

type RpcResult = { data: unknown; error: { code?: string; message?: string } | null };

export async function rpcAny(client: Client, name: string, args: Record<string, unknown> = {}): Promise<RpcResult> {
  const call = client.rpc as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<RpcResult>;
  return call.call(client, name, args);
}

export async function registerAgain(email: string): Promise<Account> {
  const password = randomBytes(18).toString("base64url") + "Aa1!";
  const id = required((await admin.auth.admin.createUser({ email, password, email_confirm: true })).data.user?.id, null, "re-registered user");
  createdUserIds.push(id);
  const client = signedInClient();
  required((await client.auth.signInWithPassword({ email, password })).data.user, null, "re-registered sign-in");
  return {
    id,
    email,
    password,
    name: email,
    label: "reborn",
    client,
    clients: [client],
    cv: [createCvService({ supabase: client })],
    achievements: [createAchievementService(client)],
    exports: [exportServiceFor(client, id)],
    ...buildServicesFor(client, id),
  };
}

export async function seedQueuedWork(account: Account, seeded: Seeded): Promise<{ aiJobId: string; importJobId: string; queuedExportId: string }> {
  const { id } = account;
  const batchId = randomUUID();
  const importJobId = randomUUID();
  const queuedExportId = randomUUID();
  const aiJobId = randomUUID();
  sql(
    `insert into public.ai_jobs (id, user_id, kind, activity_id, input_revision, idempotency_key, payload_hash, consent_version) ` +
    `values ('${aiJobId}', '${id}', 'detect', '${seeded.activityId}', 1, 'detect:${seeded.activityId}:r1', decode(repeat('00', 32), 'hex'), 'ai-processing-v1')`,
  );
  sql(
    `insert into public.import_batches (id, user_id, idempotency_key, payload_hash, file_key, filename, mime_type, bytes, sha256, status, stage) ` +
    `values ('${batchId}', '${id}', gen_random_uuid(), decode(repeat('ab', 32), 'hex'), '${id}/import/${batchId}', 'queued.pdf', 'application/pdf', ${PDF_BYTES.byteLength}, repeat('a', 64), 'queued', 'screening')`,
  );
  sql(
    `insert into internal.import_jobs (id, user_id, batch_id, object_key, expected_bytes, mime_type, sha256) ` +
    `values ('${importJobId}', '${id}', '${batchId}', '${id}/import/${batchId}', ${PDF_BYTES.byteLength}, 'application/pdf', repeat('a', 64))`,
  );
  await putObject(`${id}/import/${batchId}`);
  sql(
    `insert into public.cv_exports (id, user_id, cv_id, cv_revision, snapshot, status, idempotency_key) ` +
    `values ('${queuedExportId}', '${id}', '${seeded.cvId}', ${seeded.cvRevision}, '{"title":"${SENTINEL}"}'::jsonb, 'queued', 'acd-queued-${queuedExportId}')`,
  );
  return { aiJobId, importJobId, queuedExportId };
}

/** Cleans all tracked users, storage objects, clients, and deletion receipts cleanly without leaking ops rows. */
export async function teardownHarness(): Promise<void> {
  await Promise.all(openedClients.map((client) => client.auth.signOut().catch(() => undefined)));
  openedClients.length = 0;

  if (uploadedKeys.length > 0) {
    await admin.storage.from(BUCKET).remove(uploadedKeys).catch(() => undefined);
    uploadedKeys.length = 0;
  }

  for (const id of createdUserIds) {
    for (const category of ["export", "import", "evidence"] as const) {
      const names = await objectNames(id, category).catch(() => []);
      if (names.length > 0) {
        await admin.storage.from(BUCKET).remove(names.map((name) => `${id}/${category}/${name}`)).catch(() => undefined);
      }
    }
    const pendingReceipt = receipt(id) !== null;
    if (!pendingReceipt && profileExists(id)) {
      const deleted = await admin.auth.admin.deleteUser(id);
      if (deleted.error) {
        await admin.rpc("begin_account_deletion", { p_user_id: id });
        await runUntilCompleted(id, 10);
        await admin.auth.admin.deleteUser(id).catch(() => undefined);
      }
    } else if (pendingReceipt) {
      await runUntilCompleted(id, 10);
      await admin.auth.admin.deleteUser(id).catch(() => undefined);
    }
    sql(`delete from internal.account_deletions where user_id = '${id}'::uuid`);
  }
  if (createdUserIds.length > 0) {
    const idList = createdUserIds.map((id) => `'${assertUuid(id)}'::uuid`).join(",");
    const queuedCount = Number(
      sql(`select count(*) from internal.storage_jobs where user_id in (${idList}) and status in ('queued', 'running')`),
    );
    if (queuedCount > 0) {
      const cfg = { url: adminConfig.url, secretKey: adminConfig.secretKey };
      const evidenceGw = createSupabaseEvidenceWorkerGateway(cfg);
      const importGw = createSupabaseImportWorkerGateway(cfg);
      const exportGw = createSupabaseExportWorkerGateway(cfg);
      const docxRenderer = new ExplicitTestFakeDocxRenderer();
      const pdfRenderer = new ExplicitTestFakePdfRenderer();
      for (let round = 0; round < 60; round += 1) {
        const [ev, imp, exp] = await Promise.all([
          runEvidenceWorkerOnce({ ...evidenceGw, scanner: cleanScanner }),
          runImportWorkerOnce({ ...importGw, scanner: cleanScanner, renderer: docxRenderer, parse: parseInThread, claimLimit: 10 }),
          runExportWorkerOnce({ ...exportGw, renderer: pdfRenderer, parse: parseInThread, claimLimit: 10 }),
        ]);
        if (ev.cleanupJobsClaimed === 0 && imp.importCleanupClaimed === 0 && exp.exportCleanupClaimed === 0) break;
      }
    }
  }
  createdUserIds.length = 0;
}
