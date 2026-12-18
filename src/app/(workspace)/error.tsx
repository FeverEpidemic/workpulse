"use client";

import { RouteErrorFallback } from "@/components/ui/route-error-fallback";

/** Catches rendering failures inside authenticated workspace routes without leaking internal details. */
export default function WorkspaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="py-6">
      <RouteErrorFallback error={error} reset={reset} homeHref="/dashboard" />
    </div>
  );
}
