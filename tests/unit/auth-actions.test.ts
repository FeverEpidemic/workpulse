import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "./helpers/fake-supabase";

const USER = "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const OTHER = "9a9c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
const SUPABASE = "http://127.0.0.1:54321";
const AUTHORIZE = `${SUPABASE}/auth/v1/authorize?provider=google&code_challenge=abc&code_challenge_method=s256`;
const IDLE = { status: "idle" } as const;
const NOW = () => Math.floor(Date.now() / 1000);

const exchangeCodeForSession = vi.fn();
const verifyOtp = vi.fn();
const getUser = vi.fn();
const getClaims = vi.fn();
const signOut = vi.fn();
const signInWithOAuth = vi.fn();
const profile = vi.fn();
const setCookie = vi.fn();
const deleteCookie = vi.fn();
const getAllCookies = vi.fn<() => { name: string }[]>();

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => getAllCookies(),
    get: () => undefined,
    set: (...args: unknown[]) => setCookie(...args),
    delete: (name: string) => deleteCookie(name),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${url};307;` });
  },
}));
vi.mock("@/server/locale/cookie", () => ({ persistLocaleCookie: async () => undefined }));
vi.mock("@/server/supabase/server", () => ({
  createSupabaseServerClient: async () => {
    const fake = createFakeSupabase({
      tables: { profiles: () => profile() },
      auth: {
        exchangeCodeForSession: (...args: unknown[]) => exchangeCodeForSession(...args),
        verifyOtp: (...args: unknown[]) => verifyOtp(...args),
        getUser: () => getUser(),
        getClaims: () => getClaims(),
        signOut: (...args: unknown[]) => signOut(...args),
        signInWithOAuth: (...args: unknown[]) => signInWithOAuth(...args),
      },
    });
    return fake.client;
  },
}));

import { GET } from "@/app/auth/confirm/route";
import { signInWithGoogleAction, startGoogleReauthAction } from "@/server/auth/actions";
import { createAuthAdapter } from "@/server/auth/adapter";
import { verifyAccountPassword, type OneShotAuthClientFactory } from "@/server/auth/reauthenticate";

const savedEnv = {
  flag: process.env.WORKPULSE_AUTH_GOOGLE_ENABLED,
  publicUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  serverUrl: process.env.SUPABASE_URL,
  key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  site: process.env.WORKPULSE_SITE_URL,
};

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

afterAll(() => {
  restoreEnv("WORKPULSE_AUTH_GOOGLE_ENABLED", savedEnv.flag);
  restoreEnv("NEXT_PUBLIC_SUPABASE_URL", savedEnv.publicUrl);
  restoreEnv("SUPABASE_URL", savedEnv.serverUrl);
  restoreEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", savedEnv.key);
  restoreEnv("WORKPULSE_SITE_URL", savedEnv.site);
});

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

describe("OAuth callback route", () => {
  function request(query: string, cookies: Record<string, string> = {}) {
    const cookie = Object.entries(cookies).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
    return new NextRequest(`http://127.0.0.1:3000/auth/confirm${query}`, cookie ? { headers: { cookie } } : undefined);
  }

  function location(response: Response): string {
    const value = response.headers.get("location") ?? "";
    const url = new URL(value);
    return `${url.pathname}${url.search}`;
  }

  function cleared(response: Awaited<ReturnType<typeof GET>>, name: string): boolean {
    const cookie = response.cookies.get(name);
    return cookie !== undefined && cookie.value === "" && cookie.maxAge === 0;
  }

  function signedIn(amr: unknown[]) {
    getUser.mockResolvedValue({ data: { user: { id: USER, email: "rina@example.com", identities: [{ provider: "google" }] } }, error: null });
    getClaims.mockResolvedValue({ data: { claims: { amr } }, error: null });
  }

  beforeEach(() => {
    for (const mock of [exchangeCodeForSession, verifyOtp, getUser, getClaims, signOut, signInWithOAuth, profile, setCookie, deleteCookie, getAllCookies]) {
      mock.mockReset();
    }
    getAllCookies.mockReturnValue([{ name: "sb-local-auth-token" }]);
    process.env.WORKPULSE_SITE_URL = "http://127.0.0.1:3000";
    exchangeCodeForSession.mockResolvedValue({ data: {}, error: null });
    verifyOtp.mockResolvedValue({ data: {}, error: null });
    signOut.mockResolvedValue({ error: null });
    signedIn([{ method: "oauth", timestamp: NOW() }]);
    profile.mockResolvedValue({ data: { locale: "en", onboarding_completed_at: "2026-10-01T00:00:00Z", deleting_at: null }, error: null });
  });

  describe("T29 OAuth callback", () => {
    it("sends a cancelled or failed Google sign-in to a neutral notice without the provider's description", async () => {
      const response = await GET(request("?error=access_denied&error_description=The+user+denied+access", { "wp-oauth-return": "/projects" }));
      expect(location(response)).toBe("/sign-in?notice=oauthFailed");
      expect(response.headers.get("location")).not.toContain("denied");
      expect(exchangeCodeForSession).not.toHaveBeenCalled();
      expect(cleared(response, "wp-oauth-return")).toBe(true);
      expect(cleared(response, "wp-reauth")).toBe(true);
    });

    it("sends a new Google user with a provisional profile to onboarding", async () => {
      profile.mockResolvedValue({ data: { locale: "en", onboarding_completed_at: null, deleting_at: null }, error: null });
      const response = await GET(request("?code=abc", { "wp-oauth-return": "/projects" }));
      expect(exchangeCodeForSession).toHaveBeenCalledWith("abc");
      expect(location(response)).toBe("/onboarding/import");
      expect(cleared(response, "wp-oauth-return")).toBe(true);
    });

    it("sends a returning Google user to the stored return path, sanitized again", async () => {
      await expect(GET(request("?code=abc", { "wp-oauth-return": "/projects" })).then(location)).resolves.toBe("/projects");
      await expect(GET(request("?code=abc", { "wp-oauth-return": "https://evil.example/x" })).then(location)).resolves.toBe("/dashboard");
      await expect(GET(request("?code=abc")).then(location)).resolves.toBe("/dashboard");
    });

    it("keeps no credential or provider data in the final URL", async () => {
      const response = await GET(request("?code=abc&state=xyz", { "wp-oauth-return": "/projects" }));
      const target = response.headers.get("location") ?? "";
      for (const fragment of ["code=", "state=", "error", "token"]) expect(target).not.toContain(fragment);
      expect(response.headers.get("cache-control")).toBe("no-store");
    });

    it("refuses an account that is being deleted, signs it out and clears the Auth cookies", async () => {
      profile.mockResolvedValue({ data: { locale: "en", onboarding_completed_at: "2026-10-01T00:00:00Z", deleting_at: "2026-10-20T00:00:00Z" }, error: null });
      const response = await GET(request("?code=abc", { "wp-oauth-return": "/projects" }));
      expect(location(response)).toBe("/sign-in?notice=accountDeleting");
      expect(signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(deleteCookie).toHaveBeenCalledWith("sb-local-auth-token");
    });

    it("opens the delete dialog only for the user who asked to reauthenticate", async () => {
      const own = await GET(request("?code=abc", { "wp-reauth": `delete-account.${USER}` }));
      expect(location(own)).toBe("/settings/profile?reauth=delete-account");
      expect(cleared(own, "wp-reauth")).toBe(true);

      const other = await GET(request("?code=abc", { "wp-reauth": `delete-account.${OTHER}` }));
      expect(location(other)).toBe("/settings/profile?reauth=switched");
    });

    it("does not open the delete dialog for a provisional profile", async () => {
      profile.mockResolvedValue({ data: { locale: "en", onboarding_completed_at: null, deleting_at: null }, error: null });
      const response = await GET(request("?code=abc", { "wp-reauth": `delete-account.${USER}` }));
      expect(location(response)).toBe("/onboarding/import");
    });
  });

  describe("T29 callback keeps the email and recovery paths", () => {
    it("still verifies a signup token hash and ignores the OAuth cookies' return path", async () => {
      signedIn([{ method: "otp", timestamp: NOW() }]);
      const response = await GET(request("?token_hash=hash&type=signup&next=/activity", { "wp-oauth-return": "/projects" }));
      expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "hash", type: "signup" });
      expect(location(response)).toBe("/activity");
    });

    it("still routes a recovery callback to the password form", async () => {
      signedIn([{ method: "otp", timestamp: NOW() }]);
      const response = await GET(request("?token_hash=hash&type=recovery"));
      expect(location(response)).toBe("/update-password");
    });

    it("treats a PKCE code with a recovery claim as recovery, not as Google sign-in", async () => {
      signedIn([{ method: "recovery", timestamp: NOW() }, { method: "oauth", timestamp: NOW() - 3600 }]);
      const response = await GET(request("?code=abc", { "wp-reauth": `delete-account.${USER}` }));
      expect(location(response)).toBe("/update-password");
    });

    it("does not check deleting_at on an email confirmation, as before", async () => {
      signedIn([{ method: "otp", timestamp: NOW() }]);
      profile.mockResolvedValue({ data: { locale: "en", onboarding_completed_at: "2026-10-01T00:00:00Z", deleting_at: "2026-10-20T00:00:00Z" }, error: null });
      const response = await GET(request("?token_hash=hash&type=email"));
      expect(location(response)).toBe("/dashboard");
      expect(signOut).not.toHaveBeenCalled();
    });

    it("still reports a failed exchange as verificationFailed", async () => {
      exchangeCodeForSession.mockResolvedValue({ data: {}, error: { message: "bad code" } });
      await expect(GET(request("?code=abc")).then(location)).resolves.toBe("/sign-in?notice=verificationFailed");
    });
  });

  describe("RV1 older OAuth callback claims", () => {
    it("still rejects a deleting account with oauth 400 seconds old", async () => {
      signedIn([{ method: "oauth", timestamp: NOW() - 400 }]);
      profile.mockResolvedValue({ data: { locale: "en", onboarding_completed_at: "2026-10-01T00:00:00Z", deleting_at: "2026-10-20T00:00:00Z" }, error: null });
      const response = await GET(request("?code=abc"));
      expect(location(response)).toBe("/sign-in?notice=accountDeleting");
      expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    });

    it("still reads the return cookie with oauth 400 seconds old", async () => {
      signedIn([{ method: "oauth", timestamp: NOW() - 400 }]);
      const response = await GET(request("?code=abc", { "wp-oauth-return": "/projects" }));
      expect(location(response)).toBe("/projects");
    });
  });

  describe("RV2 switched reauthentication callback", () => {
    it("clears both cookies and ignores return paths when another account is selected", async () => {
      const response = await GET(request("?code=abc", { "wp-reauth": `delete-account.${OTHER}`, "wp-oauth-return": "/projects" }));
      expect(location(response)).toBe("/settings/profile?reauth=switched");
      expect(cleared(response, "wp-reauth")).toBe(true);
      expect(cleared(response, "wp-oauth-return")).toBe(true);
    });

    it("keeps a provisional switched account on onboarding", async () => {
      profile.mockResolvedValue({ data: { locale: "en", onboarding_completed_at: null, deleting_at: null }, error: null });
      const response = await GET(request("?code=abc", { "wp-reauth": `delete-account.${OTHER}` }));
      expect(location(response)).toBe("/onboarding/import");
      expect(cleared(response, "wp-reauth")).toBe(true);
      expect(cleared(response, "wp-oauth-return")).toBe(true);
    });

    it("keeps no intent and an empty intent on the usual dashboard path", async () => {
      expect(location(await GET(request("?code=abc")))).toBe("/dashboard");
      expect(location(await GET(request("?code=abc", { "wp-reauth": "" })))).toBe("/dashboard");
    });
  });
});

