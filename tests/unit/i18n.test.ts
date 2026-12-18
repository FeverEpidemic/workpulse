import { describe, expect, it } from "vitest";

import { CV_EXPORT_BLOCKER_CODES, CV_EXPORT_STATUSES } from "@/domain/cv/contracts";
import { ACCOUNT_DELETION_MESSAGE_KEYS } from "@/features/account/deletion-service";
import { CV_ERROR_MESSAGE_KEYS } from "@/features/cv/cv-errors";
import { landingSample } from "@/features/marketing/sample-data";
import { t, type MessageKey } from "@/i18n/messages";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

const ACCOUNT_DELETION_KEYS = [
  "auth.accountDeleted", "auth.accountDeleting", "cv.export.error.retryUnavailable", "import.review.autoCancelNotice",
  "account.delete.title", "account.delete.privacy", "account.delete.trigger", "account.delete.dialogTitle",
  "account.delete.dialogDescription", "account.delete.previewHeading", "account.delete.previewLoading",
  "account.delete.previewUnavailable", "account.delete.countActivities", "account.delete.countAchievements",
  "account.delete.countProjects", "account.delete.countEvidence", "account.delete.countImports",
  "account.delete.countExports", "account.delete.cvPresent", "account.delete.cvAbsent", "account.delete.passwordLabel",
  "account.delete.passwordHelp", "account.delete.confirmLabel", "account.delete.confirmHelp", "account.delete.cancel",
  "account.delete.confirm", "account.delete.submitting", "account.delete.error.invalidPassword",
  "account.delete.error.passwordRequired", "account.delete.error.confirmationMismatch",
] as const satisfies readonly MessageKey[];

const EXPORT_ERROR_KEYS = [
  "cv.export.error.blocked", "cv.export.error.inProgress", "cv.export.error.notFound",
  "cv.export.error.notRetryable", "cv.export.error.notReady", "cv.export.error.expired",
] as const satisfies readonly MessageKey[];

const BLOCKER_KEYS = {
  CV_NOT_FOUND: "cv.export.blocker.cvNotFound",
  NAME_REQUIRED: "cv.export.blocker.nameRequired",
  CONTENT_REQUIRED: "cv.export.blocker.contentRequired",
  ITEM_CHANGED: "cv.export.blocker.itemChanged",
  ITEM_DELETED: "cv.export.blocker.itemDeleted",
  ITEM_UNCONFIRMED: "cv.export.blocker.itemUnconfirmed",
  PROFILE_CHANGED: "cv.export.blocker.profileChanged",
} as const satisfies Record<(typeof CV_EXPORT_BLOCKER_CODES)[number], MessageKey>;

const STATUS_KEYS = {
  queued: "cv.export.status.queued",
  running: "cv.export.status.running",
  succeeded: "cv.export.status.succeeded",
  failed: "cv.export.status.failed",
  expired: "cv.export.status.expired",
} as const satisfies Record<(typeof CV_EXPORT_STATUSES)[number] | "expired", MessageKey>;

