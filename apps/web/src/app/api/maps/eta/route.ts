import { z } from "zod";
import { errorResponse, json, tooManyRequests } from "@/server/errors";
import { computeRouteEta } from "@/server/maps";
import { checkSlidingRateLimit, clientIpFromRequest } from "@/server/rx-security";
import { parseBody, parseQuery } from "@/server/validate";

const requiredCoord = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(1, "Required")
    .transform((v, ctx) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < min || n > max) {
        ctx.addIssue({ code: "custom", message: `Must be a number between ${min} and ${max}` });
        return z.NEVER;
      }
      return n;
    });

const getSchema = z.object({
  fromLat: requiredCoord(-90, 90),
  fromLng: requiredCoord(-180, 180),
  toLat: requiredCoord(-90, 90),
  toLng: requiredCoord(-180, 180),
  mode: z.enum(["two_wheeler", "drive"]).optional().default("two_wheeler"),
});

const postSchema = z.object({
  from: z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180) }),
  to: z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180) }),
  mode: z.enum(["two_wheeler", "drive"]).optional().default("two_wheeler"),
});

/** GET /api/maps/eta?fromLat=&fromLng=&toLat=&toLng=&mode=two_wheeler */
export async function GET(req: Request) {
  try {
    const ip = clientIpFromRequest(req);
    const rl = checkSlidingRateLimit(`maps:eta:${ip}`, { limit: 90, windowMs: 60_000 });
    if (!rl.allowed) throw tooManyRequests("Too many ETA requests", "rate_limited");

    const q = parseQuery(req, getSchema);
    const eta = await computeRouteEta(
      { lat: q.fromLat, lng: q.fromLng },
      { lat: q.toLat, lng: q.toLng },
      q.mode,
    );
    return json(eta);
  } catch (err) {
    return errorResponse(err);
  }
}

/** POST /api/maps/eta { from: { lat, lng }, to: { lat, lng }, mode? } */
export async function POST(req: Request) {
  try {
    const ip = clientIpFromRequest(req);
    const rl = checkSlidingRateLimit(`maps:eta:${ip}`, { limit: 90, windowMs: 60_000 });
    if (!rl.allowed) throw tooManyRequests("Too many ETA requests", "rate_limited");

    const body = await parseBody(req, postSchema);
    const eta = await computeRouteEta(body.from, body.to, body.mode);
    return json(eta);
  } catch (err) {
    return errorResponse(err);
  }
}
