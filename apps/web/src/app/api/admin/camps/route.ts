import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import {
  mapCampRpcError,
  toCampPublicDto,
  type CampRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import { conflict, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { dateSchema, parseBody } from "@/server/validate";

const createCampSchema = z.object({
  societyId: z.string().uuid().optional(),
  society: z
    .object({
      slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
      code: z.string().trim().min(2).max(4).regex(/^[A-Z0-9]{2,4}$/i),
      name: z.string().trim().min(2).max(120),
      locality: z.string().trim().max(120).optional().default(""),
      city: z.string().trim().max(80).optional().default("Bengaluru"),
      pincode: z.string().trim().max(10).optional().default(""),
      addressLine: z.string().trim().max(240).optional().default(""),
      towers: z.array(z.string().trim().min(1).max(40)).max(30).optional().default([]),
      totalUnits: z.coerce.number().int().positive().max(20000).nullable().optional(),
    })
    .optional(),
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  bookingCodePrefix: z.string().trim().min(2).max(12).regex(/^[A-Z0-9-]{2,12}$/i),
  title: z.string().trim().min(2).max(140),
  subtitle: z.string().trim().max(240).optional().default("Free Vitals, Free CBC & Subsidized Preventive Diagnostics"),
  missionStatement: z.string().trim().max(800).optional().default(""),
  venue: z.string().trim().max(200).optional().default(""),
  campDate: dateSchema,
  dateTbd: z.boolean().optional().default(false),
  startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional().default("07:00"),
  endTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional().default("17:00"),
  slotIntervalMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).optional().default(30),
  defaultSlotCapacity: z.coerce.number().int().min(1).max(50).optional().default(5),
  freeCbcQuota: z.coerce.number().int().min(0).max(5000).optional().default(100),
  oneFreeCbcPerPhone: z.boolean().optional().default(true),
  preTestConsultEnabled: z.boolean().optional().default(true),
  pricingStatus: z.enum(["provisional", "finalized", "coming_soon"]).optional().default("provisional"),
  isFeaturedPilot: z.boolean().optional().default(false),
});

/**
 * GET /api/admin/camps
 * Lists society health camps with live operational stage counts.
 * Allowed for admin, nurse, and doctor (so `/camp-desk` can resolve active camps without exposing QXL data).
 */
export const GET = withAuth(
  async () => {
    const sb = supabaseAdmin();
    const [{ data: campRows, error: campErr }, { data: societyRows, error: socErr }] = await Promise.all([
      sb
        .from("camps")
        .select("*")
        .order("is_featured_pilot", { ascending: false })
        .order("camp_date", { ascending: false }),
      sb.from("camp_societies").select("*"),
    ]);

    if (campErr) throw campErr;
    if (socErr) throw socErr;

    const societies = new Map<string, CampSocietyRow>(
      ((societyRows ?? []) as CampSocietyRow[]).map((s) => [s.id, s]),
    );
    const camps = (campRows ?? []) as CampRow[];
    const campIds = camps.map((c) => c.id);

    const regCountsByCamp = new Map<
      string,
      {
        totalRegistered: number;
        checkedIn: number;
        vitalsDone: number;
        doctorConsulted: number;
        bloodDrawn: number;
        samplesInLab: number;
        reportReady: number;
        completed: number;
        noShow: number;
        cancelled: number;
      }
    >();

    if (campIds.length > 0) {
      const { data: regRows, error: regErr } = await sb
        .from("camp_registrations")
        .select("camp_id, status, actual_checkin_at")
        .in("camp_id", campIds);
      if (regErr) throw regErr;

      for (const r of (regRows ?? []) as Array<{ camp_id: string; status: string; actual_checkin_at: string | null }>) {
        const cur = regCountsByCamp.get(r.camp_id) ?? {
          totalRegistered: 0,
          checkedIn: 0,
          vitalsDone: 0,
          doctorConsulted: 0,
          bloodDrawn: 0,
          samplesInLab: 0,
          reportReady: 0,
          completed: 0,
          noShow: 0,
          cancelled: 0,
        };
        if (r.status !== "cancelled") cur.totalRegistered++;
        if (r.actual_checkin_at || ["checked_in", "vitals_done", "doctor_consulted", "blood_drawn", "samples_in_lab", "report_ready", "completed"].includes(r.status)) {
          cur.checkedIn++;
        }
        if (r.status === "vitals_done") cur.vitalsDone++;
        if (r.status === "doctor_consulted") cur.doctorConsulted++;
        if (r.status === "blood_drawn") cur.bloodDrawn++;
        if (r.status === "samples_in_lab") cur.samplesInLab++;
        if (r.status === "report_ready") cur.reportReady++;
        if (r.status === "completed") cur.completed++;
        if (r.status === "no_show") cur.noShow++;
        if (r.status === "cancelled") cur.cancelled++;
        regCountsByCamp.set(r.camp_id, cur);
      }
    }

    const items = camps
      .map((c) => {
        const soc = societies.get(c.society_id);
        if (!soc) return null;
        const stats = regCountsByCamp.get(c.id) ?? {
          totalRegistered: 0,
          checkedIn: 0,
          vitalsDone: 0,
          doctorConsulted: 0,
          bloodDrawn: 0,
          samplesInLab: 0,
          reportReady: 0,
          completed: 0,
          noShow: 0,
          cancelled: 0,
        };
        return {
          ...toCampPublicDto(c, soc),
          stats,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return json({ camps: items });
  },
  { roles: ["admin", "nurse", "doctor"] },
);

/**
 * POST /api/admin/camps
 * Creates a new society health camp (optionally creating the society) and generates 30-min slots.
 */
export const POST = withAuth(
  async (req, { user }) => {
    const body = await parseBody(req, createCampSchema);
    const sb = supabaseAdmin();

    let societyId = body.societyId ?? null;
    if (!societyId && body.society) {
      const { data: createdSoc, error: socErr } = await sb
        .from("camp_societies")
        .upsert(
          {
            slug: body.society.slug.toLowerCase(),
            code: body.society.code.toUpperCase(),
            name: body.society.name,
            locality: body.society.locality,
            city: body.society.city,
            pincode: body.society.pincode,
            address_line: body.society.addressLine,
            towers: body.society.towers,
            total_units: body.society.totalUnits ?? null,
            is_active: true,
          },
          { onConflict: "slug" },
        )
        .select("*")
        .single();
      if (socErr) throw socErr;
      societyId = (createdSoc as CampSocietyRow).id;
    }

    if (!societyId) {
      throw conflict("Provide an existing societyId or new society details.", "society_required");
    }

    const { data: createdCamp, error: campErr } = await sb
      .from("camps")
      .insert({
        society_id: societyId,
        slug: body.slug.toLowerCase(),
        booking_code_prefix: body.bookingCodePrefix.toUpperCase(),
        title: body.title,
        subtitle: body.subtitle,
        mission_statement: body.missionStatement,
        venue: body.venue,
        camp_date: body.campDate,
        date_tbd: body.dateTbd,
        start_time: body.startTime,
        end_time: body.endTime,
        slot_interval_minutes: body.slotIntervalMinutes,
        default_slot_capacity: body.defaultSlotCapacity,
        free_cbc_quota: body.freeCbcQuota,
        one_free_cbc_per_phone: body.oneFreeCbcPerPhone,
        pre_test_consult_enabled: body.preTestConsultEnabled,
        pricing_status: body.pricingStatus,
        is_featured_pilot: body.isFeaturedPilot,
        status: "open",
      })
      .select("*")
      .single();

    if (campErr) {
      const mapped = mapCampRpcError(campErr);
      if (mapped) throw mapped;
      throw campErr;
    }

    const camp = createdCamp as CampRow;
    const { data: slotsGenerated, error: slotErr } = await sb.rpc("generate_camp_slots", {
      p_camp_id: camp.id,
      p_slot_date: camp.camp_date,
      p_start_time: camp.start_time,
      p_end_time: camp.end_time,
      p_interval_min: camp.slot_interval_minutes,
      p_capacity: camp.default_slot_capacity,
    });
    if (slotErr) {
      const mapped = mapCampRpcError(slotErr);
      if (mapped) throw mapped;
      throw slotErr;
    }

    const { data: societyRow } = await sb.from("camp_societies").select("*").eq("id", societyId).single();

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_CREATED",
      resourceType: "camp",
      resourceId: camp.id,
      metadata: { slug: camp.slug, campDate: camp.camp_date, slotsGenerated },
    });

    return json(
      {
        camp: toCampPublicDto(camp, societyRow as CampSocietyRow),
        slotsGenerated: Number(slotsGenerated ?? 0),
      },
      201,
    );
  },
  { roles: ["admin"] },
);
