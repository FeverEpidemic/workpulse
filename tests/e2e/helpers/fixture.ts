import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";

import type { Database } from "../../../src/server/supabase/database.types";
import { assignAiPlan, drainUntilCompleted } from "./workers";

export type Client = SupabaseClient<Database>;
export interface User {
  id: string;
  email: string;
  password: string;
  client: Client;
  name: string;
}
export interface Career {
  experienceId: string;
  educationId: string;
  projectId: string;
  emptyProjectId: string;
  activityId: string;
  achievementId: string;
  draftAchievementId: string;
  skillId: string;
}
export type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

export const MAILPIT_ORIGIN = process.env["WORKPULSE_MAILPIT_URL"] ?? "http://127.0.0.1:54324";

const CLIENT_OPTIONS = { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } };
const NUL = null as never;

export function config(): { url: string; secretKey: string; publicKey: string } {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.env["SUPABASE_URL"]?.trim();
  const secretKey = process.env["SUPABASE_SECRET_KEY"]?.trim();
  const publicKey = process.env["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]?.trim();
  if (!url || !secretKey || !publicKey) throw new Error("Local Supabase fixture credentials are required.");
  return { url, secretKey, publicKey };
}

let adminClient: Client | null = null;
export function admin(): Client {
  const { url, secretKey } = config();
  adminClient ??= createClient<Database>(url, secretKey, CLIENT_OPTIONS);
  return adminClient;
}

export function publicClient(): Client {
  const { url, publicKey } = config();
  return createClient<Database>(url, publicKey, CLIENT_OPTIONS);
}

export interface CreateUserOptions {
  name?: string;
  locale?: "en" | "id";
  timezone?: string;
  onboarded?: boolean;
  consent?: boolean;
  aiPlan?: "free" | "unlimited";
  emailPrefix?: string;
  userMetadata?: Record<string, unknown>;
}

export async function createUser(label: string, settings: CreateUserOptions = {}): Promise<User> {
  const prefix = settings.emailPrefix ?? "t25";
  const email = `${prefix}-${label}-${randomUUID().replaceAll("-", "")}@workpulse.test`;
  const password = randomBytes(18).toString("base64url") + "Aa1!";
  const name = settings.name ?? "Ani Contoh";
  const created = await admin().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: settings.userMetadata ?? { display_name: name },
  });
  const id = created.data.user?.id;
  if (created.error || !id) throw new Error(`Fixture user failed: ${label}`);

  const client = publicClient();
  if ((await client.auth.signInWithPassword({ email, password })).error) throw new Error(`Fixture sign-in failed: ${label}`);

  const onboarded = settings.onboarded ?? true;
  if (onboarded) {
    const profile = await client.from("profiles").select("revision").eq("id", id).single();
    const done = await client.rpc("complete_onboarding", {
      p_display_name: name,
      p_locale: settings.locale ?? "en",
      p_timezone: settings.timezone ?? "Asia/Jakarta",
      p_expected_revision: profile.data!.revision,
    });
    if (done.error) throw new Error(`Fixture onboarding failed: ${label}`);
  } else if (settings.locale || settings.timezone) {
    const profile = await client.from("profiles").select("revision").eq("id", id).single();
    const updated = await admin().from("profiles").update({
      ...(settings.locale ? { locale: settings.locale } : {}),
      ...(settings.timezone ? { timezone: settings.timezone } : {}),
    }).eq("id", id).eq("revision", profile.data!.revision);
    if (updated.error) throw new Error(`Fixture locale update failed: ${label}`);
  }

  if (settings.aiPlan) assignAiPlan(id, settings.aiPlan);
  const user: User = { id, email, password, client, name };
  if (settings.consent) await consent(user);
  return user;
}

function first<T>(data: unknown, key: string, label: string): T {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
  const value = row?.[key];
  if (value === undefined || value === null) throw new Error(`Fixture failed: ${label}`);
  return value as T;
}

