"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MotionConfig, motion } from "motion/react";
import { CalendarPlus, CircleHelp, ClipboardList, House, UserRound } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { FeedbackTrigger } from "@/components/feedback/feedback-modal";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { UserMenu } from "@/components/user-menu";
import { useNotifications } from "@/lib/socket";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/app", label: "Home", icon: House },
  { href: "/app/book", label: "Book", icon: CalendarPlus },
  { href: "/app/bookings", label: "Bookings", icon: ClipboardList },
  { href: "/app/profile", label: "Profile", icon: UserRound },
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

/**
 * Patient shell. Mobile: top bar + bottom tab bar. Desktop: top bar with
 * inline nav and a centred content column.
 *
 * Booking is one focused task with a bar of its own (price and Continue), so on phones the tab bar
 * steps aside there: one bar at the bottom, and no way out under the thumb beside Continue.
 *
 * The header and the tab bar are direct children of the root on purpose: the report's print styles
 * find them there. `print:hidden` keeps them off paper as well.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const active = activeHref(
    pathname,
    TABS.map((t) => t.href),
  );
  const booking = active === "/app/book";
  useNotifications();
  const headerRef = useScrollPadding("top");
  const tabBarRef = useScrollPadding("bottom");
  const [tabProbe, compactTabs] = useCompactTabs();

  return (
    <div className="flex min-h-dvh flex-col bg-neutral-100 print:bg-transparent">
      <a
        href="#main"
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-2 focus-visible:left-2 focus-visible:z-50 focus-visible:rounded-full focus-visible:bg-card focus-visible:px-4 focus-visible:py-2.5 focus-visible:text-sm focus-visible:font-semibold focus-ring"
      >
        Skip to content
      </a>
      <header ref={headerRef} className="sticky top-0 z-30 border-b border-border/70 bg-card/90 backdrop-blur-md supports-backdrop-filter:bg-card/75 print:hidden">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-4 px-4 md:h-16 md:px-6">
          <Link href="/app" aria-label="Nivar, home" className="flex h-11 items-center rounded-md focus-ring">
            <Logo size="sm" />
          </Link>

          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            {TABS.map((tab) => {
              const isActive = active === tab.href;
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors outline-none focus-ring",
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

          <div className="flex items-center gap-1.5">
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
                { href: "/app/profile", label: "Profile", icon: <UserRound /> },
                { href: "/app/bookings", label: "My bookings", icon: <ClipboardList /> },
                { href: "/app/profile#help", label: "Help", icon: <CircleHelp /> },
              ]}
            />
          </div>
        </div>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className={cn(
          "mx-auto w-full max-w-2xl flex-1 px-4 pt-5 outline-none md:px-6 md:pt-8 md:pb-16",
          booking ? "pb-[calc(1.5rem+env(safe-area-inset-bottom))]" : "pb-[calc(7rem+env(safe-area-inset-bottom))]",
        )}
      >
        {children}
      </main>

      {!booking && (
        <nav
          ref={tabBarRef}
          aria-label="Main"
          className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md rounded-full border border-border bg-card/90 px-1.5 backdrop-blur-md md:hidden print:hidden"
        >
          <div ref={tabProbe} aria-hidden className="invisible absolute inset-x-0 top-0 mx-auto grid h-0 max-w-md grid-cols-4 overflow-hidden">
            {TABS.map((tab) => (
              <span key={tab.href} className="mx-1 block overflow-hidden text-xs font-semibold whitespace-nowrap">
                {tab.label}
              </span>
            ))}
          </div>
          <ul className={cn("mx-auto grid max-w-md grid-cols-4", compactTabs ? "h-12" : "h-16")}>
            {TABS.map((tab) => {
              const isActive = active === tab.href;
              return (
                <li key={tab.href}>
                  <Link
                    href={tab.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "flex h-full flex-col items-center justify-center gap-1 rounded-full text-xs transition-colors outline-none focus-ring focus-visible:-outline-offset-2",
                      isActive ? "font-semibold text-primary" : "font-medium text-muted-foreground active:text-foreground",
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
                    <span className={cn(compactTabs && "sr-only")}>{tab.label}</span>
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
