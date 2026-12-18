import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const requestLocale = vi.hoisted(() => ({ locale: "en" as "en" | "id" }));
const pendingState = vi.hoisted(() => ({ pending: false }));

vi.mock("@/server/auth/context", () => ({ getRequestLocale: async () => requestLocale.locale }));
vi.mock("next/link", async (original) => ({
  ...(await original<typeof import("next/link")>()),
  useLinkStatus: () => pendingState,
}));

import Workspace from "@/app/(workspace)/loading";
import Template, { shouldEnterWorkspace } from "@/app/(workspace)/template";
import Activity from "@/app/(workspace)/activity/loading";
import Achievements from "@/app/(workspace)/achievements/loading";
import Dashboard from "@/app/(workspace)/dashboard/loading";
import Projects from "@/app/(workspace)/projects/loading";
import Timeline from "@/app/(workspace)/timeline/loading";
import Cv from "@/app/(workspace)/cv/loading";
import Preview from "@/app/(workspace)/cv/preview/loading";
import ImportReview from "@/app/imports/[id]/review/loading";
import { createNavigationLoadingStore, matchesNavigationDestination } from "@/components/layout/navigation-loading-store";
import { PendingLinkContent } from "@/components/layout/pending-link-content";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { InitialsAvatar, initialsFrom } from "@/components/ui/initials-avatar";
import { matchesJustAdded } from "@/components/ui/just-added-highlight";
import { ProgressStatusContent } from "@/components/ui/progress-status";
import { progressIntervalMs, progressStatusView } from "@/components/ui/progress-status-view";
import { SlowLoadingContent, slowLoadingView } from "@/components/ui/slow-loading-notice";
import { scheduleToastLifecycle } from "@/components/ui/toast";
import { t } from "@/i18n/messages";

afterEach(() => vi.useRealTimers());

