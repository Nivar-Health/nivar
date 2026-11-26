import { FALLBACK_PACKAGES, FALLBACK_SERVICES } from "@/lib/fallback-catalog";
import { errorResponse, json } from "@/server/errors";
import { packageToApi, serviceToApi, type PackageRow, type ServiceRow } from "@/server/mappers";
import { hasSupabasePublic, supabasePublic } from "@/server/supabase";

let warnedOfflineDev = false;

function isLocalSupabaseUrl(url: string | undefined): boolean {
  if (!url) return true;
  try {
    const { hostname } = new URL(url);
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return true;
  }
}

function isLocalDevOfflineError(err: unknown): boolean {
  if (process.env.NODE_ENV !== "development") return false;
  if (!hasSupabasePublic()) return true;
  if (!isLocalSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)) return false;
  const text =
    err instanceof Error
      ? `${err.message} ${err.cause instanceof Error ? err.cause.message : ""}`
      : typeof err === "object" && err !== null
        ? JSON.stringify(err)
        : String(err);
  return /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|is not set/i.test(text);
}

/** Public catalogue: every service, and the active packages. */
export async function GET() {
  try {
    if (process.env.NODE_ENV === "development" && !hasSupabasePublic()) {
      return devFallback();
    }
    const sb = supabasePublic();
    const [services, packages] = await Promise.all([
      sb.from("services").select("*").order("sort_order", { ascending: true }).order("code", { ascending: true }),
      sb
        .from("packages")
        .select("*")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("price", { ascending: true }),
    ]);
    if (services.error) throw services.error;
    if (packages.error) throw packages.error;
    return json({
      services: ((services.data ?? []) as ServiceRow[]).map(serviceToApi),
      packages: ((packages.data ?? []) as PackageRow[]).map(packageToApi),
    });
  } catch (err) {
    if (isLocalDevOfflineError(err)) return devFallback();
    return errorResponse(err);
  }
}

function devFallback() {
  if (!warnedOfflineDev) {
    warnedOfflineDev = true;
    console.info("[catalog] Local Supabase is not running — serving static catalog snapshot (run `pnpm setup` for live DB).");
  }
  return json({
    services: FALLBACK_SERVICES,
    packages: FALLBACK_PACKAGES,
    fallback: true,
  });
}
