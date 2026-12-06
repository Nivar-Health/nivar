// Privacy rules for product analytics and session replay (PostHog), kept free of the SDK so they
// can be unit-tested. Every event passes through `sanitizePostHogEvent` (the SDK's `before_send`),
// and the replay recorder masks text, attributes, images and URLs with the helpers below.
//
// The policy, in plain words:
// - Clinical and staff screens (doctor, nurse, admin, camp desk) and every report view are never
//   recorded. Their pageviews still count, with IDs and tokens taken out of the URL.
// - On the public site (home, health guide, privacy, terms) replays show the page text.
// - Everywhere else (sign-in, booking, the patient app, camp pages) replays mask all text, every
//   input and every image, so a replay shows layout, taps and scrolling, never what a patient typed
//   or saw.
// - URLs lose their query string and hash; UUIDs become `:id`, share tokens `:token`.
// - Custom event properties go through the PHI scrubber, as before.
import { isClinicalPhiRoute, sanitizeRoutePath, scrubPhiObject, scrubPhiString } from "@/lib/phi-scrubber";

/** Put on a container whose text may appear in replays (the public site layout). */
export const REPLAY_REVEAL_ATTR = "data-ph-reveal";
/** Put on an element whose text stays masked even inside a revealed container. */
export const REPLAY_MASK_ATTR = "data-ph-mask";

/** Images, video and canvas are blocked in replays unless they sit inside the public site. */
export const REPLAY_BLOCK_SELECTOR = [
  `img:not([${REPLAY_REVEAL_ATTR}] img)`,
  `picture:not([${REPLAY_REVEAL_ATTR}] picture)`,
  "video",
  "canvas",
  "iframe",
].join(", ");

const PUBLIC_SITE_ROUTE_RE = /^\/(?:$|health-guide(?:\/|$)|privacy(?:\/|$)|terms(?:\/|$))/i;
const PATIENT_REPORT_ROUTE_RE = /^\/app\/(?:bookings|camp)\/[^/]+\/report(?:\/|$)/i;

