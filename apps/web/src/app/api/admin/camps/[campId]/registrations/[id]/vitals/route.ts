import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated, notifyCampCriticalVitals } from "@/server/camp-notifications";
import {
  computeVitalsRedFlags,
  mapCampRpcError,
  toCampVitalsDto,
  type CampRegistrationRow,
  type CampVitalsRow,
} from "@/server/camp-service";
import { conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const vitalsSchema = z.object({
  spo2: z.coerce.number().int().min(50).max(100).nullable().optional(),
  weightKg: z.coerce.number().min(2).max(300).nullable().optional(),
  heightCm: z.coerce.number().min(40).max(250).nullable().optional(),
  bpSystolic: z.coerce.number().int().min(50).max(280).nullable().optional(),
  bpDiastolic: z.coerce.number().int().min(30).max(180).nullable().optional(),
  bpReadings: z
    .array(
      z.object({
        systolic: z.coerce.number().int().min(50).max(280),
        diastolic: z.coerce.number().int().min(30).max(180),
      }),
    )
    .max(3)
    .optional(),
  heartRateBpm: z.coerce.number().int().min(25).max(240).nullable().optional(),
  temperatureF: z.coerce.number().min(90).max(110).nullable().optional(),
  sugarMgDl: z.coerce.number().int().min(20).max(700).nullable().optional(),
  sugarType: z.enum(["fasting", "random", "pp"]).nullable().optional(),
  nurseNotes: z.string().trim().max(600).optional().default(""),
  completeVitalsOnly: z.boolean().optional().default(false),
});

/**
 * PUT /api/admin/camps/[campId]/registrations/[id]/vitals
 * Records Free Basic Vitals (SpO2, BP [supports 1–3 reading average], Weight, Instant Sugar, Pulse, Temp),
 * evaluates NEWS2 & critical red flags, and advances status to `vitals_done` when earlier in flow.
 */
export const PUT = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) throw notFound("Camp registration not found");
    const body = await parseBody(req, vitalsSchema);
    const sb = supabaseAdmin();

    const { data: regData } = await sb
      .from("camp_registrations")
      .select("*")
      .eq("id", params.id)
      .eq("camp_id", params.campId)
      .maybeSingle();
    if (!regData) throw notFound("Camp registration not found");
    const reg = regData as CampRegistrationRow;

    if (reg.status === "cancelled") {
      throw conflict("Cannot record vitals on a cancelled registration.", "invalid_state");
    }

    // Average multiple BP readings if provided (matches bedside nurse standard)
    let bpSystolic = body.bpSystolic ?? null;
    let bpDiastolic = body.bpDiastolic ?? null;
    if (body.bpReadings && body.bpReadings.length > 0) {
      bpSystolic = Math.round(body.bpReadings.reduce((s, r) => s + r.systolic, 0) / body.bpReadings.length);
      bpDiastolic = Math.round(body.bpReadings.reduce((s, r) => s + r.diastolic, 0) / body.bpReadings.length);
    }

    const sugarType = body.sugarMgDl != null ? (body.sugarType ?? (reg.fasting_plan === "fasting" ? "fasting" : "random")) : null;

    const redFlags = computeVitalsRedFlags({
      spo2: body.spo2 ?? null,
      weightKg: body.weightKg ?? null,
      bpSystolic,
      bpDiastolic,
      heartRateBpm: body.heartRateBpm ?? null,
      temperatureF: body.temperatureF ?? null,
      sugarMgDl: body.sugarMgDl ?? null,
      sugarType,
    });

    const nowIso = new Date().toISOString();
    const { data: savedVitals, error: vErr } = await sb
      .from("camp_vitals")
      .upsert(
        {
          registration_id: reg.id,
          camp_id: reg.camp_id,
          patient_id: reg.patient_id,
          spo2: body.spo2 ?? null,
          weight_kg: body.weightKg ?? null,
          height_cm: body.heightCm ?? null,
          bp_systolic: bpSystolic,
          bp_diastolic: bpDiastolic,
          heart_rate_bpm: body.heartRateBpm ?? null,
          temperature_f: body.temperatureF ?? null,
          sugar_mg_dl: body.sugarMgDl ?? null,
          sugar_type: sugarType,
          has_red_flag: redFlags.hasRedFlag,
          red_flag_codes: redFlags.redFlagCodes,
          nurse_notes: body.nurseNotes,
          recorded_by: user.id,
          recorded_at: nowIso,
        },
        { onConflict: "registration_id" },
      )
      .select("*")
      .single();
    if (vErr) throw vErr;

    const revivingFromNoShow = reg.status === "no_show";
    const canCompleteVitalsOnly =
      body.completeVitalsOnly &&
      ["confirmed", "checked_in", "vitals_done", "doctor_consulted", "no_show"].includes(reg.status);
    const shouldAdvance =
      canCompleteVitalsOnly || reg.status === "confirmed" || reg.status === "checked_in" || revivingFromNoShow;
    const nextStatus = canCompleteVitalsOnly ? "completed" : shouldAdvance ? "vitals_done" : reg.status;
    const timeline = Array.isArray(reg.timeline) ? [...reg.timeline] : [];
    if (canCompleteVitalsOnly) {
      timeline.push({
        status: "completed",
        at: nowIso,
        by: user.name || "Camp Nurse",
        note: "Free 5-parameter vitals recorded & screening visit completed at camp desk.",
      });
    } else if (shouldAdvance) {
      timeline.push({
        status: "vitals_done",
        at: nowIso,
        by: user.name || "Camp Nurse",
        note: "Free 5-parameter basic vitals recorded",
      });
    }

    const { error: updErr } = await sb
      .from("camp_registrations")
      .update({
        status: nextStatus,
        ...(revivingFromNoShow ? { free_cbc_granted: false } : {}),
        actual_checkin_at: reg.actual_checkin_at ?? nowIso,
        checked_in_by: reg.checked_in_by ?? user.id,
        vitals_recorded_at: nowIso,
        timeline,
        version: (reg.version ?? 1) + 1,
      })
      .eq("id", reg.id);
    if (updErr) {
      const mapped = mapCampRpcError(updErr);
      if (mapped) throw mapped;
      if (updErr.code === "23505") {
        throw conflict("This mobile number already has another active registration for this camp.", "duplicate_registration");
      }
      throw updErr;
    }

    const vitalsDto = toCampVitalsDto(savedVitals as CampVitalsRow);

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: canCompleteVitalsOnly ? "CAMP_VITALS_ONLY_COMPLETED" : "CAMP_VITALS_RECORDED",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: {
        campId: reg.camp_id,
        bookingCode: reg.booking_code,
        hasRedFlag: redFlags.hasRedFlag,
        news2Score: redFlags.news2Score,
        bmi: vitalsDto.bmi,
        bmiRiskBucket: vitalsDto.bmiRiskBucket,
        completeVitalsOnly: canCompleteVitalsOnly,
      },
    });

    void emitCampUpdated({
      campId: reg.camp_id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      status: nextStatus,
      accountUserId: reg.account_user_id,
      reason: canCompleteVitalsOnly ? "vitals_only_complete" : "vitals_recorded",
    });

    if (redFlags.hasRedFlag) {
      void notifyCampCriticalVitals({
        campId: reg.camp_id,
        registrationId: reg.id,
        bookingCode: reg.booking_code,
        alertCode: redFlags.redFlagCodes[0] || "CRITICAL_VITALS",
        news2Score: redFlags.news2Score,
      });
    }

    return json({
      vitals: vitalsDto,
      redFlags,
      status: nextStatus,
    });
  },
  { roles: ["admin", "nurse", "doctor"] },
);
