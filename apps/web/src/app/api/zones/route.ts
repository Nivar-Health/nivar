import { errorResponse, json } from "@/server/errors";
import { loadServiceZones } from "@/server/zones";

/** GET /api/zones?activeOnly=true -> public list of Nivar Bengaluru service zones. */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const activeOnly = url.searchParams.get("activeOnly") === "true";
    const result = await loadServiceZones({ activeOnly });
    return json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