/** Experience, education, certification, skill, two projects, three activities and two achievements. */
export async function seedCareer(user: User): Promise<Career> {
  const c = user.client;
  const experience = await c.rpc("create_experience_idempotent", {
    p_operation_key: randomUUID(), p_organization: "Perusahaan Contoh", p_role_title: "Analis Data", p_description: NUL, p_kind: "employment",
    p_start_date: "2024-02-01", p_start_precision: "month", p_end_date: NUL, p_end_precision: NUL, p_is_current: true,
  });
  const experienceId = first<string>(experience.data, "id", "experience");
  const education = await c.rpc("create_education_idempotent", {
    p_operation_key: randomUUID(), p_institution: "Universitas Contoh", p_qualification: "S1", p_field_of_study: "Informatika",
    p_description: NUL, p_start_date: "2019-08-01", p_start_precision: "month", p_end_date: "2023-07-01", p_end_precision: "month", p_is_current: false,
  });
  const educationId = first<string>(education.data, "id", "education");
  const certification = await c.rpc("create_certification_idempotent", {
    p_operation_key: randomUUID(), p_name: "Sertifikat Analisis Data", p_issuer: "Lembaga Contoh", p_credential_url: NUL,
    p_issued_date: "2024-06-01", p_issued_precision: "month",
  });
  first<string>(certification.data, "id", "certification");
  const skill = await c.rpc("create_skill_idempotent", { p_operation_key: randomUUID(), p_name: "SQL" });
  const skillId = first<string>(skill.data, "id", "skill");

  const project = await c.rpc("create_project_idempotent", {
    p_operation_key: randomUUID(), p_title: "Dasbor Penjualan", p_description: "Dasbor untuk tim penjualan.", p_user_role: "Analis",
    p_outcome: "Laporan mingguan selesai dalam satu jam.", p_status: "completed", p_start_date: "2025-01-01", p_start_precision: "month",
    p_end_date: "2025-06-01", p_end_precision: "month", p_is_current: false, p_experience_id: experienceId,
  });
  const projectId = first<string>(project.data, "project_id", "project");
  const emptyProject = await c.rpc("create_project_idempotent", {
    p_operation_key: randomUUID(), p_title: "Riset Pelanggan", p_description: NUL, p_user_role: NUL, p_outcome: NUL, p_status: "completed",
    p_start_date: NUL, p_start_precision: NUL, p_end_date: NUL, p_end_precision: NUL, p_is_current: false, p_experience_id: NUL,
  });
  const emptyProjectId = first<string>(emptyProject.data, "project_id", "project without outcome");

  const activities: string[] = [];
  const specs = [
    { mode: "note", text: "Menyusun laporan penjualan mingguan dan membagikannya ke tim.", day: "2026-10-01", project: projectId, experience: experienceId },
    { mode: "form", text: "Merapikan kueri laporan sehingga waktu muat turun.", day: "2026-10-03", project: NUL, experience: NUL },
    { mode: "chat", text: "Menjelaskan hasil analisis kepada manajer produk.", day: "2026-10-05", project: NUL, experience: NUL },
  ] as const;
  for (const spec of specs) {
    const activity = await c.rpc("create_activity_idempotent", {
      p_operation_key: randomUUID(), p_raw_text: spec.text, p_occurred_on: spec.day, p_capture_mode: spec.mode,
      p_role: spec.mode === "form" ? "Analis" : NUL, p_scope: spec.mode === "form" ? "Tim penjualan" : NUL,
      p_outcome: spec.mode === "form" ? "Waktu muat turun dari dua menit menjadi 20 detik." : NUL,
      p_experience_id: spec.experience, p_project_id: spec.project,
    });
    activities.push(first<string>(activity.data, "activity_id", `activity ${spec.mode}`));
  }

  const changes = {
    title: "Mempercepat laporan mingguan", contribution: "Menulis ulang kueri dan menjadwalkan laporan.",
    scope: "Tim penjualan", outcome: "Laporan siap dalam satu jam.", cv_bullet: "Mempercepat laporan penjualan mingguan hingga satu jam.",
    achieved_on: "2026-10-02", metrics: [],
  };
  const created = await c.rpc("create_achievement_idempotent", {
    p_operation_key: randomUUID(), p_activity_id: activities[0]!, p_project_id: NUL, p_experience_id: NUL,
  });
  const achievementId = first<string>(created.data, "achievement_id", "achievement");
  const draft = await c.rpc("save_achievement", {
    p_achievement_id: achievementId, p_expected_revision: first<number>(created.data, "revision", "achievement revision"),
    p_action: "save_draft", p_changes: changes, p_skill_names: ["SQL"],
  } as never);
  if (draft.error) throw new Error("Fixture failed: achievement draft");
  const row = await c.from("achievements").select("revision").eq("id", achievementId).single();
  const confirmed = await c.rpc("save_achievement", {
    p_achievement_id: achievementId, p_expected_revision: row.data!.revision, p_action: "confirm", p_changes: changes, p_skill_names: ["SQL"],
  } as never);
  if (confirmed.error) throw new Error("Fixture failed: achievement confirm");

  const standalone = await c.rpc("create_achievement_idempotent", {
    p_operation_key: randomUUID(), p_activity_id: NUL, p_project_id: NUL, p_experience_id: NUL,
  });
  const draftAchievementId = first<string>(standalone.data, "achievement_id", "draft achievement");
  const draftRevision = first<number>(standalone.data, "revision", "draft revision");
  const savedDraft = await c.rpc("save_achievement", {
    p_achievement_id: draftAchievementId, p_expected_revision: draftRevision, p_action: "save_draft",
    p_changes: { title: "Pelatihan tim baru", contribution: "Menyusun materi pelatihan.", scope: "", outcome: "", cv_bullet: "", achieved_on: NUL, metrics: [] },
    p_skill_names: [],
  } as never);
  if (savedDraft.error) throw new Error("Fixture failed: draft achievement save");

  return { experienceId, educationId, projectId, emptyProjectId, activityId: activities[0]!, achievementId, draftAchievementId, skillId };
}

