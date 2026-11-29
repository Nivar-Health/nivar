import { z } from "zod";
import { getBedsideAction } from "@/lib/bedside-actions";
import { withAuth } from "@/server/auth";
import { idOf } from "@/server/booking-status";
import { loadForUser } from "@/server/bookings";
import { badRequest, json } from "@/server/errors";
import { bookingCueToApi, type BookingCueRow } from "@/server/mappers";
import { emitCueCreated, notifyUsers } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const postSchema = z.object({
  message: z.string().trim().max(600).optional(),
  cueType: z.enum(["chat", "bedside_action"]).optional().default("chat"),
  actionCode: z.string().trim().max(64).optional(),
});

/** GET /api/bookings/[id]/cues — private RN <-> Doctor cue & bedside-action history (hidden from customer). */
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

/** POST /api/bookings/[id]/cues — send a private chat cue or structured Doctor -> RN bedside action. */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const { message: rawMessage, cueType, actionCode } = await parseBody(req, postSchema);
    const booking = await loadForUser(user, params.id);

    const preset = actionCode ? getBedsideAction(actionCode) : null;
    const message = (rawMessage?.trim() || (preset ? `${preset.title}: ${preset.rnInstruction}` : "")).trim();
    if (!message) throw badRequest("Enter a message or select a bedside action", "validation_error");

    const isAction = cueType === "bedside_action" || Boolean(preset);
    const { data, error } = await supabaseAdmin()
      .from("booking_cues")
      .insert({
        booking_id: booking.id,
        sender_id: user.id,
        sender_role: user.role,
        sender_name: user.name || user.role,
        message,
        cue_type: isAction ? "bedside_action" : "chat",
        action_code: preset?.code ?? (isAction ? actionCode ?? null : null),
        action_status: isAction ? "pending" : null,
      })
      .select("*")
      .single();
    if (error) throw error;

    const cue = bookingCueToApi(data as BookingCueRow);
    await emitCueCreated(cue);

    const counterpart = user.role === "doctor" ? idOf(booking.nurse) : idOf(booking.doctor);
    if (counterpart && counterpart !== user.id) {
      const isUrgent = preset?.urgency === "stat";
      await notifyUsers([counterpart], {
        title: isAction ? `Bedside request from ${cue.senderName}` : `Cue from ${cue.senderName}`,
        body: `${booking.code}: ${preset ? preset.title : message}`,
        bookingId: booking.id,
        priority: isUrgent ? "stat" : "action",
        category: "cue",
        metadata: { cueId: cue.id, cueType: cue.cueType, actionCode: cue.actionCode },
      });
    }

    return json({ cue }, 201);
  },
  { roles: ["nurse", "doctor", "admin"] },
);
