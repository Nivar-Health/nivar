import { z } from "zod";
import {
  validateSafeQrDestination,
  type DynamicQrAnalyticsDto,
  type DynamicQrLinkDto,
  type DynamicQrTargetType,
} from "@/lib/camp-types";
import { SITE } from "@/lib/site-facts";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { badRequest, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { normalizePhone, parse, parseBody, parseQuery, uuidSchema } from "@/server/validate";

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
}

const analyticsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).optional().default(14),
});

const patchQrSchema = z.object({
  slug: z.string().optional(),
  title: z.string().trim().min(2, "Title must be at least 2 characters").max(140).optional(),
  description: z.string().trim().max(500).optional(),
  campId: z.string().uuid("Invalid camp ID").nullable().optional(),
  placement: z.string().trim().min(1).max(60).optional(),
  targetType: z.enum(["whatsapp", "camp_registration", "url"]).optional(),
  whatsappPhone: z.string().trim().max(24).nullable().optional(),
  whatsappMessage: z.string().max(1000).optional(),
  destinationUrl: z.string().trim().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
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
      // fall through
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
    todayScans: extra?.todayScans,
    uniqueVisitors: extra?.uniqueVisitors,
    lastScannedAt: row.last_scanned_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeAnalytics(raw: unknown, row: DynamicQrLinkRow): DynamicQrAnalyticsDto {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Partial<DynamicQrAnalyticsDto>;
  return {
    totalHumanScans: Number(obj.totalHumanScans ?? row.total_scans ?? 0),
    uniqueVisitors: Number(obj.uniqueVisitors ?? 0),
    todayScans: Number(obj.todayScans ?? 0),
    botScans: Number(obj.botScans ?? row.bot_scans ?? 0),
    lastScannedAt: obj.lastScannedAt ?? row.last_scanned_at ?? null,
    byDay: Array.isArray(obj.byDay) ? obj.byDay : [],
    byHourToday: Array.isArray(obj.byHourToday) ? obj.byHourToday : [],
    byDevice: Array.isArray(obj.byDevice) ? obj.byDevice : [],
    byOs: Array.isArray(obj.byOs) ? obj.byOs : [],
    recentScans: Array.isArray(obj.recentScans) ? obj.recentScans : [],
  };
}

/**
 * GET /api/admin/qr/[id]
 * Returns a single Dynamic Banner QR link along with full scan analytics from
 * `public.admin_qr_analytics_summary(id, days)`. Admin-only.
 */
export const GET = withAuth<{ id: string }>(
  async (req, { params }) => {
    const id = parse(uuidSchema, params.id);
    const { days } = parseQuery(req, analyticsQuerySchema);
    const sb = supabaseAdmin();
    const siteOrigin = resolveSiteOrigin();

    const { data: linkRow, error: linkErr } = await sb
      .from("dynamic_qr_links")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (linkErr) throw linkErr;
    if (!linkRow) throw notFound("Dynamic QR link not found.", "qr_not_found");

    const row = linkRow as DynamicQrLinkRow;

    const [{ data: analyticsRaw, error: analyticsErr }, campRes] = await Promise.all([
      sb.rpc("admin_qr_analytics_summary", {
        p_qr_link_id: id,
        p_days: days,
      }),
      row.camp_id
        ? sb.from("camps").select("id, slug, title").eq("id", row.camp_id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (analyticsErr) throw analyticsErr;
    if (campRes.error) throw campRes.error;

    const analytics = normalizeAnalytics(analyticsRaw, row);
    const camp = (campRes.data as CampBriefRow | null) ?? null;

    return json({
      qr: toQrDto(row, camp, siteOrigin, {
        todayScans: analytics.todayScans,
        uniqueVisitors: analytics.uniqueVisitors,
      }),
      analytics,
      siteOrigin,
    });
  },
  { roles: ["admin"] },
);

/**
 * PATCH /api/admin/qr/[id]
 * Updates a Dynamic Banner QR's live destination/settings WITHOUT changing its printed slug.
 * Strictly validates destination safety and writes `ADMIN_QR_UPDATED` audit log. Admin-only.
 */
export const PATCH = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const id = parse(uuidSchema, params.id);
    const body = await parseBody(req, patchQrSchema);
    const sb = supabaseAdmin();
    const siteOrigin = resolveSiteOrigin();

    const { data: existingRow, error: fetchErr } = await sb
      .from("dynamic_qr_links")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!existingRow) throw notFound("Dynamic QR link not found.", "qr_not_found");

    const existing = existingRow as DynamicQrLinkRow;

    // Slug is permanently locked once created so physical printed banners never break.
    if (body.slug !== undefined && body.slug.trim().toLowerCase() !== existing.slug) {
      throw badRequest(
        "QR slug is immutable once created so printed banners never break. Create a new QR if you need a different slug.",
        "slug_immutable",
      );
    }

    const nextCampId = body.campId !== undefined ? body.campId : existing.camp_id;
    let camp: CampBriefRow | null = null;
    if (nextCampId) {
      const { data: campRow, error: campErr } = await sb
        .from("camps")
        .select("id, slug, title")
        .eq("id", nextCampId)
        .maybeSingle();
      if (campErr) throw campErr;
      if (!campRow) throw notFound("Linked camp not found.", "camp_not_found");
      camp = campRow as CampBriefRow;
    }

    const nextTargetType: DynamicQrTargetType = body.targetType ?? existing.target_type;
    const nextWhatsappPhoneRaw =
      body.whatsappPhone !== undefined ? body.whatsappPhone : existing.whatsapp_phone;
    const nextWhatsappMessage =
      body.whatsappMessage !== undefined ? body.whatsappMessage : existing.whatsapp_message;
    const nextDestinationUrl =
      body.destinationUrl !== undefined ? body.destinationUrl : existing.destination_url;

    const validated = validateSafeQrDestination({
      targetType: nextTargetType,
      whatsappPhone: nextWhatsappPhoneRaw,
      whatsappMessage: nextWhatsappMessage,
      destinationUrl: nextDestinationUrl,
      campSlug: camp?.slug ?? "salarpuria-sanctity",
      slug: existing.slug,
      siteOrigin,
    });

    if (!validated.ok) {
      throw badRequest(validated.error, "invalid_qr_destination");
    }

    let normalizedPhone: string | null = null;
    if (nextTargetType === "whatsapp") {
      normalizedPhone = validated.normalizedPhone ?? null;
    } else if (nextWhatsappPhoneRaw && nextWhatsappPhoneRaw.trim()) {
      const p = normalizePhone(nextWhatsappPhoneRaw);
      if (!p) {
        throw badRequest("Enter a valid 10-digit Indian WhatsApp mobile number.", "invalid_whatsapp_phone");
      }
      normalizedPhone = p;
    }

    const { data: updatedRow, error: updateErr } = await sb
      .from("dynamic_qr_links")
      .update({
        title: body.title ?? existing.title,
        description: body.description ?? existing.description,
        camp_id: nextCampId,
        placement: body.placement ?? existing.placement,
        target_type: nextTargetType,
        whatsapp_phone: normalizedPhone,
        whatsapp_message: nextWhatsappMessage.trim(),
        destination_url: nextDestinationUrl ? nextDestinationUrl.trim() : null,
        is_active: body.isActive ?? existing.is_active,
        updated_by: user.id,
      })
      .eq("id", id)
      .select("*")
      .single();

    if (updateErr) throw updateErr;

    const updated = updatedRow as DynamicQrLinkRow;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "ADMIN_QR_UPDATED",
      resourceType: "dynamic_qr_link",
      resourceId: updated.id,
      metadata: {
        slug: updated.slug,
        previousTargetType: existing.target_type,
        targetType: updated.target_type,
        isActive: updated.is_active,
        campId: updated.camp_id,
      },
    });

    return json({
      qr: toQrDto(updated, camp, siteOrigin),
      siteOrigin,
    });
  },
  { roles: ["admin"] },
);

/**
 * DELETE /api/admin/qr/[id]
 * Permanently removes a Dynamic QR link (cascading scan logs) and writes `ADMIN_QR_DELETED` audit log.
 * Admin-only.
 */
export const DELETE = withAuth<{ id: string }>(
  async (_req, { user, params }) => {
    const id = parse(uuidSchema, params.id);
    const sb = supabaseAdmin();

    const { data: existingRow, error: fetchErr } = await sb
      .from("dynamic_qr_links")
      .select("id, slug, title, total_scans")
      .eq("id", id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!existingRow) throw notFound("Dynamic QR link not found.", "qr_not_found");

    const { error: delErr } = await sb.from("dynamic_qr_links").delete().eq("id", id);
    if (delErr) throw delErr;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "ADMIN_QR_DELETED",
      resourceType: "dynamic_qr_link",
      resourceId: existingRow.id,
      metadata: {
        slug: existingRow.slug,
        title: existingRow.title,
        totalScans: existingRow.total_scans,
      },
    });

    return json({ deleted: true, id: existingRow.id, slug: existingRow.slug });
  },
  { roles: ["admin"] },
);