const EXPORT_PAGE_KEYS = [
  "cv.exportPage.title", "cv.exportPage.intro", "cv.exportPage.back", "cv.exportPage.savedRevision", "cv.exportPage.cvLanguage",
  "cv.exportPage.empty.title", "cv.exportPage.empty.description", "cv.exportPage.empty.action", "cv.exportPage.blockers.heading",
  "cv.exportPage.action.export", "cv.exportPage.action.regenerate", "cv.exportPage.action.retry", "cv.exportPage.action.download",
  "cv.exportPage.action.openBuilder", "cv.exportPage.action.working", "cv.exportPage.status.heading", "cv.exportPage.status.none",
  "cv.exportPage.status.pages", "cv.exportPage.status.availableUntil", "cv.exportPage.status.reused",
  "cv.exportPage.failure.EXPORT_TIMEOUT", "cv.exportPage.failure.RENDERER_UNAVAILABLE", "cv.exportPage.failure.RENDERER_TIMEOUT",
  "cv.exportPage.failure.EXPORT_RENDER_INVALID", "cv.exportPage.failure.EXPORT_TOO_LONG", "cv.exportPage.failure.EXPORT_SNAPSHOT_INVALID",
  "cv.exportPage.failure.STORAGE_UNAVAILABLE", "cv.exportPage.failure.ACCOUNT_DELETING",
  "cv.exportPage.notice.stale", "cv.exportPage.notice.reload", "cv.exportPage.notice.downloadStarted",
  "cv.exportPage.history.heading", "cv.exportPage.history.revision", "cv.exportPage.history.earlier",
  "cv.exportPage.pages.heading", "cv.exportPage.pages.forRevision", "cv.exportPage.pages.earlier", "cv.exportPage.pages.pageOf",
  "cv.exportPage.pages.previous", "cv.exportPage.pages.next", "cv.exportPage.pages.loading", "cv.exportPage.pages.error",
  "cv.exportPage.pages.retry", "cv.exportPage.pages.canvasLabel",
  "cv.builder.previewAndExport", "cv.builder.previewAndExportDisabled",
] as const satisfies readonly MessageKey[];

const LANDING_KEYS = [
  "landing.meta.title", "landing.meta.description", "landing.skip", "landing.nav.label", "landing.locale.label",
  "landing.locale.id", "landing.locale.en", "landing.signIn", "landing.signUp", "landing.home", "landing.example",
  "landing.hero.eyebrow", "landing.hero.title", "landing.hero.body", "landing.hero.cta", "landing.hero.signIn",
  "landing.hero.exampleLabel", "landing.hero.replay", "landing.demo.eyebrow", "landing.demo.title", "landing.demo.tablist",
  "landing.demo.tab.log", "landing.demo.tab.review", "landing.demo.tab.cv",
  "landing.demo.log.title", "landing.demo.log.body", "landing.demo.log.exampleLabel",
  "landing.demo.review.title", "landing.demo.review.body", "landing.demo.review.exampleLabel",
  "landing.demo.cv.title", "landing.demo.cv.body", "landing.demo.cv.exampleLabel",
  "landing.steps.label", "landing.steps.1", "landing.steps.2", "landing.steps.3", "landing.steps.4", "landing.steps.5",
  "landing.steps.status", "landing.steps.statusOne",
  "landing.import.eyebrow", "landing.import.title", "landing.import.body", "landing.import.exampleLabel",
  "landing.data.eyebrow", "landing.data.title", "landing.data.ai.title", "landing.data.ai.body",
  "landing.data.source.title", "landing.data.source.body", "landing.data.delete.title", "landing.data.delete.body",
  "landing.maker.eyebrow", "landing.maker.quote", "landing.maker.name", "landing.maker.email",
  "landing.closing.title", "landing.closing.body", "landing.closing.cta",
  "landing.footer.label", "landing.footer.privacy", "landing.footer.terms",
] as const satisfies readonly MessageKey[];

type MissingLandingKeys = Exclude<Extract<MessageKey, `landing.${string}`>, (typeof LANDING_KEYS)[number]>;
const _exhaustiveLanding: MissingLandingKeys extends never ? true : MissingLandingKeys = true;
void _exhaustiveLanding;

const LEGAL_KEYS = [
  "legal.privacy.title", "legal.terms.title", "legal.privacy.description", "legal.terms.description",
  "legal.draftNotice", "legal.effective", "legal.toc", "legal.signUpNote",
] as const satisfies readonly MessageKey[];

type MissingLegalKeys = Exclude<Extract<MessageKey, `legal.${string}`>, (typeof LEGAL_KEYS)[number]>;
const _exhaustiveLegal: MissingLegalKeys extends never ? true : MissingLegalKeys = true;
void _exhaustiveLegal;

const MOTION_KEYS = [
  "common.loadingPage", "common.stillLoading", "common.reload", "progress.elapsed", "progress.slow",
] as const satisfies readonly MessageKey[];

const UI01_DATE_PLACEHOLDER_KEYS = [
  "profile.selectMonth", "profile.selectDay",
] as const satisfies readonly MessageKey[];

