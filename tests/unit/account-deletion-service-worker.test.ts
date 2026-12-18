import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "./helpers/fake-supabase";

const USER = "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const OTHER_WORKER_USER = "2f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const WORKER_USER = "1f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const TOKEN = "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const EMAIL = "ani@example.com";
const PASSWORD = "correct-horse-battery-1A!";
const IDLE = { status: "idle" } as const;

const actionGetUser = vi.fn();
const actionGetClaims = vi.fn();
const actionSignOut = vi.fn();
const actionClientRpc = vi.fn();
const actionAdminRpc = vi.fn();
const actionUpdateUserById = vi.fn();
const actionVerifyAccountPassword = vi.fn();
const deleteCookie = vi.fn();
const setCookie = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [{ name: "sb-local-auth-token" }, { name: "wp-locale" }],
    delete: (name: string) => deleteCookie(name),
    set: (...args: unknown[]) => setCookie(...args),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${url};307;` });
  },
}));
vi.mock("@/server/supabase/server", () => ({
  createSupabaseServerClient: async () =>
    createFakeSupabase({
      rpc: (name, args) => actionClientRpc(name, args),
      auth: {
        getUser: () => actionGetUser(),
        getClaims: () => actionGetClaims(),
        signOut: (...args: unknown[]) => actionSignOut(...args),
      },
    }).client,
}));
vi.mock("@/server/supabase/admin", () => ({
  getSupabaseAdminClient: () => ({
    rpc: (...args: unknown[]) => actionAdminRpc(...args),
    auth: { admin: { updateUserById: (...args: unknown[]) => actionUpdateUserById(...args) } },
  }),
}));
vi.mock("@/server/auth/reauthenticate", () => ({
  verifyAccountPassword: (...args: unknown[]) => actionVerifyAccountPassword(...args),
}));

import { deleteAccountAction, getAccountDeletionPreviewAction } from "@/features/account/actions";
import { AccountDeletionError, createAccountDeletionService, type AccountDeletionDeps } from "@/features/account/deletion-service";
import {
  runAccountDeletionWorkerOnce,
  type AccountDeletionJob,
  type AccountDeletionWorkerDatabase,
  type AccountDeletionWorkerOptions,
} from "../../workers/account-deletion-worker.ts";

describe("T23 account deletion actions", () => {
  function form(fields: Record<string, string>) {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.append(key, value);
    return data;
  }

  async function redirectOf(promise: Promise<unknown>): Promise<string | null> {
    try {
      await promise;
    } catch (error) {
      const digest = (error as { digest?: string }).digest;
      return typeof digest === "string" ? digest.split(";")[2] ?? null : null;
    }
    return null;
  }

  beforeEach(() => {
    for (const mock of [actionGetUser, actionGetClaims, actionSignOut, actionClientRpc, actionAdminRpc, actionUpdateUserById, actionVerifyAccountPassword, deleteCookie, setCookie]) {
      mock.mockReset();
    }
    actionGetClaims.mockResolvedValue({ data: { claims: { amr: [] } }, error: null });
    actionGetUser.mockResolvedValue({ data: { user: { id: USER, email: EMAIL } }, error: null });
    actionSignOut.mockResolvedValue({ error: null });
    actionAdminRpc.mockResolvedValue({ data: [{ requested_at: "2026-10-09T00:00:00Z", already_requested: false }], error: null });
    actionUpdateUserById.mockResolvedValue({ data: {}, error: null });
    actionVerifyAccountPassword.mockResolvedValue("ok");
  });

  it("deletes with the session user, ignores an email in the form, and redirects to sign-in", async () => {
    const target = await redirectOf(deleteAccountAction(IDLE, form({ password: PASSWORD, confirmation: EMAIL, email: "intruder@example.com", user_id: "x" })));
    expect(target).toBe("/sign-in?notice=accountDeleted");
    expect(actionVerifyAccountPassword).toHaveBeenCalledWith({ email: EMAIL, password: PASSWORD, expectedUserId: USER });
    expect(actionAdminRpc).toHaveBeenCalledWith("begin_account_deletion", { p_user_id: USER });
    expect(actionUpdateUserById).toHaveBeenCalledWith(USER, { ban_duration: "876000h" });
    expect(actionSignOut).toHaveBeenCalledWith({ scope: "global" });
    expect(actionSignOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("clears the Auth cookies of this browser and leaves the locale cookie alone", async () => {
    await redirectOf(deleteAccountAction(IDLE, form({ password: PASSWORD, confirmation: EMAIL })));
    expect(deleteCookie).toHaveBeenCalledWith("sb-local-auth-token");
    expect(deleteCookie).not.toHaveBeenCalledWith("wp-locale");
  });

  it("returns the password error on the password field without changing anything", async () => {
    actionVerifyAccountPassword.mockResolvedValue("invalid");
    const state = await deleteAccountAction(IDLE, form({ password: "wrong", confirmation: EMAIL }));
    expect(state).toMatchObject({
      status: "error",
      error: { code: "VALIDATION", messageKey: "account.delete.error.invalidPassword", fieldErrors: { password: "account.delete.error.invalidPassword" } },
    });
    expect(actionAdminRpc).not.toHaveBeenCalled();
    expect(actionUpdateUserById).not.toHaveBeenCalled();
    expect(actionSignOut).not.toHaveBeenCalled();
  });

  it("returns the confirmation error on the confirmation field", async () => {
    const state = await deleteAccountAction(IDLE, form({ password: PASSWORD, confirmation: "budi@example.com" }));
    expect(state).toMatchObject({ status: "error", error: { fieldErrors: { confirmation: "account.delete.error.confirmationMismatch" } } });
    expect(actionVerifyAccountPassword).not.toHaveBeenCalled();
  });

  it("asks for the password when the field is empty", async () => {
    const state = await deleteAccountAction(IDLE, form({ password: "", confirmation: EMAIL }));
    expect(state).toMatchObject({ status: "error", error: { code: "VALIDATION", fieldErrors: { password: "account.delete.error.passwordRequired" } } });
    expect(actionVerifyAccountPassword).not.toHaveBeenCalled();
  });

  it("returns a recoverable message on a rate limit", async () => {
    actionVerifyAccountPassword.mockResolvedValue("rate_limited");
    const state = await deleteAccountAction(IDLE, form({ password: PASSWORD, confirmation: EMAIL }));
    expect(state).toMatchObject({ status: "error", error: { code: "RATE_LIMITED", messageKey: "auth.rateLimited" } });
    expect(actionAdminRpc).not.toHaveBeenCalled();
  });

  it("maps a missing session to UNAUTHENTICATED", async () => {
    actionGetUser.mockResolvedValue({ data: { user: null }, error: null });
    const state = await deleteAccountAction(IDLE, form({ password: PASSWORD, confirmation: EMAIL }));
    expect(state).toMatchObject({ status: "error", error: { code: "UNAUTHENTICATED" } });
  });

  it("still leaves the workspace when the ban fails, because the deletion is committed", async () => {
    actionUpdateUserById.mockResolvedValue({ data: null, error: { message: "ban failed" } });
    await expect(redirectOf(deleteAccountAction(IDLE, form({ password: PASSWORD, confirmation: EMAIL })))).resolves.toBe("/sign-in?notice=accountDeleted");
    expect(actionSignOut).toHaveBeenCalledWith({ scope: "global" });
  });

  it("does not leak the password into an error state", async () => {
    actionVerifyAccountPassword.mockResolvedValue("invalid");
    const state = await deleteAccountAction(IDLE, form({ password: PASSWORD, confirmation: EMAIL }));
    expect(JSON.stringify(state)).not.toContain(PASSWORD);
    expect(JSON.stringify(state)).not.toContain(EMAIL);
  });

  it("T29: deletes a Google-only account with a fresh OAuth claim and no password", async () => {
    actionGetUser.mockResolvedValue({ data: { user: { id: USER, email: EMAIL, identities: [{ provider: "google" }] } }, error: null });
    actionGetClaims.mockResolvedValue({ data: { claims: { amr: [{ method: "oauth", timestamp: Math.floor(Date.now() / 1000) }] } }, error: null });
    const target = await redirectOf(deleteAccountAction(IDLE, form({ method: "google", confirmation: EMAIL })));
    expect(target).toBe("/sign-in?notice=accountDeleted");
    expect(actionVerifyAccountPassword).not.toHaveBeenCalled();
    expect(actionAdminRpc).toHaveBeenCalledWith("begin_account_deletion", { p_user_id: USER });
  });

  it("T29: returns REAUTH_REQUIRED without touching the account when the Google sign-in is stale", async () => {
    actionGetUser.mockResolvedValue({ data: { user: { id: USER, email: EMAIL, identities: [{ provider: "google" }] } }, error: null });
    actionGetClaims.mockResolvedValue({ data: { claims: { amr: [{ method: "oauth", timestamp: Math.floor(Date.now() / 1000) - 600 }] } }, error: null });
    const state = await deleteAccountAction(IDLE, form({ method: "google", confirmation: EMAIL }));
    expect(state).toMatchObject({ status: "error", error: { code: "VALIDATION", messageKey: "account.delete.error.reauthRequired" } });
    expect(actionAdminRpc).not.toHaveBeenCalled();
  });

  it("T29: an unknown method still takes the password path", async () => {
    const state = await deleteAccountAction(IDLE, form({ method: "github", confirmation: EMAIL }));
    expect(state).toMatchObject({ status: "error", error: { fieldErrors: { password: "account.delete.error.passwordRequired" } } });
  });

  it("returns the preview counts for the dialog", async () => {
    const preview = { activities: 2, achievements: 1, projects: 1, evidence_files: 3, import_batches: 0, has_cv: true, cv_exports: 1 };
    actionClientRpc.mockResolvedValue({ data: [preview], error: null });
    const state = await getAccountDeletionPreviewAction();
    expect(state).toMatchObject({ status: "success", data: preview });
    expect(actionClientRpc).toHaveBeenCalledWith("get_account_deletion_preview", undefined);
  });

  it("returns an unavailable state when the preview cannot be read", async () => {
    actionClientRpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "boom" } });
    await expect(getAccountDeletionPreviewAction()).resolves.toMatchObject({ status: "error", error: { code: "UNAVAILABLE" } });
  });
});

describe("T23 account deletion service", () => {
  const INPUT = { password: PASSWORD, confirmation: EMAIL };
  const PREVIEW = { activities: 2, achievements: 1, projects: 1, evidence_files: 3, import_batches: 0, has_cv: true, cv_exports: 1 };

  function setupService(overrides: { verify?: string; begin?: unknown; ban?: unknown; global?: unknown; user?: unknown; amr?: unknown } = {}) {
    const calls: string[] = [];
    const verifyPassword = vi.fn(async () => {
      calls.push("verify");
      return (overrides.verify ?? "ok") as "ok";
    });
    const adminRpc = vi.fn(async (name: string) => {
      calls.push(name);
      return overrides.begin ?? { data: [{ requested_at: "2026-10-09T00:00:00Z", already_requested: false }], error: null };
    });
    const updateUserById = vi.fn(async () => {
      calls.push("ban");
      return overrides.ban ?? { data: {}, error: null };
    });
    const signOutGlobal = vi.fn(async () => {
      calls.push("signOutGlobal");
      return (overrides.global ?? { error: null }) as { error: null };
    });
    const signOutLocal = vi.fn(async () => {
      calls.push("signOutLocal");
      return { error: null };
    });
    const clientRpc = vi.fn(async (_name?: string): Promise<{ data: unknown; error: unknown }> => ({ data: [PREVIEW], error: null }));
    const readAmr = vi.fn(async () => {
      calls.push("amr");
      return overrides.amr ?? null;
    });
    const userObj = (overrides.user as { data?: { user?: unknown }; error?: unknown } | undefined)?.data?.user;
    const authErr = (overrides.user as { data?: { user?: unknown }; error?: unknown } | undefined)?.error ?? null;
    const fake = createFakeSupabase({
      user: overrides.user ? (userObj as never) : { id: USER, email: EMAIL },
      authError: authErr,
      rpc: (name) => clientRpc(name) as Promise<{ data: unknown; error: unknown }>,
    });
    const deps = {
      client: fake.client,
      admin: { rpc: adminRpc, auth: { admin: { updateUserById } } },
      auth: { signOutGlobal, signOutLocal },
      verifyPassword,
      readAmr,
      correlationId: "11111111-1111-4111-8111-111111111111",
    } as unknown as AccountDeletionDeps;
    return { service: createAccountDeletionService(deps), calls, verifyPassword, readAmr, adminRpc, updateUserById, signOutGlobal, signOutLocal, clientRpc };
  }

  async function codeOf(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof AccountDeletionError) return error.code;
      throw error;
    }
    return "no error";
  }

  it("runs verify, begin, ban, global sign-out and local sign-out in that order", async () => {
    const { service, calls, updateUserById, adminRpc, verifyPassword } = setupService();
    await expect(service.deleteAccount(INPUT)).resolves.toEqual({ revokeDeferred: false });
    expect(calls).toEqual(["verify", "begin_account_deletion", "ban", "signOutGlobal", "signOutLocal"]);
    expect(verifyPassword).toHaveBeenCalledWith({ email: EMAIL, password: PASSWORD, expectedUserId: USER });
    expect(adminRpc).toHaveBeenCalledWith("begin_account_deletion", { p_user_id: USER });
    expect(updateUserById).toHaveBeenCalledWith(USER, { ban_duration: "876000h" });
  });

  it("uses the session email for the check, never an email supplied with the input", async () => {
    const { service, verifyPassword } = setupService();
    await expect(codeOf(service.deleteAccount({ ...INPUT, email: "other@example.com" }))).resolves.toBe("VALIDATION");
    expect(verifyPassword).not.toHaveBeenCalled();
  });

  it("refuses a wrong confirmation before the password is checked", async () => {
    const { service, calls } = setupService();
    await expect(codeOf(service.deleteAccount({ password: PASSWORD, confirmation: "budi@example.com" }))).resolves.toBe("CONFIRMATION_MISMATCH");
    expect(calls).toEqual([]);
  });

  it("accepts the confirmation in another case with surrounding spaces", async () => {
    const { service } = setupService();
    await expect(service.deleteAccount({ password: PASSWORD, confirmation: " ANI@Example.com " })).resolves.toEqual({ revokeDeferred: false });
  });

  it("changes nothing when the password check fails", async () => {
    for (const [verify, code] of [["invalid", "INVALID_PASSWORD"], ["rate_limited", "RATE_LIMITED"], ["unavailable", "UNAVAILABLE"]] as const) {
      const { service, calls } = setupService({ verify });
      await expect(codeOf(service.deleteAccount(INPUT))).resolves.toBe(code);
      expect(calls).toEqual(["verify"]);
    }
  });

  it("neither bans nor signs out when begin_account_deletion fails", async () => {
    const { service, calls } = setupService({ begin: { data: null, error: { code: "XX000", message: "boom" } } });
    await expect(codeOf(service.deleteAccount(INPUT))).resolves.toBe("UNAVAILABLE");
    expect(calls).toEqual(["verify", "begin_account_deletion"]);
  });

  it("reports the deletion as committed when the ban or the global sign-out fails", async () => {
    const banFails = setupService({ ban: { data: null, error: { message: "ban failed" } } });
    await expect(banFails.service.deleteAccount(INPUT)).resolves.toEqual({ revokeDeferred: true });
    expect(banFails.signOutGlobal).toHaveBeenCalled();
    const signOutFails = setupService({ global: { error: { message: "offline" } } });
    await expect(signOutFails.service.deleteAccount(INPUT)).resolves.toEqual({ revokeDeferred: true });
    expect(signOutFails.signOutLocal).toHaveBeenCalled();
  });

  it("requires a signed-in user", async () => {
    const { service } = setupService({ user: { data: { user: null }, error: null } });
    await expect(codeOf(service.deleteAccount(INPUT))).resolves.toBe("UNAUTHENTICATED");
    const missing = setupService({ user: { data: { user: null }, error: { name: "AuthSessionMissingError", status: 400, message: "Auth session missing!" } } });
    await expect(codeOf(missing.service.deleteAccount(INPUT))).resolves.toBe("UNAUTHENTICATED");
  });

  it("parses the preview counts and refuses a malformed row", async () => {
    const { service } = setupService();
    await expect(service.preview()).resolves.toEqual(PREVIEW);
    const bad = setupService();
    bad.clientRpc.mockResolvedValueOnce({ data: [{ ...PREVIEW, activities: "many" }], error: null });
    await expect(codeOf(bad.service.preview())).resolves.toBe("UNAVAILABLE");
    const denied = setupService();
    denied.clientRpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "ACCOUNT_DELETING" } });
    await expect(codeOf(denied.service.preview())).resolves.toBe("UNAUTHENTICATED");
  });

  it("keeps the password, the email and the record counts out of the error", async () => {
    const { service } = setupService({ verify: "invalid" });
    try {
      await service.deleteAccount(INPUT);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AccountDeletionError);
      const serialized = JSON.stringify({ message: (error as Error).message, ...(error as object) });
      expect(serialized).not.toContain(PASSWORD);
      expect(serialized).not.toContain(EMAIL);
      expect((error as AccountDeletionError).messageKey).toBe("account.delete.error.invalidPassword");
      expect((error as AccountDeletionError).correlationId).toBe("11111111-1111-4111-8111-111111111111");
    }
  });

  describe("T29 account deletion with a fresh Google sign-in", () => {
    const now = () => Math.floor(Date.now() / 1000);
    const GOOGLE_INPUT = { method: "google", confirmation: EMAIL };
    const googleOnly = { data: { user: { id: USER, email: EMAIL, identities: [{ provider: "google" }] } }, error: null };
    const withPassword = { data: { user: { id: USER, email: EMAIL, identities: [{ provider: "email" }, { provider: "google" }] } }, error: null };

    it("deletes a Google-only account after an OAuth sign-in in the last five minutes, without a password", async () => {
      const { service, calls, verifyPassword } = setupService({ user: googleOnly, amr: [{ method: "oauth", timestamp: now() - 60 }] });
      await expect(service.deleteAccount(GOOGLE_INPUT)).resolves.toEqual({ revokeDeferred: false });
      expect(calls).toEqual(["amr", "begin_account_deletion", "ban", "signOutGlobal", "signOutLocal"]);
      expect(verifyPassword).not.toHaveBeenCalled();
    });

    it("asks for a new Google confirmation when the sign-in is older or not an OAuth one", async () => {
      for (const amr of [[{ method: "oauth", timestamp: now() - 301 }], [{ method: "password", timestamp: now() }], null]) {
        const { service, calls } = setupService({ user: googleOnly, amr });
        await expect(codeOf(service.deleteAccount(GOOGLE_INPUT))).resolves.toBe("REAUTH_REQUIRED");
        expect(calls).toEqual(["amr"]);
      }
    });

    it("checks the typed email before the sign-in proof", async () => {
      const { service, calls } = setupService({ user: googleOnly, amr: [{ method: "oauth", timestamp: now() }] });
      await expect(codeOf(service.deleteAccount({ method: "google", confirmation: "budi@example.com" }))).resolves.toBe("CONFIRMATION_MISMATCH");
      expect(calls).toEqual([]);
    });

    it("refuses the Google method for an account that has a password", async () => {
      const { service, calls } = setupService({ user: withPassword, amr: [{ method: "oauth", timestamp: now() }] });
      await expect(codeOf(service.deleteAccount(GOOGLE_INPUT))).resolves.toBe("VALIDATION");
      expect(calls).toEqual([]);
    });

    it("refuses the Google method for an account without a Google identity", async () => {
      const emailOnly = { data: { user: { id: USER, email: EMAIL, identities: [{ provider: "email" }] } }, error: null };
      const { service, calls } = setupService({ user: emailOnly, amr: [{ method: "oauth", timestamp: now() }] });
      await expect(codeOf(service.deleteAccount(GOOGLE_INPUT))).resolves.toBe("VALIDATION");
      expect(calls).toEqual([]);
    });

    it("keeps the password path for an account with both identities", async () => {
      const { service, calls } = setupService({ user: withPassword });
      await expect(service.deleteAccount(INPUT)).resolves.toEqual({ revokeDeferred: false });
      expect(calls[0]).toBe("verify");
    });

    it("maps REAUTH_REQUIRED to its own message", async () => {
      const { service } = setupService({ user: googleOnly, amr: null });
      await expect(service.deleteAccount(GOOGLE_INPUT)).rejects.toMatchObject({ messageKey: "account.delete.error.reauthRequired" });
    });
  });
});

describe("T23 account deletion worker", () => {
  const NOW = new Date("2026-10-09T12:00:00.000Z");

  function job(overrides: Partial<AccountDeletionJob> = {}): AccountDeletionJob {
    return { user_id: WORKER_USER, attempt_count: 1, attempt_token: TOKEN, ...overrides };
  }

  function setupWorker(jobs: AccountDeletionJob[], overrides: Partial<AccountDeletionWorkerDatabase> = {}) {
    const order: string[] = [];
    const database = {
      verifyAccountPurges: vi.fn(async () => { order.push("verify"); return 0; }),
      pruneAccountDeletionReceipts: vi.fn(async () => { order.push("prune"); return 0; }),
      claimAccountDeletionJobs: vi.fn(async () => { order.push("claim"); return jobs; }),
      purgeAccountData: vi.fn(async (userId: string) => { order.push(`purge:${userId}`); return 3; }),
      markAccountAuthDeleted: vi.fn(async (userId: string) => { order.push(`mark:${userId}`); return true; }),
      retryAccountDeletionJob: vi.fn(async () => { order.push("retry"); return true; }),
      ...overrides,
    } satisfies AccountDeletionWorkerDatabase;
    const auth = {
      deleteUser: vi.fn(async (userId: string): Promise<"deleted" | "not_found"> => { order.push(`delete:${userId}`); return "deleted"; }),
    };
    const options = (extra: Partial<AccountDeletionWorkerOptions> = {}): AccountDeletionWorkerOptions => ({ database, auth, now: () => NOW, ...extra });
    return { database, auth, order, options };
  }

  it("verifies and prunes receipts, claims, then purges, deletes the Auth user and marks it", async () => {
    const h = setupWorker([job()]);
    const summary = await runAccountDeletionWorkerOnce(h.options());
    expect(h.order).toEqual(["verify", "prune", "claim", `purge:${WORKER_USER}`, `delete:${WORKER_USER}`, `mark:${WORKER_USER}`]);
    expect(h.database.purgeAccountData).toHaveBeenCalledWith(WORKER_USER, TOKEN);
    expect(h.database.markAccountAuthDeleted).toHaveBeenCalledWith(WORKER_USER, TOKEN);
    expect(summary).toEqual({
      accountPurgesVerified: 0, accountReceiptsPruned: 0, accountDeletionsClaimed: 1, accountDeletionsPurged: 1,
      accountDeletionsRetried: 0, accountDeletionsStale: 0, accountDeletionsErrored: 0,
    });
  });

  it("reports the housekeeping counts and passes the configured limits", async () => {
    const h = setupWorker([], {
      verifyAccountPurges: vi.fn(async () => 4),
      pruneAccountDeletionReceipts: vi.fn(async () => 2),
    });
    const summary = await runAccountDeletionWorkerOnce(h.options({ claimLimit: 3, housekeepingLimit: 50 }));
    expect(h.database.verifyAccountPurges).toHaveBeenCalledWith(50);
    expect(h.database.pruneAccountDeletionReceipts).toHaveBeenCalledWith(50);
    expect(h.database.claimAccountDeletionJobs).toHaveBeenCalledWith(3);
    expect(summary).toMatchObject({ accountPurgesVerified: 4, accountReceiptsPruned: 2, accountDeletionsClaimed: 0 });
  });

  it("counts an Auth user that is already gone as deleted", async () => {
    const h = setupWorker([job()]);
    h.auth.deleteUser.mockResolvedValue("not_found");
    const summary = await runAccountDeletionWorkerOnce(h.options());
    expect(summary).toMatchObject({ accountDeletionsPurged: 1, accountDeletionsRetried: 0 });
    expect(h.database.markAccountAuthDeleted).toHaveBeenCalledTimes(1);
  });

  it("retries a failed purge with ACCOUNT_PURGE_FAILED and does not touch Auth", async () => {
    const h = setupWorker([job({ attempt_count: 1 })], { purgeAccountData: vi.fn(async () => { throw new Error("db text WP-SECRET"); }) });
    const summary = await runAccountDeletionWorkerOnce(h.options());
    expect(h.auth.deleteUser).not.toHaveBeenCalled();
    expect(h.database.markAccountAuthDeleted).not.toHaveBeenCalled();
    expect(h.database.retryAccountDeletionJob).toHaveBeenCalledWith({
      userId: WORKER_USER, attemptToken: TOKEN, errorCode: "ACCOUNT_PURGE_FAILED", nextAttemptAt: "2026-10-09T12:01:00.000Z",
    });
    expect(summary).toMatchObject({ accountDeletionsRetried: 1, accountDeletionsPurged: 0 });
    expect(JSON.stringify(summary)).not.toContain("WP-SECRET");
  });

  it("retries a failed Auth delete with AUTH_DELETE_FAILED and does not mark it", async () => {
    const h = setupWorker([job({ attempt_count: 2 })]);
    h.auth.deleteUser.mockRejectedValue(new Error("auth down"));
    const summary = await runAccountDeletionWorkerOnce(h.options());
    expect(h.database.markAccountAuthDeleted).not.toHaveBeenCalled();
    expect(h.database.retryAccountDeletionJob).toHaveBeenCalledWith({
      userId: WORKER_USER, attemptToken: TOKEN, errorCode: "AUTH_DELETE_FAILED", nextAttemptAt: "2026-10-09T12:05:00.000Z",
    });
    expect(summary.accountDeletionsRetried).toBe(1);
  });

  it("reports a failing backend as WORKER_BACKEND_UNAVAILABLE", async () => {
    const error = Object.assign(new Error("x"), { code: "WORKER_BACKEND_UNAVAILABLE" });
    const h = setupWorker([job()], { purgeAccountData: vi.fn(async () => { throw error; }) });
    await runAccountDeletionWorkerOnce(h.options());
    expect(h.database.retryAccountDeletionJob).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "WORKER_BACKEND_UNAVAILABLE" }));
  });

  it("backs off 1, 5, 15 and 60 minutes, then stays at 60", async () => {
    const delays: number[] = [];
    for (const attempt of [1, 2, 3, 4, 5, 9]) {
      const h = setupWorker([job({ attempt_count: attempt })], { purgeAccountData: vi.fn(async () => { throw new Error("x"); }) });
      await runAccountDeletionWorkerOnce(h.options());
      const call = vi.mocked(h.database.retryAccountDeletionJob).mock.calls[0]![0];
      delays.push((Date.parse(call.nextAttemptAt) - NOW.getTime()) / 60_000);
    }
    expect(delays).toEqual([1, 5, 15, 60, 60, 60]);
  });

  it("does not finish a job whose step crashes, so the lease can expire and a later pass resumes it", async () => {
    const steps: string[] = [];
    for (const crashAt of ["claimed", "purged", "auth_deleted"] as const) {
      const h = setupWorker([job()]);
      const summary = await runAccountDeletionWorkerOnce(h.options({
        onStep: (step) => { steps.push(step); if (step === crashAt) throw new Error("crash"); },
      }));
      expect(summary).toMatchObject({ accountDeletionsErrored: 1, accountDeletionsPurged: 0, accountDeletionsRetried: 0 });
      expect(h.database.markAccountAuthDeleted).not.toHaveBeenCalled();
      expect(h.database.retryAccountDeletionJob).not.toHaveBeenCalled();
    }
    expect(steps).toEqual(["claimed", "claimed", "purged", "claimed", "purged", "auth_deleted"]);
  });

  it("resumes a re-claimed job from the start: purge and Auth delete are repeated safely", async () => {
    const first = setupWorker([job()]);
    await runAccountDeletionWorkerOnce(first.options({ onStep: (step) => { if (step === "purged") throw new Error("crash"); } }));
    const second = setupWorker([job({ attempt_count: 2, attempt_token: OTHER_WORKER_USER })]);
    const summary = await runAccountDeletionWorkerOnce(second.options());
    expect(second.database.purgeAccountData).toHaveBeenCalledWith(WORKER_USER, OTHER_WORKER_USER);
    expect(second.database.markAccountAuthDeleted).toHaveBeenCalledWith(WORKER_USER, OTHER_WORKER_USER);
    expect(summary).toMatchObject({ accountDeletionsPurged: 1 });
  });

  it("counts a job as stale when the lease was lost before the Auth user was marked", async () => {
    const h = setupWorker([job()], { markAccountAuthDeleted: vi.fn(async () => false) });
    const summary = await runAccountDeletionWorkerOnce(h.options());
    expect(summary).toMatchObject({ accountDeletionsStale: 1, accountDeletionsPurged: 0 });
  });

  it("skips a job without a usable id or token and keeps processing the others", async () => {
    const h = setupWorker([job({ user_id: "not-a-uuid" }), job({ attempt_token: "" }), job({ user_id: OTHER_WORKER_USER })]);
    const summary = await runAccountDeletionWorkerOnce(h.options());
    expect(h.database.purgeAccountData).toHaveBeenCalledTimes(1);
    expect(h.database.purgeAccountData).toHaveBeenCalledWith(OTHER_WORKER_USER, TOKEN);
    expect(summary).toMatchObject({ accountDeletionsClaimed: 3, accountDeletionsStale: 2, accountDeletionsPurged: 1 });
  });

  it("isolates jobs: one that throws unexpectedly does not stop the next", async () => {
    const h = setupWorker([job(), job({ user_id: OTHER_WORKER_USER })], {
      retryAccountDeletionJob: vi.fn(async () => { throw new Error("backend down"); }),
      purgeAccountData: vi.fn(async (userId: string) => { if (userId === WORKER_USER) throw new Error("purge fault"); return 1; }),
    });
    const summary = await runAccountDeletionWorkerOnce(h.options());
    expect(summary).toMatchObject({ accountDeletionsClaimed: 2, accountDeletionsErrored: 1, accountDeletionsPurged: 1 });
  });

  it("rejects invalid claim and housekeeping limits", async () => {
    const h = setupWorker([]);
    await expect(runAccountDeletionWorkerOnce(h.options({ claimLimit: 0 }))).rejects.toThrow("INVALID_WORKER_CLAIM_LIMIT");
    await expect(runAccountDeletionWorkerOnce(h.options({ claimLimit: 11 }))).rejects.toThrow("INVALID_WORKER_CLAIM_LIMIT");
    await expect(runAccountDeletionWorkerOnce(h.options({ housekeepingLimit: 0 }))).rejects.toThrow("INVALID_WORKER_HOUSEKEEPING_LIMIT");
    await expect(runAccountDeletionWorkerOnce(h.options({ housekeepingLimit: 501 }))).rejects.toThrow("INVALID_WORKER_HOUSEKEEPING_LIMIT");
  });

  it("returns counts only: no user id, email, object key or token", async () => {
    const h = setupWorker([job()]);
    const summary = await runAccountDeletionWorkerOnce(h.options());
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain(WORKER_USER);
    expect(serialized).not.toContain(TOKEN);
    expect(Object.values(summary).every((value) => typeof value === "number")).toBe(true);
  });
});
