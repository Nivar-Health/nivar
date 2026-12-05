"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MotionConfig, motion } from "motion/react";
import {
  CalendarPlus,
  CircleHelp,
  ClipboardList,
  House,
  Stethoscope,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { FeedbackTrigger } from "@/components/feedback/feedback-modal";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { UserMenu } from "@/components/user-menu";
import { homePathForRole, useAuth } from "@/lib/auth";
import { bookingEnabled, campPilotMode } from "@/lib/features";
import { useNotifications } from "@/lib/socket";
import { cn } from "@/lib/utils";

interface PatientTab {
  href: string;
  label: string;
  mobileLabel?: string;
  icon: LucideIcon;
  matchPrefixes?: readonly string[];
}

const PATIENT_TABS: readonly PatientTab[] = campPilotMode
  ? [
      { href: "/app", label: "Home", icon: House },
      {
        href: "/camp",
        label: "Health Camp",
        mobileLabel: "Camp",
        icon: Stethoscope,
        matchPrefixes: ["/camp", "/book", "/app/book"],
      },
      {
        href: "/app/bookings",
        label: "My Bookings",
        mobileLabel: "Bookings",
        icon: ClipboardList,
        matchPrefixes: ["/app/bookings", "/app/camp"],
      },
      { href: "/app/profile", label: "Profile", icon: UserRound },
    ]
  : [
      { href: "/app", label: "Home", icon: House },
      {
        href: "/book",
        label: "Book",
        icon: CalendarPlus,
        matchPrefixes: ["/book", "/app/book", "/camp"],
      },
      {
        href: "/app/bookings",
        label: "My Bookings",
        mobileLabel: "Bookings",
        icon: ClipboardList,
        matchPrefixes: ["/app/bookings", "/app/camp"],
      },
      { href: "/app/profile", label: "Profile", icon: UserRound },
    ];

const GUEST_LINKS = [
  { href: "/", label: "Home", exact: true },
  { href: "/camp/salarpuria-sanctity", label: "Health Camp", matchPrefix: "/camp" },
  { href: "/book", label: "Home Visits", matchPrefix: "/book" },
] as const;

/** Picks the most specific nav href that matches the current path. */
export function activeHref(pathname: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    if (pathname === href || pathname.startsWith(`${href}/`)) {
      if (!best || href.length > best.length) best = href;
    }
  }
  return best;
}

/** Resolves which patient nav tab owns `pathname`, supporting cross-route prefixes like `/book` and `/app/camp/*`. */
function activePatientTab(pathname: string, tabs: readonly PatientTab[]): string | null {
  let bestHref: string | null = null;
  let bestLen = -1;
  for (const tab of tabs) {
    const candidates = [tab.href, ...(tab.matchPrefixes ?? [])];
    for (const prefix of candidates) {
      if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
        if (prefix.length > bestLen) {
          bestLen = prefix.length;
          bestHref = tab.href;
        }
      }
    }
  }
  return bestHref;
}

/**
 * A ref for a fixed bar: tells the browser how much of the window the bar covers, so a field reached
 * with Tab is never left underneath it. A bar that is hidden (display: none) or back in the page's
 * flow covers nothing.
 */
export function useScrollPadding(edge: "top" | "bottom") {
  return useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      const root = document.documentElement.style;
      const prop = edge === "top" ? "scrollPaddingTop" : "scrollPaddingBottom";
      const set = () => {
        const r = el.getBoundingClientRect();
        const pinned = ["fixed", "sticky"].includes(getComputedStyle(el).position);
        const covered = !pinned || r.height === 0 ? 0 : edge === "top" ? r.bottom : window.innerHeight - r.top;
        root[prop] = covered > 0 ? `${Math.ceil(covered) + 8}px` : "";
      };
      set();
      const observer = new ResizeObserver(set);
      observer.observe(el);
      window.addEventListener("resize", set);
      return () => {
        observer.disconnect();
        window.removeEventListener("resize", set);
        root[prop] = "";
      };
    },
    [edge],
  );
}

/**
 * True while a tab's label no longer fits its cell on one line (large text, narrow phone). Each label
 * is set, hidden, in a copy of the bar's grid at the current tab's weight; a resize of any of them
 * (font size, width) checks again. The bar then shows its icons alone and keeps the words as names.
 */
function useCompactTabs() {
  const probe = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const box = probe.current;
    if (!box) return;
    const words = Array.from(box.children) as HTMLElement[];
    const check = () => setCompact(words.some((el) => el.scrollWidth > el.clientWidth + 0.5));
    const observer = new ResizeObserver(check);
    for (const el of words) observer.observe(el);
    check();
    return () => observer.disconnect();
  }, []);
  return [probe, compact] as const;
}

/** Subscribes to live patient notification toasts only when signed in as a customer. */
function CustomerNotificationStream() {
  useNotifications();
  return null;
}