function pathOnly(pathname: string | null | undefined): string {
  if (!pathname) return "/";
  const raw = pathname.trim();
  try {
    if (/^https?:\/\//i.test(raw)) return new URL(raw).pathname || "/";
  } catch {
    // fall through to the plain split
  }
  return raw.split(/[?#]/)[0] || "/";
}

/** Routes that must never be recorded: clinical/staff portals and every report view. */
export function isReplayBlockedRoute(pathname: string | null | undefined): boolean {
  const path = pathOnly(pathname);
  return isClinicalPhiRoute(path) || PATIENT_REPORT_ROUTE_RE.test(path);
}

/** Marketing pages whose text may appear in replays and autocaptured clicks. */
export function isPublicSiteRoute(pathname: string | null | undefined): boolean {
  const path = pathOnly(pathname);
  return PUBLIC_SITE_ROUTE_RE.test(path) && !isReplayBlockedRoute(path);
}

export type AnalyticsEnvironment = "production" | "preview" | "development";

/** Production for the live domains, development for local hosts, preview for everything else (e.g. *.vercel.app). */
export function analyticsEnvironment(hostname: string, productionHosts: readonly string[]): AnalyticsEnvironment {
  const host = hostname.trim().toLowerCase();
  if (productionHosts.some((h) => h.toLowerCase() === host)) return "production";
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".test")
  ) {
    return "development";
  }
  return "preview";
}

const STORAGE_OBJECT_RE = /^(\/storage\/v1\/object\/(?:sign|public|authenticated|info)\/[^/]+)\/.+$/i;

/**
 * Keeps only the origin and a sanitized path: no query string, no hash, UUIDs as `:id`, share
 * tokens as `:token`. Storage object paths (which can carry file names) collapse to their bucket.
 */
export function sanitizeAnalyticsUrl(raw: string): string {
  const value = raw.trim();
  if (!value || value.startsWith("$")) return value;
  try {
    if (/^https?:\/\//i.test(value)) {
      const u = new URL(value);
      return `${u.origin}${sanitizeRoutePath(u.pathname).replace(STORAGE_OBJECT_RE, "$1/:file")}`;
    }
  } catch {
    // fall through
  }
  if (value.startsWith("/")) return sanitizeRoutePath(value).replace(STORAGE_OBJECT_RE, "$1/:file");
  return scrubPhiString(value.split(/[?#]/)[0] ?? "");
}

/** A referrer becomes its origin only (`https://www.google.com`); `$direct` and empty stay as they are. */
export function sanitizeAnalyticsReferrer(raw: string): string {
  const value = raw.trim();
  if (!value || value.startsWith("$")) return value;
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

/** Element attributes kept on autocaptured clicks outside the public site. Everything else is dropped. */
const SAFE_ELEMENT_ATTRS = new Set([
  "attr__class",
  "attr__id",
  "attr__type",
  "attr__role",
  "attr__name",
  "attr__target",
  "attr__rel",
  "attr__data-attr",
  "attr__data-slot",
  "attr__aria-pressed",
  "attr__aria-expanded",
  "attr__aria-checked",
  "attr__aria-selected",
  "attr__disabled",
]);

const CHAIN_PAIR_RE = /(attr__[\w:-]+|href|text)="((?:[^"\\]|\\.)*)"/g;

/** Cleans PostHog's `$elements_chain` string: sanitized links, and no text or labels off the public site. */
export function sanitizeElementsChain(chain: string, revealText: boolean): string {
  return chain.replace(CHAIN_PAIR_RE, (match, key: string, value: string) => {
    if (key === "href" || key === "attr__href") return `${key}="${sanitizeAnalyticsUrl(value)}"`;
    if (revealText) return `${key}="${scrubPhiString(value)}"`;
    return SAFE_ELEMENT_ATTRS.has(key) ? match : "";
  });
}

function sanitizeElementList(elements: unknown, revealText: boolean): unknown {
  if (!Array.isArray(elements)) return elements;
  return elements.map((el) => {
    if (!el || typeof el !== "object") return el;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(el as Record<string, unknown>)) {
      if (k === "href" || k === "attr__href") {
        out[k] = typeof v === "string" ? sanitizeAnalyticsUrl(v) : v;
      } else if (k === "$el_text" || k === "text") {
        if (revealText && typeof v === "string") out[k] = scrubPhiString(v);
      } else if (k.startsWith("attr__")) {
        if (revealText) out[k] = typeof v === "string" ? scrubPhiString(v) : v;
        else if (SAFE_ELEMENT_ATTRS.has(k)) out[k] = v;
      } else {
        out[k] = v;
      }
    }
    return out;
  });
}

const URL_KEY_RE = /(url|href)$/i;
const PATH_KEY_RE = /pathname$/i;
const REFERRER_KEY_RE = /referrer$/i;
// Large or separately handled values the URL walk must not descend into.
const SKIP_WALK_KEYS = new Set(["$snapshot_data", "$elements", "$elements_chain", "$exception_list", "$heatmap_data"]);

function sanitizeUrlFields(node: unknown, depth: number): unknown {
  if (!node || typeof node !== "object" || depth > 4) return node;
  if (Array.isArray(node)) return node.map((item) => sanitizeUrlFields(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (SKIP_WALK_KEYS.has(k)) {
      out[k] = v;
    } else if (typeof v === "string") {
      if (REFERRER_KEY_RE.test(k)) out[k] = sanitizeAnalyticsReferrer(v);
      else if (PATH_KEY_RE.test(k)) out[k] = sanitizeRoutePath(v);
      else if (URL_KEY_RE.test(k)) out[k] = sanitizeAnalyticsUrl(v);
      else out[k] = v;
    } else {
      out[k] = sanitizeUrlFields(v, depth + 1);
    }
  }
  return out;
}

function sanitizeHeatmapData(data: unknown): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const out: Record<string, unknown[]> = {};
  for (const [url, points] of Object.entries(data as Record<string, unknown>)) {
    const key = sanitizeAnalyticsUrl(url);
    const list = Array.isArray(points) ? points : [];
    out[key] = [...(out[key] ?? []), ...list];
  }
  return out;
}

function sanitizeExceptionList(list: unknown): unknown {
  if (!Array.isArray(list)) return list;
  return list.map((ex) => {
    if (!ex || typeof ex !== "object") return ex;
    const e = ex as Record<string, unknown>;
    return {
      ...e,
      ...(typeof e.type === "string" ? { type: scrubPhiString(e.type) } : {}),
      ...(typeof e.value === "string" ? { value: scrubPhiString(e.value) } : {}),
    };
  });
}

/** Properties the SDK needs untouched (the project token would otherwise be redacted as a "token"). */
const SDK_RESERVED_PROPS = new Set(["token", "distinct_id"]);

/** The parts of a PostHog `CaptureResult` this module reads and writes. */
export interface AnalyticsEventLike {
  event: string;
  properties?: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}

/**
 * The `before_send` hook: strips IDs, tokens and query strings from every URL, removes element
 * text and labels from clicks outside the public site, drops copied text, scrubs exception
 * messages, and runs custom properties through the PHI scrubber. Replay snapshots pass through
 * untouched; the recorder masks those itself.
 */
export function sanitizePostHogEvent<T extends AnalyticsEventLike>(event: T | null): T | null {
  if (!event) return event;
  if (event.event === "$snapshot" || event.event === "$snapshot_items") return event;

  const props = { ...(event.properties ?? {}) };
  const rawPath =
    typeof props.$pathname === "string"
      ? props.$pathname
      : typeof props.$current_url === "string"
        ? props.$current_url
        : typeof window !== "undefined"
          ? window.location.pathname
          : "/";
  const revealText = isPublicSiteRoute(rawPath);

  let next = sanitizeUrlFields(props, 0) as Record<string, unknown>;

  if (typeof next.$elements_chain === "string") {
    next.$elements_chain = sanitizeElementsChain(next.$elements_chain, revealText);
  }
  if ("$elements" in next) next.$elements = sanitizeElementList(next.$elements, revealText);
  if (typeof next.$el_text === "string") {
    if (revealText) next.$el_text = scrubPhiString(next.$el_text);
    else delete next.$el_text;
  }
  delete next.$selected_content;
  if ("$heatmap_data" in next) next.$heatmap_data = sanitizeHeatmapData(next.$heatmap_data);
  if ("$exception_list" in next) next.$exception_list = sanitizeExceptionList(next.$exception_list);
  for (const key of ["$exception_message", "$exception_type", "title", "$title"]) {
    if (typeof next[key] === "string") next[key] = scrubPhiString(next[key] as string);
  }

  // Custom properties (anything without a `$`) go through the PHI scrubber.
  const custom: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) {
    if (!k.startsWith("$") && !SDK_RESERVED_PROPS.has(k)) custom[k] = v;
  }
  next = { ...next, ...scrubPhiObject(custom) };
  next.clinical_route = isClinicalPhiRoute(pathOnly(rawPath));

  return {
    ...event,
    properties: next,
    ...(event.$set ? { $set: sanitizeUrlFields(event.$set, 0) as Record<string, unknown> } : {}),
    ...(event.$set_once ? { $set_once: sanitizeUrlFields(event.$set_once, 0) as Record<string, unknown> } : {}),
  };
}