const T27_MOBILE_COPY: [MessageKey, string, string][] = [
  ["workspace.tabBar", "Main tabs", "Tab utama"],
  ["workspace.moreMenu", "More", "Menu lainnya"],
  ["workspace.openMoreMenu", "Open more menu", "Buka menu lainnya"],
  ["workspace.closeMoreMenu", "Close more menu", "Tutup menu lainnya"],
  ["workspace.moreMenuDescription", "Other sections of your workspace, theme and sign out.", "Bagian lain ruang kerja Anda, tema, dan keluar."],
  ["workspace.profileTab", "Profile", "Profil"],
  ["workspace.quickLog", "Quick log", "Catatan cepat"],
  ["quickLog.closeSheet", "Close quick log", "Tutup catatan cepat"],
  ["quickLog.openFullForm", "Open full form", "Detail lengkap"],
  [
    "quickLog.sheetDescription",
    "Write what you worked on. Add a project or more detail in the full form.",
    "Tulis apa yang Anda kerjakan. Tambahkan proyek atau detail lain di form lengkap.",
  ],
];

const ALL_CHECKED_KEYS: readonly MessageKey[] = [
  ...ACCOUNT_DELETION_KEYS,
  ...Object.values(ACCOUNT_DELETION_MESSAGE_KEYS),
  ...EXPORT_ERROR_KEYS,
  ...Object.values(BLOCKER_KEYS),
  ...Object.values(STATUS_KEYS),
  ...EXPORT_PAGE_KEYS,
  ...LANDING_KEYS,
  ...LEGAL_KEYS,
  ...MOTION_KEYS,
  ...UI01_DATE_PLACEHOLDER_KEYS,
  ...T27_MOBILE_COPY.map(([key]) => key),
];

function sampleStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(sampleStrings);
  if (value && typeof value === "object") return Object.values(value).flatMap(sampleStrings);
  return [];
}

const forbiddenLandingClaims: [string, RegExp][] = [
  ["ATS", /\bATS\b/],
  ["testimonial", /testimon/i],
  ["percent", /\d\s*%|persen|percent/i],
  ["times more", /\b\d+\s*x\b|x lebih|times (faster|more|better)/i],
  ["user count", /\d[\d.,]*\+?\s*(pengguna|users|orang|people)/i],
  ["AI provider", /openai|anthropic|claude|\bgpt|gemini|mistral|llama/i],
  ["server region", /singapore|singapura|tokyo|frankfurt|us-east|ap-southeast|\baws\b|\bgcp\b|azure|supabase|vercel/i],
  ["pricing words", /freemium|berbayar|premium|waitlist|kuota|quota/i],
];

describe("i18n dictionary parity and copy contracts", () => {
  it("has non-empty English and Indonesian text with matching placeholders across checked keys", () => {
    for (const key of ALL_CHECKED_KEYS) {
      const en = t("en", key);
      const id = t("id", key);
      expect(en.trim(), `${key} en`).not.toBe("");
      expect(id.trim(), `${key} id`).not.toBe("");
      expect(en, key).not.toBe(key);
      expect(id, key).not.toBe(key);
      expect(placeholders(id), key).toEqual(placeholders(en));
    }
  });
});

