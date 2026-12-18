import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { ProfileRow } from "@/domain/database-types";
import { DeleteAccountCard } from "@/features/account/delete-account-card";
import { deletionReauthView } from "@/features/account/delete-account-state";
import { SignInClient } from "@/features/auth/sign-in-client";
import { OnboardingForm } from "@/features/profile/onboarding-form";
import { actionFailure, IDLE_ACTION_STATE } from "@/server/action-result";
import { t } from "@/i18n/messages";

const redirectMock = vi.hoisted(() => vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); }));
const cookiesMock = vi.hoisted(() => vi.fn(async () => ({ get: () => ({ value: "1" }) })));
const recoveryProofMock = vi.hoisted(() => vi.fn(() => true));
const contextMock = vi.hoisted(() => vi.fn(async () => ({
  user: { id: "u1" },
  profileUnavailable: false,
  client: { auth: { getClaims: async () => ({ data: { claims: { amr: ["recovery"] } }, error: null }) } },
})));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/settings/profile",
  redirect: redirectMock,
}));
vi.mock("next/headers", () => ({ cookies: cookiesMock }));
vi.mock("@/server/auth/context", () => ({ getRequestContext: contextMock, getRequestLocale: async () => "en" as const }));
vi.mock("@/server/auth/recovery-session", () => ({ hasRecentRecoveryProof: recoveryProofMock }));
vi.mock("@/server/auth/actions", () => ({
  signInAction: vi.fn(),
  signUpAction: vi.fn(),
  requestRecoveryAction: vi.fn(),
  signInWithGoogleAction: vi.fn(),
  startGoogleReauthAction: vi.fn(),
  updatePasswordAction: vi.fn(),
}));
vi.mock("@/features/account/actions", () => ({ deleteAccountAction: vi.fn(), getAccountDeletionPreviewAction: vi.fn() }));
vi.mock("@/features/profile/actions", () => ({ completeOnboardingAction: vi.fn() }));

const EMAIL = "rina@example.com";

function renderSignIn(options: { googleEnabled?: boolean; initialMode?: "sign-in" | "create-account"; locale?: "en" | "id" } = {}) {
  return renderToStaticMarkup(
    <SignInClient
      locale={options.locale ?? "en"}
      returnTo={options.googleEnabled === undefined ? "/dashboard" : "/projects"}
      configured
      googleEnabled={options.googleEnabled}
      initialMode={options.initialMode}
    />,
  );
}

describe("T29 S01 Google button", () => {
  it("is absent while the flag is off", () => {
    const html = renderSignIn({ googleEnabled: false });
    expect(html).not.toContain("Continue with Google");
    expect(html).not.toContain('id="google-sign-in-form"');
  });

  it("is a real form with the return path, above the email form, when the flag is on", () => {
    const html = renderSignIn({ googleEnabled: true });
    expect(html).toContain('id="google-sign-in-form"');
    expect(html).toMatch(/<form id="google-sign-in-form"[^>]*>.*name="returnTo" value="\/projects".*Continue with Google.*<\/form>/s);
    expect(html.indexOf("google-sign-in-form")).toBeLessThan(html.indexOf('id="sign-in-form"'));
    expect(html).toContain("or use your email");
  });

  it("uses the secondary button so email sign-in keeps the one primary action", () => {
    const html = renderSignIn({ googleEnabled: true });
    const google = html.slice(html.indexOf('id="google-sign-in-form"'), html.indexOf("</form>", html.indexOf('id="google-sign-in-form"')));
    expect(google).toContain("button-secondary");
    expect(google).not.toContain("button-primary");
  });

  it("has Indonesian copy", () => {
    const html = renderSignIn({ googleEnabled: true, locale: "id" });
    expect(html).toContain("Lanjutkan dengan Google");
    expect(html).toContain("atau pakai email");
  });
});

describe("T32 sign-in initial mode", () => {
  it("opens the create-account form straight away", () => {
    const html = renderSignIn({ initialMode: "create-account" });
    expect(html).toContain('id="sign-up-form"');
    expect(html).toContain('id="sign-up-email"');
    expect(html).not.toContain('id="sign-in-form"');
    expect(html).toMatch(/<h2 id="auth-heading"[^>]*>Create account<\/h2>/);
  });

  it("keeps the sign-in form as the default", () => {
    for (const html of [renderSignIn(), renderSignIn({ initialMode: "sign-in" })]) {
      expect(html).toContain('id="sign-in-form"');
      expect(html).not.toContain('id="sign-up-form"');
    }
  });

  it("links the terms and privacy policy under the create-account form, without a checkbox", () => {
    const html = renderSignIn({ initialMode: "create-account" });
    const form = html.slice(html.indexOf('id="sign-up-form"'), html.indexOf("</form>", html.indexOf('id="sign-up-form"')));
    expect(form).toMatch(/By creating an account, you agree to the <a[^>]*href="\/terms"[^>]*>Terms of Service<\/a> and <a[^>]*href="\/privacy"[^>]*>Privacy Policy<\/a>\./);
    expect(form).not.toContain('type="checkbox"');
  });

  it("has the Indonesian note", () => {
    const html = renderSignIn({ initialMode: "create-account", locale: "id" });
    expect(html).toMatch(/Dengan membuat akun, kamu setuju dengan <a[^>]*href="\/terms"[^>]*>Syarat Layanan<\/a> dan <a[^>]*href="\/privacy"[^>]*>Kebijakan Privasi<\/a>\./);
  });

  it("shows a themed warning notice without hardcoded amber classes when auth is not configured", () => {
    const html = renderToStaticMarkup(<SignInClient locale="en" returnTo="/dashboard" configured={false} />);
    expect(html).toContain("ui-message ui-message--warning");
    expect(html).not.toContain("bg-amber-50");
  });
});