describe("Google auth server actions", () => {
  function googleUser(providers: string[]) {
    return {
      data: {
        user: {
          id: USER,
          email: "rina@example.com",
          identities: providers.map((provider) => ({ provider })),
          app_metadata: { provider: providers[0], providers },
          user_metadata: { full_name: "Rina Hartono" },
        },
      },
      error: null,
    };
  }

  beforeEach(() => {
    for (const mock of [signInWithOAuth, getUser, setCookie, deleteCookie, getAllCookies]) mock.mockReset();
    getAllCookies.mockReturnValue([]);
    process.env.WORKPULSE_AUTH_GOOGLE_ENABLED = "true";
    process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
    process.env.SUPABASE_URL = SUPABASE;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
    process.env.WORKPULSE_SITE_URL = "http://127.0.0.1:3000";
    signInWithOAuth.mockResolvedValue({ data: { provider: "google", url: AUTHORIZE }, error: null });
    getUser.mockResolvedValue(googleUser(["google"]));
  });

  describe("T29 Google sign-in action", () => {
    it("is unavailable while the flag is off and never calls Auth", async () => {
      process.env.WORKPULSE_AUTH_GOOGLE_ENABLED = "false";
      const state = await signInWithGoogleAction(IDLE, form({ returnTo: "/projects" }));
      expect(state).toMatchObject({ status: "error", error: { code: "UNAVAILABLE", messageKey: "error.unavailable" } });
      expect(signInWithOAuth).not.toHaveBeenCalled();
      expect(setCookie).not.toHaveBeenCalled();
    });

    it("starts PKCE with the exact callback URL and redirects to the Supabase authorize URL", async () => {
      const target = await redirectOf(signInWithGoogleAction(IDLE, form({ returnTo: "/projects" })));
      expect(target).toBe(AUTHORIZE);
      expect(signInWithOAuth).toHaveBeenCalledWith({
        provider: "google",
        options: { redirectTo: "http://127.0.0.1:3000/auth/confirm", skipBrowserRedirect: true },
      });
    });

    it("stores the sanitized return path in a short-lived HttpOnly cookie and clears a stale reauth intent", async () => {
      await redirectOf(signInWithGoogleAction(IDLE, form({ returnTo: "/projects" })));
      expect(setCookie).toHaveBeenCalledWith("wp-oauth-return", "/projects", {
        httpOnly: true,
        sameSite: "lax",
        secure: false,
        path: "/",
        maxAge: 600,
      });
      expect(deleteCookie).toHaveBeenCalledWith("wp-reauth");
    });

    it("replaces an unsafe return path with the safe fallback", async () => {
      await redirectOf(signInWithGoogleAction(IDLE, form({ returnTo: "https://evil.example/x" })));
      expect(setCookie).toHaveBeenCalledWith("wp-oauth-return", "/dashboard", expect.any(Object));
    });

    it("refuses an authorize URL on another origin", async () => {
      for (const url of ["https://evil.example/auth/v1/authorize", "javascript:alert(1)", "/relative", null]) {
        setCookie.mockReset();
        signInWithOAuth.mockResolvedValue({ data: { provider: "google", url }, error: null });
        const state = await signInWithGoogleAction(IDLE, form({ returnTo: "/projects" }));
        expect(state).toMatchObject({ status: "error", error: { code: "UNAVAILABLE" } });
        expect(setCookie).not.toHaveBeenCalled();
      }
    });

    it("fails closed when the server Supabase URL is not the browser one", async () => {
      process.env.SUPABASE_URL = "http://kong:8000";
      signInWithOAuth.mockResolvedValue({ data: { provider: "google", url: "http://kong:8000/auth/v1/authorize?provider=google" }, error: null });
      const state = await signInWithGoogleAction(IDLE, form({ returnTo: "/projects" }));
      expect(state).toMatchObject({ status: "error", error: { code: "UNAVAILABLE" } });
    });

    it("maps an Auth error without leaking its message", async () => {
      signInWithOAuth.mockResolvedValue({ data: { provider: "google", url: null }, error: { status: 429, message: "secret detail" } });
      const state = await signInWithGoogleAction(IDLE, form({ returnTo: "/projects" }));
      expect(state).toMatchObject({ status: "error", error: { code: "RATE_LIMITED", messageKey: "auth.rateLimited" } });
      expect(JSON.stringify(state)).not.toContain("secret detail");
    });
  });

  describe("T29 Google reauthentication action", () => {
    it("binds the delete intent to the session user, asks Google to choose an account, and redirects", async () => {
      const target = await redirectOf(startGoogleReauthAction(IDLE, form({})));
      expect(target).toBe(AUTHORIZE);
      expect(signInWithOAuth).toHaveBeenCalledWith({
        provider: "google",
        options: {
          redirectTo: "http://127.0.0.1:3000/auth/confirm",
          skipBrowserRedirect: true,
          queryParams: { prompt: "select_account" },
        },
      });
      expect(setCookie).toHaveBeenCalledWith("wp-reauth", `delete-account.${USER}`, expect.objectContaining({ httpOnly: true, maxAge: 600 }));
      expect(deleteCookie).toHaveBeenCalledWith("wp-oauth-return");
    });

    it("works while the sign-in flag is off, so a Google-only account can still be deleted", async () => {
      process.env.WORKPULSE_AUTH_GOOGLE_ENABLED = "false";
      await expect(redirectOf(startGoogleReauthAction(IDLE, form({})))).resolves.toBe(AUTHORIZE);
    });

    it("requires a session", async () => {
      getUser.mockResolvedValue({ data: { user: null }, error: null });
      const state = await startGoogleReauthAction(IDLE, form({}));
      expect(state).toMatchObject({ status: "error", error: { code: "UNAUTHENTICATED", messageKey: "auth.signInRequired" } });
      expect(signInWithOAuth).not.toHaveBeenCalled();
    });

    it("refuses an account without a Google identity", async () => {
      getUser.mockResolvedValue(googleUser(["email"]));
      const state = await startGoogleReauthAction(IDLE, form({}));
      expect(state).toMatchObject({ status: "error", error: { code: "VALIDATION" } });
      expect(signInWithOAuth).not.toHaveBeenCalled();
      expect(setCookie).not.toHaveBeenCalled();
    });

    it("refuses an authorize URL on another origin", async () => {
      signInWithOAuth.mockResolvedValue({ data: { provider: "google", url: "https://evil.example/" }, error: null });
      const state = await startGoogleReauthAction(IDLE, form({}));
      expect(state).toMatchObject({ status: "error", error: { code: "UNAVAILABLE" } });
      expect(setCookie).not.toHaveBeenCalled();
    });
  });

  describe("T29 AuthAdapter user shape", () => {
    function adapterFor(user: unknown) {
      const fake = createFakeSupabase({ user: user as never });
      return createAuthAdapter(fake.client);
    }

    it("reads providers from identities and the Google display name", async () => {
      const { user } = await adapterFor(googleUser(["email", "google"]).data.user).getUser();
      expect(user).toEqual({ id: USER, email: "rina@example.com", providers: ["email", "google"], fullName: "Rina Hartono" });
    });

    it("falls back to app_metadata.providers and tolerates missing metadata", async () => {
      const { user } = await adapterFor({ id: USER, email: "rina@example.com", app_metadata: { providers: ["google"] } }).getUser();
      expect(user).toEqual({ id: USER, email: "rina@example.com", providers: ["google"], fullName: null });
    });
  });
});

