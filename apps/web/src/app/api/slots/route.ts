import { z } from "zod";
import { errorResponse, json } from "@/server/errors";
import { loadSlotAvailability } from "@/server/slots";
import { dateSchema, parseQuery } from "@/server/validate";

const querySchema = z.object({ date: dateSchema });

/** GET /api/slots?date=YYYY-MM-DD -> { date, slots, fallback? } */
export async function GET(req: Request) {
  try {
    const { date } = parseQuery(req, querySchema);
    return json(await loadSlotAvailability(date));
  } catch (err) {
    return errorResponse(err);
  }
}
