import { NextResponse, type NextRequest } from "next/server";
import { bookingEnabled } from "@/lib/features";

/**
 * - Always redirects legacy `/app/book` to the public guest-first `/book` route (preserving all query params)
 *   so unauthenticated deep links never bounce through `/login` before reaching `/book`.
 * - Leaves `/book` and `/reports/shared/*` publicly accessible.
 * - When `NEXT_PUBLIC_BOOKING_ENABLED=false`, redirects `/login` and `/app/*` back to `/`.
 */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path === "/app/book" || path === "/app/book/") {
    const dest = new URL("/book", request.url);
    dest.search = request.nextUrl.search;
    return NextResponse.redirect(dest);
  }
  if (bookingEnabled) return NextResponse.next();
  return NextResponse.redirect(new URL("/", request.url));
}

export const config = {
  matcher: ["/login", "/app", "/app/:path*"],
};
