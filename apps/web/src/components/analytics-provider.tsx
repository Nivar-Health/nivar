"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { captureClientError, trackPageView } from "@/lib/analytics";

/**
 * Lightweight, DPDP PHI-safe client analytics & error instrumentation provider.
 * Tracks sanitized route pageviews via PostHog (`trackPageView`) and captures
 * unhandled window errors/rejections via Sentry (`captureClientError`).
 * Safely no-ops when `NEXT_PUBLIC_POSTHOG_KEY` / `NEXT_PUBLIC_SENTRY_DSN` are unset.
 */
export function AnalyticsProvider() {
  const pathname = usePathname();
  const lastTrackedPathRef = useRef<string | null>(null);
  const currentPathRef = useRef<string>(pathname || "/");

  useEffect(() => {
    const path = pathname || "/";
    currentPathRef.current = path;
    if (lastTrackedPathRef.current === path) return;
    lastTrackedPathRef.current = path;
    trackPageView(path);
  }, [pathname]);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      const err = event.error instanceof Error ? event.error : new Error(event.message || "Unhandled window error");
      captureClientError(err, {
        pathname: currentPathRef.current,
        tags: { source: "window_error" },
      });
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const err =
        reason instanceof Error
          ? reason
          : new Error(typeof reason === "string" ? reason : "Unhandled promise rejection");
      captureClientError(err, {
        pathname: currentPathRef.current,
        tags: { source: "unhandled_rejection" },
      });
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, []);

  return null;
}
