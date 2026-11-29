// Lightweight, zero-dependency, DPDP PHI-safe Product Analytics (PostHog) & Error Reporting (Sentry).
// Uses native PostHog Capture HTTP API and Sentry Envelope HTTP API so Turbopack builds stay fast,
// bundle size stays tiny, and everything safely no-ops when env keys are unset.
import { isClinicalPhiRoute, sanitizeRoutePath, scrubPhiObject, scrubPhiString } from "@/lib/phi-scrubber";
import type { Role } from "@/lib/types";

export const ANALYTICS_EVENTS = {
  LANDING_CTA_CLICKED: "landing_cta_clicked",
  BOOK_STEP_VIEWED: "book_step_viewed",
  ZONE_CHECKED: "zone_checked",
  RX_UPLOADED: "rx_uploaded",
  BOOKING_CONFIRMED: "booking_confirmed",
  VIDEO_JOINED: "video_joined",
  REPORT_PUBLISHED: "report_published",
  FEEDBACK_SUBMITTED: "feedback_submitted",
  AUTH_METHOD_SELECTED: "auth_method_selected",
} as const;

export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS] | (string & {});

interface AnalyticsIdentity {
  distinctId: string;
  role: Role | "guest";
}

let currentIdentity: AnalyticsIdentity | null = null;
let cachedAnonId: string | null = null;

function getPostHogConfig(): { key: string; host: string } | null {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  if (!key) return null;
  const host = (process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "https://eu.i.posthog.com").replace(/\/+$/, "");
  return { key, host };
}

export interface ParsedSentryDsn {
  endpoint: string;
  publicKey: string;
  projectId: string;
  host: string;
}

/** Parse a Sentry DSN into its Envelope ingest endpoint URL, or null if unset/malformed. */
export function parseSentryDsn(dsn: string | null | undefined): ParsedSentryDsn | null {
  if (!dsn?.trim()) return null;
  try {
    const u = new URL(dsn.trim());
    const publicKey = u.username;
    const segments = u.pathname.split("/").filter(Boolean);
    const projectId = segments.pop();
    if (!publicKey || !projectId || !u.host) return null;
    const prefix = segments.length ? `/${segments.join("/")}` : "";
    return {
      endpoint: `${u.protocol}//${u.host}${prefix}/api/${projectId}/envelope/`,
      publicKey,
      projectId,
      host: u.host,
    };
  } catch {
    return null;
  }
}

function getOrCreateAnonId(): string {
  if (cachedAnonId) return cachedAnonId;
  if (typeof window !== "undefined") {
    try {
      const stored = window.sessionStorage.getItem("nivar:anon-id");
      if (stored) {
        cachedAnonId = stored;
        return stored;
      }
      const next = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `anon-${Date.now()}`;
      window.sessionStorage.setItem("nivar:anon-id", next);
      cachedAnonId = next;
      return next;
    } catch {
      // ignore storage errors
    }
  }
  cachedAnonId = `anon-${Date.now()}`;
  return cachedAnonId;
}

/** Identify the current session strictly by pseudonymous internal UUID + role (zero PII). */
export function identifyAnalyticsUser(userId: string, role: Role): void {
  if (!userId) return;
  currentIdentity = { distinctId: userId, role };
}

/** Clear analytics identity on sign-out. */
export function resetAnalyticsUser(): void {
  currentIdentity = null;
}

