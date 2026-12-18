import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/settings/profile",
}));

import { mergeDraftValues } from "@/components/forms/session-draft";
import { MobileHeader } from "@/components/layout/mobile-header";
import { MobileTabBar } from "@/components/layout/mobile-tab-bar";
import { MoreMenuSheet, QuickLogSheet } from "@/components/layout/mobile-sheets";
import {
  isCurrent,
  mobileTabCurrent,
  mobileTabFor,
  mobileTabs,
  mobileTitleKey,
  navigation,
} from "@/components/layout/navigation-routes";
import {
  CHROME_DELTA,
  CHROME_TOP,
  expandedChrome,
  headerShouldHide,
  nextChrome,
  type ChromeState,
} from "@/components/layout/use-scroll-chrome";
import { ActivityCaptureForm } from "@/features/activity/activity-capture-form";

describe("T27 navigation routes and scroll chrome", () => {
  it("keeps the six sidebar destinations in order and matches routes", () => {
    expect(navigation.map(({ href }) => href)).toEqual([
      "/dashboard", "/activity", "/achievements", "/projects", "/timeline", "/cv",
    ]);
    expect(isCurrent("/dashboard", "/dashboard")).toBe(true);
    expect(isCurrent("/dashboard/x", "/dashboard")).toBe(false);
    expect(isCurrent("/projects/abc", "/projects")).toBe(true);
    expect(isCurrent("/projectsx", "/projects")).toBe(false);
  });

  it("maps routes to the five mobile tabs and resolves current state", () => {
    expect(mobileTabs.map(({ id }) => id)).toEqual(["dashboard", "activity", "quickLog", "projects", "profile"]);

    for (const [pathname, tab] of [
      ["/dashboard", "dashboard"],
      ["/activity", "activity"],
      ["/activity/0b6f3f5e-1b1c-4c55-9f83-1d1b2f1f6a10", "activity"],
      ["/projects", "projects"],
      ["/projects/new", "projects"],
      ["/projects/0b6f3f5e-1b1c-4c55-9f83-1d1b2f1f6a10", "projects"],
      ["/settings/profile", "profile"],
      ["/achievements", "profile"],
      ["/achievements/new", "profile"],
      ["/timeline", "profile"],
      ["/cv", "profile"],
      ["/cv/preview", "profile"],
    ] as const) {
      expect(mobileTabFor(pathname)).toBe(tab);
    }

    for (const pathname of ["/activity/new", "/dashboard/extra", "/imports/x/review", "/"]) {
      expect(mobileTabFor(pathname)).toBeNull();
    }

    expect(mobileTabCurrent("/projects", "projects")).toBe("page");
    expect(mobileTabCurrent("/projects/abc", "projects")).toBe("true");
    expect(mobileTabCurrent("/settings/profile", "profile")).toBe("page");
    expect(mobileTabCurrent("/achievements", "profile")).toBe("true");
    expect(mobileTabCurrent("/dashboard", "projects")).toBeUndefined();
    expect(mobileTabCurrent("/activity/new", "activity")).toBeUndefined();
  });

  it("maps route paths to localized mobile header titles or logo fallback", () => {
    for (const [pathname, key] of [
      ["/dashboard", "workspace.dashboard"],
      ["/activity", "workspace.activity"],
      ["/activity/new", "quickLog.title"],
      ["/activity/abc", "workspace.activity"],
      ["/projects/abc", "workspace.projects"],
      ["/achievements/new", "workspace.achievements"],
      ["/timeline", "workspace.timeline"],
      ["/cv/preview", "workspace.cv"],
      ["/settings/profile", "profile.title"],
    ] as const) {
      expect(mobileTitleKey(pathname)).toBe(key);
    }
    expect(mobileTitleKey("/settings/other")).toBeNull();
    expect(mobileTitleKey("/")).toBeNull();
  });

  it("drives scroll chrome compaction, expansion, reference equality, and header visibility", () => {
    const scrollThrough = (positions: number[], start: ChromeState = expandedChrome(0)): ChromeState =>
      positions.reduce(nextChrome, start);

    expect(CHROME_TOP).toBe(24);
    expect(CHROME_DELTA).toBe(8);
    expect(scrollThrough([10, 20, 24]).compact).toBe(false);
    expect(scrollThrough([40]).compact).toBe(true);
    expect(scrollThrough([30, 40]).compact).toBe(true);

    const start = expandedChrome(100);
    expect(nextChrome(start, 105).compact).toBe(false);
    expect(scrollThrough([103, 106, 109], start).compact).toBe(true);

    const compact = scrollThrough([200]);
    expect(compact.compact).toBe(true);
    expect(nextChrome(compact, 195).compact).toBe(true);
    expect(nextChrome(compact, 192).compact).toBe(false);

    const nearTop = scrollThrough([30]);
    expect(nextChrome(nearTop, 24).compact).toBe(false);

    const same = expandedChrome(100);
    expect(nextChrome(same, 102)).toBe(same);
    expect(expandedChrome(0)).toEqual({ compact: false, lastY: 0 });

    expect(headerShouldHide({ compact: true, focusWithin: false, sheetOpen: false })).toBe(true);
    expect(headerShouldHide({ compact: false, focusWithin: false, sheetOpen: false })).toBe(false);
    expect(headerShouldHide({ compact: true, focusWithin: true, sheetOpen: false })).toBe(false);
    expect(headerShouldHide({ compact: true, focusWithin: false, sheetOpen: true })).toBe(false);
  });
});

