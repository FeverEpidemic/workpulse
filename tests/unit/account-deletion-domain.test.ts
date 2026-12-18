import { describe, expect, it } from "vitest";

import {
  ACCOUNT_DELETION_ERROR_CODES,
  accountDeletionInputSchema,
  accountDeletionPreviewSchema,
  confirmationMatches,
} from "@/domain/account/deletion";
import {
  deletionConfirmEnabled,
  deletionErrorIsFieldBound,
  deletionFocusTarget,
  previewLines,
  visibleDeletionState,
} from "@/features/account/delete-account-state";
import { actionFailure, actionSuccess, IDLE_ACTION_STATE } from "@/server/action-result";

const EMAIL = "ani@example.com";

describe("T23 account deletion domain", () => {
  it("accepts a password and a confirmation, and nothing else", () => {
    expect(accountDeletionInputSchema.safeParse({ password: "secret-pass", confirmation: EMAIL }).success).toBe(true);
    expect(accountDeletionInputSchema.safeParse({ password: "", confirmation: EMAIL }).success).toBe(false);
    expect(accountDeletionInputSchema.safeParse({ password: "x", confirmation: "" }).success).toBe(false);
    expect(accountDeletionInputSchema.safeParse({ password: "x".repeat(201), confirmation: "a@b.co" }).success).toBe(false);
    expect(accountDeletionInputSchema.safeParse({ password: "x", confirmation: "a@b.co", email: "other@example.com" }).success).toBe(false);
  });

  it("matches the session email ignoring case and surrounding spaces", () => {
    expect(confirmationMatches("Ani@Example.com", EMAIL)).toBe(true);
    expect(confirmationMatches(EMAIL, "  ANI@example.COM  ")).toBe(true);
  });

  it("rejects another email, a partial email and an empty confirmation", () => {
    expect(confirmationMatches(EMAIL, "budi@example.com")).toBe(false);
    expect(confirmationMatches(EMAIL, "ani@example")).toBe(false);
    expect(confirmationMatches(EMAIL, "")).toBe(false);
    expect(confirmationMatches(EMAIL, "   ")).toBe(false);
  });

  it("never matches when the session has no email", () => {
    expect(confirmationMatches(null, "")).toBe(false);
    expect(confirmationMatches(undefined, "anything")).toBe(false);
    expect(confirmationMatches("", "")).toBe(false);
  });

  it("parses the preview counts strictly", () => {
    const preview = { activities: 3, achievements: 2, projects: 1, evidence_files: 0, import_batches: 1, has_cv: true, cv_exports: 4 };
    expect(accountDeletionPreviewSchema.parse(preview)).toEqual(preview);
    expect(accountDeletionPreviewSchema.safeParse({ ...preview, activities: -1 }).success).toBe(false);
    expect(accountDeletionPreviewSchema.safeParse({ ...preview, has_cv: "yes" }).success).toBe(false);
    expect(accountDeletionPreviewSchema.safeParse({ ...preview, raw_text: "secret" }).success).toBe(false);
  });

  it("lists the error codes the service and the actions use", () => {
    expect([...ACCOUNT_DELETION_ERROR_CODES]).toEqual([
      "VALIDATION", "CONFIRMATION_MISMATCH", "INVALID_PASSWORD", "RATE_LIMITED", "UNAUTHENTICATED", "UNAVAILABLE", "REAUTH_REQUIRED",
    ]);
  });

  it("accepts the password input as before and a Google input without a password (T29)", () => {
    expect(accountDeletionInputSchema.safeParse({ password: "x", confirmation: "a@b.c" }).success).toBe(true);
    expect(accountDeletionInputSchema.safeParse({ method: "google", confirmation: "a@b.c" }).success).toBe(true);
    expect(accountDeletionInputSchema.safeParse({ method: "google", confirmation: "a@b.c", password: "x" }).success).toBe(false);
    expect(accountDeletionInputSchema.safeParse({ method: "google", confirmation: "" }).success).toBe(false);
    expect(accountDeletionInputSchema.safeParse({ method: "github", confirmation: "a@b.c" }).success).toBe(false);
  });
});

