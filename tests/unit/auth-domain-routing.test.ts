import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CTX_USER = { id: "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f", email: "ani@example.com" };
const ctxGetUser = vi.fn();
let ctxProfileRow: Record<string, unknown> | null = null;

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/server/supabase/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/supabase/config")>()),
  getSupabasePublicConfig: () => ({ url: "http://127.0.0.1:54321", publishableKey: "sb_publishable_test" }),
}));
vi.mock("@/server/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: () => ctxGetUser() },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: ctxProfileRow, error: null }) }) }) }),
  }),
}));

import { encodeActivityCursor } from "@/domain/activity/activity-cursor";
import { destinationForLifecycle, signInModeFromQuery } from "@/domain/auth/route-state";
import { rootDestination } from "@/domain/routes/root-destination";
import {
  DEFAULT_RETURN_TO,
  sanitizeAchievementReturnTo,
  sanitizeActivityReturnTo,
  sanitizeProjectDetailReturnTo,
  sanitizeProjectReturnTo,
  sanitizeReturnTo,
} from "@/domain/routes/safe-return";
import { localeFromAcceptLanguage } from "@/i18n/accept-language";
import { resolveLocale } from "@/i18n/messages";
import { getRequestContext } from "@/server/auth/context";
import { mapSupabaseAuthError } from "@/server/auth/errors";
import {
  OAUTH_COOKIE_MAX_AGE_SECONDS,
  OAUTH_RETURN_COOKIE,
  REAUTH_INTENT_COOKIE,
  googleDisplayNameSuggestion,
  hasOAuthMethod,
  hasRecentOAuthProof,
  oauthCookieOptions,
  readOAuthReturn,
  readReauthIntent,
  reauthIntentValue,
} from "@/server/auth/oauth-session";
import { hasRecentRecoveryMethod, hasRecentRecoveryProof } from "@/server/auth/recovery-session";
import { getSupabaseAdminConfig, isGoogleAuthEnabled } from "@/server/supabase/config";

describe("T32 Accept-Language parser", () => {
  it.each([
    ["id-ID,id;q=0.9", "id"],
    ["id", "id"],
    ["in-ID", "id"],
    ["ID-id", "id"],
    ["en-US,en;q=0.9", "en"],
    ["ms-MY,ms;q=0.9", "en"],
    ["", "en"],
    [null, "en"],
    [undefined, "en"],
  ] as const)("reads %j as %s", (header, locale) => {
    expect(localeFromAcceptLanguage(header)).toBe(locale);
  });

  it("follows the highest q-value, not the order", () => {
    expect(localeFromAcceptLanguage("en;q=0.5,id;q=0.8")).toBe("id");
    expect(localeFromAcceptLanguage("id;q=0.4,en-GB;q=0.9")).toBe("en");
  });

  it("keeps the first tag when q-values tie", () => {
    expect(localeFromAcceptLanguage("id,en")).toBe("id");
    expect(localeFromAcceptLanguage("en,id")).toBe("en");
  });

  it("ignores tags the browser marks unacceptable", () => {
    expect(localeFromAcceptLanguage("id;q=0,en;q=0.1")).toBe("en");
  });

  it("treats a wildcard as not Indonesian", () => {
    expect(localeFromAcceptLanguage("*")).toBe("en");
    expect(localeFromAcceptLanguage("*,id;q=0.5")).toBe("en");
  });

  it.each([",,,", ";q=1", "id;q=abc", "id;q=2", "\u0000\u0001", "id-;;;q", "x".repeat(5000)])("does not throw on malformed %j", (header) => {
    expect(() => localeFromAcceptLanguage(header)).not.toThrow();
    expect(["en", "id"]).toContain(localeFromAcceptLanguage(header));
  });

  it("skips a tag with an invalid q-value and uses the rest", () => {
    expect(localeFromAcceptLanguage("en;q=abc,id;q=0.5")).toBe("id");
  });
});

describe("T32 locale priority", () => {
  it("uses the profile over cookie and header", () => {
    expect(resolveLocale("en", "id", "id-ID")).toBe("en");
    expect(resolveLocale("id", "en", "en-US")).toBe("id");
  });

  it("uses a valid cookie over the header", () => {
    expect(resolveLocale(null, "en", "id-ID")).toBe("en");
    expect(resolveLocale(null, "id", "en-US")).toBe("id");
  });

  it("falls back to the header when the cookie is missing or invalid", () => {
    expect(resolveLocale(null, undefined, "id-ID,id;q=0.9")).toBe("id");
    expect(resolveLocale(null, "fr", "id-ID")).toBe("id");
    expect(resolveLocale(null, undefined, "en-US")).toBe("en");
  });

  it("keeps the two-argument behaviour", () => {
    expect(resolveLocale(null, undefined)).toBe("en");
    expect(resolveLocale(null, "id")).toBe("id");
  });
});