describe("T23 reauthentication", () => {
  const PASSWORD = "correct-horse-battery-1A!";
  const INPUT = { email: "ani@example.com", password: PASSWORD, expectedUserId: USER };

  function factory(signIn: ReturnType<typeof vi.fn>, localSignOut = vi.fn().mockResolvedValue({ error: null })) {
    const create = vi.fn(() => ({ signInWithPassword: signIn, signOut: localSignOut })) as unknown as OneShotAuthClientFactory;
    return { create, signOut: localSignOut };
  }

  it("accepts the right password for the expected user and discards the throwaway session", async () => {
    const signIn = vi.fn().mockResolvedValue({ data: { user: { id: USER } }, error: null });
    const f = factory(signIn);
    await expect(verifyAccountPassword(INPUT, f.create)).resolves.toBe("ok");
    expect(signIn).toHaveBeenCalledWith({ email: "ani@example.com", password: PASSWORD });
    expect(f.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("builds a fresh throwaway client for every check", async () => {
    const signIn = vi.fn().mockResolvedValue({ data: { user: { id: USER } }, error: null });
    const f = factory(signIn);
    await verifyAccountPassword(INPUT, f.create);
    await verifyAccountPassword(INPUT, f.create);
    expect(f.create).toHaveBeenCalledTimes(2);
  });

  it("rejects a password that signs in as a different user", async () => {
    const signIn = vi.fn().mockResolvedValue({ data: { user: { id: "9f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f" } }, error: null });
    await expect(verifyAccountPassword(INPUT, factory(signIn).create)).resolves.toBe("invalid");
  });

  it("maps invalid credentials and a banned account to invalid", async () => {
    for (const error of [
      { status: 400, code: "invalid_credentials", message: "Invalid login credentials" },
      { status: 400, code: "user_banned", message: "User is banned" },
    ]) {
      const signIn = vi.fn().mockResolvedValue({ data: { user: null }, error });
      await expect(verifyAccountPassword(INPUT, factory(signIn).create)).resolves.toBe("invalid");
    }
  });

  it("maps a rate limit to rate_limited", async () => {
    const signIn = vi.fn().mockResolvedValue({ data: { user: null }, error: { status: 429, code: "over_request_rate_limit", message: "Too many requests" } });
    await expect(verifyAccountPassword(INPUT, factory(signIn).create)).resolves.toBe("rate_limited");
  });

  it("maps a network failure, a server error and a missing configuration to unavailable", async () => {
    const thrown = vi.fn().mockRejectedValue(new Error("fetch failed"));
    await expect(verifyAccountPassword(INPUT, factory(thrown).create)).resolves.toBe("unavailable");
    const server = vi.fn().mockResolvedValue({ data: { user: null }, error: { status: 500, code: "unexpected_failure", message: "boom" } });
    await expect(verifyAccountPassword(INPUT, factory(server).create)).resolves.toBe("unavailable");
    await expect(verifyAccountPassword(INPUT, (() => null) as OneShotAuthClientFactory)).resolves.toBe("unavailable");
  });

  it("still returns the result when discarding the throwaway session fails", async () => {
    const signIn = vi.fn().mockResolvedValue({ data: { user: { id: USER } }, error: null });
    const localSignOut = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(verifyAccountPassword(INPUT, factory(signIn, localSignOut).create)).resolves.toBe("ok");
  });

  it("never puts the password into the result", async () => {
    const signIn = vi.fn().mockResolvedValue({ data: { user: null }, error: { status: 400, code: "invalid_credentials", message: `bad ${PASSWORD}` } });
    const result = await verifyAccountPassword(INPUT, factory(signIn).create);
    expect(JSON.stringify(result)).not.toContain(PASSWORD);
  });
});