describe("T30 pending button", () => {
  it("preserves the original label, adds a delayed spinner, and keeps idle/disabled semantics", () => {
    const html = renderToStaticMarkup(<Button loading loadingLabel="Saving activity">Save activity</Button>);
    expect(html).toContain("Save activity");
    expect(html).toContain('class="ui-button-spinner"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('<span class="sr-only">Saving activity</span>');

    const noLabel = renderToStaticMarkup(<Button loading>Save activity</Button>);
    expect(noLabel).toContain("ui-loading-spinner");
    expect(noLabel).toContain("Save activity");

    const idle = renderToStaticMarkup(<Button>Retry</Button>);
    expect(idle).toMatch(/<button[^>]*>Retry<\/button>/);
    expect(idle).not.toContain("ui-button-spinner");

    const disabled = renderToStaticMarkup(<Button disabled>Retry</Button>);
    expect(disabled).toContain('disabled=""');
    expect(disabled).not.toContain('aria-busy="true"');
  });
});

describe("T30 dialog exit semantics", () => {
  it.each([false, true])("excludes a closing dialog from interaction when open=%s", (open) => {
    const html = renderToStaticMarkup(<Dialog open={open} onOpenChange={vi.fn()} title="Confirm" description="Review the action"><button>Cancel</button></Dialog>);
    if (open) {
      expect(html).not.toContain('aria-hidden="true"');
      expect(html).not.toContain("inert=");
    } else {
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain('inert=""');
    }
  });
});

describe("T27 initials", () => {
  it.each([
    ["Rina Wulandari", "RW"],
    ["rina wulandari putri", "RW"],
    ["  Rina   Wulandari ", "RW"],
    ["Rina", "R"],
    ["élodie durand", "ÉD"],
  ])("takes at most two capital letters from %j", (name, initials) => {
    expect(initialsFrom(name, "someone@example.test")).toBe(initials);
  });

  it("falls back to email initial, returns empty when blank, and hides from screen readers", () => {
    expect(initialsFrom("", "rina@example.test")).toBe("R");
    expect(initialsFrom("   ", "rina@example.test")).toBe("R");
    expect(initialsFrom("", "")).toBe("");
    const html = renderToStaticMarkup(<InitialsAvatar name="Rina Wulandari" fallback="rina@example.test" />);
    expect(html).toBe('<span class="initials-avatar" aria-hidden="true">RW</span>');
  });
});

describe("T30 one-time activity marker", () => {
  const marker = JSON.stringify({ id: "activity-1", at: 1000 });
  it("matches only the saved activity within ten seconds and rejects future timestamps", () => {
    expect(matchesJustAdded(marker, "activity-1", 1000)).toBe(true);
    expect(matchesJustAdded(marker, "activity-1", 10_999)).toBe(true);
    expect(matchesJustAdded(marker, "activity-2", 1000)).toBe(false);
    expect(matchesJustAdded(marker, "activity-1", 11_000)).toBe(false);
    expect(matchesJustAdded(marker, "activity-1", 999)).toBe(false);
  });

  it.each([null, "{", "null", "[]", "42", '{"id":"activity-1","at":"1000"}'])("ignores malformed input %s", (input) => {
    expect(matchesJustAdded(input, "activity-1", 1000)).toBe(false);
  });
});

describe("T30 every route loading fallback", () => {
  for (const locale of ["en", "id"] as const) {
    it.each(Object.entries({ Workspace, Activity, Achievements, Dashboard, Projects, Timeline, Cv, Preview, ImportReview }))(
      `%s has visible loading text in ${locale}`,
      async (_, Page) => {
        requestLocale.locale = locale;
        const html = renderToStaticMarkup(await Page());
        expect(html).toMatch(new RegExp(`<p[^>]*class="field-help"[^>]*>${t(locale, "common.loadingPage")}</p>`));
        expect(html).not.toContain("animate-pulse");
      },
    );
  }
});

describe("T30 fallback navigation lifecycle & pending link", () => {
  it.each([
    ["/activity", "/activity", true],
    ["/activity", "/activity/one", true],
    ["/activity", "/activities", false],
    ["/activity?from=2026-01-01", "/activity/one#note", true],
    ["/projects", "/activity", false],
    ["https://example.com/activity", "/activity", false],
  ])("matches %s against %s", (href, path, expected) => {
    expect(matchesNavigationDestination(href, path)).toBe(expected);
  });

  it("keeps a newer fallback registered and notifies mounted subscribers cleanly", () => {
    const store = createNavigationLoadingStore();
    const old = store.register("/activity");
    const current = store.register("/activity/new");
    old();
    expect(store.isLoading("/activity")).toBe(true);
    old();
    expect(store.isLoading("/activity")).toBe(true);
    current();
    expect(store.isLoading("/activity")).toBe(false);

    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const finish = store.register("/projects");
    expect(store.isLoading("/projects")).toBe(true);
    expect(store.isLoading("/activity")).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    finish();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.isLoading("/projects")).toBe(false);
  });

  it.each([false, true])("reflects useLinkStatus pending=%s", (pending) => {
    pendingState.pending = pending;
    const html = renderToStaticMarkup(<PendingLinkContent><span>Activity</span></PendingLinkContent>);
    expect(html).toContain(`data-pending="${pending}"`);
    expect(html).toContain("Activity");
    if (pending) expect(html).toContain("ui-loading-spinner");
  });
});

describe("T30 workspace page transition boundary", () => {
  it("enters only on client navigation and renders template without page enter by default", () => {
    expect(shouldEnterWorkspace(true)).toBe(false);
    expect(shouldEnterWorkspace(false)).toBe(true);
    const html = renderToStaticMarkup(<Template><h1>Activity</h1></Template>);
    expect(html).toBe('<div class="workspace-page-enter" data-page-enter="false"><h1>Activity</h1></div>');
  });
});