const PROFILE = {
  id: "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f",
  display_name: "Pending onboarding",
  locale: "en",
  timezone: "UTC",
  revision: 1,
} as unknown as ProfileRow;

describe("T29 onboarding name from Google", () => {
  it("prefills the display name and says where it came from", () => {
    const html = renderToStaticMarkup(<OnboardingForm profile={PROFILE} locale="en" initialDisplayName="Rina Hartono" />);
    expect(html).toMatch(/id="onboarding-display-name"[^>]*value="Rina Hartono"/);
    expect(html).toContain("Filled in from your Google account. You can change it.");
    expect(html).toMatch(/aria-describedby="[^"]*onboarding-display-name-source/);
  });

  it("keeps the empty field and no note without a Google name", () => {
    const html = renderToStaticMarkup(<OnboardingForm profile={PROFILE} locale="en" />);
    expect(html).toMatch(/id="onboarding-display-name"[^>]*value=""/);
    expect(html).not.toContain("Google");
  });
});

describe("T29 delete account reauthentication view", () => {
  const reauthRequired = actionFailure("VALIDATION", "account.delete.error.reauthRequired");

  it("keeps the password path for a password account", () => {
    expect(deletionReauthView({ method: "password" }, IDLE_ACTION_STATE)).toEqual({ password: true, googleButton: false, finish: true });
  });

  it("asks a Google-only account to confirm with Google first", () => {
    expect(deletionReauthView({ method: "google", fresh: false }, IDLE_ACTION_STATE)).toEqual({ password: false, googleButton: true, finish: false });
  });

  it("lets a freshly confirmed Google account finish with the email", () => {
    expect(deletionReauthView({ method: "google", fresh: true }, IDLE_ACTION_STATE)).toEqual({ password: false, googleButton: false, finish: true });
  });

  it("goes back to the Google button when the server says the confirmation expired", () => {
    expect(deletionReauthView({ method: "google", fresh: true }, reauthRequired)).toEqual({ password: false, googleButton: true, finish: false });
  });
});

describe("T29 S12 delete dialog for a Google-only account", () => {
  function card(reauth: Parameters<typeof deletionReauthView>[0]) {
    return renderToStaticMarkup(<DeleteAccountCard accountEmail={EMAIL} locale="en" reauth={reauth} />);
  }

  it("shows no password field and offers Confirm with Google before the email step", () => {
    const html = card({ method: "google", fresh: false });
    expect(html).not.toContain('id="delete-account-password"');
    expect(html).toContain("Confirm with Google");
    expect(html).toContain('id="delete-account-google-form"');
    expect(html).not.toContain('id="delete-account-confirmation"');
    expect(html).not.toContain("Delete account permanently");
  });

  it("after a fresh confirmation, asks for the email and submits the Google method", () => {
    const html = card({ method: "google", fresh: true });
    expect(html).not.toContain('id="delete-account-password"');
    expect(html).toContain('id="delete-account-confirmation"');
    expect(html).toMatch(/<input type="hidden" name="method" value="google"\/>/);
    expect(html).toContain("Google confirmed it is you.");
    expect(html).toContain("Delete account permanently");
    expect(html).not.toContain('id="delete-account-google-form"');
  });

  it("keeps the password dialog unchanged for a password account", () => {
    const html = card({ method: "password" });
    expect(html).toContain('id="delete-account-password"');
    expect(html).not.toContain("Google");
  });
});

describe("RV2 switched-account notice", () => {
  it.each(["en", "id"] as const)("announces the current session email in %s without opening the dialog", (locale) => {
    const html = renderToStaticMarkup(<DeleteAccountCard accountEmail={EMAIL} locale={locale} reauthNotice="switched" />);
    expect(html).toMatch(/<p role="status"[^>]*>[^<]*rina@example\.com[^<]*<[/]p>/);
    expect(html).toContain(locale === "en" ? "Nothing was deleted." : "Tidak ada yang dihapus.");
    expect(html).not.toMatch(/<dialog[^>]* open/);
  });

  it("does not render the notice without the switched prop", () => {
    const html = renderToStaticMarkup(<DeleteAccountCard accountEmail={EMAIL} locale="en" />);
    expect(html.split("<dialog")[0]).not.toContain('role="status"');
    expect(html).not.toContain("Nothing was deleted.");
  });
});

describe("UI01 C1 update-password page", () => {
  it("renders the reset password form without false invalidRecovery text on a valid recovery session", async () => {
    const { default: UpdatePasswordPage } = await import("@/app/update-password/page");
    const element = await UpdatePasswordPage();
    const html = renderToStaticMarkup(element);
    expect(html).toContain(t("en", "auth.passwordResetTitle"));
    expect(html).toContain('id="update-password-form"');
    expect(html).not.toContain(t("en", "auth.invalidRecovery"));
  });

  it("still redirects invalid recovery sessions to /sign-in?notice=invalidRecovery", async () => {
    recoveryProofMock.mockReturnValueOnce(false);
    const { default: UpdatePasswordPage } = await import("@/app/update-password/page");
    await expect(UpdatePasswordPage()).rejects.toThrow("NEXT_REDIRECT:/sign-in?notice=invalidRecovery");
  });

  it("UI01 D3 gives /sign-in inline mode switch buttons the 44px touch target class", () => {
    const html = renderSignIn();
    expect(html).toContain(`class="auth-inline-button text-sm font-semibold underline underline-offset-4"`);
    expect(html).toContain(`class="auth-inline-button font-semibold text-[var(--wp-primary)] underline underline-offset-4"`);
  });
});
