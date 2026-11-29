import { z } from "zod";
import { errorResponse, json, tooManyRequests } from "@/server/errors";
import { computeRouteEta } from "@/server/maps";
import { checkSlidingRateLimit, clientIpFromRequest } from "@/server/rx-security";
import { parseBody, parseQuery } from "@/server/validate";

const getSchema = z.object({
  fromLat: z.coerce.number().min(-90).max(90),
  fromLng: z.coerce.number().min(-180).max(180),
  toLat: z.coerce.number().min(-90).max(90),
  toLng: z.coerce.number().min(-180).max(180),
  mode: z.enum(["two_wheeler", "drive"]).optional().default("two_wheeler"),
});

const postSchema = z.object({
  from: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  to: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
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