describe("T23 account deletion copy", () => {
  it("has English and Indonesian text for every new key", () => {
    for (const key of ACCOUNT_DELETION_KEYS) {
      expect(t("en", key).trim(), `${key} en`).not.toBe("");
      expect(t("id", key).trim(), `${key} id`).not.toBe("");
    }
  });

  it("uses the same placeholders in both languages", () => {
    for (const key of ACCOUNT_DELETION_KEYS) expect(placeholders(t("id", key)), key).toEqual(placeholders(t("en", key)));
  });

  it("covers every deletion error code with a key", () => {
    for (const messageKey of Object.values(ACCOUNT_DELETION_MESSAGE_KEYS)) {
      expect(t("en", messageKey).trim(), messageKey).not.toBe("");
      expect(t("id", messageKey).trim(), messageKey).not.toBe("");
    }
  });

  it("contains no em dash and no emoji", () => {
    for (const key of ACCOUNT_DELETION_KEYS) {
      for (const locale of ["en", "id"] as const) {
        const text = t(locale, key, { count: 1, email: "a@b.co", date: "1 Jan" });
        expect(text, `${key} ${locale}`).not.toMatch(/—/);
        expect(text, `${key} ${locale}`).not.toMatch(/\p{Extended_Pictographic}/u);
      }
    }
  });

  it("tells, in both languages, that actions are recorded without their content (T24 decision, T25)", () => {
    const key = "account.privacy.events" as const satisfies MessageKey;
    const en = t("en", key);
    const id = t("id", key);
    expect(en).toBe(
      "WorkPulse records which actions happen, such as saving an activity or exporting a CV, without their content, to measure how reliably the product works.",
    );
    expect(id).toBe(
      "WorkPulse mencatat jenis aksi yang terjadi, seperti menyimpan aktivitas atau mengekspor CV, tanpa isinya, untuk mengukur keandalan produk.",
    );
    for (const text of [en, id]) {
      expect(text).not.toMatch(/—/);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(placeholders(text)).toEqual([]);
    }
  });

  it("states the 24 hour and 30 day windows in the privacy detail", () => {
    for (const locale of ["en", "id"] as const) {
      const text = t(locale, "account.delete.privacy");
      expect(text).toContain("24");
      expect(text).toContain("30");
    }
  });
});

describe("T21 export copy", () => {
  const keys: MessageKey[] = [...EXPORT_ERROR_KEYS, ...Object.values(BLOCKER_KEYS), ...Object.values(STATUS_KEYS)];

  it("has English and Indonesian text for every export error, blocker and status key", () => {
    for (const key of keys) {
      const en = t("en", key);
      const id = t("id", key);
      expect(en.trim(), key).not.toBe("");
      expect(id.trim(), key).not.toBe("");
      expect(en, key).not.toBe(key);
      expect(id, key).not.toBe(key);
      expect(id, key).not.toBe(en);
      expect(placeholders(id), key).toEqual(placeholders(en));
    }
  });

  it("covers every blocker code and every export status exactly once", () => {
    expect(Object.keys(BLOCKER_KEYS).sort()).toEqual([...CV_EXPORT_BLOCKER_CODES].sort());
    expect(Object.keys(STATUS_KEYS).sort()).toEqual([...CV_EXPORT_STATUSES, "expired"].sort());
  });

  it("points every export service error at an export message key", () => {
    expect(CV_ERROR_MESSAGE_KEYS.EXPORT_BLOCKED).toBe("cv.export.error.blocked");
    expect(CV_ERROR_MESSAGE_KEYS.EXPORT_IN_PROGRESS).toBe("cv.export.error.inProgress");
    expect(CV_ERROR_MESSAGE_KEYS.EXPORT_NOT_FOUND).toBe("cv.export.error.notFound");
    expect(CV_ERROR_MESSAGE_KEYS.EXPORT_NOT_RETRYABLE).toBe("cv.export.error.notRetryable");
    expect(CV_ERROR_MESSAGE_KEYS.EXPORT_NOT_READY).toBe("cv.export.error.notReady");
    expect(CV_ERROR_MESSAGE_KEYS.EXPORT_EXPIRED).toBe("cv.export.error.expired");
  });

  it("keeps the copy free of internal codes and storage words", () => {
    for (const key of keys) {
      for (const locale of ["en", "id"] as const) {
        expect(t(locale, key), key).not.toMatch(/object|bucket|snapshot|token|lease|P0001|CV_EXPORT/i);
      }
    }
  });
});

