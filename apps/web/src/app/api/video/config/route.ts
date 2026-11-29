import { z } from "zod";
import { withAuth } from "@/server/auth";
import { loadForUser } from "@/server/bookings";
import { json } from "@/server/errors";
import { parseQuery, uuidSchema } from "@/server/validate";
import { resolveVideoConfig } from "@/server/video";

const querySchema = z.object({
  bookingId: uuidSchema.optional(),
});

/**
 * GET /api/video/config?bookingId=<uuid>
 * Returns dynamic ICE servers (Cloudflare Realtime TURN / custom TURN / STUN fallback)
 * and LiveKit room JWT credentials when LiveKit env vars are configured.
 */
export const GET = withAuth(async (req, { user }) => {
  const { bookingId } = parseQuery(req, querySchema);
  if (bookingId) {
    await loadForUser(user, bookingId);
  }

  const config = await resolveVideoConfig({
    bookingId: bookingId ?? null,
    userId: user.id,
    userName: user.name || user.role,
    userRole: user.role,
  });

  return json(config);
});
