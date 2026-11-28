import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { BOOKING_SELECT } from "@/server/bookings";
import { forbidden, json, notFound } from "@/server/errors";
import { bookingToApi, patientToApi, type BookingRow, type PatientRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/patients/[id]/history (Bug #6 Fix — Cross-Doctor Longitudinal EHR)
 * Accepts either a `patients.id` OR a `bookings.id` (automatic lookup).
 * Returns patient demographics, allergies, chronic conditions, current medications, ABHA fields,
 * longitudinal vitals trend points, and ALL past completed Nivar visits across ALL Nivar doctors.
 * Writes `VIEW_PATIENT_HISTORY` to `audit_logs`.
 */
export const GET = withAuth<{ id: string }>(
  async (_req, { user, params }) => {
    if (!UUID.test(params.id)) throw notFound("Patient not found");
    const sb = supabaseAdmin();

    // Support direct patient_id lookup OR booking_id fallback lookup
    let patientRow: PatientRow | null = null;
    let fallbackAccountId: string | null = null;
    let fallbackPatientName: string | null = null;

    const { data: directPatient } = await sb.from("patients").select("*").eq("id", params.id).maybeSingle();
    if (directPatient) {
      patientRow = directPatient as PatientRow;
    } else {
      const { data: bookingRow } = await sb
        .from("bookings")
        .select("id, customer_id, patient_id, patient")
        .eq("id", params.id)
        .maybeSingle();
      if (!bookingRow) throw notFound("Patient not found");
      fallbackAccountId = bookingRow.customer_id as string;
      fallbackPatientName = (bookingRow.patient as { name?: string } | null)?.name ?? null;
      if (bookingRow.patient_id) {
        const { data: pByBooking } = await sb.from("patients").select("*").eq("id", bookingRow.patient_id).maybeSingle();
        if (pByBooking) patientRow = pByBooking as PatientRow;
      }
    }

    const accountUserId = patientRow?.account_user_id ?? fallbackAccountId;
    if (user.role === "customer" && accountUserId !== user.id) {
      throw forbidden("You can only view history for patients on your own account", "not_allowed");
    }

    // Fetch ALL completed Nivar visits for this patient across ALL Nivar doctors!
    let visitsQuery = sb
      .from("bookings")
      .select(BOOKING_SELECT)
      .eq("status", "completed")
      .order("scheduled_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(50);

    if (patientRow) {
      visitsQuery = visitsQuery.eq("patient_id", patientRow.id);
    } else if (fallbackAccountId) {
      visitsQuery = visitsQuery.eq("customer_id", fallbackAccountId);
    }

    const { data: rawVisits, error: visitsErr } = await visitsQuery;
    if (visitsErr) throw visitsErr;

    let pastVisits = ((rawVisits ?? []) as unknown as BookingRow[]).map((r) => bookingToApi(r, { lite: true }));
    if (!patientRow && fallbackPatientName) {
      const target = fallbackPatientName.trim().toLowerCase();
      pastVisits = pastVisits.filter((v) => v.patient.name.trim().toLowerCase() === target);
    }

    // Build chronological vitals trend array for longitudinal Recharts charts
    const vitalsTrend = [...pastVisits]
      .reverse()
      .filter((v) => Boolean(v.vitals))
      .map((v) => ({
        bookingId: v.id,
        code: v.code,
        date: v.scheduledDate,
        recordedAt: v.vitals?.recordedAt ?? v.updatedAt,
        bpSystolic: v.vitals?.bpSystolic ?? null,
        bpDiastolic: v.vitals?.bpDiastolic ?? null,
        heartRate: v.vitals?.heartRate ?? null,
        spo2: v.vitals?.spo2 ?? null,
        sugar: v.vitals?.sugar ?? null,
        sugarType: v.vitals?.sugarType ?? null,
        temperatureF: v.vitals?.temperatureF ?? null,
        weightKg: v.vitals?.weightKg ?? null,
      }));

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "VIEW_PATIENT_HISTORY",
      resourceType: "patient",
      resourceId: patientRow?.id ?? params.id,
      metadata: { visitsReturned: pastVisits.length },
    });

    // Admin sees non-PHI visit summary unless using Break-Glass on individual visits
    if (user.role === "admin") {
      return json({
        patient: patientRow
          ? {
              id: patientRow.id,
              fullName: patientRow.full_name,
              age: patientRow.age,
              gender: patientRow.gender,
              relation: patientRow.relation,
              abhaNumber: patientRow.abha_number,
            }
          : null,
        vitalsTrend: [],
        pastVisits: pastVisits.map((v) => ({
          id: v.id,
          code: v.code,
          scheduledDate: v.scheduledDate,
          slot: v.slot,
          status: v.status,
          doctor: v.doctor,
          nurse: v.nurse,
          reportStatus: v.reportStatus,
          followUpNeeded: v.followUpNeeded,
        })),
      });
    }

    return json({
      patient: patientRow ? patientToApi(patientRow) : null,
      vitalsTrend,
      pastVisits,
    });
  },
  { roles: ["doctor", "nurse", "customer", "admin"] },
);
