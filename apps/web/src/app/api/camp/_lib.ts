import "server-only";
import type {
  CampCatalogItemDto,
  CampPublicDto,
  CampSlotDto,
  PatientCampRegistrationDto,
} from "@/lib/camp-types";
import type { AuthedUser } from "@/server/auth";
import {
  normalizePhone10,
  toCampCatalogItemDto,
  toCampPublicDto,
  toCampSlotDto,
  toPatientRegistrationDto,
  type CampCatalogItemRow,
  type CampConsultationRow,
  type CampEcgUploadRow,
  type CampPrescriptionRow,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampReportRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
  type CampVitalsRow,
} from "@/server/camp-service";
import { forbidden, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/** Verify a signed-in user may view a camp registration (owner customer by user ID or phone, or clinical/admin staff). */
export function canUserAccessCampRegistration(user: AuthedUser, row: CampRegistrationRow): boolean {
  if (user.role === "admin" || user.role === "nurse" || user.role === "doctor") {
    return true;
  }
  if (row.account_user_id && row.account_user_id === user.id) {
    return true;
  }
  const userPhone = normalizePhone10(user.phone);
  const regPhone = normalizePhone10(row.phone);
  return Boolean(userPhone && regPhone && userPhone === regPhone);
}

export function assertUserCanAccessCampRegistration(user: AuthedUser, row: CampRegistrationRow): void {
  if (!canUserAccessCampRegistration(user, row)) {
    throw forbidden("You don't have access to this camp registration.", "forbidden");
  }
}

/** Load a public camp by slug together with active slots and active patient-safe catalog items. */
export async function loadPublicCampBySlug(slug: string): Promise<{
  campRow: CampRow;
  societyRow: CampSocietyRow;
  camp: CampPublicDto;
  slots: CampSlotDto[];
  catalog: CampCatalogItemDto[];
}> {
  const cleanSlug = (slug || "").trim().toLowerCase();
  if (!cleanSlug || !/^[a-z0-9-]{2,80}$/.test(cleanSlug)) {
    throw notFound("Health camp not found");
  }

  const sb = supabaseAdmin();
  const { data: campData, error: campErr } = await sb
    .from("camps")
    .select("*")
    .eq("slug", cleanSlug)
    .in("status", ["open", "live", "paused", "completed"])
    .maybeSingle();
  if (campErr) throw campErr;
  if (!campData) throw notFound("Health camp not found");

  const campRow = campData as unknown as CampRow;

  const [socRes, slotsRes, catalogRes] = await Promise.all([
    sb.from("camp_societies").select("*").eq("id", campRow.society_id).single(),
    sb
      .from("camp_slots")
      .select("*")
      .eq("camp_id", campRow.id)
      .eq("is_active", true)
      .order("slot_date", { ascending: true })
      .order("start_time", { ascending: true }),
    sb
      .from("camp_catalog_items")
      .select("*")
      .eq("camp_id", campRow.id)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true }),
  ]);

  if (socRes.error || !socRes.data) throw notFound("Society details not found");
  if (slotsRes.error) throw slotsRes.error;
  if (catalogRes.error) throw catalogRes.error;

  const societyRow = socRes.data as unknown as CampSocietyRow;
  const slotRows = (slotsRes.data ?? []) as unknown as CampSlotRow[];
  const catalogRows = (catalogRes.data ?? []) as unknown as CampCatalogItemRow[];

  const slots = slotRows.map(toCampSlotDto);
  const availableSlots = slots.filter((s) => !s.isFull).length;
  const camp = toCampPublicDto(campRow, societyRow, {
    totalSlots: slots.length,
    availableSlots,
  });
  const catalog = catalogRows.map(toCampCatalogItemDto);

  return { campRow, societyRow, camp, slots, catalog };
}

/**
 * Batch-hydrate camp registration rows into strictly allowlisted `PatientCampRegistrationDto`s.
 * ZERO internal lab/batch tables are ever queried here.
 */
