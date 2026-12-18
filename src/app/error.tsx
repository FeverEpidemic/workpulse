"use client";

import { RouteErrorFallback } from "@/components/ui/route-error-fallback";

/** Catches public and root route rendering failures with a safe localized recovery action. */
export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-12">
      <RouteErrorFallback error={error} reset={reset} homeHref="/" />
    </main>
  );
}
