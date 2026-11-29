import { z } from "zod";
import type { Vitals } from "@/lib/types";
import { computeVitalsAverages } from "@/lib/vitals-avg";
import { withAuth } from "@/server/auth";
import { CAPTURE_STATUSES } from "@/server/booking-status";
import { assertAssigned, assertStatusIn, loadForUser, mergeJson, publishBooking } from "@/server/bookings";
import { syncClinicalAlertsForBooking } from "@/server/clinical-alerts";
import { json } from "@/server/errors";
import { parseBody } from "@/server/validate";

const num = (min: number, max: number) => z.number().min(min).max(max);

const bpReadingSchema = z.object({
  systolic: num(50, 260),
  diastolic: num(30, 180),
  arm: z.enum(["left", "right"]).optional(),
  posture: z.enum(["seated", "standing", "supine"]).optional(),
  recordedAt: z.string().min(1).max(64).optional().default(() => new Date().toISOString()),
  discarded: z.boolean().optional(),
});

const scalarReading = (min: number, max: number) =>
  z.object({
    value: num(min, max),
    recordedAt: z.string().min(1).max(64).optional().default(() => new Date().toISOString()),
    note: z.string().trim().max(120).optional(),
    discarded: z.boolean().optional(),
  });

const readingsSchema = z
  .object({
    bp: z.array(bpReadingSchema).max(3).optional(),
    heartRate: z.array(scalarReading(20, 250)).max(3).optional(),
    spo2: z.array(scalarReading(50, 100)).max(3).optional(),
    sugar: z.array(scalarReading(20, 700)).max(3).optional(),
    temperatureF: z.array(scalarReading(90, 110)).max(3).optional(),
    respiratoryRate: z.array(scalarReading(4, 60)).max(3).optional(),
  })
  .partial();

const vitalsSchema = z
  .object({
    bpSystolic: num(50, 260).nullable(),
    bpDiastolic: num(30, 180).nullable(),
    sugar: num(20, 700).nullable(),
    sugarType: z.enum(["fasting", "random", "pp"]).nullable(),
    heartRate: num(20, 250).nullable(),
    spo2: num(50, 100).nullable(),
    temperatureF: num(90, 110).nullable(),
    respiratoryRate: num(4, 60).nullable(),
    consciousness: z.enum(["alert", "confusion", "voice", "pain", "unresponsive"]).nullable(),
    weightKg: num(1, 300).nullable(),
    readings: readingsSchema.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Send at least one vital");

export const PUT = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const body = await parseBody(req, vitalsSchema);
    const booking = await loadForUser(user, params.id);
    assertAssigned(booking, user, "nurse");
    assertStatusIn(booking, CAPTURE_STATUSES, "Recording vitals");

    const nowIso = new Date().toISOString();
    const set: Record<string, unknown> = { recordedAt: nowIso };
    const unset: string[] = [];

    for (const [k, v] of Object.entries(body)) {
      if (k === "readings") continue;
      if (v === null) unset.push(k);
      else if (v !== undefined) set[k] = v;
    }

    // Merge additive multi-reading provenance with existing readings and compute AHA/ESH averages server-side.
    if (body.readings === null) {
      unset.push("readings", "bpReadingCount");
    } else if (body.readings) {
      const mergedReadings = {
        ...(booking.vitals?.readings ?? {}),
        ...body.readings,
      };
      const candidate: Vitals = {
        ...(booking.vitals ?? {}),
        ...(set as Partial<Vitals>),
        readings: mergedReadings,
      };
      const averaged = computeVitalsAverages(candidate);
      set.readings = averaged.readings;

      // Sync averaged top-level scalars for every parameter included in the submitted readings patch
      if (body.readings.bp !== undefined) {
        if (typeof averaged.bpSystolic === "number" && typeof averaged.bpDiastolic === "number") {
          set.bpSystolic = averaged.bpSystolic;
          set.bpDiastolic = averaged.bpDiastolic;
          set.bpReadingCount = averaged.bpReadingCount ?? 0;
        } else {
          unset.push("bpSystolic", "bpDiastolic");
          set.bpReadingCount = 0;
        }
      }
      for (const scalarKey of ["heartRate", "spo2", "sugar", "temperatureF", "respiratoryRate"] as const) {
        if (body.readings[scalarKey] !== undefined) {
          if (typeof averaged[scalarKey] === "number") {
            set[scalarKey] = averaged[scalarKey];
          } else {
            unset.push(scalarKey);
          }
        }
      }
    }

    const updated = await mergeJson(booking, "vitals", set, {
      unset: [...new Set(unset)],
      statuses: CAPTURE_STATUSES,
      action: "Recording vitals",
    });

    // Automatically evaluate NEWS2 + critical red-flag alerts using the averaged scalars
    const alertResult = await syncClinicalAlertsForBooking(updated, { vitals: updated.vitals });
    const latest = await publishBooking(booking.id);

    return json({
      booking: latest,
      alerts: alertResult.createdAlerts,
      news2Score: alertResult.news2Score,
      highestAlertSeverity: alertResult.highestSeverity,
    });
  },
  { roles: ["nurse"] },
);
