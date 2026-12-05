import { withAuth } from "@/server/auth";
import {
  toAdminLabSampleDto,
  toAdminRegistrationDto,
  toCampCatalogItemDto,
  toCampPublicDto,
  toCampSlotDto,
  type CampCatalogItemRow,
  type CampConsultationRow,
  type CampLabBatchRow,
  type CampLabSampleRow,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampReportRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
  type CampVitalsRow,
} from "@/server/camp-service";
import { notFound, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/admin/camps/[campId]/registrations
 * Filterable & paginated camp desk registrations.
 * Internal QXL `labSample` data is ONLY hydrated when `user.role === "admin"`.
 */
export const GET = withAuth<{ campId: string }>(
  async (req, { user, params }) => {
    const campId = params.campId;
    if (!UUID_RE.test(campId)) throw notFound("Camp not found");

    const url = new URL(req.url);
    const statusParam = (url.searchParams.get("status") || "").trim();
    const slotId = (url.searchParams.get("slotId") || "").trim();
    const consultQueue = url.searchParams.get("consultQueue") === "true";
    const awaitingReport = url.searchParams.get("awaitingReport") === "true";
    const reportFilter = (url.searchParams.get("reportFilter") || "").trim();
    const search = (url.searchParams.get("search") || "").trim();
    const includeMeta = url.searchParams.get("includeMeta") !== "false";
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 100), 1), 200);
    const page = Math.max(Number(url.searchParams.get("page") || 1), 1);
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const sb = supabaseAdmin();
    const { data: campData, error: campErr } = await sb.from("camps").select("*").eq("id", campId).maybeSingle();
    if (campErr) throw campErr;
    if (!campData) throw notFound("Camp not found");
    const camp = campData as CampRow;

    const { data: societyData, error: socErr } = await sb
      .from("camp_societies")
      .select("*")
      .eq("id", camp.society_id)
      .single();
    if (socErr) throw socErr;
    const society = societyData as CampSocietyRow;

    let q = sb.from("camp_registrations").select("*", { count: "exact" }).eq("camp_id", campId);

    if (statusParam && statusParam !== "all") {
      const statuses = statusParam
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (statuses.length > 0) q = q.in("status", statuses);
    }
    if (slotId && UUID_RE.test(slotId)) {
      q = q.eq("booked_slot_id", slotId);
    }
    if (consultQueue) {
      q = q.eq("wants_pre_test_doctor_consult", true).in("status", ["checked_in", "vitals_done"]);
    }
    if (awaitingReport || reportFilter === "awaiting") {
      q = q.in("status", ["blood_drawn", "samples_in_lab"]);
    } else if (reportFilter === "ready") {
      q = q.in("status", ["report_ready", "completed"]);
    } else if (reportFilter === "unviewed") {
      q = q.in("status", ["report_ready", "completed"]).is("report_viewed_at", null);
    }

    if (search) {
      const clean = search.replace(/[,%()]/g, "").trim();
      if (clean) {
        const orParts = [
          `booking_code.ilike.%${clean}%`,
          `customer_code.ilike.%${clean}%`,
          `patient_name.ilike.%${clean}%`,
          `flat_number.ilike.%${clean}%`,
          `tower_block.ilike.%${clean}%`,
        ];
        const digits = clean.replace(/\D/g, "");
        if (digits.length >= 3) {
          orParts.push(`phone.ilike.%${digits}%`);
        }
        // Admin report search also matches Tube ID or QXL Order Ref
        if (user.role === "admin") {
          const { data: matchedSamples } = await sb
            .from("camp_lab_samples")
            .select("registration_id")
            .eq("camp_id", campId)
            .or(`tube_id.ilike.%${clean}%,qxl_order_ref.ilike.%${clean}%`)
            .limit(40);
          const regIds = ((matchedSamples ?? []) as Array<{ registration_id: string }>).map((s) => s.registration_id);
          if (regIds.length > 0) {
            orParts.push(`id.in.(${regIds.join(",")})`);
          }
        }
        q = q.or(orParts.join(","));
      }
    }

    const { data: regRows, count, error: regErr } = await q
      .order("created_at", { ascending: false })
      .range(from, to);
    if (regErr) throw regErr;

    const regs = (regRows ?? []) as CampRegistrationRow[];
    const regIds = regs.map((r) => r.id);

    const [slotsRes, catalogRes, itemsRes, vitalsRes, consultsRes, reportsRes, samplesRes, batchesRes] =
      await Promise.all([
        sb
          .from("camp_slots")
          .select("*")
          .eq("camp_id", campId)
          .order("slot_date", { ascending: true })
          .order("start_time", { ascending: true }),
        includeMeta
          ? sb
              .from("camp_catalog_items")
              .select("*")
              .eq("camp_id", campId)
              .eq("is_active", true)
              .order("sort_order", { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        regIds.length > 0
          ? sb.from("camp_registration_items").select("*").in("registration_id", regIds)
          : Promise.resolve({ data: [], error: null }),
        regIds.length > 0
          ? sb.from("camp_vitals").select("*").in("registration_id", regIds)
          : Promise.resolve({ data: [], error: null }),
        regIds.length > 0
          ? sb.from("camp_consultations").select("*").in("registration_id", regIds)
          : Promise.resolve({ data: [], error: null }),
        regIds.length > 0
          ? sb.from("camp_reports").select("*").in("registration_id", regIds).eq("is_latest", true)
          : Promise.resolve({ data: [], error: null }),
        user.role === "admin" && regIds.length > 0
          ? sb.from("camp_lab_samples").select("*").in("registration_id", regIds)
          : Promise.resolve({ data: [], error: null }),
        user.role === "admin"
          ? sb.from("camp_lab_batches").select("id, batch_code").eq("camp_id", campId)
          : Promise.resolve({ data: [], error: null }),
      ]);

    const slots = (slotsRes.data ?? []) as CampSlotRow[];
    const slotMap = new Map(slots.map((s) => [s.id, s]));

    const itemsByReg = new Map<string, CampRegistrationItemRow[]>();
    for (const item of (itemsRes.data ?? []) as Array<CampRegistrationItemRow & { registration_id: string }>) {
      const list = itemsByReg.get(item.registration_id) ?? [];
      list.push(item);
      itemsByReg.set(item.registration_id, list);
    }

    const vitalsByReg = new Map<string, CampVitalsRow>(
      ((vitalsRes.data ?? []) as CampVitalsRow[]).map((v) => [v.registration_id, v]),
    );
    const consultsByReg = new Map<string, CampConsultationRow>(
      ((consultsRes.data ?? []) as CampConsultationRow[]).map((c) => [c.registration_id, c]),
    );
    const reportsByReg = new Map<string, CampReportRow>(
      ((reportsRes.data ?? []) as CampReportRow[]).map((r) => [r.registration_id, r]),
    );
    const batchCodeMap = new Map<string, string>(
      ((batchesRes.data ?? []) as Array<Pick<CampLabBatchRow, "id" | "batch_code">>).map((b) => [b.id, b.batch_code]),
    );
    const samplesByReg = new Map<string, CampLabSampleRow>(
      ((samplesRes.data ?? []) as CampLabSampleRow[]).map((s) => [s.registration_id, s]),
    );

    const hydrated = regs.map((r) => {
      const sample = user.role === "admin" ? samplesByReg.get(r.id) ?? null : null;
      return toAdminRegistrationDto(r, {
        camp,
        societyName: society.name,
        slot: r.booked_slot_id ? slotMap.get(r.booked_slot_id) ?? null : null,
        items: itemsByReg.get(r.id) ?? [],
        vitals: vitalsByReg.get(r.id) ?? null,
        consultation: consultsByReg.get(r.id) ?? null,
        latestReport: reportsByReg.get(r.id) ?? null,
        labSample: sample ? toAdminLabSampleDto(sample, sample.batch_id ? batchCodeMap.get(sample.batch_id) ?? null : null) : null,
      });
    });

    return json({
      registrations: hydrated,
      total: count ?? hydrated.length,
      page,
      limit,
      ...(includeMeta
        ? {
            camp: toCampPublicDto(camp, society),
            slots: slots.map(toCampSlotDto),
            catalog: ((catalogRes.data ?? []) as CampCatalogItemRow[]).map(toCampCatalogItemDto),
          }
        : {}),
    });
  },
  { roles: ["admin", "nurse", "doctor"] },
);