describe("safe Supabase auth error mapping", () => {
  it("maps credentials and rate limits without exposing provider messages", () => {
    expect(mapSupabaseAuthError({ status: 400, code: "invalid_credentials", message: "Invalid login credentials" })).toEqual({
      code: "UNAUTHENTICATED",
      messageKey: "auth.invalidCredentials",
    });
    expect(mapSupabaseAuthError({ status: 429, message: "too many requests" })).toEqual({
      code: "RATE_LIMITED",
      messageKey: "auth.rateLimited",
    });
  });

  it("shows a banned account, which Auth reports before checking the password, as a credentials error", () => {
    expect(mapSupabaseAuthError({ status: 400, code: "user_banned", message: "User is banned" })).toEqual({
      code: "UNAUTHENTICATED",
      messageKey: "auth.invalidCredentials",
    });
  });

  it("does not pass through arbitrary provider error text", () => {
    const mapped = mapSupabaseAuthError({ status: 503, code: "internal_error", message: "database password=secret" });
    expect(mapped).toEqual({ code: "UNAVAILABLE", messageKey: "error.unavailable" });
    expect(JSON.stringify(mapped)).not.toContain("secret");
  });
});

describe("safe internal return routes", () => {
  it("allows product routes and only their supported filter parameters", () => {
    expect(sanitizeReturnTo("/projects?status=active")).toBe("/projects?status=active");
    expect(sanitizeReturnTo("/settings/profile?mode=onboarding")).toBe("/settings/profile?mode=onboarding");
    expect(sanitizeReturnTo("/activity/70d2c57c-46e8-4cda-9b3b-c47f342099da")).toBe(
      "/activity/70d2c57c-46e8-4cda-9b3b-c47f342099da",
    );
    const cursor = encodeActivityCursor({
      occurredOn: "2025-01-01",
      id: "70d2c57c-46e8-4cda-9b3b-c47f342099da",
    });
    const list = `/activity?from=2025-01-01&cursor=${cursor}`;
    expect(sanitizeReturnTo(list)).toBe(list);
    expect(sanitizeReturnTo(`/activity/new?returnTo=${encodeURIComponent(list)}`)).toBe(
      `/activity/new?returnTo=${encodeURIComponent(list)}`,
    );
    expect(sanitizeActivityReturnTo("/projects?status=active")).toBe("/activity");
    const projectDetail = "/projects/70d2c57c-46e8-4cda-9b3b-c47f342099da?returnTo=" + encodeURIComponent("/projects?status=active");
    expect(sanitizeActivityReturnTo(projectDetail)).toBe(projectDetail);
    expect(sanitizeProjectDetailReturnTo(projectDetail)).toBe(projectDetail);
    expect(sanitizeProjectReturnTo("/projects?status=completed&cursor=" + encodeURIComponent("bad"))).toBe("/projects");
  });

  it("allows the S03 import review route for one UUID and rejects look-alikes and queries", () => {
    const id = "70d2c57c-46e8-4cda-9b3b-c47f342099da";
    expect(sanitizeReturnTo(`/imports/${id}/review`)).toBe(`/imports/${id}/review`);
    expect(sanitizeReturnTo("/imports/not-a-uuid/review")).toBe("/dashboard");
    expect(sanitizeReturnTo(`/imports/${id}`)).toBe("/dashboard");
    expect(sanitizeReturnTo(`/imports/${id}/review/extra`)).toBe("/dashboard");
    expect(sanitizeReturnTo(`/imports/${id}/review?x=1`)).toBe("/dashboard");
    expect(destinationForLifecycle("anonymous", `/imports/${id}/review`)).toBe(`/sign-in?returnTo=${encodeURIComponent(`/imports/${id}/review`)}`);
    expect(destinationForLifecycle("provisional", `/imports/${id}/review`)).toBe("/onboarding/import");
  });

  it("allows only valid T12 filters and profile record links", () => {
    const id = "70d2c57c-46e8-4cda-9b3b-c47f342099da";
    expect(sanitizeReturnTo(`/achievements?status=confirmed&evidence=missing&skill=${id}`)).toBe(
      `/achievements?status=confirmed&evidence=missing&skill=${id}`,
    );
    expect(sanitizeReturnTo("/achievements?status=confirmed&evidence=all")).toBe("/dashboard");
    expect(sanitizeReturnTo("/projects?status=completed&outcome=missing")).toBe("/projects?status=completed&outcome=missing");
    expect(sanitizeReturnTo(`/timeline?type=project&project=${id}`)).toBe(`/timeline?type=project&project=${id}`);
    expect(sanitizeReturnTo("/timeline?type=streak")).toBe("/dashboard");
    expect(sanitizeReturnTo(`/settings/profile?record=${id}`)).toBe(`/settings/profile?record=${id}`);
    expect(sanitizeReturnTo("/settings/profile?record=not-a-uuid")).toBe("/dashboard");
  });

  it("preserves Achievement create context only when the source query is unambiguous", () => {
    const id = "70d2c57c-46e8-4cda-9b3b-c47f342099da";
    const activityCreate = `/achievements/new?${new URLSearchParams({ activity: id, returnTo: "/activity?from=2026-09-01" }).toString()}`;
    const projectDetail = `/projects/${id}?returnTo=${encodeURIComponent("/projects?status=active")}`;
    const projectCreate = `/achievements/new?${new URLSearchParams({ project: id, returnTo: projectDetail }).toString()}`;
    expect(sanitizeReturnTo(activityCreate)).toBe(activityCreate);
    expect(sanitizeReturnTo(projectCreate)).toBe(projectCreate);
    expect(sanitizeReturnTo(`/achievements/new?activity=${id}&project=${id}`)).toBe("/dashboard");
    expect(sanitizeReturnTo(`/achievements/new?activity=${id}&activity=${id}`)).toBe("/dashboard");
    expect(sanitizeReturnTo(`/achievements/new?project=${id}&returnTo=${encodeURIComponent("https://attacker.example")}`)).toBe("/dashboard");
    expect(sanitizeReturnTo(`/achievements/new?activity=not-a-uuid`)).toBe("/dashboard");
    expect(sanitizeReturnTo(`/achievements/new?activity=${id}&unknown=1`)).toBe("/dashboard");
  });

  it("round-trips Achievement detail through Activity with an explicit nesting limit", () => {
    const id = "70d2c57c-46e8-4cda-9b3b-c47f342099da";
    const achievementDetail = `/achievements/${id}?returnTo=${encodeURIComponent("/achievements?status=confirmed")}`;
    const activityDetail = `/activity/${id}?returnTo=${encodeURIComponent(achievementDetail)}`;
    expect(sanitizeActivityReturnTo(achievementDetail)).toBe(achievementDetail);
    expect(sanitizeReturnTo(activityDetail)).toBe(activityDetail);
    expect(sanitizeAchievementReturnTo(activityDetail)).toBe(activityDetail);

    let withinLimit = "/activity";
    let overLimit = "/activity";
    for (let index = 0; index < 4; index += 1) {
      withinLimit = `${index % 2 ? "/activity" : "/achievements"}/${id}?returnTo=${encodeURIComponent(withinLimit)}`;
      overLimit = `${index % 2 ? "/activity" : "/achievements"}/${id}?returnTo=${encodeURIComponent(overLimit)}`;
    }
    overLimit = `/activity/${id}?returnTo=${encodeURIComponent(overLimit)}`;
    expect(sanitizeReturnTo(withinLimit)).toBe(withinLimit);
    expect(sanitizeReturnTo(overLimit)).toBe("/dashboard");
  });

  it("rejects a return URL longer than 500 characters", () => {
    const oversized = `/activity/new?returnTo=${"a".repeat(500)}`;
    expect(oversized.length).toBeGreaterThan(500);
    expect(sanitizeReturnTo(oversized)).toBe("/dashboard");
  });

  it.each([
    "https://attacker.example",
    "//attacker.example/path",
    "/auth/confirm?code=secret",
    "/dashboard?next=https://attacker.example",
    "/%2f%2fattacker.example",
    "/projects/../sign-in",
    "/projects?q=%ZZ",
    "/achievements/new?activity=70d2c57c-46e8-4cda-9b3b-c47f342099da&returnTo=%2Factivity%5C%5C%2Foutside",
    "/achievements/new?activity=70d2c57c-46e8-4cda-9b3b-c47f342099da&other=1",
    "/unknown",
    "/activity?q=a&q=b",
    "/activity?from=2025-02-30",
    "/activity?project=not-a-uuid",
    "/activity?from=2025-02-01&to=2025-01-31",
    "/activity?cursor=broken",
    "/achievements/new?activity=70d2c57c-46e8-4cda-9b3b-c47f342099da&returnTo=%2Factivity%3Ffrom%3D2025-01-01%250a",
    "/achievements/new?activity=70d2c57c-46e8-4cda-9b3b-c47f342099da&activity=70d2c57c-46e8-4cda-9b3b-c47f342099da",
    "/achievements/new?activity=70d2c57c-46e8-4cda-9b3b-c47f342099da&project=70d2c57c-46e8-4cda-9b3b-c47f342099da",
  ])("rejects unsafe return route %s", (value) => {
    expect(sanitizeReturnTo(value)).toBe("/dashboard");
  });
});

