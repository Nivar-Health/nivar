import { z } from "zod";
import { withAuth } from "@/server/auth";
import { idOf } from "@/server/booking-status";
import { loadForUser } from "@/server/bookings";
import { json } from "@/server/errors";
import { bookingCueToApi, type BookingCueRow } from "@/server/mappers";
import { emitCueCreated, notifyUsers } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const postSchema = z.object({
  message: z.string().trim().min(1, "Enter a message").max(600),
});

/** GET /api/bookings/[id]/cues — private RN <-> Doctor cue history (hidden from customer). */
export const GET = withAuth<{ id: string }>(
  async (_req, { user, params }) => {
    const booking = await loadForUser(user, params.id);
    const { data, error } = await supabaseAdmin()
      .from("booking_cues")
      .select("*")
      .eq("booking_id", booking.id)
      .order("created_at", { ascending: true });
    if (error) throw error;
    return json({ cues: ((data ?? []) as BookingCueRow[]).map(bookingCueToApi) });
  },
  { roles: ["nurse", "doctor", "admin"] },
);

/** POST /api/bookings/[id]/cues — send a private bedside cue between RN and Doctor. */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const { message } = await parseBody(req, postSchema);
    const booking = await loadForUser(user, params.id);

    const { data, error } = await supabaseAdmin()
      .from("booking_cues")
      .insert({
        booking_id: booking.id,
        sender_id: user.id,
        sender_role: user.role,
        sender_name: user.name || user.role,
        message,
      })
      .select("*")
      .single();
    if (error) throw error;

    const cue = bookingCueToApi(data as BookingCueRow);
    await emitCueCreated(cue);

    const counterpart = user.role === "doctor" ? idOf(booking.nurse) : idOf(booking.doctor);
    if (counterpart && counterpart !== user.id) {
      await notifyUsers([counterpart], {
        title: `Cue from ${cue.senderName}`,
        body: `${booking.code}: ${message}`,
        bookingId: booking.id,
      });
    }

    return json({ cue }, 201);
  },
  { roles: ["nurse", "doctor", "admin"] },
);