export interface AdaptivePatientShellProps {
  children: ReactNode;
  /** Content container max-width (`"2xl"` inside `/app/*`, `"5xl"` or `"6xl"` for camp & booking flows). */
  maxWidth?: "2xl" | "5xl" | "6xl";
  /**
   * Hide the mobile bottom tab dock when a page renders its own fixed bottom checkout/CTA bar.
   * The top navigation bar ALWAYS stays mounted and consistent.
   */
  hideBottomNav?: boolean;
  /** Optional pill shown beside the logo for signed-out guests on `/book` or `/camp/*`. */
  guestBadge?: string;
  /** Extra classes merged onto `<main>`. */
  mainClassName?: string;
  /** Internal flag used by `AppShell` inside `(product)/app/layout.tsx` (already behind `RequireRole`). */
  assumeCustomer?: boolean;
}

const MAX_WIDTH_CLASS: Record<NonNullable<AdaptivePatientShellProps["maxWidth"]>, string> = {
  "2xl": "max-w-2xl",
  "5xl": "max-w-5xl",
  "6xl": "max-w-6xl",
};

/**
 * Unified Patient & Public-Product Shell used across `/app/*`, `/book`, and `/camp/*`.
 *
 * - Signed-in customers ALWAYS keep the exact same top navigation bar (`Home`, `Health Camp` / `Book`,
 *   `My Bookings`, `Profile`, Feedback, NotificationBell, UserMenu) and mobile bottom dock so
 *   navigating from Home -> Book or Health Camp never makes the top nav disappear.
 * - Signed-out guests on `/book` and `/camp/*` get a visually matched sticky header with direct
 *   links (`Home`, `Health Camp`, `Home Visits`) and a `Sign in` button preserving `?next=`.
 * - Direct-child `<header>` and `<nav>` layout is preserved for `medical-report.tsx` `@media print`.
 */