describe("T27 mobile tab bar & header", () => {
  type TabBarProps = Parameters<typeof MobileTabBar>[0];
  type HeaderProps = Parameters<typeof MobileHeader>[0];

  const tabBarProps = (extra: Partial<TabBarProps> = {}): TabBarProps => ({
    locale: "en",
    pathname: "/dashboard",
    compact: false,
    displayName: "Rina Wulandari",
    email: "rina@example.test",
    onExpand: vi.fn(),
    onQuickLog: vi.fn(),
    ...extra,
  });
  const tabBar = (extra: Partial<TabBarProps> = {}): string => renderToStaticMarkup(<MobileTabBar {...tabBarProps(extra)} />);
  const controls = (html: string): string[] => [...html.matchAll(/<(a|button)\b[^>]*>/g)].map(([tag]) => tag);
  const labels = (html: string): string[] =>
    [...html.matchAll(/<span class="([^"]*workspace-tab-label[^"]*)">([^<]+)<\/span>/g)].map(([, className, text]) => `${text}|${className}`);
  const header = (extra: Partial<HeaderProps> = {}): string =>
    renderToStaticMarkup(<MobileHeader locale="en" pathname="/dashboard" compact={false} sheetOpen={false} onOpenMore={vi.fn()} {...extra} />);

  it("renders labelled tab navigation in en and id with initials circle", () => {
    const html = tabBar();
    expect(html).toMatch(/^<nav class="workspace-tab-bar" aria-label="Main tabs" data-compact="false">/);
    const tags = controls(html);
    expect(tags).toHaveLength(5);
    expect(tags[0]).toContain('href="/dashboard"');
    expect(tags[1]).toContain('href="/activity"');
    expect(tags[2]).toMatch(/^<button type="button"[^>]*aria-haspopup="dialog"/);
    expect(tags[3]).toContain('href="/projects"');
    expect(tags[4]).toContain('href="/settings/profile"');
    expect(labels(html).map((entry) => entry.split("|")[0])).toEqual(["Dashboard", "Activity", "Quick log", "Projects", "Profile"]);
    expect(labels(tabBar({ locale: "id" })).map((entry) => entry.split("|")[0]))
      .toEqual(["Dashboard", "Aktivitas", "Catatan cepat", "Proyek", "Profil"]);
    expect(html).toContain('<span class="initials-avatar" aria-hidden="true">RW</span>');
    expect(html).not.toMatch(/<img/);
  });

  it("marks current routes, compacts labels visually only, and expands on outside tap", () => {
    const onDashboard = controls(tabBar({ pathname: "/dashboard" }));
    expect(onDashboard[0]).toContain('class="workspace-tab is-current"');
    expect(onDashboard[0]).toContain('aria-current="page"');
    expect(onDashboard[3]).not.toContain("aria-current");
    expect(controls(tabBar({ pathname: "/projects/abc" }))[3]).toContain('aria-current="true"');
    expect(controls(tabBar({ pathname: "/timeline" }))[4]).toContain('aria-current="true"');
    expect(tabBar({ pathname: "/dashboard" })).toMatch(/is-current"[^>]*>[\s\S]*?stroke-width="2.4"/);

    const expanded = labels(tabBar());
    const compact = labels(tabBar({ compact: true }));
    expect(compact).toHaveLength(5);
    for (const entry of compact) expect(entry).toMatch(/\|workspace-tab-label sr-only$/);
    expect(expanded.filter((entry) => entry.endsWith("sr-only"))).toEqual(["Quick log|workspace-tab-label sr-only"]);
    expect(tabBar({ compact: true })).toContain('data-compact="true"');

    const onExpand = vi.fn();
    const nav = MobileTabBar(tabBarProps({ compact: true, onExpand })) as ReactElement<{ onClick: (event: unknown) => void }>;
    nav.props.onClick({ target: { closest: () => null } });
    expect(onExpand).toHaveBeenCalledTimes(1);
    nav.props.onClick({ target: { closest: () => ({}) } });
    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  it("renders mobile header title, More button visibility on Profile, and hide states", () => {
    const proj = header({ pathname: "/projects/abc" });
    expect(proj).toContain('<p class="workspace-mobile-title">Projects</p>');
    expect(proj).not.toMatch(/<h1/);

    const fallback = header({ pathname: "/settings/other" });
    expect(fallback).toContain('class="brand-logo workspace-mobile-brand"');
    expect(fallback).not.toContain("workspace-mobile-title");

    expect(header()).not.toContain("Open more menu");
    const profileHeader = header({ pathname: "/settings/profile" });
    expect(profileHeader).toMatch(/<button type="button"[^>]*aria-label="Open more menu"[^>]*aria-haspopup="dialog"/);
    expect(profileHeader).toContain(">More</span>");
    expect(header({ pathname: "/achievements" })).not.toContain("Open more menu");

    expect(header({ compact: true })).toContain('data-hidden="true"');
    expect(header({ compact: false })).toContain('data-hidden="false"');
    expect(header({ compact: true, sheetOpen: true })).toContain('data-hidden="false"');
  });
});

describe("T27 mobile sheets & quick log composer", () => {
  const OWNER = "d8edc2e3-618e-4f23-a1de-e9ae18cb9740";
  const OPTIONS = {
    experiences: [],
    projects: [{ id: "0b6f3f5e-1b1c-4c55-9f83-1d1b2f1f6a10", title: "Riset Pelanggan", experience_id: null }],
  };
  const form = (variant?: "full" | "sheet", returnTo = "/dashboard"): string =>
    renderToStaticMarkup(
      <ActivityCaptureForm
        locale="en"
        ownerId={OWNER}
        defaultOccurredOn="2026-10-20"
        options={OPTIONS as never}
        returnTo={returnTo}
        variant={variant}
      />,
    );
  const sheetProps = { locale: "en" as const, ownerId: OWNER, timezone: "Asia/Jakarta", returnTo: "/dashboard" };

  it("renders minimal composer in sheet variant sharing form draft ids while keeping full form unchanged", () => {
    const html = form("sheet");
    expect(html).toContain('id="quick-log-note"');
    expect(html).toContain('name="occurred_on"');
    expect(html).toContain('value="2026-10-20"');
    expect(html).toContain('<input type="hidden" name="capture_mode" value="note"/>');
    expect(html).toContain('name="operation_key"');
    expect(html).toContain(">Save activity</button>");
    expect(html).not.toContain("activity-mode-fieldset");
    expect(html).not.toContain('name="project_id"');
    expect(html).not.toContain('name="experience_id"');
    expect(html).not.toContain("activity-details-disclosure");
    expect(html).not.toMatch(/>Cancel</);
    expect(form("sheet", "/projects/abc")).toContain('href="/activity/new?returnTo=%2Fprojects%2Fabc"');
    expect(html).toContain(">Open full form</a>");

    const full = form();
    expect(full).toBe(form("full"));
    expect(full).toContain('id="quick-log-note-form"');
    expect(html).toContain('id="quick-log-note-form"');
    expect(full).toContain("activity-mode-fieldset");
    expect(full).toContain('name="project_id"');
    expect(full).toContain("Riset Pelanggan");
    expect(full).toMatch(/<a class="button-secondary" href="\/dashboard">Cancel<\/a>/);
    expect(full).not.toContain("Open full form");
  });

  it("merges shared draft values preserving full-form fields", () => {
    const existing = { raw_text: "old", occurred_on: "2026-10-01", project_id: "p1", role: "Lead" };
    expect(mergeDraftValues(JSON.stringify(existing), { raw_text: "new", occurred_on: "2026-10-20" }))
      .toEqual({ raw_text: "new", occurred_on: "2026-10-20", project_id: "p1", role: "Lead" });
    expect(mergeDraftValues(null, { raw_text: "a" })).toEqual({ raw_text: "a" });
    expect(mergeDraftValues("not json", { raw_text: "a" })).toEqual({ raw_text: "a" });
    expect(mergeDraftValues("[1]", { raw_text: "a" })).toEqual({ raw_text: "a" });
  });

  it("renders QuickLogSheet and MoreMenuSheet in en and id", () => {
    const closed = renderToStaticMarkup(<QuickLogSheet {...sheetProps} open={false} onOpenChange={vi.fn()} onCreated={vi.fn()} />);
    expect(closed).toContain('class="ui-dialog workspace-sheet-dialog"');
    expect(closed).not.toContain("quick-log-note");

    const open = renderToStaticMarkup(<QuickLogSheet {...sheetProps} open onOpenChange={vi.fn()} onCreated={vi.fn()} />);
    expect(open).toContain(">Quick log</h2>");
    expect(open).toMatch(/<button aria-label="Close quick log" type="button" class="ui-icon-button workspace-sheet-close">/);
    expect(open).toContain('id="quick-log-note"');

    const more = renderToStaticMarkup(
      <MoreMenuSheet locale="en" ownerId={OWNER} initialTheme="light" pathname="/settings/profile" open onOpenChange={vi.fn()} />,
    );
    expect(more).toContain(">More</h2>");
    expect(more).toContain('aria-label="Close more menu"');
    expect([...more.matchAll(/<a [^>]*href="([^"]+)"/g)].map(([, href]) => href)).toEqual(["/achievements", "/timeline", "/cv"]);
    expect(more).toContain("Switch to dark theme");
    expect(more).toContain(">Sign out</button>");
    expect(more).not.toContain("Profile and settings");

    const moreId = renderToStaticMarkup(
      <MoreMenuSheet locale="id" ownerId={OWNER} initialTheme="light" pathname="/settings/profile" open onOpenChange={vi.fn()} />,
    );
    expect(moreId).toContain(">Menu lainnya</h2>");
    expect(moreId).toContain('aria-label="Tutup menu lainnya"');

    const quickId = renderToStaticMarkup(
      <QuickLogSheet {...sheetProps} locale="id" open onOpenChange={vi.fn()} onCreated={vi.fn()} />,
    );
    expect(quickId).toContain(">Catatan cepat</h2>");
    expect(quickId).toContain('aria-label="Tutup catatan cepat"');
    expect(quickId).toContain(">Detail lengkap</a>");
  });
});
