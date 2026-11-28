import type { Booking } from "@/lib/types";
import { withAuth } from "@/server/auth";
import { findBookings } from "@/server/bookings";
import { json } from "@/server/errors";
import { todayIST } from "@/server/time";

function statusEnteredAt(booking: Booking, status: string): number {
  const hit = [...(booking.timeline ?? [])].reverse().find((t) => t.status === status);
  return hit?.at ? Date.parse(hit.at) : Date.parse(booking.updatedAt);
}

/**
 * GET /api/doctor/queue
 * 4-Lane prioritized clinical triage queue for the signed-in doctor:
 *  - lane0Stat: active visits with critical clinical alerts or NEWS2 >= 7
 *  - lane1LiveWaiting: visits in `consult` sorted by wait time descending (oldest waiting RN first)
 *  - lane2PreWarm: visits in `assigned | en_route | arrived | testing`
 *  - lane3AsyncSignoff: visits in `reporting` sorted by report SLA deadline
 */
export const GET = withAuth(
  async (req, { user }) => {
    const url = new URL(req.url);
    const doctorId = user.role === "admin" && url.searchParams.get("doctorId") ? url.searchParams.get("doctorId")! : user.id;
    const all = await findBookings({ doctorId });
    const nowMs = Date.now();
    const today = todayIST();

    const active = all.filter((b) => !["completed", "cancelled", "pending_payment", "confirmed"].includes(b.status));
    const completedToday = all.filter((b) => b.status === "completed" && b.scheduledDate === today).length;

    const enrich = (b: Booking) => {
      const enteredAt = statusEnteredAt(b, b.status);
      const waitSec = Math.max(0, Math.floor((nowMs - enteredAt) / 1000));
      return { ...b, waitSec };
    };

    const lane0Stat = active
      .filter((b) => b.highestAlertSeverity === "critical" || (b.news2Score ?? 0) >= 7)
      .map(enrich)
      .sort((a, b) => (b.news2Score ?? 0) - (a.news2Score ?? 0) || b.waitSec - a.waitSec);

    const statIds = new Set(lane0Stat.map((b) => b.id));

    const lane1LiveWaiting = active
      .filter((b) => !statIds.has(b.id) && b.status === "consult")
      .map(enrich)
      .sort((a, b) => b.waitSec - a.waitSec);

    const lane2PreWarm = active
      .filter((b) => !statIds.has(b.id) && ["testing", "arrived", "en_route", "assigned"].includes(b.status))
      .map(enrich)
      .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || a.slot.localeCompare(b.slot));

    const lane3AsyncSignoff = active
      .filter((b) => !statIds.has(b.id) && b.status === "reporting")
      .map(enrich)
      .sort((a, b) => b.waitSec - a.waitSec);

    return json({
      lane0Stat,
      lane1LiveWaiting,
      lane2PreWarm,
      lane3AsyncSignoff,
      summary: {
        statCount: lane0Stat.length,
        liveWaitingCount: lane1LiveWaiting.length,
        preWarmCount: lane2PreWarm.length,
        reportingCount: lane3AsyncSignoff.length,
        completedToday,
      },
    });
  },
  { roles: ["doctor", "admin"] },
);
