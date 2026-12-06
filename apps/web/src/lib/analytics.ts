// Product analytics (PostHog browser SDK, see `posthog-client.ts`) and PHI-safe error reporting
// (Sentry envelope API). Components call the small helpers here; the SDK adds pageviews, page
// leaves, clicks, heatmaps, web vitals, exceptions and session replay on its own. Every event is
// sanitized by `analytics-privacy.ts` before it leaves the browser.
import { sanitizeRoutePath, scrubPhiObject, scrubPhiString } from "@/lib/phi-scrubber";
import { posthogCapture, posthogIdentify, posthogReset } from "@/lib/posthog-client";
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
  CAMP_PAGE_VIEWED: "camp_page_viewed",
  CAMP_CONSULT_CHOICE_SELECTED: "camp_consult_choice_selected",
  CAMP_ADDON_TOGGLED: "camp_addon_toggled",
  CAMP_SLOT_SELECTED: "camp_slot_selected",
  CAMP_REGISTRATION_CONFIRMED: "camp_registration_confirmed",
  CAMP_PASS_VIEWED: "camp_pass_viewed",
  CAMP_REPORT_VIEWED: "camp_report_viewed",
  HOME_VISIT_WAITLIST_JOINED: "home_visit_waitlist_joined",
} as const;

export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS] | (string & {});

interface AnalyticsIdentity {
  distinctId: string;
  role: Role | "guest";
}

/** The signed-in account, kept for Sentry's user context. */
let currentIdentity: AnalyticsIdentity | null = null;

/** Product analytics event (no-op until PostHog starts, e.g. without `NEXT_PUBLIC_POSTHOG_KEY`). */
export function trackEvent(event: AnalyticsEventName, properties: Record<string, unknown> = {}): void {
  try {
    posthogCapture(event, properties);
  } catch {
    // Analytics must never break a user flow
  }
}

/** Identify the browser strictly by the internal account UUID plus role (no name, phone or email). */
export function identifyAnalyticsUser(userId: string, role: Role): void {
  if (!userId) return;
  currentIdentity = { distinctId: userId, role };
  try {
    posthogIdentify(userId, role);
  } catch {
    // ignore
  }
}

/** Forget the account and start a new anonymous ID and session on sign-out (safe on shared devices). */
export function resetAnalyticsUser(): void {
  currentIdentity = null;
  try {
    posthogReset();
  } catch {
    // ignore
  }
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


// ---------------------------------------------------------------------------
// Society Health Camp PHI-free funnel helpers
// ---------------------------------------------------------------------------

export function trackCampPageViewed(props: {
  campSlug: string;
  source?: string | null;
  freeCbcRemaining?: number | null;
  isAuthenticated?: boolean;
}): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_PAGE_VIEWED, {
    camp_slug: props.campSlug,
    source: props.source || "direct",
    free_cbc_remaining: props.freeCbcRemaining ?? null,
    is_authenticated: Boolean(props.isAuthenticated),
  });
}

export function trackCampConsultChoice(props: { campSlug: string; wantsConsult: boolean }): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_CONSULT_CHOICE_SELECTED, {
    camp_slug: props.campSlug,
    wants_pre_test_consult: props.wantsConsult,
  });
}

export function trackCampAddonToggled(props: {
  campSlug: string;
  itemCode: string;
  itemType: string;
  selected: boolean;
  priceInr: number;
}): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_ADDON_TOGGLED, {
    camp_slug: props.campSlug,
    item_code: props.itemCode,
    item_type: props.itemType,
    selected: props.selected,
    price_inr: props.priceInr,
  });
}

export function trackCampSlotSelected(props: {
  campSlug: string;
  slotLabel: string;
  spotsRemaining: number;
}): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_SLOT_SELECTED, {
    camp_slug: props.campSlug,
    slot_label: props.slotLabel,
    spots_remaining: props.spotsRemaining,
  });
}

export function trackCampRegistrationConfirmed(props: {
  campSlug: string;
  wantsConsult: boolean;
  freeCbcClaimed: boolean;
  addonCount: number;
  totalInr: number;
  source?: string | null;
  waitlistOptIn?: boolean;
}): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_REGISTRATION_CONFIRMED, {
    camp_slug: props.campSlug,
    wants_pre_test_consult: props.wantsConsult,
    free_cbc_claimed: props.freeCbcClaimed,
    addon_count: props.addonCount,
    total_inr: props.totalInr,
    source: props.source || "direct",
    home_visit_waitlist_opt_in: Boolean(props.waitlistOptIn),
  });
}

export function trackCampPassViewed(props: { campSlug: string; status: string }): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_PASS_VIEWED, {
    camp_slug: props.campSlug,
    status: props.status,
  });
}

export function trackCampReportViewed(props: { campSlug: string; action: "view" | "download" }): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_REPORT_VIEWED, {
    camp_slug: props.campSlug,
    action: props.action,
  });
}

export function trackHomeVisitWaitlistJoined(props: {
  surface: string;
  campSlug?: string | null;
  interestCount?: number;
}): void {
  trackEvent(ANALYTICS_EVENTS.HOME_VISIT_WAITLIST_JOINED, {
    surface: props.surface,
    camp_slug: props.campSlug ?? null,
    interest_count: props.interestCount ?? 0,
  });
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
