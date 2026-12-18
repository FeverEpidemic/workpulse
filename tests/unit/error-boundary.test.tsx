import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import WorkspaceError from "@/app/(workspace)/error";
import RootError from "@/app/error";
import { Button } from "@/components/ui/button";
import { RouteErrorFallback, RouteErrorView } from "@/components/ui/route-error-fallback";
import { t } from "@/i18n/messages";

function findButton(node: ReactNode): ReactElement<{ onClick?: () => void; children?: ReactNode }> | null {
  if (!isValidElement(node)) return null;
  if (node.type === Button) {
    return node as ReactElement<{ onClick?: () => void; children?: ReactNode }>;
  }
  const children = (node.props as { children?: ReactNode }).children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const match = findButton(child);
      if (match) return match;
    }
    return null;
  }
  return findButton(children);
}

describe("UI01 D5 RouteErrorFallback and route error boundaries", () => {
  const SECRET = "postgres://secret-user:secret-pass@db.internal:5432/workpulse";
  const DOUBLE_HYPHEN = " -" + "- ";

  it("hides error.message and error.stack while showing validated digest as correlationId", () => {
    const err = Object.assign(new Error(SECRET), {
      digest: "req_2026-ok",
      stack: `Error: ${SECRET}\n at secretInternalFrame (/srv/secret.ts:42:9)`,
    });
    const html = renderToStaticMarkup(
      <RouteErrorFallback error={err} reset={() => undefined} homeHref="/dashboard" />,
    );
    expect(html).toContain(t("en", "common.error"));
    expect(html).toContain(t("en", "error.unavailable"));
    expect(html).toContain(t("en", "common.retry"));
    expect(html).toContain('href="/dashboard"');
    expect(html).toContain("req_2026-ok");
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain("secretInternalFrame");
    expect(html).not.toContain("\u2014");
    expect(html).not.toContain(DOUBLE_HYPHEN);
  });

  it.each([
    "bad digest with spaces",
    "bad<script>alert(1)</script>",
    "a".repeat(65),
    "",
  ])("drops malformed digest %j instead of rendering it", (badDigest) => {
    const err = Object.assign(new Error("boom"), { digest: badDigest });
    const html = renderToStaticMarkup(
      <RouteErrorFallback error={err} reset={() => undefined} homeHref="/" />,
    );
    expect(html).not.toContain('class="text-xs"');
  });

  it("invokes reset() when the retry button is clicked and localizes copy in en and id", () => {
    const reset = vi.fn();
    const element = RouteErrorView({ locale: "en", digest: "req-42", reset, homeHref: "/dashboard" });
    const retryButton = findButton(element);
    expect(retryButton).not.toBeNull();
    expect(retryButton?.props.children).toBe(t("en", "common.retry"));
    retryButton?.props.onClick?.();
    expect(reset).toHaveBeenCalledTimes(1);

    const idHtml = renderToStaticMarkup(
      <RouteErrorView locale="id" digest="req-42" reset={reset} homeHref="/" />,
    );
    expect(idHtml).toContain(t("id", "common.error"));
    expect(idHtml).toContain(t("id", "error.unavailable"));
    expect(idHtml).toContain(t("id", "common.retry"));
    expect(idHtml).toContain('href="/"');
    expect(idHtml).not.toContain("\u2014");
    expect(idHtml).not.toContain(DOUBLE_HYPHEN);
  });

  it("renders WorkspaceError inside the shell without a nested main landmark and links to /dashboard", () => {
    const err = Object.assign(new Error(SECRET), { digest: "ws_123" });
    const html = renderToStaticMarkup(<WorkspaceError error={err} reset={() => undefined} />);
    expect(html).not.toContain("<main");
    expect(html).toContain('href="/dashboard"');
    expect(html).toContain("ws_123");
    expect(html).not.toContain(SECRET);
  });

  it("renders RootError with a single main landmark linking to /", () => {
    const err = Object.assign(new Error(SECRET), { digest: "root_456" });
    const html = renderToStaticMarkup(<RootError error={err} reset={() => undefined} />);
    expect(html.match(/<main\b/g)).toHaveLength(1);
    expect(html).toContain('href="/"');
    expect(html).toContain("root_456");
    expect(html).not.toContain(SECRET);
  });
});