/** Build a PHI-scrubbed PostHog capture payload (pure helper, unit-testable). */
export function buildPostHogPayload(
  event: string,
  properties: Record<string, unknown> = {},
  opts: { distinctId?: string; role?: Role | "guest"; pathname?: string; apiKey?: string } = {},
): Record<string, unknown> {
  const safeProps = scrubPhiObject(properties);
  const path = sanitizeRoutePath(opts.pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/"));
  return {
    api_key: opts.apiKey ?? "",
    event: scrubPhiString(event),
    distinct_id: opts.distinctId ?? currentIdentity?.distinctId ?? getOrCreateAnonId(),
    properties: {
      ...safeProps,
      $current_url: path,
      $pathname: path,
      role: opts.role ?? currentIdentity?.role ?? "guest",
      clinical_route: isClinicalPhiRoute(path),
      app: "nivar-web",
    },
    timestamp: new Date().toISOString(),
  };
}

/** Fire-and-forget DPDP-safe product analytics event (no-op when NEXT_PUBLIC_POSTHOG_KEY unset). */
export function trackEvent(
  event: AnalyticsEventName,
  properties: Record<string, unknown> = {},
  opts: { distinctId?: string; role?: Role | "guest"; pathname?: string } = {},
): void {
  const cfg = getPostHogConfig();
  if (!cfg) return;
  const payload = buildPostHogPayload(event, properties, { ...opts, apiKey: cfg.key });
  const body = JSON.stringify(payload);

  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon(`${cfg.host}/capture/`, new Blob([body], { type: "application/json" }));
      return;
    }
    void fetch(`${cfg.host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Analytics must never crash user flows
  }
}

/** Manual sanitized pageview tracker (strips UUIDs and report share tokens). */
export function trackPageView(pathname: string): void {
  trackEvent("$pageview", { pathname: sanitizeRoutePath(pathname) }, { pathname });
}

/** Build a PHI-scrubbed Sentry envelope string (pure helper, unit-testable). */
export function buildSentryEnvelope(
  error: unknown,
  dsn: ParsedSentryDsn,
  context: { pathname?: string; role?: Role | "guest"; userId?: string; tags?: Record<string, string>; extra?: Record<string, unknown> } = {},
): string {
  const errObj = error instanceof Error ? error : new Error(typeof error === "string" ? error : "Unknown error");
  const eventId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now().toString(16)}${"0".repeat(20)}`.slice(0, 32);

  const safePath = sanitizeRoutePath(context.pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/"));
  const header = JSON.stringify({
    event_id: eventId,
    sent_at: new Date().toISOString(),
    dsn: `https://${dsn.publicKey}@${dsn.host}/${dsn.projectId}`,
  });
  const itemHeader = JSON.stringify({ type: "event" });
  const eventBody = JSON.stringify({
    event_id: eventId,
    timestamp: Date.now() / 1000,
    level: "error",
    platform: "javascript",
    environment: process.env.NODE_ENV || "development",
    user: context.userId || currentIdentity?.distinctId
      ? { id: context.userId ?? currentIdentity?.distinctId, segment: context.role ?? currentIdentity?.role ?? "guest" }
      : undefined,
    tags: scrubPhiObject({
      route: safePath,
      role: context.role ?? currentIdentity?.role ?? "guest",
      ...(context.tags ?? {}),
    }),
    extra: context.extra ? scrubPhiObject(context.extra) : undefined,
    exception: {
      values: [
        {
          type: scrubPhiString(errObj.name || "Error"),
          value: scrubPhiString(errObj.message || "Unexpected error"),
          stacktrace: errObj.stack
            ? {
                frames: errObj.stack
                  .split("\n")
                  .slice(1, 12)
                  .map((line) => ({ filename: scrubPhiString(line.trim()).slice(0, 200) })),
              }
            : undefined,
        },
      ],
    },
  });

  return `${header}\n${itemHeader}\n${eventBody}`;
}

/** Fire-and-forget DPDP-safe Sentry error reporter (no-op when NEXT_PUBLIC_SENTRY_DSN unset). */
export function captureClientError(
  error: unknown,
  context: { pathname?: string; role?: Role | "guest"; userId?: string; tags?: Record<string, string>; extra?: Record<string, unknown> } = {},
): void {
  const parsed = parseSentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
  if (!parsed) return;
  try {
    const envelope = buildSentryEnvelope(error, parsed, context);
    void fetch(parsed.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=nivar-web/2.0`,
      },
      body: envelope,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Error reporting must never crash user flows
  }
}
