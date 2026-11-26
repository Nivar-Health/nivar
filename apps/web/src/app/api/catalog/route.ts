import { loadCatalog } from "@/server/catalog";
import { errorResponse, json } from "@/server/errors";

/** Public catalogue: every service, and the active packages. */
export async function GET() {
  try {
    const data = await loadCatalog();
    return json(data);
  } catch (err) {
    return errorResponse(err);
  }
}
