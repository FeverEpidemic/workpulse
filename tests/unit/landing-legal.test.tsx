import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/locale/actions", () => ({ saveLocalePreference: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/" }));

import { privacyEn } from "@/features/legal/content/privacy.en";
import { privacyId } from "@/features/legal/content/privacy.id";
import { termsEn } from "@/features/legal/content/terms.en";
import { termsId } from "@/features/legal/content/terms.id";
import type { LegalBlock, LegalDocument, LegalText } from "@/features/legal/content/types";
import { legalMetadata } from "@/features/legal/documents";
import { LegalPage, legalPageSignedIn } from "@/features/legal/legal-page";
import { LEGAL_DRAFT, canPublishLegal, legalPlaceholders } from "@/features/legal/legal-status";
import { HERO_STORY_MAX_MS, initialStoryState, storyNextStep, storyReducer, type StoryState } from "@/features/marketing/hero-story-state";
import { LandingPage } from "@/features/marketing/landing-page";
import { revealOffscreen } from "@/features/marketing/reveal-state";

describe("T32 hero story state", () => {
  function run(state: StoryState) {
    const phases: string[] = [state.phase];
    let elapsed = 0;
    for (let step = storyNextStep(state); step; step = storyNextStep(state)) {
      elapsed += step.delay;
      state = storyReducer(state, step.event);
      if (phases.at(-1) !== state.phase) phases.push(state.phase);
    }
    return { state, phases, elapsed };
  }

  it("starts in final state, steps through phases once in order, and types single characters", () => {
    expect(initialStoryState(82)).toEqual({ phase: "done", typed: 82, total: 82 });
    expect(storyNextStep(initialStoryState(82))).toBeNull();

    const { phases, state } = run(storyReducer(initialStoryState(82), { type: "replay" }));
    expect(phases).toEqual(["idle", "typing", "saved", "suggested", "approved", "done"]);
    expect(state).toEqual({ phase: "done", typed: 82, total: 82 });

    let typing = storyReducer(storyReducer(initialStoryState(5), { type: "replay" }), { type: "next" });
    expect(typing).toEqual({ phase: "typing", typed: 0, total: 5 });
    typing = storyReducer(typing, { type: "type" });
    expect(typing.typed).toBe(1);
  });

  it.each([74, 82, 90])("finishes a %i-character note within 3.5 seconds", (chars) => {
    const { elapsed } = run(storyReducer(initialStoryState(chars), { type: "replay" }));
    expect(HERO_STORY_MAX_MS).toBe(3500);
    expect(elapsed).toBeLessThanOrEqual(HERO_STORY_MAX_MS);
    expect(elapsed).toBeGreaterThan(2000);
  });

  it("replays, finishes early, and ignores typing outside typing phase", () => {
    expect(storyReducer(initialStoryState(82), { type: "replay" })).toEqual({ phase: "idle", typed: 0, total: 82 });
    expect(storyReducer({ phase: "typing", typed: 12, total: 82 }, { type: "finish" })).toEqual({ phase: "done", typed: 82, total: 82 });
    const saved = { phase: "saved" as const, typed: 82, total: 82 };
    expect(storyReducer(saved, { type: "type" })).toBe(saved);
  });
});

describe("T32 scroll reveal state", () => {
  const VIEWPORT = 800;
  const rect = (top: number, height: number) => ({ top, bottom: top + height });

  it("computes offscreen thresholds while never hiding items that fill the viewport", () => {
    expect(revealOffscreen(rect(100, 200), VIEWPORT)).toBeNull();
    expect(revealOffscreen(rect(-300, 200), VIEWPORT)).toBe("above");
    expect(revealOffscreen(rect(900, 200), VIEWPORT)).toBe("below");
    expect(revealOffscreen(rect(-37, 60), VIEWPORT)).toBe("above");
    expect(revealOffscreen(rect(-36, 60), VIEWPORT)).toBeNull();
    expect(revealOffscreen(rect(777, 60), VIEWPORT)).toBe("below");
    expect(revealOffscreen(rect(776, 60), VIEWPORT)).toBeNull();
    expect(revealOffscreen(rect(-951, 1000), VIEWPORT)).toBe("above");
    expect(revealOffscreen(rect(-950, 1000), VIEWPORT)).toBeNull();
    expect(revealOffscreen(rect(751, 1000), VIEWPORT)).toBe("below");
    expect(revealOffscreen(rect(750, 1000), VIEWPORT)).toBeNull();
    expect(revealOffscreen(rect(-500, 2000), VIEWPORT)).toBeNull();
  });
});

