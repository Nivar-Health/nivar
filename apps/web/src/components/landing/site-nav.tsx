"use client";

import { Dialog } from "@base-ui/react/dialog";
import { CalendarCheck2, MapPin, Stethoscope, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { Logo } from "@/components/brand/logo";
import { bookingEnabled, campPilotMode } from "@/lib/features";
import { SITE } from "@/lib/site-facts";
import { cn } from "@/lib/utils";
import { MenuGlyph } from "./bar-icons";
import { BottomBar, modified } from "./bottom-bar";
import { useChromeSignals } from "./chrome-signals";
import { EMERGENCY_TEL_LABEL, isEmergencyNumber } from "./emergency-tel";
import { MotionToggle } from "./motion-toggle";
import {
  arrivedAt,
  focusLanding,
  hopTowards,
  keepRouterState,
  motionOff,
  replaceHash,
  restoreInstantly,
} from "./page-history";
import { buttonClass } from "./primitives";
import { TOOL_ENABLED, TOOL_LABEL, TOOL_ORDER } from "./take-a-minute/config";
import { openTakeAMinute, prefetchTakeAMinute } from "./take-a-minute/open";
import { Pearl } from "./take-a-minute/pearl";
import { WhatsAppIcon, WhatsAppLink, whatsappHref } from "./whatsapp";
import "./site-nav.css";

type SectionItem = { id: string; label: string; route?: undefined };
type RouteItem = { route: string; label: string; id?: undefined };
type SheetItem = SectionItem | RouteItem;

const LINKS: readonly SectionItem[] = [
  { id: "services", label: "Services" },
  { id: "how-it-works", label: "How it works" },
  { id: "nurses", label: "Your nurse" },
  { id: "check-ups", label: "Check-ups" },
  { id: "faq", label: "Questions" },
];

/** The sheet has room for every section in the page's order plus Society Health Camp and Health guide. */
const SHEET_LINKS: readonly SheetItem[] = [
  ...(campPilotMode ? [{ route: "/camp", label: "Society Health Camp" } as const] : []),
  { id: "services", label: "Services" },
  { id: "how-it-works", label: "How it works" },
  { id: "nurses", label: "Your nurse" },
  { id: "compare", label: "How we compare" },
  { id: "check-ups", label: "Check-ups" },
  { id: "faq", label: "Questions" },
  { route: "/health-guide", label: "Health guide" },
];

/** The desktop link each section marks. Compare is the second half of "Your nurse". */
const LINK_FOR: Readonly<Record<string, string>> = {
  services: "services",
  "how-it-works": "how-it-works",
  nurses: "nurses",
  compare: "nurses",
  "check-ups": "check-ups",
  faq: "faq",
};

/** What "Take a minute" opens, for its accessible name: the tools that are on, by their current names. */
const MINUTE_NAME = `Take a minute: ${TOOL_ORDER.filter((id) => TOOL_ENABLED[id])
  .map((id) => TOOL_LABEL[id])
  .join(", ")}`;

/** Input that means the visitor has taken the scroll back. */
const TAKEOVER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

type Hold = (id: string, onSettled?: () => void, arrived?: () => boolean) => void;

function useCurrentSection(isHome: boolean): { current: string | null; jumpTo: (hash: `#${string}`) => boolean } {
  const [current, setCurrent] = useState<string | null>(isHome ? "top" : null);
  const holdRef = useRef<Hold>(() => {});

  useEffect(() => {
    if (!isHome) return;
    keepRouterState();
    const main = document.getElementById("main");
    if (!main || typeof IntersectionObserver === "undefined") return;
    let sections: HTMLElement[] = [];
    const inBand = new Set<Element>();
    const pick = () => {
      if (window.scrollY < 40) return "top";
      return sections.find((s) => inBand.has(s))?.id ?? null;
    };
    const pickNow = () => {
      if (window.scrollY < 40) return "top";
      const top = window.innerHeight * 0.4;
      const bottom = window.innerHeight * 0.45;
      return (
        sections.find((s) => {
          const r = s.getBoundingClientRect();
          return r.top < bottom && r.bottom > top;
        })?.id ?? null
      );
    };
    let held = false;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) inBand.add(e.target);
          else inBand.delete(e.target);
        }
        if (!held) setCurrent(pick());
      },
      { rootMargin: "-40% 0px -55% 0px" },
    );
    const collect = () => {
      io.disconnect();
      inBand.clear();
      sections = Array.from(main.querySelectorAll<HTMLElement>(":scope > section[id]"));
      sections.forEach((s) => io.observe(s));
    };
    collect();
    const mo = new MutationObserver(collect);
    mo.observe(main, { childList: true });

    let stopHold: (() => void) | null = null;
    const hold: Hold = (id, onSettled, arrived) => {
      stopHold?.();
      held = true;
      setCurrent(id);
      let idle = 0;
      let cap = 0;
      const stop = () => {
        held = false;
        stopHold = null;
        window.clearTimeout(idle);
        window.clearTimeout(cap);
        window.removeEventListener("scroll", settle);
        window.removeEventListener("scrollend", onScrollEnd);
        TAKEOVER.forEach((type) => window.removeEventListener(type, takeOver, true));
      };
      const takeOver = () => {
        stop();
        setCurrent(pickNow());
      };
      const end = () => {
        takeOver();
        onSettled?.();
      };
      const onScrollEnd = () => {
        if (arrived?.() ?? true) end();
      };
      const settle = () => {
        window.clearTimeout(idle);
        idle = window.setTimeout(end, 250);
      };
      settle();
      cap = window.setTimeout(end, 2500);
      window.addEventListener("scroll", settle, { passive: true });
      window.addEventListener("scrollend", onScrollEnd);
      TAKEOVER.forEach((type) => window.addEventListener(type, takeOver, { capture: true, passive: true }));
      stopHold = stop;
    };
    holdRef.current = hold;

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || modified(e) || !(e.target instanceof Element)) return;
      const link = e.target.closest<HTMLAnchorElement>('a[href^="#"]');
      const target = link && link.hash.length > 1 ? document.getElementById(link.hash.slice(1)) : null;
      if (!target) return;
      const section = target.closest<HTMLElement>("main > section[id]");
      if (section && sections.includes(section)) hold(section.id, undefined, () => arrivedAt(target));
      requestAnimationFrame(() => hopTowards(target));
    };
    document.addEventListener("click", onClick);
    const stopRestoring = restoreInstantly();

    return () => {
      document.removeEventListener("click", onClick);
      stopRestoring();
      stopHold?.();
      mo.disconnect();
      io.disconnect();
    };
  }, [isHome]);

  const jumpTo = useCallback((hash: `#${string}`): boolean => {
    const target = document.getElementById(hash.slice(1));
    if (!target) return false;
    const section = target.closest<HTMLElement>("main > section[id]");
    const isTop = hash === "#top";
    const settled = () => {
      if (location.hash !== hash) replaceHash(hash);
      focusLanding(target);
    };
    if (section) holdRef.current(section.id, settled, () => (isTop ? window.scrollY <= 2 : arrivedAt(target)));
    replaceHash(hash);
    if (isTop) {
      if (motionOff()) {
        window.scrollTo({ top: 0, behavior: "instant" });
      } else if (window.scrollY > window.innerHeight * 1.5) {
        window.scrollTo({ top: 120, behavior: "instant" });
        requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
      } else {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } else if (!hopTowards(target)) {
      target.scrollIntoView({ block: "start", behavior: motionOff() ? "instant" : "auto" });
    }
    if (!section) requestAnimationFrame(settled);
    return true;
  }, []);

  return { current: isHome ? current : null, jumpTo };
}