describe("profile lifecycle routing", () => {
  it("sends anonymous users to sign-in and retains an allowlisted deep link", () => {
    expect(destinationForLifecycle("anonymous")).toBe("/sign-in");
    expect(destinationForLifecycle("anonymous", "/projects?status=active")).toBe(
      "/sign-in?returnTo=%2Fprojects%3Fstatus%3Dactive",
    );
  });

  it("sends provisional profiles through manual onboarding", () => {
    expect(destinationForLifecycle("provisional", "/projects")).toBe("/onboarding/import");
  });

  it("sends complete profiles to the safe requested destination", () => {
    expect(destinationForLifecycle("complete", "/settings/profile")).toBe("/settings/profile");
    expect(destinationForLifecycle("complete", "//outside.example")).toBe("/dashboard");
  });
});

describe("fresh Google sign-in proof", () => {
  const now = 1_800_000_000;

  it("accepts an OAuth sign-in from the last five minutes", () => {
    expect(hasRecentOAuthProof([{ method: "oauth", timestamp: now - 300 }], now)).toBe(true);
    expect(hasRecentOAuthProof([{ method: "password", timestamp: now - 900 }, { method: "oauth", timestamp: now - 5 }], now)).toBe(true);
  });

  it("rejects an older OAuth sign-in, other methods, and malformed claims", () => {
    expect(hasRecentOAuthProof([{ method: "oauth", timestamp: now - 301 }], now)).toBe(false);
    expect(hasRecentOAuthProof([{ method: "oauth", timestamp: now + 61 }], now)).toBe(false);
    expect(hasRecentOAuthProof([{ method: "password", timestamp: now }], now)).toBe(false);
    expect(hasRecentOAuthProof([{ method: "otp", timestamp: now }], now)).toBe(false);
    expect(hasRecentOAuthProof(["oauth"], now)).toBe(false);
    expect(hasRecentOAuthProof([{ method: "oauth", timestamp: "now" }], now)).toBe(false);
    expect(hasRecentOAuthProof(null, now)).toBe(false);
  });

  it("tolerates up to a minute of clock skew", () => {
    expect(hasRecentOAuthProof([{ method: "oauth", timestamp: now + 60 }], now)).toBe(true);
  });
});