describe("T23 delete account dialog state", () => {
  it("keeps the confirm button disabled until the typed email matches", () => {
    expect(deletionConfirmEnabled(EMAIL, "", false)).toBe(false);
    expect(deletionConfirmEnabled(EMAIL, "ani@example", false)).toBe(false);
    expect(deletionConfirmEnabled(EMAIL, "budi@example.com", false)).toBe(false);
    expect(deletionConfirmEnabled(EMAIL, EMAIL, false)).toBe(true);
    expect(deletionConfirmEnabled(EMAIL, "  ANI@Example.com ", false)).toBe(true);
  });

  it("disables the confirm button while the request runs, even with a matching email", () => {
    expect(deletionConfirmEnabled(EMAIL, EMAIL, true)).toBe(false);
  });

  it("sends focus to the field with the error, or to the message when no field is to blame", () => {
    const password = actionFailure("VALIDATION", "account.delete.error.invalidPassword", { fieldErrors: { password: "account.delete.error.invalidPassword" } });
    const confirmation = actionFailure("VALIDATION", "account.delete.error.confirmationMismatch", { fieldErrors: { confirmation: "account.delete.error.confirmationMismatch" } });
    expect(deletionFocusTarget(password)).toBe("password");
    expect(deletionFocusTarget(confirmation)).toBe("confirmation");
    expect(deletionFocusTarget(actionFailure("RATE_LIMITED", "auth.rateLimited"))).toBe("alert");
    expect(deletionFocusTarget(actionFailure("UNAVAILABLE", "error.unavailable"))).toBe("alert");
    expect(deletionFocusTarget(IDLE_ACTION_STATE)).toBeNull();
    expect(deletionFocusTarget(actionSuccess())).toBeNull();
  });

  it("shows a field error at its field and any other error in the dialog alert", () => {
    expect(deletionErrorIsFieldBound(actionFailure("VALIDATION", "error.validation", { fieldErrors: { password: "account.delete.error.passwordRequired" } }))).toBe(true);
    expect(deletionErrorIsFieldBound(actionFailure("RATE_LIMITED", "auth.rateLimited"))).toBe(false);
    expect(deletionErrorIsFieldBound(actionFailure("UNAUTHENTICATED", "auth.signInRequired"))).toBe(false);
    expect(deletionErrorIsFieldBound(IDLE_ACTION_STATE)).toBe(false);
  });

  it("hides the error of an attempt the user dismissed by closing the dialog, but shows a new attempt's error", () => {
    const first = actionFailure("VALIDATION", "account.delete.error.invalidPassword", { fieldErrors: { password: "account.delete.error.invalidPassword" } });
    if (first.status !== "error") throw new Error("expected an error state");
    expect(visibleDeletionState(first, null)).toBe(first);
    expect(visibleDeletionState(first, first.error.correlationId)).toBe(IDLE_ACTION_STATE);
    const second = actionFailure("RATE_LIMITED", "auth.rateLimited");
    expect(visibleDeletionState(second, first.error.correlationId)).toBe(second);
    expect(visibleDeletionState(IDLE_ACTION_STATE, first.error.correlationId)).toBe(IDLE_ACTION_STATE);
  });

  it("lists each kind of lost data once, with the real counts", () => {
    const lines = previewLines({ activities: 4, achievements: 2, projects: 1, evidence_files: 3, import_batches: 0, has_cv: true, cv_exports: 5 });
    expect(lines).toEqual([
      { key: "account.delete.countActivities", params: { count: 4 } },
      { key: "account.delete.countAchievements", params: { count: 2 } },
      { key: "account.delete.countProjects", params: { count: 1 } },
      { key: "account.delete.countEvidence", params: { count: 3 } },
      { key: "account.delete.countImports", params: { count: 0 } },
      { key: "account.delete.cvPresent" },
      { key: "account.delete.countExports", params: { count: 5 } },
    ]);
    expect(new Set(lines.map((line) => line.key)).size).toBe(lines.length);
  });

  it("says when there is no master CV", () => {
    const lines = previewLines({ activities: 0, achievements: 0, projects: 0, evidence_files: 0, import_batches: 0, has_cv: false, cv_exports: 0 });
    expect(lines.map((line) => line.key)).toContain("account.delete.cvAbsent");
    expect(lines.map((line) => line.key)).not.toContain("account.delete.cvPresent");
  });
});
