import { z } from "zod";
import {
  validateSafeQrDestination,
  type DynamicQrLinkDto,
  type DynamicQrTargetType,
} from "@/lib/camp-types";
import { SITE } from "@/lib/site-facts";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { badRequest, conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { istParts, todayIST } from "@/server/time";
import { normalizePhone, parseBody } from "@/server/validate";

export const dynamic = "force-dynamic";

interface DynamicQrLinkRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  camp_id: string | null;
  placement: string;
  target_type: DynamicQrTargetType;
  whatsapp_phone: string | null;
  whatsapp_message: string;
  destination_url: string | null;
  is_active: boolean;
  total_scans: number;
  bot_scans: number;
  last_scanned_at: string | null;
  created_at: string;
  updated_at: string;
}

interface CampBriefRow {
  id: string;
  slug: string;
  title: string;
  camp_date: string;
  status: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

const createQrSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(SLUG_RE, "Slug must be 2–49 lowercase letters, numbers, or hyphens (e.g. salarpuria-standee)."),
  title: z.string().trim().min(2, "Title must be at least 2 characters").max(140),
  description: z.string().trim().max(500).optional().default(""),
  campId: z.string().uuid("Invalid camp ID").nullable().optional().default(null),
  placement: z.string().trim().min(1).max(60).optional().default("canopy_banner"),
  targetType: z.enum(["whatsapp", "camp_registration", "url"]),
  whatsappPhone: z.string().trim().max(24).nullable().optional().default(null),
  whatsappMessage: z.string().max(1000).optional().default(""),
  destinationUrl: z.string().trim().max(1000).nullable().optional().default(null),
  isActive: z.boolean().optional().default(true),
});

function resolveSiteOrigin(): string {
  const configured = (process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/+$/, "");
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (
        parsed.protocol === "https:" ||
        (parsed.protocol === "http:" &&
          (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"))
      ) {
        return parsed.origin;
      }
    } catch {
      // fall through to SITE.url
    }
  }
  return SITE.url;
}

