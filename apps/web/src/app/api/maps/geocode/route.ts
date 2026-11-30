import { z } from "zod";
import { badRequest, errorResponse, json, tooManyRequests } from "@/server/errors";
import { geocodePlace } from "@/server/maps";
import { checkSlidingRateLimit, clientIpFromRequest } from "@/server/rx-security";
import { parseQuery } from "@/server/validate";

const optionalCoord = (min: number, max: number) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < min || n > max) {
        ctx.addIssue({ code: "custom", message: `Must be a number between ${min} and ${max}` });
        return z.NEVER;
      }
      return n;
    });

const querySchema = z
  .object({
    placeId: z.string().trim().max(256).optional(),
    address: z.string().trim().max(240).optional(),
    lat: optionalCoord(-90, 90),
    lng: optionalCoord(-180, 180),
    sessionToken: z.string().trim().max(120).optional(),
  })
  .refine((q) => (q.lat === undefined) === (q.lng === undefined), {
    message: "Both lat and lng must be provided together",
  });

/**
 * GET /api/maps/geocode?placeId=&address=&lat=&lng=&sessionToken=
 * Resolves a Google Place ID, Indian address, or lat/lng coordinate pair into a DIGIPIN-enriched GeocodeResult.
 */
export async function GET(req: Request) {
  try {
    const ip = clientIpFromRequest(req);
    const rl = checkSlidingRateLimit(`maps:geo:${ip}`, { limit: 45, windowMs: 60_000 });
    if (!rl.allowed) {
      throw tooManyRequests("Too many address lookups. Please wait a moment.", "rate_limited");
    }

    const q = parseQuery(req, querySchema);
    const placeId = q.placeId || undefined;
    const address = q.address || undefined;
    const sessionToken = q.sessionToken || undefined;
    const hasCoords = q.lat !== undefined && q.lng !== undefined;

    if (!placeId && !address && !hasCoords) {
      throw badRequest("Provide placeId, address, or lat & lng", "validation_error");
    }

    const result = await geocodePlace({
      placeId,
      address,
      lat: q.lat,
      lng: q.lng,
      sessionToken,
    });

    return json({ result });
  } catch (err) {
    return errorResponse(err);
  }
}
