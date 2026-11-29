"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, Home, RotateCcw } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { captureClientError } from "@/lib/analytics";
import { SITE } from "@/lib/site-facts";

export default function AppErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureClientError(error, {
      tags: { boundary: "app_error" },
      extra: error.digest ? { digest: error.digest } : undefined,
    });
  }, [error]);

  return (
    <div className="flex min-h-dvh flex-1 flex-col items-center justify-center bg-background px-5 py-12">
      <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 text-center shadow-soft sm:p-8">
        <div className="flex justify-center">
          <Logo size="md" />
        </div>

        <span className="mx-auto mt-6 grid size-12 place-items-center rounded-2xl border border-warning/40 bg-warning-bg text-warning">
          <AlertTriangle className="size-6" aria-hidden />
        </span>

        <h1 className="mt-4 font-display text-2xl font-semibold text-foreground">Something went wrong</h1>
        <p className="mt-2 text-small leading-relaxed text-muted-foreground">
          We hit an unexpected snag loading this screen. Your medical records and bookings are safe — try refreshing or
          head back home.
        </p>

        {error.digest && (
          <p className="mt-3 font-mono text-xs text-muted-foreground">Reference: {error.digest}</p>
        )}

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          <Button type="button" onClick={reset} className="h-11 flex-1 rounded-full text-small font-semibold">
            <RotateCcw className="size-4" aria-hidden />
            Try again
          </Button>
          <Link
            href="/"
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full border border-border bg-card px-4 text-small font-semibold text-foreground transition-colors hover:bg-muted focus-ring"
          >
            <Home className="size-4" aria-hidden />
            Go to home
          </Link>
        </div>

        <p className="mt-6 border-t border-border pt-4 text-xs text-muted-foreground">{SITE.emergency.full}</p>
      </div>
    </div>
  );
}