/** Puts education, the project and the confirmed achievement on the CV and returns the saved revision. */
export async function seedCv(user: User, career: Career): Promise<number> {
  const c = user.client;
  const ensured = await c.rpc("ensure_cv_document");
  if (ensured.error) throw new Error("Fixture failed: CV open");
  const sources: [string, string][] = [
    ["education", career.educationId], ["project", career.projectId], ["achievement", career.achievementId],
  ];
  for (const [type, id] of sources) {
    const doc = await c.from("cv_documents").select("revision").eq("user_id", user.id).single();
    const added = await c.rpc("select_cv_source", { p_expected_revision: doc.data!.revision, p_source_type: type, p_source_id: id });
    if (added.error) throw new Error(`Fixture failed: CV select ${type}`);
  }
  const doc = await c.from("cv_documents").select("revision").eq("user_id", user.id).single();
  return doc.data!.revision;
}

export async function requestExport(user: User, revision: number): Promise<void> {
  const requested = await user.client.rpc("request_cv_export", { p_expected_revision: revision, p_idempotency_key: randomUUID() });
  if (requested.error) throw new Error("Fixture failed: export request");
}

export async function consent(user: User): Promise<void> {
  const profile = await user.client.from("profiles").select("revision").eq("id", user.id).single();
  const done = await user.client.rpc("set_ai_consent", { p_expected_revision: profile.data!.revision, p_consented: true });
  if (done.error) throw new Error("Fixture failed: AI consent");
}

