import { z } from "zod";
import { errorResponse, json, tooManyRequests } from "@/server/errors";
import { searchPlacesAutocomplete } from "@/server/maps";
import { checkSlidingRateLimit, clientIpFromRequest } from "@/server/rx-security";
import { parseQuery } from "@/server/validate";

const querySchema = z.object({
  q: z.string().trim().max(160).optional().default(""),
  sessionToken: z.string().trim().max(120).optional(),
});

/** GET /api/maps/autocomplete?q=&sessionToken= — Bengaluru-biased address suggestions with zero-key fallback. */
export async function GET(req: Request) {
  try {
    const ip = clientIpFromRequest(req);
    const rl = checkSlidingRateLimit(`maps:ac:${ip}`, { limit: 60, windowMs: 60_000 });
    if (!rl.allowed) {
      throw tooManyRequests("Too many address lookups. Please wait a moment.", "rate_limited");
    }

    const { q, sessionToken } = parseQuery(req, querySchema);
    const result = await searchPlacesAutocomplete(q, sessionToken);
    return json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
