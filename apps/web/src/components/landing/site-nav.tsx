"use client";

import { Dialog } from "@base-ui/react/dialog";
import { ChevronDown, Clock, MapPin, PhoneIncoming, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { bookingEnabled } from "@/lib/features";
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

type Item = { id: string; label: string };

const LINKS: readonly Item[] = [
  { id: "services", label: "Services" },
  { id: "how-it-works", label: "How it works" },
  { id: "nurses", label: "Your nurse" },
  { id: "check-ups", label: "Check-ups" },
  { id: "faq", label: "Questions" },
];

/** The sheet has room for every section, in the page's own order and by the names their headings use. */
const SHEET_LINKS: readonly Item[] = [
  { id: "services", label: "Services" },
  { id: "how-it-works", label: "How it works" },
  { id: "nurses", label: "Your nurse" },
  { id: "compare", label: "How we compare" },
  { id: "check-ups", label: "Check-ups" },
  { id: "faq", label: "Questions" },
  { id: "health-tips", label: "Health tips" },
];

/** The desktop link each section marks. Compare is the second half of "Your nurse"; the hero, Small habits and the form mark none. */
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

/**
 * Marks `id` and holds it while the page glides past the sections between. `onSettled` runs once, at
 * the first of: a scrollend for which `arrived()` holds, 250ms without a scroll, or the 2.5s cap. It is
 * skipped when the visitor takes over: they have moved on, and focus stays where they put it.
 */
type Hold = (id: string, onSettled?: () => void, arrived?: () => boolean) => void;

/**
 * The section crossing a thin band 40–45% down the screen, or null, and `jumpTo` for the bar and the
 * sheet. One IntersectionObserver over `main > section[id]`, collected again if main's children
 * change. An in-page link marks its section at once and holds it while the page travels past the ones
 * between, so the mark goes straight there; a long trip, whoever starts it, takes the short way
 * (hopTowards, page-history.ts).
 */
function useCurrentSection(): { current: string | null; jumpTo: (hash: `#${string}`) => boolean } {
  const [current, setCurrent] = useState<string | null>("top");
  const holdRef = useRef<Hold>(() => {});

  useEffect(() => {
    keepRouterState();
    const main = document.getElementById("main");
    if (!main || typeof IntersectionObserver === "undefined") return;
    let sections: HTMLElement[] = [];
    const inBand = new Set<Element>();
    const pick = () => {
      if (window.scrollY < 40) return "top";
      return sections.find((s) => inBand.has(s))?.id ?? null;
    };
    // The same band, measured now: when a hold ends right after an instant jump, the observer has not
    // reported the new place yet.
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
      // Chrome fires a scrollend just after the instant hop of a long jump, before the glide ends.
      const onScrollEnd = () => {
        if (arrived?.() ?? true) end();
      };
      // Without scrollend (or with nothing to scroll), let go once the page has been still a moment.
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

    // Any other plain click on an in-page link: the logo, the desktop links, the hero's button, a card's
    // call to action, the footer. The bar and the sheet jump themselves (preventDefault), so they are
    // skipped here. The link stays the browser's: nothing is prevented, so its hash, its history entry
    // and the position Back returns to are written as ever. One frame later, with that jump under way,
    // a long one is cut short.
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
  }, []);

  /**
   * The bar's and the sheet's jump: replaces the hash (Back still leaves the page), holds the mark,
   * and focuses the landing's heading once the scroll settles. False when the target is missing.
   */
  const jumpTo = useCallback((hash: `#${string}`): boolean => {
    const target = document.getElementById(hash.slice(1));
    if (!target) return false;
    const section = target.closest<HTMLElement>("main > section[id]");
    const isTop = hash === "#top";
    const settled = () => {
      // Next's router writes the URL of the entry the sheet stepped back to once its own update commits,
      // which can land after the jump began; the address should name where the visitor arrived.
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
      // A short trip glides by CSS scroll-behavior; reduced motion and the visitor's pause jump at once.
      target.scrollIntoView({ block: "start", behavior: motionOff() ? "instant" : "auto" });
    }
    if (!section) requestAnimationFrame(settled);
    return true;
  }, []);

  return { current, jumpTo };
}

/** The links' inline padding: the bar spans the label, not the pill. */
const LINK_PAD = 14;
/** Where the desktop links show (lg:block below). */
const DESKTOP_LINKS = "(min-width: 64rem)";

/**
 * Moves the one indicator under `id`'s link, or fades it out. Coming back from hidden, or after a
 * resize, it jumps into place instead of sliding from where it was.
 */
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
    bar.getBoundingClientRect(); // commit the new place before transitions come back
    bar.removeAttribute("data-jump");
  }
}

