import { redirect } from "next/navigation";

/**
 * Legacy authenticated `/app/book` route cleanly redirects to the unified guest-first `/book`
 * flow while preserving every query parameter (`package`, `service`, `test`, `services`, `mode`, etc.).
 */
export default async function LegacyAppBookRedirect({ searchParams }: PageProps<"/app/book">) {
  const sp = await searchParams;
  const next = new URLSearchParams();
  for (const [key, value] of Object.entries(sp)) {
    if (Array.isArray(value)) {
      for (const v of value) next.append(key, v);
    } else if (typeof value === "string") {
      next.set(key, value);
    }
  }
  const qs = next.toString();
  redirect(qs ? `/book?${qs}` : "/book");
}