export async function hydratePatientCampRegistrations(
  rows: CampRegistrationRow[],
): Promise<PatientCampRegistrationDto[]> {
  if (rows.length === 0) return [];

  const sb = supabaseAdmin();
  const regIds = rows.map((r) => r.id);
  const campIds = [...new Set(rows.map((r) => r.camp_id))];
  const slotIds = [...new Set(rows.map((r) => r.booked_slot_id).filter((id): id is string => Boolean(id)))];

  const doctorIds = [
    ...new Set(rows.map((r) => r.assigned_doctor_id).filter((id): id is string => Boolean(id))),
  ];

  const [campsRes, slotsRes, itemsRes, vitalsRes, consultsRes, reportsRes, ecgsRes, rxRes, doctorsRes] =
    await Promise.all([
      sb
        .from("camps")
        .select("id, society_id, slug, title, venue, camp_date, date_tbd, default_meet_url")
        .in("id", campIds),
      slotIds.length > 0
        ? sb.from("camp_slots").select("*").in("id", slotIds)
        : Promise.resolve({ data: [], error: null }),
      sb
        .from("camp_registration_items")
        .select(
          "id, registration_id, catalog_item_id, item_code_snapshot, item_name_snapshot, item_type_snapshot, unit_price_snapshot, custom_unit_price, mrp_snapshot, added_via, created_at",
        )
        .in("registration_id", regIds)
        .order("created_at", { ascending: true }),
      sb.from("camp_vitals").select("*").in("registration_id", regIds),
      sb.from("camp_consultations").select("*").in("registration_id", regIds),
      sb
        .from("camp_reports")
        .select(
          "id, registration_id, version, display_filename, mime_type, size_bytes, doctor_review_status, doctor_review_note, uploaded_at, first_viewed_at, view_count",
        )
        .in("registration_id", regIds)
        .eq("is_latest", true),
      sb
        .from("camp_ecg_uploads")
        .select(
          "id, registration_id, camp_id, version, display_filename, mime_type, size_bytes, heart_rate_bpm, rhythm_note, admin_notes, uploaded_at",
        )
        .in("registration_id", regIds)
        .eq("is_latest", true),
      sb
        .from("camp_prescriptions")
        .select("*")
        .in("registration_id", regIds)
        .eq("status", "signed")
        .order("version", { ascending: true }),
      doctorIds.length > 0
        ? sb.from("profiles").select("id, name").in("id", doctorIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

  if (campsRes.error) throw campsRes.error;
  if (slotsRes.error) throw slotsRes.error;
  if (itemsRes.error) throw itemsRes.error;
  if (vitalsRes.error) throw vitalsRes.error;
  if (consultsRes.error) throw consultsRes.error;
  if (reportsRes.error) throw reportsRes.error;
  if (ecgsRes.error) throw ecgsRes.error;
  if (rxRes.error) throw rxRes.error;
  if (doctorsRes.error) throw doctorsRes.error;

  const campRows = (campsRes.data ?? []) as unknown as Array<
    Pick<CampRow, "id" | "society_id" | "slug" | "title" | "venue" | "camp_date" | "date_tbd" | "default_meet_url">
  >;
  const societyIds = [...new Set(campRows.map((c) => c.society_id))];
  const societiesRes =
    societyIds.length > 0
      ? await sb.from("camp_societies").select("id, name").in("id", societyIds)
      : { data: [], error: null };
  if (societiesRes.error) throw societiesRes.error;

  const societyById = new Map<string, string>(
    ((societiesRes.data ?? []) as Array<{ id: string; name: string }>).map((s) => [s.id, s.name]),
  );
  const campById = new Map(campRows.map((c) => [c.id, c]));
  const slotById = new Map(((slotsRes.data ?? []) as unknown as CampSlotRow[]).map((s) => [s.id, s]));

  const itemsByReg = new Map<string, CampRegistrationItemRow[]>();
  for (const item of (itemsRes.data ?? []) as unknown as Array<CampRegistrationItemRow & { registration_id: string }>) {
    const list = itemsByReg.get(item.registration_id) ?? [];
    list.push(item);
    itemsByReg.set(item.registration_id, list);
  }

  const vitalsByReg = new Map(
    ((vitalsRes.data ?? []) as unknown as CampVitalsRow[]).map((v) => [v.registration_id, v]),
  );
  const consultByReg = new Map(
    ((consultsRes.data ?? []) as unknown as CampConsultationRow[]).map((c) => [c.registration_id, c]),
  );
  const reportByReg = new Map(
    ((reportsRes.data ?? []) as unknown as CampReportRow[]).map((r) => [r.registration_id, r]),
  );
  const ecgByReg = new Map(
    ((ecgsRes.data ?? []) as unknown as CampEcgUploadRow[]).map((e) => [e.registration_id, e]),
  );
  const rxByReg = new Map<string, CampPrescriptionRow[]>();
  for (const rx of (rxRes.data ?? []) as unknown as CampPrescriptionRow[]) {
    const list = rxByReg.get(rx.registration_id) ?? [];
    list.push(rx);
    rxByReg.set(rx.registration_id, list);
  }
  const doctorNameById = new Map<string, string>(
    ((doctorsRes.data ?? []) as Array<{ id: string; name: string }>).map((d) => [d.id, d.name]),
  );

  return rows.map((row) => {
    const camp = campById.get(row.camp_id) ?? {
      id: row.camp_id,
      society_id: "",
      slug: "salarpuria-sanctity",
      title: "Society Health Camp",
      venue: "Society Clubhouse",
      camp_date: "",
      date_tbd: true,
      default_meet_url: null,
    };
    const societyName = societyById.get(camp.society_id) ?? "Salarpuria Sanctity";
    return toPatientRegistrationDto(row, {
      camp,
      societyName,
      slot: row.booked_slot_id ? slotById.get(row.booked_slot_id) ?? null : null,
      items: itemsByReg.get(row.id) ?? [],
      vitals: vitalsByReg.get(row.id) ?? null,
      consultation: consultByReg.get(row.id) ?? null,
      latestReport: reportByReg.get(row.id) ?? null,
      latestEcg: ecgByReg.get(row.id) ?? null,
      prescriptions: rxByReg.get(row.id) ?? [],
      assignedDoctorName: row.assigned_doctor_id ? doctorNameById.get(row.assigned_doctor_id) ?? null : null,
    });
  });
}

/** Load and hydrate a single registration by UUID. Throws 404 if missing. */
export async function loadSinglePatientRegistration(id: string): Promise<{
  row: CampRegistrationRow;
  dto: PatientCampRegistrationDto;
}> {
  if (!isUuid(id)) throw notFound("Camp registration not found");
  const { data, error } = await supabaseAdmin()
    .from("camp_registrations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound("Camp registration not found");

  const row = data as unknown as CampRegistrationRow;
  const [dto] = await hydratePatientCampRegistrations([row]);
  return { row, dto };
}