describe("Google display name suggestion", () => {
  it("prefers full_name and falls back to name", () => {
    expect(googleDisplayNameSuggestion({ full_name: "  Rina Hartono ", name: "Rina" }, 80)).toBe("Rina Hartono");
    expect(googleDisplayNameSuggestion({ full_name: "   ", name: "Rina" }, 80)).toBe("Rina");
    expect(googleDisplayNameSuggestion({ name: "Budi" }, 80)).toBe("Budi");
  });

  it("returns null for missing, blank, or non-string values", () => {
    expect(googleDisplayNameSuggestion({}, 80)).toBeNull();
    expect(googleDisplayNameSuggestion({ full_name: "  " }, 80)).toBeNull();
    expect(googleDisplayNameSuggestion({ full_name: 42, name: ["x"] }, 80)).toBeNull();
    expect(googleDisplayNameSuggestion(null, 80)).toBeNull();
    expect(googleDisplayNameSuggestion("Rina", 80)).toBeNull();
  });

  it("collapses inner whitespace and trims to the field limit without splitting characters", () => {
    expect(googleDisplayNameSuggestion({ full_name: "Rina \n\t Hartono" }, 80)).toBe("Rina Hartono");
    expect(googleDisplayNameSuggestion({ full_name: "a".repeat(90) }, 80)).toBe("a".repeat(80));
    const emoji = "\u{1F600}";
    expect(googleDisplayNameSuggestion({ full_name: emoji.repeat(3) }, 2)).toBe(emoji.repeat(2));
    expect(googleDisplayNameSuggestion({ full_name: `${"a".repeat(79)}  b` }, 80)).toBe("a".repeat(79));
  });
});