describe("T32 landing markup", () => {
  const SIGN_UP = "/sign-in?mode=create-account";
  const render = (locale: "en" | "id" = "en") => renderToStaticMarkup(<LandingPage locale={locale} />);
  const between = (html: string, start: string, end: string) => {
    const from = html.indexOf(start);
    return html.slice(from, html.indexOf(end, from));
  };

  it("has one h1, landmarks, skip link, section order, and safe CTAs/links", () => {
    const html = render();
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toMatch(/<h1[^>]*>You sit down to update your CV and can(&#x27;|')t remember what you did last year\.<\/h1>/);
    expect(html).toMatch(/<a[^>]*class="skip-link"[^>]*href="#main-content"|<a[^>]*href="#main-content"[^>]*class="skip-link"/);
    expect(html).toContain('<main id="main-content"');
    expect(html).toContain("<header");
    expect(html).toContain("<footer");

    const order = ["landing-hero", "landing-how", "landing-import", "landing-data", "landing-maker", "landing-closing"].map((id) => html.indexOf(`id="${id}"`));
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html.indexOf("<header")).toBeLessThan(order[0]!);
    expect(html.indexOf("<footer")).toBeGreaterThan(order[5]!);

    expect([...html.matchAll(/href="\/sign-in\?mode=create-account"/g)].length).toBeGreaterThanOrEqual(3);
    expect(html).toContain('href="/sign-in"');

    const main = between(html, '<main id="main-content"', "</main>");
    const hrefs = [...main.matchAll(/href="([^"]+)"/g)].map((match) => match[1]!.replaceAll("&amp;", "&"));
    for (const href of hrefs) expect([SIGN_UP, "/sign-in", "mailto:halo@myworkpulse.my.id"], href).toContain(href);
  });

  it("keeps sample UI inert, form-free, labelled as example, and renders app components + tabs + steps", () => {
    const html = render();
    const main = between(html, '<main id="main-content"', "</main>");
    expect(main).not.toContain("<form");
    expect(main).not.toContain('type="submit"');
    for (const [button] of main.matchAll(/<button[^>]*>/g)) expect(button).toContain('role="tab"');

    const frames = [...html.matchAll(/<div[^>]*data-example="true"[^>]*>/g)].map((match) => match[0]);
    expect(frames.length).toBeGreaterThanOrEqual(5);
    for (const frame of frames) {
      expect(frame).toContain('role="group"');
      expect(frame).toMatch(/aria-label="[^"]{20,}"/);
    }
    expect(html.match(/ inert=""/g)?.length).toBe(frames.length);
    expect(html.match(/>Example</g)?.length).toBeGreaterThanOrEqual(frames.length);

    expect(html).toContain('class="activity-list-row"');
    expect(html).toContain('data-testid="cv-preview-paper"');
    expect(html).toContain("Rani Prameswari");
    expect(html).toContain("PT Contoh Logistik");

    expect(html).toMatch(/role="tablist"[^>]*aria-label="WorkPulse steps"|aria-label="WorkPulse steps"[^>]*role="tablist"/);
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    const panels = [...html.matchAll(/<div[^>]*role="tabpanel"[^>]*>/g)].map((match) => match[0]);
    expect(panels).toHaveLength(3);
    for (const panel of panels) expect(panel).not.toMatch(/ hidden/);

    const dots = between(html, 'class="landing-steps"', "</div>");
    expect(dots.match(/class="landing-step-dot"/g)).toHaveLength(5);
    expect(dots).toContain("Step 1 of 5");
    expect(dots).not.toContain("brand-symbol");
  });

  it("renders maker contact, footer links, both locales cleanly, and no forbidden sections", () => {
    const html = render();
    expect(html).toContain("Ilham Aisy Rasyid");
    expect(html).toContain('href="mailto:halo@myworkpulse.my.id"');
    const footer = between(html, "<footer", "</footer>");
    expect(footer).toContain('href="/privacy"');
    expect(footer).toContain('href="/terms"');
    expect(footer).toContain('href="mailto:halo@myworkpulse.my.id"');

    const idHtml = render("id");
    const buttons = [...idHtml.matchAll(/<button[^>]*name="locale"[^>]*>/g)].map((match) => match[0]);
    expect(buttons).toHaveLength(2);
    expect(buttons.find((button) => button.includes('value="id"'))).toContain('aria-pressed="true"');
    expect(buttons.find((button) => button.includes('value="en"'))).toContain('aria-pressed="false"');
    expect(idHtml).toMatch(/lang="en"[^>]*aria-label="English"|aria-label="English"[^>]*lang="en"/);
    expect(idHtml).toMatch(/lang="id"[^>]*aria-label="Bahasa Indonesia"|aria-label="Bahasa Indonesia"[^>]*lang="id"/);
    expect(idHtml).toContain("Mau update CV. Terus lupa setahun kemarin ngerjain apa aja.");
    expect(idHtml).toContain(">Contoh<");
    expect(idHtml).toContain("Daftar pilot gratis");

    const lower = html.toLowerCase();
    expect(lower).not.toContain("<video");
    expect(lower).not.toContain("faq");
    expect(lower).not.toContain("testimon");
  });
});

describe("T32 legal content and pages", () => {
  const DOCS: [string, LegalDocument][] = [
    ["privacy-id", privacyId],
    ["privacy-en", privacyEn],
    ["terms-id", termsId],
    ["terms-en", termsEn],
  ];
  const plain = (text: LegalText): string =>
    text.map((part) => (typeof part === "string" ? part : "strong" in part ? part.strong : "code" in part ? part.code : "placeholder" in part ? part.placeholder : part.link)).join("");
  const blockText = (block: LegalBlock): string =>
    block.type === "p" ? plain(block.text) : block.type === "ul" ? block.items.map(plain).join(" ") : [...block.head, ...block.rows.flat()].map(plain).join(" ");

  it.each(DOCS)("validates structure, operator contact, and placeholders for %s", (_name, doc) => {
    expect(doc.sections).toHaveLength(12);
    expect(doc.sections.map((section) => section.id)).toEqual(Array.from({ length: 12 }, (_, index) => `section-${index + 1}`));
    const first = doc.sections[0]!.blocks.map(blockText).join(" ");
    const last = doc.sections.at(-1)!.blocks.map(blockText).join(" ");
    for (const text of [first, last]) expect(text).toContain("Ilham Aisy Rasyid");
    expect(last).toContain("halo@myworkpulse.my.id");
    const links = JSON.stringify(doc).match(/"href":"mailto:halo@myworkpulse\.my\.id"/g) ?? [];
    expect(links.length).toBeGreaterThan(0);

    const loose = JSON.stringify(doc).replace(/"placeholder":"\[[^\]]+\]"/g, "");
    expect(loose).not.toMatch(/\[[A-Z]/);
    expect(legalPlaceholders(doc).length).toBeGreaterThan(0);
  });

  it("enforces draft publish guard against remaining placeholders", () => {
    const all = DOCS.map(([, doc]) => doc);
    expect(canPublishLegal(false, all)).toBe(false);
    expect(canPublishLegal(true, all)).toBe(true);
    const filled: LegalDocument = { effectiveDate: ["1 January 2027"], intro: [], sections: [{ id: "section-1", heading: "1. Contact", blocks: [{ type: "p", text: ["Done."] }] }] };
    expect(canPublishLegal(false, [filled])).toBe(true);
    expect(canPublishLegal(LEGAL_DRAFT, all)).toBe(true);
  });

  const renderLegal = (kind: "privacy" | "terms", locale: "en" | "id" = "en") => renderToStaticMarkup(<LegalPage kind={kind} locale={locale} />);

  it.each([
    ["privacy", "en", "Privacy Policy"],
    ["terms", "en", "Terms of Service"],
    ["privacy", "id", "Kebijakan Privasi"],
    ["terms", "id", "Syarat Layanan"],
  ] as const)("renders %s in %s with one h1 and twelve numbered h2s", (kind, locale, title) => {
    const html = renderLegal(kind, locale);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain(`>${title}</h1>`);
    const headings = [...html.matchAll(/<h2 id="section-(\d+)"[^>]*>(\d+)\./g)].map((match) => [Number(match[1]), Number(match[2])]);
    expect(headings).toEqual(Array.from({ length: 12 }, (_, index) => [index + 1, index + 1]));
    expect(html).not.toMatch(/<h[3-6][\s>]/);
  });

  it("renders draft notice, TOC, retention table, contact links, and signed-in header", () => {
    const privacy = renderLegal("privacy");
    expect(privacy).toMatch(/<div[^>]*role="note"[^>]*>.*Draft, not yet in effect\./s);
    expect(privacy).toContain("<mark");
    expect(privacy).toMatch(/<mark[^>]*>\[CITY\]<\/mark>/);
    expect(privacy).toMatch(/Effective from <mark[^>]*>\[EFFECTIVE DATE\]<\/mark>/);
    expect(privacy).toContain("<table");
    expect(privacy.match(/<th scope="col"/g)).toHaveLength(2);
    expect(privacy).toContain("<caption");
    expect(privacy).toContain('href="mailto:halo@myworkpulse.my.id"');

    const guestHeader = privacy.slice(0, privacy.indexOf("</header>"));
    expect(guestHeader.match(/name="locale"/g)).toHaveLength(2);
    expect(guestHeader).toContain('href="/sign-in"');
    expect(guestHeader).toContain('href="/sign-in?mode=create-account"');
    expect(guestHeader).not.toContain('href="/dashboard"');

    const termsIdHtml = renderLegal("terms", "id");
    expect(termsIdHtml).toMatch(/<nav[^>]*aria-label="Di halaman ini"/);
    for (let index = 1; index <= 12; index++) expect(termsIdHtml).toContain(`href="#section-${index}"`);

    const terms = renderLegal("terms");
    expect(terms).toMatch(/<a[^>]*href="\/privacy"[^>]*>Privacy Policy<\/a>/);
    const footer = terms.slice(terms.indexOf("<footer"));
    expect(footer).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/terms"|<a[^>]*href="\/terms"[^>]*aria-current="page"/);
    expect(terms).toContain('href="/sign-in?mode=create-account"');
    expect(terms).toContain('href="#main-content"');

    for (const locale of ["en", "id"] as const) {
      const signedHtml = renderToStaticMarkup(<LegalPage kind="privacy" locale={locale} signedIn />);
      const header = signedHtml.slice(signedHtml.indexOf("<header"), signedHtml.indexOf("</header>"));
      expect(header).toMatch(new RegExp(`<a[^>]*href="/dashboard"[^>]*>${locale === "en" ? "Open dashboard" : "Buka dashboard"}</a>`));
      expect(header).not.toContain('name="locale"');
      expect(header).not.toContain('href="/sign-in');
    }

    const user = { id: "3f3c2a4e-1d2b-4c5d-8e6f-7a8b9c0d1e2f" };
    expect(legalPageSignedIn({ user, profile: { onboarding_completed_at: "2026-10-01T00:00:00Z" } })).toBe(true);
    expect(legalPageSignedIn({ user, profile: { onboarding_completed_at: null } })).toBe(false);
    expect(legalPageSignedIn({ user, profile: null })).toBe(false);
    expect(legalPageSignedIn({ user: null, profile: null })).toBe(false);
  });

  it.each(["privacy", "terms"] as const)("keeps %s metadata out of search engines while draft", (kind) => {
    for (const locale of ["en", "id"] as const) {
      const metadata = legalMetadata(kind, locale);
      expect(metadata.robots).toEqual({ index: false, follow: true });
      expect(metadata.title).toBeTruthy();
      expect(metadata.description).toBeTruthy();
    }
  });
});