export async function signIn(page: Page, user: Pick<User, "email" | "password">, returnTo: string | null = "/dashboard"): Promise<void> {
  const url = returnTo === null ? "/sign-in" : `/sign-in?returnTo=${encodeURIComponent(returnTo)}`;
  await page.goto(url);
  await page.locator('input[type="email"]').fill(user.email);
  await page.locator('input[type="password"]').first().fill(user.password);
  await page.getByRole("button", { name: /^(Sign in|Masuk)$/ }).click();
  if (returnTo !== null) {
    await expect(page).toHaveURL(new RegExp(returnTo.replace(/[?/=+#]/g, "\\$&") + "$"));
  }
}

const storageStateCache = new Map<string, StorageState>();

/** Performs at most one UI sign-in per user and caches its storageState across non-auth tests. */
export async function storageStateFor(
  browser: Browser,
  user: User,
  baseURL: string,
  returnTo = "/dashboard",
): Promise<StorageState> {
  const cached = storageStateCache.get(user.id);
  if (cached) return cached;
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    await signIn(page, user, returnTo);
    const state = await context.storageState();
    storageStateCache.set(user.id, state);
    return state;
  } finally {
    await context.close();
  }
}

export function clearStorageStateCache(userId?: string): void {
  if (userId) storageStateCache.delete(userId);
  else storageStateCache.clear();
}

export async function contextWithUser(
  browser: Browser,
  user: User,
  baseURL: string,
  extra: Omit<NonNullable<Parameters<Browser["newContext"]>[0]>, "baseURL" | "storageState"> = {},
  returnTo = "/dashboard",
): Promise<BrowserContext> {
  const state = await storageStateFor(browser, user, baseURL, returnTo);
  return browser.newContext({ baseURL, ...extra, storageState: state });
}

interface MailSummary {
  ID: string;
  Subject: string;
  To: Array<{ Address?: string; Email?: string }>;
}

/** Polls local Mailpit for a confirmation/recovery message to `email`, rewrites its origin to `baseOrigin`, and visits it. */
export async function confirmFromMail(
  request: APIRequestContext,
  page: Page,
  email: string,
  baseOrigin: string,
  subjectPattern: RegExp = /confirm/i,
): Promise<void> {
  const deadline = Date.now() + 60_000;
  let message: MailSummary | undefined;
  while (Date.now() < deadline && !message) {
    const response = await request.get(`${MAILPIT_ORIGIN}/api/v1/messages?start=0&limit=50`);
    if (response.ok()) {
      const list = (await response.json()) as { messages?: MailSummary[] };
      message = list.messages?.find(
        (item) =>
          subjectPattern.test(item.Subject) &&
          item.To.some((recipient) => (recipient.Address ?? recipient.Email ?? "").toLowerCase() === email.toLowerCase()),
      );
    }
    if (!message) await new Promise((resolve) => setTimeout(resolve, 400));
  }
  expect(message, `A local confirmation email should arrive for ${email}`).toBeTruthy();

  const detailRes = await request.get(`${MAILPIT_ORIGIN}/api/v1/message/${encodeURIComponent(message!.ID)}`);
  expect(detailRes.ok()).toBeTruthy();
  const detail = (await detailRes.json()) as { HTML?: string; Text?: string };
  const body = `${detail.HTML ?? ""}\n${detail.Text ?? ""}`;
  const candidate =
    [...body.matchAll(/href\s*=\s*["']([^"']*\/auth\/confirm[^"']*)["']/gi)].map((match) => match[1])[0] ??
    body.match(/https?:\/\/[^\s"'<>]*\/auth\/confirm[^\s"'<>]*/i)?.[0];
  expect(candidate, "The email should contain the WorkPulse confirmation route").toBeTruthy();

  const decoded = candidate!
    .replaceAll("&amp;", "&")
    .replaceAll("&#38;", "&")
    .replaceAll("&#x3D;", "=")
    .replaceAll("&quot;", '"');
  const confirmationUrl = new URL(decoded, baseOrigin);
  expect(confirmationUrl.pathname).toBe("/auth/confirm");
  expect(confirmationUrl.searchParams.has("token_hash") || confirmationUrl.searchParams.has("code")).toBe(true);
  const target = `${baseOrigin}${confirmationUrl.pathname}${confirmationUrl.search}`;
  // Open from an opaque-origin page, as a mail client would, so SameSite=Strict cookies behave realistically.
  await page.goto(`data:text/html,<a href="${encodeURIComponent(target)}">open</a>`);
  await page.getByRole("link", { name: "open" }).click();
}

export async function expectNoOverflow(page: Page, label: string): Promise<void> {
  const size = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(size.scroll, `${label} should not overflow horizontally`).toBeLessThanOrEqual(size.width);
}

export function shouldWriteVerificationShots(): boolean {
  return process.env["WORKPULSE_WRITE_SHOTS"] === "1" || process.env["T32_WRITE_SCREENSHOTS"] === "1";
}

/** Writes a PNG to `docs/verification/*-screenshots/` ONLY when explicitly requested via env; default no-op. */
export async function writeVerificationShot(
  targetOrPage: Page | Locator,
  path: string,
  options: Omit<Parameters<Page["screenshot"]>[0], "path"> = {},
): Promise<Buffer | null> {
  if (!shouldWriteVerificationShots()) return null;
  mkdirSync(dirname(path), { recursive: true });
  return targetOrPage.screenshot({ ...options, path });
}

/** Removes accounts through the real deletion path so FK-linked career records and private storage are completely purged. */
export async function removeUsers(users: Array<Pick<User, "id"> & { client?: Client }>): Promise<void> {
  for (const user of users) {
    storageStateCache.delete(user.id);
    await user.client?.auth.signOut({ scope: "local" }).catch(() => undefined);
    await admin().rpc("begin_account_deletion", { p_user_id: user.id });
    await drainUntilCompleted(user.id);
  }
}
