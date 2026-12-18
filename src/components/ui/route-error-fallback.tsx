"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { InlineError } from "@/components/ui/inline-error";
import { t, type Locale } from "@/i18n/messages";

const SAFE_DIGEST_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function subscribeLocale(): () => void {
  return () => {};
}

function getClientLocale(): Locale {
  if (typeof document !== "undefined" && document.documentElement.lang === "id") {
    return "id";
  }
  return "en";
}

function getServerLocale(): Locale {
  return "en";
}

/** Pure view for RouteErrorFallback so unit tests and client error boundaries share one layout. */
export function RouteErrorView({
  locale,
  digest,
  reset,
  homeHref,
}: {
  locale: Locale;
  digest?: string;
  reset: () => void;
  homeHref: "/dashboard" | "/";
}) {
  const safeId =
    typeof digest === "string" && SAFE_DIGEST_PATTERN.test(digest)
      ? digest
      : undefined;
  const homeLabel = homeHref === "/dashboard" ? t(locale, "workspace.dashboard") : t(locale, "landing.home");

  return (
    <Card className="mx-auto w-full max-w-2xl space-y-4" aria-labelledby="route-error-title">
      <h1 id="route-error-title" className="text-2xl font-semibold">
        {t(locale, "common.error")}
      </h1>
      <InlineError correlationId={safeId}>
        <p>{t(locale, "error.unavailable")}</p>
      </InlineError>
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="primary" onClick={() => reset()}>
          {t(locale, "common.retry")}
        </Button>
        <Link className="button-secondary" href={homeHref}>
          {homeLabel}
        </Link>
      </div>
    </Card>
  );
}

/** Safe localized boundary fallback that hides raw error details and exposes a single retry action. */
export function RouteErrorFallback({
  error,
  reset,
  homeHref,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  homeHref: "/dashboard" | "/";
}) {
  const locale = useSyncExternalStore(subscribeLocale, getClientLocale, getServerLocale);
  return <RouteErrorView locale={locale} digest={error.digest} reset={reset} homeHref={homeHref} />;
}
