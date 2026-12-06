"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { captureClientError } from "@/lib/analytics";
import { applyReplayPrivacy } from "@/lib/posthog-client";

/**
 * Client analytics glue. PostHog itself (started in `src/instrumentation-client.ts`) records
 * pageviews, page leaves, clicks, web vitals and replays; this component resumes replay after the
 * user leaves a clinical or report screen, and sends unhandled window errors/rejections to Sentry
 * (`captureClientError`). Safely no-ops when `NEXT_PUBLIC_POSTHOG_KEY` / `NEXT_PUBLIC_SENTRY_DSN` are unset.
 */
export function AnalyticsProvider() {
  const pathname = usePathname();
  const currentPathRef = useRef<string>(pathname || "/");

  useEffect(() => {
    const path = pathname || "/";
    currentPathRef.current = path;
    applyReplayPrivacy(path, "settled");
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