/** Replay network entries (and the page URLs the recorder stores) keep only a sanitized URL. */
export function maskReplayNetworkRequest<T extends { name?: string }>(request: T): T {
  if (typeof request.name !== "string" || !request.name) return request;
  return { ...request, name: sanitizeAnalyticsUrl(request.name) };
}

function currentPath(): string {
  return typeof window === "undefined" ? "/" : window.location.pathname;
}

function inRevealedArea(element: Element | null | undefined): boolean {
  if (!element || typeof element.closest !== "function") return false;
  if (!isPublicSiteRoute(currentPath())) return false;
  if (!element.closest(`[${REPLAY_REVEAL_ATTR}]`)) return false;
  return !element.closest(`[${REPLAY_MASK_ATTR}], .ph-mask, input, textarea, select, [contenteditable]`);
}

/** Replay text: shown inside the public site, otherwise every visible character becomes `*`. */
export function maskReplayText(text: string, element?: HTMLElement | null): string {
  return inRevealedArea(element) ? text : text.replace(/\S/g, "*");
}

/** Attributes that can carry a name or a value a patient sees; masked off the public site. */
const TEXT_LIKE_ATTRS = new Set([
  "aria-label",
  "aria-description",
  "aria-valuetext",
  "aria-placeholder",
  "title",
  "alt",
  "placeholder",
  "label",
  "value",
  "data-tooltip",
]);

/** Replay attributes: links lose IDs and query strings; labels and titles are masked off the public site. */
export function maskReplayAttribute(name: string, value: string, element?: Element | null): string {
  const attr = name.toLowerCase();
  const tag = element?.tagName?.toLowerCase();
  if ((attr === "href" && tag === "a") || attr === "action" || attr === "formaction") {
    return sanitizeAnalyticsUrl(value);
  }
  if (TEXT_LIKE_ATTRS.has(attr) && !inRevealedArea(element)) return value.replace(/\S/g, "*");
  return value;
}