describe("T30 progress status & waiting timers", () => {
  it("keeps elapsed time outside a caller-owned live region", () => {
    const html = renderToStaticMarkup(
      <ProgressStatusContent
        locale="en"
        kind="export"
        stage="queued"
        view={progressStatusView(5000, 0, "export", "queued")}
        renderStatus={(stage) => <div data-testid="cv-export-status" role="status" aria-live="polite">{stage}</div>}
      />,
    );
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toMatch(/<div data-testid="cv-export-status" role="status" aria-live="polite">.*<\/p><\/div><span class="field-help" aria-hidden="true">Waiting 5s<\/span>/);
  });

  it.each(["ai", "import", "export"] as const)("keeps %s elapsed seconds outside the live region", (kind) => {
    const html = renderToStaticMarkup(<ProgressStatusContent locale="en" kind={kind} stage="running" view={progressStatusView(65_000, 0, kind, "running")} />);
    const region = html.match(/<[^>]*role="status"[^>]*>(.*?)<\/p>/)?.[1];
    expect(region).toBeTruthy();
    expect(region!.replaceAll("&#x27;", "'")).toContain(t("en", "progress.slow"));
    expect(region).not.toContain("Waiting 65s");
    expect(html).toContain('aria-hidden="true">Waiting 65s</span>');
    expect(html).toContain("ui-loading-static");
    expect(html).toContain("ui-loading-spinner");
  });

  it.each(["en", "id"] as const)("announces only the stage initially in %s", (locale) => {
    const html = renderToStaticMarkup(<ProgressStatusContent locale={locale} kind="ai" stage="queued" view={progressStatusView(0, 0, "ai", "queued")} />);
    expect(html).toContain(t(locale, "ai.analysis.queued"));
    expect(html).not.toContain(t(locale, "progress.slow"));
    expect(html).not.toContain(t(locale, "progress.elapsed", { seconds: 0 }));
  });

  it("reveals elapsed time at three seconds and warns at each job threshold", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const startedAt = Date.now();
    vi.advanceTimersByTime(2999);
    expect(progressStatusView(Date.now(), startedAt, "ai", "queued").showElapsed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(progressStatusView(Date.now(), startedAt, "ai", "running")).toEqual({ showElapsed: true, elapsedSeconds: 3, slow: false });

    for (const [kind, threshold] of [["ai", 30_000], ["export", 45_000], ["import", 60_000]] as const) {
      expect(progressStatusView(threshold - 1, 0, kind, "running").slow).toBe(false);
      expect(progressStatusView(threshold, 0, kind, "running").slow).toBe(true);
    }

    expect(progressStatusView(1000, 5000, "import", "queued")).toEqual({ showElapsed: false, elapsedSeconds: 0, slow: false });
    expect(progressIntervalMs(true, true)).toBe(1000);
    expect(progressIntervalMs(false, true)).toBeNull();
    expect(progressIntervalMs(true, false)).toBeNull();
    if (false) {
      // @ts-expect-error Unknown kinds must not silently get an arbitrary threshold.
      progressStatusView(0, 0, "unknown", "queued");
    }
    expect(progressStatusView(0, 0, "ai", "queued").elapsedSeconds).toBe(0);
  });
});

describe("T30 slow page recovery & toast lifecycle", () => {
  it("offers reload button only after eight seconds", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const start = Date.now();
    vi.advanceTimersByTime(7999);
    expect(slowLoadingView(Date.now(), start)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(slowLoadingView(Date.now(), start)).toBe(true);
    expect(slowLoadingView(0, 1000)).toBe(false);

    const early = renderToStaticMarkup(<SlowLoadingContent locale="en" slow={false} />);
    expect(early).toContain("Loading this page");
    expect(early).not.toContain("<button");
    const late = renderToStaticMarkup(<SlowLoadingContent locale="en" slow />);
    expect(late).toContain("Still loading.");
    expect(late).toContain("Reload</button>");
  });

  it("starts toast leaving 120 ms before 4500 ms removal and cancels on unmount", () => {
    vi.useFakeTimers();
    const leaving = vi.fn();
    const removed = vi.fn();
    scheduleToastLifecycle(leaving, removed);
    vi.advanceTimersByTime(4379);
    expect(leaving).not.toHaveBeenCalled();
    expect(removed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(leaving).toHaveBeenCalledOnce();
    expect(removed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(119);
    expect(removed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(removed).toHaveBeenCalledOnce();

    const event = vi.fn();
    const cancel = scheduleToastLifecycle(event, event);
    cancel();
    vi.advanceTimersByTime(5000);
    expect(event).not.toHaveBeenCalled();
  });

  it("UI01 D2 keeps DashboardLoading single-column without the stale two-column wrapper", async () => {
    requestLocale.locale = "en";
    const html = renderToStaticMarkup(await Dashboard());
    expect(html).toContain("dashboard-section");
    expect(html).not.toContain("dashboard-loading-columns");
  });
});
