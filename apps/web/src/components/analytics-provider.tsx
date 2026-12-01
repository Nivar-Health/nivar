"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { captureClientError, trackPageLeave, trackPageView } from "@/lib/analytics";

/**
 * Lightweight, DPDP PHI-safe client analytics & error instrumentation provider.
 * Tracks sanitized route pageviews & pageleaves via PostHog (`trackPageView` / `trackPageLeave`)
 * so Sessions, Bounce Rate, and Time-on-Page populate accurately, and captures unhandled
 * window errors/rejections via Sentry (`captureClientError`).
 * Safely no-ops when `NEXT_PUBLIC_POSTHOG_KEY` / `NEXT_PUBLIC_SENTRY_DSN` are unset.
 */
export function AnalyticsProvider() {
  const pathname = usePathname();
  const lastTrackedPathRef = useRef<string | null>(null);
  const currentPathRef = useRef<string>(pathname || "/");
  const enteredAtRef = useRef<number>(0);
  const leftCurrentPageRef = useRef<boolean>(false);

  useEffect(() => {
    const path = pathname || "/";
    const now = Date.now();
    const prevPath = lastTrackedPathRef.current;

    if (prevPath === path) {
      currentPathRef.current = path;
      return;
    }

    if (prevPath !== null && !leftCurrentPageRef.current) {
      const durationMs = enteredAtRef.current > 0 ? Math.max(0, now - enteredAtRef.current) : undefined;
      trackPageLeave(prevPath, durationMs);
    }

    lastTrackedPathRef.current = path;
    currentPathRef.current = path;
    enteredAtRef.current = now;
    leftCurrentPageRef.current = false;
    trackPageView(path);
  }, [pathname]);

  useEffect(() => {
    const emitPageLeave = () => {
      if (leftCurrentPageRef.current || !lastTrackedPathRef.current) return;
      leftCurrentPageRef.current = true;
      const durationMs = enteredAtRef.current > 0 ? Math.max(0, Date.now() - enteredAtRef.current) : undefined;
      trackPageLeave(currentPathRef.current, durationMs);
    };

    const onPageHide = () => {
      emitPageLeave();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        emitPageLeave();
      } else if (document.visibilityState === "visible") {
        enteredAtRef.current = Date.now();
        leftCurrentPageRef.current = false;
      }
    };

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

    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, []);

  return null;
}