function DesktopLinks({ active }: { active: string | null }) {
  const navRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const activeRef = useRef(active);

  useLayoutEffect(() => {
    activeRef.current = active;
    // Below lg the links are not displayed: measuring them would only force a style and layout pass on
    // every section change while a phone scrolls. The ResizeObserver places the bar when they appear.
    if (!window.matchMedia(DESKTOP_LINKS).matches) return;
    if (navRef.current && barRef.current) placeIndicator(navRef.current, barRef.current, active, false);
  }, [active]);

  // Fonts arriving, the window resizing or the links first showing at lg move them: follow without sliding.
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
            <a
              href={`#${l.id}`}
              aria-current={active === l.id ? "location" : undefined}
              className="nv-nav-link focus-ring"
            >
              {l.label}
            </a>
          </li>
        ))}
      </ul>
      <span ref={barRef} aria-hidden className="nv-nav-ind" />
    </nav>
  );
}

/**
 * Mounts the chrome signals store (chrome-signals.ts), which writes the zone, hero-CTA and typing
 * attributes on <html> that the pill, the bar and the corner follow in CSS. A leaf of its own, so a
 * zone change re-renders nothing visible.
 */
function ChromeSignalsStore() {
  useChromeSignals();
  return null;
}

type Pending = { kind: "section"; hash: `#${string}` } | { kind: "minute" };

const MENU_MARK = "nvMenu";

/** The current history entry is the one the open sheet pushed. */
function isMenuEntry(): boolean {
  const state: unknown = window.history.state;
  return typeof state === "object" && state !== null && (state as Record<string, unknown>)[MENU_MARK] === 1;
}

/**
 * The fixed chrome: a floating pill with in-page links (lg), Log in while booking is live, and the one
 * accent action; below lg a menu button opens a sheet with every section, Take a minute and the
 * callback; below 640px a bottom bar (bottom-bar.tsx) whose Menu opens the same sheet. Which of the
 * pill, its action and the bar shows is CSS on the chrome signals. Links are plain `#id` anchors, so
 * they work without JS and keep any query string.
 */