export function AdaptivePatientShell({
  children,
  maxWidth = "6xl",
  hideBottomNav = false,
  guestBadge,
  mainClassName,
  assumeCustomer = false,
}: AdaptivePatientShellProps) {
  const pathname = usePathname() || "/";
  const { user } = useAuth();
  const isCustomer = assumeCustomer || user?.role === "customer";
  const isStaff = Boolean(!assumeCustomer && user && user.role !== "customer");

  const active = activePatientTab(pathname, PATIENT_TABS);
  const headerRef = useScrollPadding("top");
  const tabBarRef = useScrollPadding("bottom");
  const [tabProbe, compactTabs] = useCompactTabs();
  const showBottomDock = isCustomer && !hideBottomNav;

  const loginHref =
    pathname && pathname !== "/" ? `/login?next=${encodeURIComponent(pathname)}` : "/login";

  return (
    <div className="flex min-h-dvh flex-col bg-neutral-100 text-foreground print:bg-transparent">
      {isCustomer && <CustomerNotificationStream />}

      <a
        href="#main"
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-2 focus-visible:left-2 focus-visible:z-50 focus-visible:rounded-full focus-visible:bg-card focus-visible:px-4 focus-visible:py-2.5 focus-visible:text-sm focus-visible:font-semibold focus-ring"
      >
        Skip to content
      </a>

      <header
        ref={headerRef}
        className="sticky top-0 z-30 border-b border-border/70 bg-card/90 backdrop-blur-md supports-backdrop-filter:bg-card/75 print:hidden"
      >
        <div
          className={cn(
            "mx-auto flex h-14 w-full items-center justify-between gap-3 px-4 md:h-16 md:px-6",
            maxWidth === "6xl" ? "max-w-6xl" : "max-w-5xl",
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href={isCustomer ? "/app" : "/"}
              aria-label="Nivar Health, home"
              className="flex h-11 shrink-0 items-center rounded-md focus-ring"
            >
              <Logo size="sm" />
            </Link>
            {!isCustomer && guestBadge && (
              <>
                <span className="hidden h-5 w-px bg-border sm:block" aria-hidden />
                <span className="hidden truncate text-sm font-medium text-muted-foreground sm:inline">
                  {guestBadge}
                </span>
              </>
            )}
          </div>

          {isCustomer ? (
            <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
              {PATIENT_TABS.map((tab) => {
                const isActive = active === tab.href;
                return (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-ring",
                      isActive
                        ? "bg-accent font-semibold text-primary"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <tab.icon className="size-4" aria-hidden />
                    {tab.label}
                  </Link>
                );
              })}
            </nav>
          ) : (
            <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
              {GUEST_LINKS.map((item) => {
                const isActive =
                  "exact" in item && item.exact
                    ? pathname === item.href
                    : "matchPrefix" in item &&
                      (pathname === item.matchPrefix || pathname.startsWith(`${item.matchPrefix}/`));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "inline-flex h-10 items-center rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-ring",
                      isActive
                        ? "bg-accent font-semibold text-primary"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          )}

          <div className="flex shrink-0 items-center gap-1.5">
            {isCustomer ? (
              <>
                <FeedbackTrigger
                  variant="compact"
                  source="patient_app"
                  authenticated
                  iconOnlyOnMobile
                  label="Feedback"
                />
                <NotificationBell />
                <UserMenu
                  links={[
                    { href: "/app", label: "Home", icon: <House /> },
                    ...(campPilotMode
                      ? [{ href: "/camp/salarpuria-sanctity", label: "Health Camp", icon: <Stethoscope /> }]
                      : [{ href: "/book", label: "Book a visit", icon: <CalendarPlus /> }]),
                    { href: "/app/bookings", label: "My bookings", icon: <ClipboardList /> },
                    { href: "/app/profile", label: "Profile", icon: <UserRound /> },
                    { href: "/app/profile#help", label: "Help", icon: <CircleHelp /> },
                  ]}
                />
              </>
            ) : isStaff && user ? (
              <>
                <Link
                  href={homePathForRole(user.role)}
                  className="inline-flex h-10 items-center rounded-full border border-border bg-background px-3.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-ring"
                >
                  Staff portal
                </Link>
                <UserMenu links={[{ href: homePathForRole(user.role), label: "Staff portal", icon: <House /> }]} />
              </>
            ) : (
              <>
                {!pathname.startsWith("/camp") && (
                  <Link
                    href="/camp/salarpuria-sanctity"
                    className="inline-flex h-10 items-center rounded-full bg-aqua px-3.5 text-xs font-semibold text-primary transition-colors hover:bg-aqua-2 focus-ring md:hidden"
                  >
                    Health Camp
                  </Link>
                )}
                {bookingEnabled && (
                  <Link
                    href={loginHref}
                    className="inline-flex h-10 items-center rounded-full border border-border bg-background px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-ring"
                  >
                    Sign in
                  </Link>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className={cn(
          "mx-auto w-full flex-1 px-4 pt-5 outline-none md:px-6 md:pt-8 md:pb-16",
          MAX_WIDTH_CLASS[maxWidth],
          showBottomDock
            ? "pb-[calc(7rem+env(safe-area-inset-bottom))]"
            : "pb-[calc(2rem+env(safe-area-inset-bottom))]",
          mainClassName,
        )}
      >
        {children}
      </main>

      {showBottomDock && (
        <nav
          ref={tabBarRef}
          aria-label="Main"
          className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md rounded-full border border-border bg-card/90 px-1.5 backdrop-blur-md md:hidden print:hidden"
        >
          <div
            ref={tabProbe}
            aria-hidden
            className="invisible absolute inset-x-0 top-0 mx-auto grid h-0 max-w-md grid-cols-4 overflow-hidden"
          >
            {PATIENT_TABS.map((tab) => (
              <span key={tab.href} className="mx-1 block overflow-hidden text-xs font-semibold whitespace-nowrap">
                {tab.mobileLabel ?? tab.label}
              </span>
            ))}
          </div>
          <ul className={cn("mx-auto grid max-w-md grid-cols-4", compactTabs ? "h-12" : "h-16")}>
            {PATIENT_TABS.map((tab) => {
              const isActive = active === tab.href;
              const shortLabel = tab.mobileLabel ?? tab.label;
              return (
                <li key={tab.href}>
                  <Link
                    href={tab.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "flex h-full flex-col items-center justify-center gap-1 rounded-full text-xs transition-colors outline-none focus-ring focus-visible:-outline-offset-2",
                      isActive
                        ? "font-semibold text-primary"
                        : "font-medium text-muted-foreground active:text-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "relative grid h-7 w-14 max-w-full place-items-center rounded-full transition-colors",
                        isActive && "text-primary-foreground",
                      )}
                    >
                      {/* One pill shared by the four tabs, so it slides to the tab you open. */}
                      {isActive && (
                        <MotionConfig reducedMotion="user">
                          <motion.span
                            layoutId="dock-pill"
                            transition={{ type: "spring", stiffness: 420, damping: 34 }}
                            className="absolute inset-0 rounded-full bg-primary"
                          />
                        </MotionConfig>
                      )}
                      <tab.icon className="relative size-5" strokeWidth={isActive ? 2.25 : 2} aria-hidden />
                    </span>
                    <span className={cn(compactTabs && "sr-only")}>{shortLabel}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </div>
  );
}

/**
 * Authenticated Patient shell used in `(product)/app/layout.tsx`.
 * Delegates directly to `AdaptivePatientShell` so `/app/*`, `/book`, and `/camp/*` share one
 * identical top nav bar and zero chrome ever disappears across navigation.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <AdaptivePatientShell assumeCustomer maxWidth="2xl">
      {children}
    </AdaptivePatientShell>
  );
}