describe("T22 S14 copy", () => {
  it("has English and Indonesian text with the same placeholders for every S14 key", () => {
    for (const key of EXPORT_PAGE_KEYS) {
      const en = t("en", key);
      const id = t("id", key);
      expect(en.trim(), key).not.toBe("");
      expect(id.trim(), key).not.toBe("");
      expect(en, key).not.toBe(key);
      expect(id, key).not.toBe(key);
      expect(id, key).not.toBe(en);
      expect(placeholders(id), key).toEqual(placeholders(en));
    }
  });

  it("keeps the S14 copy free of internal codes and storage words", () => {
    for (const key of EXPORT_PAGE_KEYS) {
      for (const locale of ["en", "id"] as const) {
        expect(t(locale, key), key).not.toMatch(/bucket|snapshot|token|lease|P0001|CV_EXPORT|EXPORT_|object key/i);
      }
    }
  });

  it("names the one primary action of each state the way the plan does", () => {
    expect(t("en", "cv.exportPage.action.export")).toBe("Export PDF");
    expect(t("en", "cv.exportPage.action.download")).toBe("Download PDF");
    expect(t("en", "cv.exportPage.action.retry")).toBe("Retry export");
    expect(t("en", "cv.exportPage.action.regenerate")).toBe("Regenerate PDF");
    expect(t("en", "cv.exportPage.savedRevision", { revision: 7 })).toBe("Saved revision 7");
    expect(t("en", "cv.exportPage.pages.pageOf", { page: 2, total: 5 })).toBe("Page 2 of 5");
    expect(t("en", "cv.exportPage.history.earlier")).toBe("Earlier revision");
  });
});

describe("T32 landing copy", () => {
  it("has the landing keys in both locales", () => {
    expect(LANDING_KEYS.length).toBeGreaterThan(40);
    for (const key of LANDING_KEYS) {
      expect(t("en", key), key).not.toBe("");
      expect(t("id", key), key).not.toBe("");
    }
  });

  it.each(["en", "id"] as const)("avoids claims the brief rules out in %s", (locale) => {
    const texts = [...LANDING_KEYS.map((key) => t(locale, key)), ...sampleStrings(landingSample(locale))];
    for (const text of texts) {
      for (const [name, pattern] of forbiddenLandingClaims) expect(pattern.test(text), `${name}: ${text}`).toBe(false);
    }
  });

  it("has no video section yet", () => {
    expect(LANDING_KEYS.some((key) => key.startsWith("landing.video"))).toBe(false);
  });

  it("keeps the typed hero note within 90 characters", () => {
    for (const locale of ["en", "id"] as const) expect(Array.from(landingSample(locale).hero.note).length).toBeLessThanOrEqual(90);
  });

  it("uses sample data that is labelled as fictional and has no email", () => {
    for (const locale of ["en", "id"] as const) {
      const text = sampleStrings(landingSample(locale)).join("\n");
      expect(text).not.toMatch(/@/);
      expect(text).toContain("PT Contoh");
    }
  });
});

describe("T30 loading copy", () => {
  it.each(["en", "id"] as const)("has all new loading copy in %s without em dash", (locale) => {
    for (const key of MOTION_KEYS) {
      const text = t(locale, key, { seconds: 5 });
      expect(text).toBeTypeOf("string");
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toContain("\u2014");
    }
  });
});

describe("T27 mobile navigation copy", () => {
  it.each(T27_MOBILE_COPY)("%s has the approved English and Indonesian text without em dash", (key, en, id) => {
    expect(t("en", key)).toBe(en);
    expect(t("id", key)).toBe(id);
    expect(en).not.toContain("\u2014");
    expect(id).not.toContain("\u2014");
  });

  it("keeps the visible More label inside the button's accessible name", () => {
    for (const locale of ["en", "id"] as const) {
      expect(t(locale, "workspace.openMoreMenu").toLowerCase()).toContain(t(locale, "workspace.moreMenu").toLowerCase());
    }
  });
});

describe("UI01 partial-date select placeholders", () => {
  const DOUBLE_HYPHEN = " -" + "- ";
  it.each(["en", "id"] as const)("provides non-empty localized month/day placeholders without em dashes in %s", (locale) => {
    for (const key of UI01_DATE_PLACEHOLDER_KEYS) {
      const text = t(locale, key);
      expect(text.trim().length).toBeGreaterThan(0);
      expect(text).not.toContain("\u2014");
      expect(text).not.toContain(DOUBLE_HYPHEN);
    }
  });
});
