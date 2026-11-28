import { z } from "zod";
import { errorResponse, json } from "@/server/errors";
import { parseBody } from "@/server/validate";
import { checkServiceability } from "@/server/zones";

const schema = z.object({
  pincode: z.string().trim().max(12).optional().nullable(),
  area: z.string().trim().max(120).optional().nullable(),
  locality: z.string().trim().max(120).optional().nullable(),
  lat: z.number().finite().min(-90).max(90).optional().nullable(),
  lng: z.number().finite().min(-180).max(180).optional().nullable(),
});

/**
 * POST /api/zones/check
 * Evaluates hyperlocal Bengaluru serviceability with border-pincode precision:
 * returns `{ serviceable, zone, reason, mode: 'instant' | 'border_confirmed' | 'border_needs_location' | 'waitlist' }`.
 */
export async function POST(req: Request) {
  try {
    const body = await parseBody(req, schema);
    const result = await checkServiceability(body);
    return json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