function toQrDto(
  row: DynamicQrLinkRow,
  camp: CampBriefRow | null,
  siteOrigin: string,
  extra?: { todayScans?: number; uniqueVisitors?: number },
): DynamicQrLinkDto {
  const validated = validateSafeQrDestination({
    targetType: row.target_type,
    whatsappPhone: row.whatsapp_phone,
    whatsappMessage: row.whatsapp_message,
    destinationUrl: row.destination_url,
    campSlug: camp?.slug ?? "salarpuria-sanctity",
    slug: row.slug,
    siteOrigin,
  });

  const resolvedDestination = validated.ok
    ? validated.resolvedUrl.startsWith("/")
      ? `${siteOrigin}${validated.resolvedUrl}`
      : validated.resolvedUrl
    : `${siteOrigin}/camp/${camp?.slug ?? "salarpuria-sanctity"}`;

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description ?? "",
    campId: row.camp_id,
    campSlug: camp?.slug ?? null,
    campTitle: camp?.title ?? null,
    placement: row.placement ?? "canopy_banner",
    targetType: row.target_type,
    whatsappPhone: row.whatsapp_phone,
    whatsappMessage: row.whatsapp_message ?? "",
    destinationUrl: row.destination_url,
    resolvedDestination,
    isActive: row.is_active,
    totalScans: Number(row.total_scans ?? 0),
    botScans: Number(row.bot_scans ?? 0),
    todayScans: extra?.todayScans ?? 0,
    uniqueVisitors: extra?.uniqueVisitors ?? 0,
    lastScannedAt: row.last_scanned_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * GET /api/admin/qr
 * Lists all Dynamic Banner QR links joined with camp metadata plus today's human scans
 * and unique visitor counts. Admin-only.
 */
export const GET = withAuth(
  async () => {
    const sb = supabaseAdmin();
    const siteOrigin = resolveSiteOrigin();

    const [{ data: qrRows, error: qrErr }, { data: campRows, error: campErr }] = await Promise.all([
      sb
        .from("dynamic_qr_links")
        .select("*")
        .order("is_active", { ascending: false })
        .order("created_at", { ascending: false }),
      sb
        .from("camps")
        .select("id, slug, title, camp_date, status")
        .order("is_featured_pilot", { ascending: false })
        .order("camp_date", { ascending: false }),
    ]);

    if (qrErr) throw qrErr;
    if (campErr) throw campErr;

    const links = (qrRows ?? []) as DynamicQrLinkRow[];
    const camps = (campRows ?? []) as CampBriefRow[];
    const campById = new Map<string, CampBriefRow>(camps.map((c) => [c.id, c]));

    const todayStr = todayIST();
    const todayByLink = new Map<string, number>();
    const visitorsByLink = new Map<string, Set<string>>();

    if (links.length > 0) {
      const linkIds = links.map((l) => l.id);
      const { data: scanRows, error: scanErr } = await sb
        .from("dynamic_qr_scans")
        .select("qr_link_id, scanned_at, visitor_hash")
        .in("qr_link_id", linkIds)
        .neq("device_type", "bot");

      if (scanErr) throw scanErr;

      for (const s of (scanRows ?? []) as Array<{
        qr_link_id: string;
        scanned_at: string;
        visitor_hash: string;
      }>) {
        if (s.scanned_at && istParts(new Date(s.scanned_at)).date === todayStr) {
          todayByLink.set(s.qr_link_id, (todayByLink.get(s.qr_link_id) ?? 0) + 1);
        }
        if (s.visitor_hash) {
          let set = visitorsByLink.get(s.qr_link_id);
          if (!set) {
            set = new Set<string>();
            visitorsByLink.set(s.qr_link_id, set);
          }
          set.add(s.visitor_hash);
        }
      }
    }

    const priorityRank = (slug: string): number => {
      if (slug === "salarpuria-banner") return 0;
      if (slug === "salarpuria-register") return 1;
      return 2;
    };

    const sorted = [...links].sort((a, b) => {
      const ra = priorityRank(a.slug);
      const rb = priorityRank(b.slug);
      if (ra !== rb) return ra - rb;
      if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
      return b.created_at.localeCompare(a.created_at);
    });

    const qrs = sorted.map((row) =>
      toQrDto(row, row.camp_id ? (campById.get(row.camp_id) ?? null) : null, siteOrigin, {
        todayScans: todayByLink.get(row.id) ?? 0,
        uniqueVisitors: visitorsByLink.get(row.id)?.size ?? 0,
      }),
    );

    return json({
      qrs,
      camps: camps.map((c) => ({
        id: c.id,
        slug: c.slug,
        title: c.title,
        campDate: c.camp_date,
        status: c.status,
      })),
      siteOrigin,
    });
  },
  { roles: ["admin"] },
);

/**
 * POST /api/admin/qr
 * Creates a new permanent Dynamic Banner QR link with strict destination security validation.
 * Admin-only.
 */
export const POST = withAuth(
  async (req, { user }) => {
    const body = await parseBody(req, createQrSchema);
    const sb = supabaseAdmin();
    const siteOrigin = resolveSiteOrigin();

    let camp: CampBriefRow | null = null;
    if (body.campId) {
      const { data: campRow, error: campErr } = await sb
        .from("camps")
        .select("id, slug, title, camp_date, status")
        .eq("id", body.campId)
        .maybeSingle();
      if (campErr) throw campErr;
      if (!campRow) throw notFound("Linked camp not found.", "camp_not_found");
      camp = campRow as CampBriefRow;
    }

    const validated = validateSafeQrDestination({
      targetType: body.targetType,
      whatsappPhone: body.whatsappPhone,
      whatsappMessage: body.whatsappMessage,
      destinationUrl: body.destinationUrl,
      campSlug: camp?.slug ?? "salarpuria-sanctity",
      slug: body.slug,
      siteOrigin,
    });

    if (!validated.ok) {
      throw badRequest(validated.error, "invalid_qr_destination");
    }

    let normalizedPhone: string | null = null;
    if (body.targetType === "whatsapp") {
      normalizedPhone = validated.normalizedPhone ?? null;
    } else if (body.whatsappPhone && body.whatsappPhone.trim()) {
      const p = normalizePhone(body.whatsappPhone);
      if (!p) {
        throw badRequest("Enter a valid 10-digit Indian WhatsApp mobile number.", "invalid_whatsapp_phone");
      }
      normalizedPhone = p;
    }

    const { data: created, error: insertErr } = await sb
      .from("dynamic_qr_links")
      .insert({
        slug: body.slug,
        title: body.title,
        description: body.description,
        camp_id: camp?.id ?? null,
        placement: body.placement,
        target_type: body.targetType,
        whatsapp_phone: normalizedPhone,
        whatsapp_message: body.whatsappMessage.trim(),
        destination_url: body.destinationUrl ? body.destinationUrl.trim() : null,
        is_active: body.isActive,
        created_by: user.id,
        updated_by: user.id,
      })
      .select("*")
      .single();

    if (insertErr) {
      const pgCode = (insertErr as { code?: string }).code;
      if (pgCode === "23505") {
        throw conflict(`A Dynamic QR with slug "${body.slug}" already exists.`, "duplicate_slug");
      }
      throw insertErr;
    }

    const row = created as DynamicQrLinkRow;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "ADMIN_QR_CREATED",
      resourceType: "dynamic_qr_link",
      resourceId: row.id,
      metadata: {
        slug: row.slug,
        targetType: row.target_type,
        placement: row.placement,
        campId: row.camp_id,
        isActive: row.is_active,
      },
    });

    return json(
      {
        qr: toQrDto(row, camp, siteOrigin, { todayScans: 0, uniqueVisitors: 0 }),
        siteOrigin,
      },
      201,
    );
  },
  { roles: ["admin"] },
);