describe("OAuth flow cookies", () => {
  it("uses short-lived HttpOnly Lax cookies that are Secure in production", () => {
    expect(OAUTH_RETURN_COOKIE).toBe("wp-oauth-return");
    expect(REAUTH_INTENT_COOKIE).toBe("wp-reauth");
    expect(OAUTH_COOKIE_MAX_AGE_SECONDS).toBe(600);
    expect(oauthCookieOptions(false)).toEqual({ httpOnly: true, sameSite: "lax", secure: false, path: "/", maxAge: 600 });
    expect(oauthCookieOptions(true).secure).toBe(true);
  });

  it("sanitizes the stored return path again when it is read", () => {
    expect(readOAuthReturn("/projects")).toBe("/projects");
    expect(readOAuthReturn("https://evil.example/dashboard")).toBe(DEFAULT_RETURN_TO);
    expect(readOAuthReturn("//evil.example")).toBe(DEFAULT_RETURN_TO);
    expect(readOAuthReturn("/auth/confirm")).toBe(DEFAULT_RETURN_TO);
    expect(readOAuthReturn(undefined)).toBe(DEFAULT_RETURN_TO);
  });

  it("binds the delete-account intent to the user who started it", () => {
    const user = "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
    const other = "9a9c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f";
    expect(reauthIntentValue(user)).toBe(`delete-account.${user}`);
    expect(readReauthIntent(reauthIntentValue(user), user)).toBe("delete-account");
    expect(readReauthIntent(reauthIntentValue(user), other)).toBeNull();
    expect(readReauthIntent("delete-account", user)).toBeNull();
    expect(readReauthIntent(`change-email.${user}`, user)).toBeNull();
    expect(readReauthIntent(undefined, user)).toBeNull();
  });
});

describe("Google sign-in feature flag", () => {
  const original = process.env.WORKPULSE_AUTH_GOOGLE_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.WORKPULSE_AUTH_GOOGLE_ENABLED;
    else process.env.WORKPULSE_AUTH_GOOGLE_ENABLED = original;
  });

  it("is off unless the value is exactly true", () => {
    delete process.env.WORKPULSE_AUTH_GOOGLE_ENABLED;
    expect(isGoogleAuthEnabled()).toBe(false);
    for (const value of ["", "false", "1", "yes", "TRUE", " true "]) {
      process.env.WORKPULSE_AUTH_GOOGLE_ENABLED = value;
      expect(isGoogleAuthEnabled()).toBe(false);
    }
    process.env.WORKPULSE_AUTH_GOOGLE_ENABLED = "true";
    expect(isGoogleAuthEnabled()).toBe(true);
  });
});

describe("OAuth callback classification without a time window", () => {
  it.each([0, -400, 1800000000, Number.MAX_SAFE_INTEGER, undefined])("recognises oauth with any timestamp: %s", (timestamp) => {
    expect(hasOAuthMethod([{ method: "oauth", timestamp }])).toBe(true);
  });
  it.each([null, [], [{ method: "password" }], [{ method: "otp" }], [{ method: "recovery" }], [{}], [{ method: 42 }], [null], ["oauth"]].map((amr) => ({ amr })))("rejects other or malformed methods: $amr", ({ amr }) => {
    expect(hasOAuthMethod(amr)).toBe(false);
  });
});

describe("verified recovery session claims", () => {
  const now = 1_800_000_000;

  it("accepts a recent recovery method from the verified JWT", () => {
    expect(hasRecentRecoveryMethod([{ method: "recovery", timestamp: now - 30 }], now)).toBe(true);
  });

  it("accepts Supabase's recent OTP proof for a type=recovery callback", () => {
    expect(hasRecentRecoveryProof([{ method: "otp", timestamp: now - 30 }], now)).toBe(true);
    expect(hasRecentRecoveryMethod([{ method: "otp", timestamp: now - 30 }], now)).toBe(false);
  });

  it("rejects a normal password sign-in", () => {
    expect(hasRecentRecoveryMethod([{ method: "password", timestamp: now }], now)).toBe(false);
  });

  it("rejects expired, future, and timestamp-free recovery values", () => {
    expect(hasRecentRecoveryMethod([{ method: "recovery", timestamp: now - 901 }], now)).toBe(false);
    expect(hasRecentRecoveryMethod([{ method: "recovery", timestamp: now + 61 }], now)).toBe(false);
    expect(hasRecentRecoveryMethod(["recovery"], now)).toBe(false);
    expect(hasRecentRecoveryProof([{ method: "otp", timestamp: now - 901 }], now)).toBe(false);
    expect(hasRecentRecoveryProof([{ method: "password", timestamp: now }], now)).toBe(false);
  });
});

