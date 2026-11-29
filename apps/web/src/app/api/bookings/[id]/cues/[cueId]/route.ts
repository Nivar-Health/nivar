import { z } from "zod";
import { getBedsideAction } from "@/lib/bedside-actions";
import { withAuth } from "@/server/auth";
import { idOf } from "@/server/booking-status";
import { loadForUser } from "@/server/bookings";
import { json, notFound } from "@/server/errors";
import { bookingCueToApi, type BookingCueRow } from "@/server/mappers";
import { emitCueUpdated, notifyUsers } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patchSchema = z.object({
  actionStatus: z.enum(["pending", "done", "dismissed"]),
});

/**
 * PATCH /api/bookings/[id]/cues/[cueId]
 * Marks a Doctor -> Nurse bedside action suggestion as `done` or `dismissed`,
 * broadcasts `cue:updated` on `booking:<id>`, and notifies the Doctor when RN completes it.
 */
export const PATCH = withAuth<{ id: string; cueId: string }>(
  async (req, { user, params }) => {
    if (!UUID.test(params.cueId)) throw notFound("Cue not found");
    const { actionStatus } = await parseBody(req, patchSchema);
    const booking = await loadForUser(user, params.id);

    const nowIso = new Date().toISOString();
    const patch =
      actionStatus === "pending"
        ? { action_status: "pending", completed_at: null, completed_by: null }
        : { action_status: actionStatus, completed_at: nowIso, completed_by: user.id };

    const { data, error } = await supabaseAdmin()
      .from("booking_cues")
      .update(patch)
      .eq("id", params.cueId)
      .eq("booking_id", booking.id)
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw notFound("Cue not found");

    const cue = bookingCueToApi(data as BookingCueRow);
    await emitCueUpdated(cue);

    const doctorId = idOf(booking.doctor);
    if (actionStatus === "done" && user.role === "nurse" && doctorId && doctorId !== user.id) {
      const preset = getBedsideAction(cue.actionCode);
      await notifyUsers([doctorId], {
        title: `Bedside action done · ${booking.code}`,
        body: `${user.name || "Nurse"} completed: ${preset ? preset.title : cue.message}`,
        bookingId: booking.id,
        priority: "action",
        category: "cue",
        metadata: { cueId: cue.id, actionCode: cue.actionCode, actionStatus },
      });
    }

    return json({ cue });
  },
  { roles: ["nurse", "doctor", "admin"] },
);