export function SiteNav() {
  const { current, jumpTo } = useCurrentSection();
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // The trigger that opened the sheet (the pill's menu button or the bar's Menu tab): focus returns to
  // it, and Take a minute's orb rises from it.
  const openerRef = useRef<HTMLElement | null>(null);
  const landingRef = useRef<HTMLElement | null>(null);
  // The sheet locks page scroll and restores it on close, which would undo a jump made while it is
  // open. So a choice closes it first; the jump (or Take a minute) happens once it has closed.
  const pending = useRef<Pending | null>(null);
  // Back closes the sheet, as it closes Take a minute: opening pushes one entry (no URL; Next copies
  // its own state into it), and a close from the sheet's UI steps back over it. This settles once
  // that step has landed.
  const stepBack = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    // Portal into the landing root, so the sheet and its dim resolve the teal tokens.
    landingRef.current = headerRef.current?.closest<HTMLElement>("[data-landing]") ?? null;
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    // WCAG 2.4.11: Chrome leaves a focused text field where it is once part of it shows,
    // ignoring its scroll-margin, so Shift+Tab can park the phone or Name field under the pill. A stop
    // wholly above the screen is left to Chrome, which centres it.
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

  /** Closes the sheet from its own UI, stepping back over its history entry. */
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
    // A close that is still stepping back over the previous entry lands first.
    void stepBack.current.then(() => {
      if (!live) return;
      if (!isMenuEntry()) {
        try {
          window.history.pushState({ [MENU_MARK]: 1 }, "");
        } catch {
          // A sandboxed frame can refuse history writes; Back then simply leaves the page as before.
        }
      }
      window.addEventListener("popstate", onPop);
    });
    return () => {
      live = false;
      window.removeEventListener("popstate", onPop);
    };
  }, [open]);

  // At lg the menu button goes away, so an open sheet closes.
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
    if (!hash) return;
    e.preventDefault();
    pending.current = { kind: "section", hash: hash as `#${string}` };
    close();
  };

  const takeAMinute = () => {
    pending.current = { kind: "minute" };
    close();
  };

  // Log in leaves through the sheet's own entry, so Back from it returns to this page, not to a
  // closed sheet. A new-tab click leaves the sheet as it is.
  const logIn = (e: ReactMouseEvent<HTMLAnchorElement>) => {
    if (modified(e)) return;
    if (isMenuEntry()) {
      e.preventDefault();
      router.replace("/login");
    }
    setOpen(false);
  };

  const afterClose = (isOpen: boolean) => {
    const next = pending.current;
    if (isOpen || !next) return;
    pending.current = null;
    // Only once the step back has landed: it would undo a jump made before it, and Take a minute's
    // own history entry must come after it.
    void stepBack.current.then(() => {
      if (next.kind === "minute") {
        openTakeAMinute("", openerRef.current);
        return;
      }
      // The scroll lock lets go in the same tick that reports the close as complete.
      requestAnimationFrame(() => {
        if (!jumpTo(next.hash)) openerRef.current?.focus();
      });
    });
  };

  const desktopActive = current ? (LINK_FOR[current] ?? null) : null;
  const wa = whatsappHref();
  const [locOpen, setLocOpen] = useState(false);
  const locWrapRef = useRef<HTMLDivElement>(null);
  const locBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!locOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (locWrapRef.current && !locWrapRef.current.contains(e.target as Node)) {
        setLocOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLocOpen(false);
        locBtnRef.current?.focus();
      }
    };
    const onScroll = () => setLocOpen(false);
    const wide = window.matchMedia("(min-width: 40rem)");
    const onWide = () => {
      if (wide.matches) setLocOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, { passive: true });
    wide.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll);
      wide.removeEventListener("change", onWide);
    };
  }, [locOpen]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, d) => {
        if (next) {
          setLocOpen(false);
          openerRef.current = d.trigger instanceof HTMLElement ? d.trigger : triggerRef.current;
          setOpen(true);
        } else close();
      }}
      onOpenChangeComplete={afterClose}
    >
      <header ref={headerRef} className="nv-nav" data-scrolled={scrolled ? "" : undefined}>
        {/* Mobile (< 640px): clean native app top bar with brand + location on the left, circular account button on the right.
            Desktop (>= 640px): refined floating pill bar with inline links and primary CTA. */}
        <div className="nv-nav-bar mx-auto flex h-16 max-w-[1220px] items-center justify-between gap-2 pr-[max(1.25rem,env(safe-area-inset-right))] pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-2 sm:pl-5 xl:grid xl:grid-cols-[1fr_auto_1fr]">
          <div className="flex min-w-0 flex-col items-start justify-center sm:flex-row sm:items-center sm:justify-start">
            <a
              href="#top"
              aria-label="Nivar home"
              className="nv-nav-logo relative -mx-1 inline-flex h-8 min-w-11 items-center justify-start justify-self-start overflow-hidden rounded-full px-1 focus-ring before:absolute before:inset-x-0 before:-top-1.5 before:bottom-0 sm:-my-2 sm:h-11 sm:py-2 sm:before:hidden"
            >
              <Logo size="sm" />
            </a>
            {/* Mobile app location row (Immidit-inspired): compact pin + service area directly beneath logo. */}
            <div ref={locWrapRef} className="relative sm:hidden">
              <button
                ref={locBtnRef}
                type="button"
                aria-expanded={locOpen}
                aria-controls="nv-loc-popover"
                onClick={() => setLocOpen((v) => !v)}
                className="relative inline-flex max-w-full items-center gap-1 rounded-md py-1 text-[0.75rem] leading-tight font-medium text-ink-2 transition-colors active:text-ink focus-ring before:absolute before:-inset-x-2 before:-top-1 before:-bottom-2.5"
              >
                <MapPin aria-hidden className="size-3 shrink-0 text-marigold-ink" strokeWidth={2.5} />
                <span className="truncate">HSR Layout, {SITE.city}</span>
                <ChevronDown
                  aria-hidden
                  className={cn("size-3 shrink-0 text-ink-3 transition-transform duration-180", locOpen && "rotate-180")}
                />
              </button>
              {locOpen && (
                <div
                  id="nv-loc-popover"
                  role="region"
                  aria-label="Service area and hours"
                  className="absolute top-full left-0 z-50 mt-2.5 w-[min(18.5rem,calc(100vw-2rem))] rounded-2xl border border-border bg-white p-3.5 shadow-[0_18px_44px_-14px_rgb(1_43_54/0.28)]"
                >
                  <p className="flex items-center gap-2 text-small font-semibold text-ink">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-aqua text-primary">
                      <MapPin aria-hidden className="size-3.5" strokeWidth={2.25} />
                    </span>
                    {SITE.area}
                  </p>
                  <p className="mt-1.5 flex items-center gap-2 text-note text-ink-2">
                    <Clock aria-hidden className="size-3.5 shrink-0 text-primary" />
                    Visits daily, {SITE.hours.short} · No travel charge
                  </p>
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5">
                    <span className="text-caption text-ink-3">Outside HSR Layout?</span>
                    <a
                      href="#callback"
                      data-need="I'm outside HSR Layout and want to check availability."
                      data-need-label="Area availability"
                      onClick={() => setLocOpen(false)}
                      className="relative rounded-sm py-1 text-note font-semibold text-primary underline underline-offset-2 focus-ring before:absolute before:-inset-x-2 before:-inset-y-2"
                    >
                      Check availability
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>

          <DesktopLinks active={desktopActive} />

          <div className="nv-nav-end">
            {/* Mobile (< 640px): clean 44px circular profile/account icon button (Immidit-inspired) — Menu lives in the persistent bottom bar. */}
            {bookingEnabled ? (
              <Link
                href="/login"
                aria-label="Log in or open patient account"
                className="nv-nav-acct inline-flex size-11 items-center justify-center rounded-full bg-pond text-white shadow-xs transition-[background-color,scale] duration-180 hover:bg-pond-2 active:scale-95 motion-reduce:active:scale-100 focus-ring sm:hidden"
              >
                <UserRound aria-hidden className="size-5" strokeWidth={2} />
              </Link>
            ) : (
              <a
                href="#callback"
                aria-label="Request a callback"
                className="nv-nav-acct inline-flex size-11 items-center justify-center rounded-full bg-pond text-white shadow-xs transition-[background-color,scale] duration-180 hover:bg-pond-2 active:scale-95 motion-reduce:active:scale-100 focus-ring sm:hidden"
              >
                <PhoneIncoming aria-hidden className="size-5" strokeWidth={2} />
              </a>
            )}

            {bookingEnabled && (
              <Link href="/login" className={buttonClass("ghost", "hidden hover:bg-aqua/70 sm:inline-flex", "sm")}>
                Log in
              </Link>
            )}
            <a href="#callback" className={buttonClass("accent", "nv-nav-cta max-sm:hidden", "sm")}>
              Request a callback
            </a>

            {/* Tablet (sm..lg) menu button; on phones Menu is always under the thumb in the bottom bar. */}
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
          // A tap focuses the sheet itself (no keyboard, no ring); a key or click lands on Close, where
          // the menu button was.
          initialFocus={(type) => (type === "touch" ? popupRef.current : closeRef.current)}
          finalFocus={() => pending.current?.kind !== "section"}
        >
          <div className="nv-nav-sheet-head">
            <div className="flex h-16 items-center justify-between pr-[max(1.25rem,env(safe-area-inset-right))] pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-2 sm:pl-5">
              <a
                href="#top"
                aria-label="Nivar home"
                onClick={choose}
                className="nv-nav-logo -mx-1 -my-2 inline-flex h-11 min-w-11 items-center justify-start overflow-hidden rounded-full px-1 py-2 focus-ring"
              >
                <Logo size="sm" />
              </a>
              <Dialog.Close ref={closeRef} aria-label="Close menu" className="nv-nav-menu focus-ring">
                <span>Close</span>
                <X aria-hidden />
              </Dialog.Close>
            </div>
          </div>
          <Dialog.Title className="sr-only">Menu</Dialog.Title>
          <Dialog.Description className="sr-only">
            The sections of this page, Take a minute and the callback form.
          </Dialog.Description>

          <nav aria-label="Sections">
            <ul className="nv-nav-rows">
              {SHEET_LINKS.map((l, i) => (
                <li
                  key={l.id}
                  className="nv-nav-stagger"
                  style={{ "--i": i } as CSSProperties}
                  data-on={current === l.id ? "" : undefined}
                >
                  <a
                    href={`#${l.id}`}
                    onClick={choose}
                    aria-current={current === l.id ? "location" : undefined}
                    className="nv-nav-row focus-ring"
                  >
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          {/* A setting, not a place: quieter than the rows. Empty (and gone) when the OS already asks for less motion. */}
          <div className="nv-nav-quiet nv-nav-stagger" style={{ "--i": SHEET_LINKS.length } as CSSProperties}>
            <MotionToggle className="nv-nav-pause" />
          </div>

          {/* The dock arrives with the first row: its callback is what most visitors opened the menu for. */}
          <div className="nv-nav-dock nv-nav-stagger">
            {wa && (
              <WhatsAppLink href={wa} className={buttonClass("whatsapp", "h-14 text-[1.0625rem]", "lg")}>
                <WhatsAppIcon className="size-5!" />
                WhatsApp us
              </WhatsAppLink>
            )}
            <a
              href="#callback"
              onClick={choose}
              className={buttonClass(wa ? "secondary" : "accent", "h-14 text-[1.0625rem]", "lg")}
            >
              Request a callback
            </a>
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
              <Link href="/login" onClick={logIn} className={buttonClass("secondary", "nv-nav-dock-half px-2.5")}>
                Log in
              </Link>
            )}
            {/* On phones a second Close sits under the thumb, below where the bar's Menu tab is. */}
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
