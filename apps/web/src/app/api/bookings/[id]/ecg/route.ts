import { z } from "zod";
import type { Ecg } from "@/lib/types";
import { withAuth } from "@/server/auth";
import { CAPTURE_STATUSES } from "@/server/booking-status";
import { assertAssigned, assertStatusIn, guardedSet, loadForUser, publishBooking } from "@/server/bookings";
import { syncClinicalAlertsForBooking } from "@/server/clinical-alerts";
import { json } from "@/server/errors";
import { parseBody } from "@/server/validate";

const schema = z.object({
  samples: z.array(z.number().finite()).min(1).max(20000),
  sampleRate: z.number().int().min(50).max(2000).optional().default(250),
  heartRate: z.number().min(20).max(250).optional().default(0),
});

/**
 * PUT /api/bookings/[id]/ecg (Bug #1 Clinical Safety Fix)
 * Stores raw ECG samples + measured heart rate ONLY.
 * NEVER fabricates `"Normal axis, no acute ST-T changes."` — rhythm & interpretation remain
 * null with `doctorSignedOff: false` until the assigned doctor explicitly signs off.
 */
export const PUT = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const b = await parseBody(req, schema);
    const booking = await loadForUser(user, params.id);
    assertAssigned(booking, user, "nurse");
    assertStatusIn(booking, CAPTURE_STATUSES, "Capturing an ECG");

    const ecg: Ecg = {
      samples: b.samples,
      sampleRate: b.sampleRate,
      heartRate: b.heartRate,
      rhythm: null,
      interpretation: null,
      doctorSignedOff: false,
      capturedAt: new Date().toISOString(),
    };

    const updated = await guardedSet(booking, CAPTURE_STATUSES, { ecg }, "Capturing an ECG");
    const alertResult = await syncClinicalAlertsForBooking(updated, { ecg });
    const latest = alertResult.createdAlerts.length ? await publishBooking(booking.id) : updated;

    return json({
      booking: latest,
      alerts: alertResult.createdAlerts,
      news2Score: alertResult.news2Score,
      highestAlertSeverity: alertResult.highestSeverity,
    });
  },
  { roles: ["nurse"] },
);
