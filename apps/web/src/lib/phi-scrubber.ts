// Deterministic DPDP Act 2023 PHI & PII Scrubber.
// Every outbound PostHog analytics payload and Sentry error envelope MUST pass through this module
// so zero patient names, phones, Aadhaar/ABHA IDs, vitals, SOAP notes, or auth tokens ever leave Nivar.

const REDACTED = "[REDACTED]";

const PHI_KEYS = new Set([
  "patient",
  "patientname",
  "patient_name",
  "fullname",
  "full_name",
  "name",
  "contactname",
  "contact_name",
  "phone",
  "contactphone",
  "contact_phone",
  "mobile",
  "email",
  "address",
  "addresssummary",
  "line1",
  "landmark",
  "flat",
  "flatnumber",
  "flat_number",
  "tower",
  "tower_block",
  "towerblock",
  "dob",
  "birthyear",
  "patientbirthyear",
  "abha",
  "abhanumber",
  "abha_number",
  "abhaaddress",
  "abha_address",
  "aadhaar",
  "aadhar",
  "vitals",
  "bpsystolic",
  "bp_systolic",
  "bpdiastolic",
  "bp_diastolic",
  "spo2",
  "sugar",
  "heartrate",
  "heart_rate",
  "temperaturef",
  "respiratoryrate",
  "readings",
  "ecg",
  "stethoscope",
  "samples",
  "soap",
  "chiefcomplaint",
  "chief_complaint",
  "hpi",
  "examfindings",
  "exam_findings",
  "assessment",
  "plan",
  "diagnosis",
  "diagnosistext",
  "diagnosis_text",
  "icd10codes",
  "prescription",
  "medications",
  "allergies",
  "chronicconditions",
  "currentmedications",
  "notes",
  "comment",
  "resolutionnote",
  "internalnotes",
  "adminnotes",
  "message",
  "contentbase64",
  "content_base64",
  "authorization",
  "cookie",
  "set-cookie",
  "token",
  "accesstoken",
  "refreshtoken",
  "unlocktoken",
  "breakglasstoken",
  "x-break-glass-token",
  "password",
  "otp",
  "secret",
  "apikey",
]);

const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
// ABHA 14-digit (XX-XXXX-XXXX-XXXX or 14 contiguous digits)
const ABHA_RE = /\b\d{2}-\d{4}-\d{4}-\d{4}\b|\b\d{14}\b/g;
// Aadhaar 12-digit (XXXX XXXX XXXX or XXXX-XXXX-XXXX or 12 digits starting 2-9)
const AADHAAR_RE = /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g;
// Indian mobile numbers (+91 / 91 / bare 10-digit starting 6-9)
const INDIAN_PHONE_RE = /(?:\+91[\s-]?|\b91[\s-])?[6-9]\d{4}[\s-]?\d{5}\b/g;
const SHARE_TOKEN_URL_RE = /(\/reports\/shared\/)[^/?#\s]+/gi;
const CAMP_REPORT_TOKEN_URL_RE = /(\/camp\/report\/)[^/?#\s]+/gi;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const BOOKING_CODE_RE = /\bNV-(?:[A-Z]{1,4}-)?\d{3,8}\b/gi;

/** Scrub sensitive tokens, UUIDs, booking codes, phones, emails, ABHA, and Aadhaar numbers from free text. */
export function scrubPhiString(input: string): string {
  if (!input) return "";
  return input
    .replace(JWT_RE, "[REDACTED_JWT]")
    .replace(BEARER_RE, "Bearer [REDACTED_TOKEN]")
    .replace(SHARE_TOKEN_URL_RE, "$1:token")
    .replace(CAMP_REPORT_TOKEN_URL_RE, "$1:token")
    .replace(UUID_RE, "[REDACTED_UUID]")
    .replace(BOOKING_CODE_RE, "[REDACTED_CODE]")
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(ABHA_RE, "[REDACTED_ABHA]")
    .replace(AADHAAR_RE, "[REDACTED_AADHAAR]")
    .replace(INDIAN_PHONE_RE, "[REDACTED_PHONE]");
}

/**
 * Normalize a route path for analytics/feedback/errors:
 * strips query strings & hashes, replaces UUID segments with `:id`, and masks report share tokens.
 */
export function sanitizeRoutePath(rawPath: string | null | undefined): string {
  if (!rawPath) return "/";
  const trimmed = rawPath.trim();
  if (!trimmed) return "/";
  let path = trimmed;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      path = new URL(trimmed).pathname;
    } else {
      path = trimmed.split(/[?#]/)[0] || "/";
    }
  } catch {
    path = trimmed.split(/[?#]/)[0] || "/";
  }
  return path
    .replace(SHARE_TOKEN_URL_RE, "$1:token")
    .replace(CAMP_REPORT_TOKEN_URL_RE, "$1:token")
    .replace(UUID_RE, ":id")
    .slice(0, 160);
}

/** Clinical & admin portal routes where session replay and DOM text capture must stay strictly disabled. */
export function isClinicalPhiRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return /^\/(doctor|nurse|admin|camp-desk|reports\/shared|camp\/report)(\/|$)|^\/app\/camp\/[^/]+\/report(\/|$)/i.test(
    pathname,
  );
}

function isPhiKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return PHI_KEYS.has(normalized) || PHI_KEYS.has(normalized.replace(/[_-]/g, ""));
}

/** Deeply scrubs an object/array of any PHI keys and sensitive patterns (cycle-safe, max depth 8). */
export function scrubPhiObject<T>(value: T, maxDepth = 8): T {
  const seen = new WeakSet<object>();

  function walk(node: unknown, depth: number): unknown {
    if (node === null || node === undefined) return node;
    if (typeof node === "string") return scrubPhiString(node);
    if (typeof node !== "object") return node;
    if (depth >= maxDepth) return REDACTED;
    if (seen.has(node)) return "[CIRCULAR]";
    seen.add(node);

    if (Array.isArray(node)) {
      return node.map((item) => walk(item, depth + 1));
    }

    const src = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(src)) {
      if (isPhiKey(k)) {
        out[k] = REDACTED;
      } else {
        out[k] = walk(v, depth + 1);
      }
    }
    return out;
  }

  return walk(value, 0) as T;
}
