import { parseCampQrPayload } from "@/lib/camp-types";
import { withAuth } from "@/server/auth";
import {
  normalizePhone10,
  toAdminLabSampleDto,
  toAdminRegistrationDto,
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
import { badRequest, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/admin/camps/[campId]/registrations/lookup?q=...
 * Fast canopy desk verification & lookup by:
 *  - Scanned QR payload (`NV-CAMP:NV-SS-0042:K7M9P2`) with pass_code_short verification
 *  - Booking ID (`NV-SS-0042`)
 *  - Customer ID (`NV-C-1001`)
 *  - 10-digit mobile number
 *  - Resident name or Tower/Flat
 */
export const GET = withAuth<{ campId: string }>(
  async (req, { user, params }) => {
    const campId = params.campId;
    if (!UUID_RE.test(campId)) throw notFound("Camp not found");

    const url = new URL(req.url);
    const rawQuery = (url.searchParams.get("q") || "").trim();
    if (!rawQuery) throw badRequest("Enter a QR code, Booking ID, Customer ID, mobile number, name, or flat.", "missing_query");

    const sb = supabaseAdmin();
    const { data: campData, error: campErr } = await sb.from("camps").select("*").eq("id", campId).maybeSingle();
    if (campErr) throw campErr;
    if (!campData) throw notFound("Camp not found");
    const camp = campData as CampRow;

    const { data: societyData } = await sb.from("camp_societies").select("*").eq("id", camp.society_id).single();
    const society = societyData as CampSocietyRow;

    const parsedQr = parseCampQrPayload(rawQuery);
    const normalizedPhone = normalizePhone10(rawQuery);
    let qrVerified = false;
    let qrMismatch = false;
    let rows: CampRegistrationRow[] = [];

    if (parsedQr) {
      const { data, error } = await sb
        .from("camp_registrations")
        .select("*")
        .eq("camp_id", campId)
        .ilike("booking_code", parsedQr.bookingCode)
        .limit(1);
      if (error) throw error;
      rows = (data ?? []) as CampRegistrationRow[];
      if (rows.length === 1 && parsedQr.passCodeShort) {
        if (rows[0].pass_code_short.toUpperCase() === parsedQr.passCodeShort.toUpperCase()) {
          qrVerified = true;
        } else {
          qrMismatch = true;
        }
      }
    } else if (/^NV-C-\d{3,8}$/i.test(rawQuery)) {
      const { data, error } = await sb
        .from("camp_registrations")
        .select("*")
        .eq("camp_id", campId)
        .ilike("customer_code", rawQuery)
        .order("created_at", { ascending: false })
        .limit(10);
      if (error) throw error;
      rows = (data ?? []) as CampRegistrationRow[];
    } else if (normalizedPhone) {
      const { data, error } = await sb
        .from("camp_registrations")
        .select("*")
        .eq("camp_id", campId)
        .eq("phone", normalizedPhone)
        .order("created_at", { ascending: false })
        .limit(10);
      if (error) throw error;
      rows = (data ?? []) as CampRegistrationRow[];
    } else {
      const clean = rawQuery.replace(/[,%()]/g, "").trim();
      const orParts = [
        `booking_code.ilike.%${clean}%`,
        `customer_code.ilike.%${clean}%`,
        `patient_name.ilike.%${clean}%`,
        `flat_number.ilike.%${clean}%`,
        `tower_block.ilike.%${clean}%`,
      ];
      const digits = clean.replace(/\D/g, "");
      if (digits.length >= 3) orParts.push(`phone.ilike.%${digits}%`);

      const { data, error } = await sb
        .from("camp_registrations")
        .select("*")
        .eq("camp_id", campId)
        .or(orParts.join(","))
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      rows = (data ?? []) as CampRegistrationRow[];
    }

    const regIds = rows.map((r) => r.id);
    const slotIds = [...new Set(rows.map((r) => r.booked_slot_id).filter((id): id is string => Boolean(id)))];

    const [slotsRes, itemsRes, vitalsRes, consultsRes, reportsRes, samplesRes, batchesRes] = await Promise.all([
      slotIds.length > 0 ? sb.from("camp_slots").select("*").in("id", slotIds) : Promise.resolve({ data: [] }),
      regIds.length > 0 ? sb.from("camp_registration_items").select("*").in("registration_id", regIds) : Promise.resolve({ data: [] }),
      regIds.length > 0 ? sb.from("camp_vitals").select("*").in("registration_id", regIds) : Promise.resolve({ data: [] }),
      regIds.length > 0 ? sb.from("camp_consultations").select("*").in("registration_id", regIds) : Promise.resolve({ data: [] }),
      regIds.length > 0 ? sb.from("camp_reports").select("*").in("registration_id", regIds).eq("is_latest", true) : Promise.resolve({ data: [] }),
      user.role === "admin" && regIds.length > 0
        ? sb.from("camp_lab_samples").select("*").in("registration_id", regIds)
        : Promise.resolve({ data: [] }),
      user.role === "admin" && regIds.length > 0
        ? sb.from("camp_lab_batches").select("id, batch_code").eq("camp_id", campId)
        : Promise.resolve({ data: [] }),
    ]);

    const slotMap = new Map(((slotsRes.data ?? []) as CampSlotRow[]).map((s) => [s.id, s]));
    const itemsByReg = new Map<string, CampRegistrationItemRow[]>();
    for (const item of (itemsRes.data ?? []) as Array<CampRegistrationItemRow & { registration_id: string }>) {
      const list = itemsByReg.get(item.registration_id) ?? [];
      list.push(item);
      itemsByReg.set(item.registration_id, list);
    }
    const vitalsByReg = new Map(((vitalsRes.data ?? []) as CampVitalsRow[]).map((v) => [v.registration_id, v]));
    const consultsByReg = new Map(((consultsRes.data ?? []) as CampConsultationRow[]).map((c) => [c.registration_id, c]));
    const reportsByReg = new Map(((reportsRes.data ?? []) as CampReportRow[]).map((r) => [r.registration_id, r]));
    const batchCodeMap = new Map(
      ((batchesRes.data ?? []) as Array<Pick<CampLabBatchRow, "id" | "batch_code">>).map((b) => [b.id, b.batch_code]),
    );
    const samplesByReg = new Map(((samplesRes.data ?? []) as CampLabSampleRow[]).map((s) => [s.registration_id, s]));

    const registrations = rows.map((r) => {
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
      query: rawQuery,
      qrVerified,
      qrMismatch,
      registrations,
    });
  },
  { roles: ["admin", "nurse", "doctor"] },
);