describe("T32 root destination", () => {
  const USER = { id: "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f" };

  it("shows the landing page to a guest", () => {
    expect(rootDestination({ user: null, profile: null })).toEqual({ kind: "landing" });
  });

  it("sends an onboarded account to the dashboard", () => {
    expect(rootDestination({ user: USER, profile: { onboarding_completed_at: "2026-10-01T00:00:00Z" } })).toEqual({ kind: "redirect", to: "/dashboard" });
  });

  it("sends a provisional account to import onboarding", () => {
    expect(rootDestination({ user: USER, profile: { onboarding_completed_at: null } })).toEqual({ kind: "redirect", to: "/onboarding/import" });
  });

  it("keeps the service notice for a session without a profile", () => {
    expect(rootDestination({ user: USER, profile: null })).toEqual({ kind: "redirect", to: "/sign-in?notice=serviceUnavailable" });
  });
});

describe("T32 sign-in mode from the query", () => {
  it("opens the create-account form only for mode=create-account", () => {
    expect(signInModeFromQuery("create-account")).toBe("create-account");
  });

  it.each([undefined, "", "sign-in", "recovery", "CREATE-ACCOUNT", ["create-account"]])("falls back to sign-in for %j", (value) => {
    expect(signInModeFromQuery(value)).toBe("sign-in");
  });
});

describe("T23 request context for a deleting account", () => {
  beforeEach(() => {
    ctxGetUser.mockReset();
    ctxGetUser.mockResolvedValue({ data: { user: CTX_USER }, error: null });
  });

  it("treats a deleting profile as signed out and says why", async () => {
    ctxProfileRow = { id: CTX_USER.id, deleting_at: "2026-10-09T00:00:00Z", onboarding_completed_at: "2026-09-01T00:00:00Z" };
    const context = await getRequestContext();
    expect(context.user).toBeNull();
    expect(context.profile).toBeNull();
    expect(context.accountDeleting).toBe(true);
    expect(context.profileUnavailable).toBe(false);
  });

  it("keeps an active profile signed in", async () => {
    ctxProfileRow = { id: CTX_USER.id, deleting_at: null, onboarding_completed_at: "2026-09-01T00:00:00Z" };
    const context = await getRequestContext();
    expect(context.user).toEqual(CTX_USER);
    expect(context.profile).toMatchObject({ id: CTX_USER.id });
    expect(context.accountDeleting).toBe(false);
  });

  it("is not deleting when there is no session", async () => {
    ctxGetUser.mockResolvedValue({ data: { user: null }, error: { message: "Auth session missing!" } });
    const context = await getRequestContext();
    expect(context.user).toBeNull();
    expect(context.accountDeleting).toBe(false);
  });
});

describe("Supabase admin configuration", () => {
  const originalUrl = process.env.SUPABASE_URL;
  const originalSecretKey = process.env.SUPABASE_SECRET_KEY;

  afterEach(() => {
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalSecretKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = originalSecretKey;
  });

  it("requires a server URL and a server-only secret key", () => {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    delete process.env.SUPABASE_SECRET_KEY;
    expect(getSupabaseAdminConfig()).toBeNull();

    delete process.env.SUPABASE_URL;
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
    expect(getSupabaseAdminConfig()).toBeNull();
  });

  it("accepts a plain HTTP local Supabase URL without exposing configuration on error", () => {
    process.env.SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";

    expect(getSupabaseAdminConfig()).toEqual({
      url: "http://127.0.0.1:54321",
      secretKey: "sb_secret_test",
    });
  });

  it.each([
    "not-a-url",
    "javascript:alert(1)",
    "https://user:password@example.supabase.co",
    "https://example.supabase.co/path",
    "https://example.supabase.co?token=secret",
    "https://example.supabase.co#token",
  ])("rejects invalid server URL %s", (url) => {
    process.env.SUPABASE_URL = url;
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
    expect(getSupabaseAdminConfig()).toBeNull();
  });
});