/** The links' inline padding: the bar spans the label, not the pill. */
const LINK_PAD = 14;
/** Where the desktop links show (lg:block below). */
const DESKTOP_LINKS = "(min-width: 64rem)";

function placeIndicator(nav: HTMLElement, bar: HTMLElement, id: string | null, jump: boolean) {
  const link = id ? nav.querySelector<HTMLElement>(`a[href="#${id}"]`) : null;
  if (!link || !link.offsetWidth) {
    bar.removeAttribute("data-on");
    return;
  }
  const snap = jump || !bar.hasAttribute("data-on");
  if (snap) bar.setAttribute("data-jump", "");
  bar.style.setProperty("--x", `${link.offsetLeft + LINK_PAD}px`);
  bar.style.setProperty("--s", String(Math.max(link.offsetWidth - LINK_PAD * 2, 0) / 100));
  bar.setAttribute("data-on", "");
  if (snap) {
    bar.getBoundingClientRect();
    bar.removeAttribute("data-jump");
  }
}

function DesktopLinks({ active, isHome }: { active: string | null; isHome: boolean }) {
  const navRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const activeRef = useRef(active);

  useLayoutEffect(() => {
    activeRef.current = active;
    if (!window.matchMedia(DESKTOP_LINKS).matches) return;
    if (navRef.current && barRef.current) placeIndicator(navRef.current, barRef.current, active, false);
  }, [active]);

  useEffect(() => {
    const nav = navRef.current;
    const bar = barRef.current;
    if (!nav || !bar || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => placeIndicator(nav, bar, activeRef.current, true));
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  return (
    <nav ref={navRef} aria-label="Primary" className="relative hidden justify-self-center lg:block">
      <ul className="flex items-center gap-2">
        {LINKS.map((l) => (
          <li key={l.id}>
            {isHome ? (
              <a
                href={`#${l.id}`}
                aria-current={active === l.id ? "location" : undefined}
                className="nv-nav-link focus-ring"
              >
                {l.label}
              </a>
            ) : (
              <Link href={`/#${l.id}`} className="nv-nav-link focus-ring">
                {l.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
      <span ref={barRef} aria-hidden className="nv-nav-ind" />
    </nav>
  );
}

function ChromeSignalsStore() {
  useChromeSignals();
  return null;
}

type Pending = { kind: "section"; hash: `#${string}` } | { kind: "minute" };

const MENU_MARK = "nvMenu";

function isMenuEntry(): boolean {
  const state: unknown = window.history.state;
  return typeof state === "object" && state !== null && (state as Record<string, unknown>)[MENU_MARK] === 1;
}

/**
 * Airy Nivar Teal fixed header:
 * - Mobile (< 640px): Nivar Logo + crisp static HSR Layout clinical badge on the left; accessible
 *   Book pill (/book) + clean Menu button on the right (no fake dropdown, no heavy dark circle).
 * - Desktop (>= 640px): Frosted floating pill with scroll-spy links, Log in, and Book a visit (/book).
 */
export function SiteNav() {
  const pathname = usePathname();
  const isHome = pathname === "/";
  const { current, jumpTo } = useCurrentSection(isHome);
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const landingRef = useRef<HTMLElement | null>(null);
  const pending = useRef<Pending | null>(null);
  const stepBack = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    landingRef.current = headerRef.current?.closest<HTMLElement>("[data-landing]") ?? null;
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      const header = headerRef.current;
      if (!(t instanceof HTMLElement) || !header || !t.matches(":focus-visible") || !t.closest("main, footer")) return;
      if (document.documentElement.hasAttribute("data-nv-typing") || getComputedStyle(header).visibility !== "visible") return;
      const pill = header.querySelector(".nv-nav-bar")?.getBoundingClientRect();
      const r = t.getBoundingClientRect();
      if (pill && r.bottom > 0 && r.top < pill.bottom + 4) t.scrollIntoView({ block: "nearest" });
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    if (!isMenuEntry()) return;
    stepBack.current = new Promise<void>((resolve) => {
      let fallback = 0;
      const landed = () => {
        window.removeEventListener("popstate", landed);
        window.clearTimeout(fallback);
        resolve();
      };
      window.addEventListener("popstate", landed);
      fallback = window.setTimeout(landed, 1000);
    });
    window.history.back();
  }, []);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const onPop = () => {
      if (!isMenuEntry()) setOpen(false);
    };
    void stepBack.current.then(() => {
      if (!live) return;
      if (!isMenuEntry()) {
        try {
          window.history.pushState({ [MENU_MARK]: 1 }, "");
        } catch {
          // Sandboxed frame fallback
        }
      }
      window.addEventListener("popstate", onPop);
    });
    return () => {
      live = false;
      window.removeEventListener("popstate", onPop);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 64rem)");
    const onChange = () => {
      if (wide.matches) close();
    };
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, [open, close]);

  const choose = (e: ReactMouseEvent<HTMLAnchorElement>) => {
    const { hash } = e.currentTarget;
    if (!isHome || !hash) {
      setOpen(false);
      return;
    }
    e.preventDefault();
    pending.current = { kind: "section", hash: hash as `#${string}` };
    close();
  };

  const takeAMinute = () => {
    pending.current = { kind: "minute" };
    close();
  };

  const navigateRoute = (href: string) => (e: ReactMouseEvent<HTMLAnchorElement>) => {
    if (modified(e)) return;
    if (isMenuEntry()) {
      e.preventDefault();
      router.replace(href);
    }
    setOpen(false);
  };

  const afterClose = (isOpen: boolean) => {
    const next = pending.current;
    if (isOpen || !next) return;
    pending.current = null;
    void stepBack.current.then(() => {
      if (next.kind === "minute") {
        openTakeAMinute("", openerRef.current);
        return;
      }
      requestAnimationFrame(() => {
        if (!jumpTo(next.hash)) openerRef.current?.focus();
      });
    });
  };

  const desktopActive = isHome && current ? (LINK_FOR[current] ?? null) : null;
  const wa = whatsappHref();

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, d) => {
        if (next) {
          openerRef.current = d.trigger instanceof HTMLElement ? d.trigger : triggerRef.current;
          setOpen(true);
        } else close();
      }}
      onOpenChangeComplete={afterClose}
    >
      <header ref={headerRef} className="nv-nav" data-scrolled={scrolled ? "" : undefined}>
        <div className="nv-nav-bar mx-auto flex h-16 max-w-[1220px] items-center justify-between gap-2 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] sm:pr-2 sm:pl-5 xl:grid xl:grid-cols-[1fr_auto_1fr]">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            {isHome ? (
              <a
                href="#top"
                aria-label="Nivar home"
                className="nv-nav-logo relative -mx-1 inline-flex h-11 min-w-11 shrink-0 items-center justify-start justify-self-start rounded-full px-1 py-2 focus-ring"
              >
                <Logo size="sm" />
              </a>
            ) : (
              <Link
                href="/"
                aria-label="Nivar home"
                className="nv-nav-logo relative -mx-1 inline-flex h-11 min-w-11 shrink-0 items-center justify-start justify-self-start rounded-full px-1 py-2 focus-ring"
              >
                <Logo size="sm" />
              </Link>
            )}
            {/* Crisp static Nivar Teal area badge on wider mobile screens (>=421px); hidden on compact phones so logo + CTA never crowd or truncate. */}
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/12 bg-aqua/75 px-2.5 py-1 text-[0.75rem] leading-none font-medium text-primary max-[420px]:hidden sm:hidden">
              <MapPin aria-hidden className="size-3 shrink-0" strokeWidth={2.25} />
              <span>HSR Layout</span>
            </span>
          </div>

          <DesktopLinks active={desktopActive} isHome={isHome} />

          <div className="nv-nav-end">
            {/* Mobile (< 640px): airy Nivar Teal primary pill + subtle Menu trigger */}
            <Link
              href={campPilotMode ? "/camp" : "/book"}
              className={buttonClass(
                "accent",
                "h-10 px-3.5 text-[0.875rem] shadow-xs sm:hidden",
                "sm",
              )}
            >
              {campPilotMode ? (
                <>
                  <Stethoscope aria-hidden className="size-4" strokeWidth={2.1} />
                  Camps
                </>
              ) : (
                <>
                  <CalendarCheck2 aria-hidden className="size-4" strokeWidth={2.1} />
                  Book
                </>
              )}
            </Link>
            <Dialog.Trigger
              aria-label="Open menu"
              className="nv-nav-menu inline-flex size-11 items-center justify-center rounded-full bg-wash/85 p-0 text-ink focus-ring sm:hidden"
            >
              <MenuGlyph />
            </Dialog.Trigger>

            {bookingEnabled && (
              <Link href="/login" className={buttonClass("ghost", "hidden hover:bg-aqua/70 sm:inline-flex", "sm")}>
                Log in
              </Link>
            )}
            <Link
              href={campPilotMode ? "/camp" : "/book"}
              className={buttonClass("accent", "nv-nav-cta max-sm:hidden", "sm")}
            >
              {campPilotMode ? (
                <>
                  <Stethoscope aria-hidden className="size-4" strokeWidth={2.1} />
                  Health Camps
                </>
              ) : (
                <>
                  <CalendarCheck2 aria-hidden className="size-4" strokeWidth={2.1} />
                  Book a visit
                </>
              )}
            </Link>

            {/* Tablet (sm..lg) menu button */}
            <Dialog.Trigger ref={triggerRef} aria-label="Open menu" className="nv-nav-menu focus-ring max-sm:hidden lg:hidden">
              <span>Menu</span>
              <MenuGlyph />
            </Dialog.Trigger>
          </div>
        </div>
      </header>

      <Dialog.Portal container={landingRef}>
        <Dialog.Backdrop className="nv-nav-dim" />
        <Dialog.Popup
          ref={popupRef}
          data-landing=""
          aria-modal="true"
          className="nv-nav-sheet"
          initialFocus={(type) => (type === "touch" ? popupRef.current : closeRef.current)}
          finalFocus={() => pending.current?.kind !== "section"}
        >
          <div className="nv-nav-sheet-head">
            <div className="flex h-16 items-center justify-between pr-[max(1.25rem,env(safe-area-inset-right))] pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-2 sm:pl-5">
              {isHome ? (
                <a
                  href="#top"
                  aria-label="Nivar home"
                  onClick={choose}
                  className="nv-nav-logo -mx-1 -my-2 inline-flex h-11 min-w-11 items-center justify-start overflow-hidden rounded-full px-1 py-2 focus-ring"
                >
                  <Logo size="sm" />
                </a>
              ) : (
                <Link
                  href="/"
                  aria-label="Nivar home"
                  onClick={navigateRoute("/")}
                  className="nv-nav-logo -mx-1 -my-2 inline-flex h-11 min-w-11 items-center justify-start overflow-hidden rounded-full px-1 py-2 focus-ring"
                >
                  <Logo size="sm" />
                </Link>
              )}
              <Dialog.Close ref={closeRef} aria-label="Close menu" className="nv-nav-menu focus-ring">
                <span>Close</span>
                <X aria-hidden />
              </Dialog.Close>
            </div>
          </div>
          <Dialog.Title className="sr-only">Menu</Dialog.Title>
          <Dialog.Description className="sr-only">
            Site sections, Health guide, Take a minute, and booking actions.
          </Dialog.Description>

          <nav aria-label="Sections">
            <ul className="nv-nav-rows">
              {SHEET_LINKS.map((l, i) => {
                if ("route" in l && l.route) {
                  const active = pathname === l.route;
                  return (
                    <li
                      key={l.route}
                      className="nv-nav-stagger"
                      style={{ "--i": i } as CSSProperties}
                      data-on={active ? "" : undefined}
                    >
                      <Link
                        href={l.route}
                        onClick={navigateRoute(l.route)}
                        aria-current={active ? "page" : undefined}
                        className="nv-nav-row focus-ring"
                      >
                        {l.label}
                      </Link>
                    </li>
                  );
                }
                const sectionId = l.id!;
                const active = isHome && current === sectionId;
                return (
                  <li
                    key={sectionId}
                    className="nv-nav-stagger"
                    style={{ "--i": i } as CSSProperties}
                    data-on={active ? "" : undefined}
                  >
                    {isHome ? (
                      <a
                        href={`#${sectionId}`}
                        onClick={choose}
                        aria-current={active ? "location" : undefined}
                        className="nv-nav-row focus-ring"
                      >
                        {l.label}
                      </a>
                    ) : (
                      <Link
                        href={`/#${sectionId}`}
                        onClick={navigateRoute(`/#${sectionId}`)}
                        className="nv-nav-row focus-ring"
                      >
                        {l.label}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="nv-nav-quiet nv-nav-stagger" style={{ "--i": SHEET_LINKS.length } as CSSProperties}>
            <MotionToggle className="nv-nav-pause" />
          </div>

          <div className="nv-nav-dock nv-nav-stagger">
            {campPilotMode ? (
              <>
                <Link
                  href="/camp/salarpuria-sanctity"
                  onClick={navigateRoute("/camp/salarpuria-sanctity")}
                  className={buttonClass("accent", "h-14 text-[1.0625rem]", "lg")}
                >
                  <Stethoscope aria-hidden className="size-5!" />
                  Salarpuria Sanctity Camp
                </Link>
                <Link
                  href="/book"
                  onClick={navigateRoute("/book")}
                  className={buttonClass("secondary", "h-12 text-[0.9375rem]", "md")}
                >
                  Home Visits (Launching Soon)
                </Link>
              </>
            ) : (
              <Link
                href="/book"
                onClick={navigateRoute("/book")}
                className={buttonClass("accent", "h-14 text-[1.0625rem]", "lg")}
              >
                <CalendarCheck2 aria-hidden className="size-5!" />
                Book a home visit
              </Link>
            )}
            {isHome ? (
              <a
                href="#callback"
                onClick={choose}
                className={buttonClass("secondary", "h-12 text-[0.9375rem]", "md")}
              >
                Request a callback
              </a>
            ) : (
              <Link
                href="/#callback"
                onClick={navigateRoute("/#callback")}
                className={buttonClass("secondary", "h-12 text-[0.9375rem]", "md")}
              >
                Request a callback
              </Link>
            )}
            {wa && (
              <WhatsAppLink href={wa} className={buttonClass("whatsapp", "h-12 text-[0.9375rem]", "md")}>
                <WhatsAppIcon className="size-4.5!" />
                Prefer WhatsApp? Chat now
              </WhatsAppLink>
            )}
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={MINUTE_NAME}
              onClick={takeAMinute}
              onPointerDown={prefetchQuietly}
              onFocus={prefetchQuietly}
              className={buttonClass("secondary", cn("px-2.5", bookingEnabled && "nv-nav-dock-half"))}
            >
              <Pearl size={20} />
              Take a minute
            </button>
            {bookingEnabled && (
              <Link href="/login" onClick={navigateRoute("/login")} className={buttonClass("secondary", "nv-nav-dock-half px-2.5")}>
                Log in
              </Link>
            )}
            <div className="nv-nav-dock-end">
              <EmergencyLine />
              <Dialog.Close aria-label="Close menu" className="nv-nav-close focus-ring">
                <X aria-hidden />
              </Dialog.Close>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>

      <BottomBar current={current} jumpTo={jumpTo} />
      <ChromeSignalsStore />
    </Dialog.Root>
  );
}

/** The emergency sentence as site-facts.ts words it, with 112 and 108 as numbers a phone can dial. */
function EmergencyLine() {
  return (
    <p className="nv-nav-sos">
      {SITE.emergency.short.split(/\b(112|108)\b/).map((part) =>
        isEmergencyNumber(part) ? (
          <a key={part} href={`tel:${part}`} aria-label={EMERGENCY_TEL_LABEL[part]} className="nv-nav-tel focus-ring">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  );
}

function prefetchQuietly() {
  prefetchTakeAMinute().catch(() => {});
}
