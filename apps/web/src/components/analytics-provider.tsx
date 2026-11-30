"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { captureClientError } from "@/lib/analytics";

/** Keeps Sentry's window-level reporting while PostHog handles pageviews and unhandled errors automatically. */
export function AnalyticsProvider() {
  const pathname = usePathname();
  const currentPathRef = useRef<string>(pathname || "/");

  useEffect(() => {
    currentPathRef.current = pathname || "/";
  }, [pathname]);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      const err = event.error instanceof Error ? event.error : new Error(event.message || "Unhandled window error");
      captureClientError(
        err,
        {
          pathname: currentPathRef.current,
          tags: { source: "window_error" },
        },
        false,
      );
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const err =
        reason instanceof Error
          ? reason
          : new Error(typeof reason === "string" ? reason : "Unhandled promise rejection");
      captureClientError(
        err,
        {
          pathname: currentPathRef.current,
          tags: { source: "unhandled_rejection" },
        },
        false,
      );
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
