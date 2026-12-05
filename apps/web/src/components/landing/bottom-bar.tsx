"use client";

import { Dialog } from "@base-ui/react/dialog";
import { CalendarCheck2, Stethoscope } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState, type JSX, type MouseEvent as ReactMouseEvent } from "react";
import { campPilotMode } from "@/lib/features";
import { TabGlyph, type GlyphKind } from "./bar-icons";

export type TabId = "home" | "services" | "check-ups";
type Slot = TabId | "key" | "menu";

const TABS: Readonly<Record<TabId, { hash: `#${string}`; label: string; glyph: GlyphKind }>> = {
  home: { hash: "#top", label: "Home", glyph: "home" },
  services: { hash: "#services", label: "Services", glyph: "services" },
  "check-ups": { hash: "#check-ups", label: "Check-ups", glyph: "check-ups" },
};

/** App-style bottom navigation: Home, Services, centre Book action (/book), Check-ups, and Menu. */
export const BAR_SLOTS: readonly Slot[] = ["home", "services", "key", "check-ups", "menu"];

/** The tab each section marks. At the hero/top (null or "top"), Home is active. */
const SECTION_TAB: Readonly<Record<string, TabId | "menu">> = {
  top: "home",
  services: "services",
  "how-it-works": "services",
  nurses: "menu",
  compare: "menu",
  "check-ups": "check-ups",
  faq: "menu",
  "health-tips": "menu",
};

/** The slot that carries the mark: Home at top/hero, the section's own tab elsewhere, null at callback/footer. */
export function barMark(section: string | null): TabId | "menu" | null {
  if (!section || section === "callback") return null;
  const tab = SECTION_TAB[section];
  if (!tab) return null;
  return tab !== "menu" && BAR_SLOTS.includes(tab) ? tab : "menu";
}

/** The visible words of the five slots, for the fit check (useCompact). */
function slotLabels(): string[] {
  return BAR_SLOTS.map((slot) =>
    slot === "menu" ? "Menu" : slot === "key" ? (campPilotMode ? "Camp" : "Book") : TABS[slot].label,
  );
}

/**
 * True while a label would break inside a word or run past two lines (large text, narrow screens). Each
 * label is set, hidden, in a copy of the grid at the key's width and the current tab's weight; a resize of
 * any of them (font size, width) checks again. The bar then shows its glyphs alone, names kept.
 */
function useCompact() {
  const probe = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const box = probe.current;
    if (!box) return;
    const words = Array.from(box.children) as HTMLElement[];
    const check = () => {
      setCompact(
        words.some((el) => {
          const line = parseFloat(getComputedStyle(el).lineHeight) || 16;
          return el.scrollWidth > el.clientWidth + 0.5 || el.offsetHeight > line * 2.5;
        }),
      );
    };
    const ro = new ResizeObserver(check);
    for (const el of words) ro.observe(el);
    check();
    return () => ro.disconnect();
  }, []);
  return [probe, compact] as const;
}

/** A click that opens a new tab or window, or isn't the main button: the browser's, not ours. */
export const modified = (e: MouseEvent | ReactMouseEvent) =>
  e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;

/**
 * Persistent mobile bottom navigation bar (below 640px): always visible from initial load
 * (only stepping aside while the virtual keyboard is open via data-nv-typing), rendered inside
 * SiteNav's Dialog.Root so Menu triggers the same slide-over sheet.
 * Centre CTA navigates directly to Nivar's unified /book flow with a calm clinical icon.
 */
export function BottomBar({
  current,
  jumpTo,
}: {
  /** The section in the reading band (useCurrentSection), or null. */
  current: string | null;
  /** Scrolls to a hash without a history entry and focuses its heading once settled; false without a target. */
  jumpTo: (hash: `#${string}`) => boolean;
}): JSX.Element {
  const pathname = usePathname();
  const isHome = pathname === "/";
  const mark = isHome ? barMark(current) : "menu";
  const [probe, compact] = useCompact();

  const onJump = (e: ReactMouseEvent<HTMLAnchorElement>) => {
    if (!isHome || modified(e)) return;
    const hash = e.currentTarget.hash as `#${string}`;
    if (jumpTo(hash)) e.preventDefault();
  };

  const cell = (slot: Slot) => {
    if (slot === "menu") {
      return (
        <Dialog.Trigger id="nv-menu-bar" className="nv-tabbar-cell" data-on={mark === "menu" ? "" : undefined}>
          <TabGlyph kind="menu" />
          <span className="nv-tabbar-label">Menu</span>
          <span aria-hidden className="nv-tabbar-ind" />
        </Dialog.Trigger>
      );
    }
    if (slot === "key") {
      return (
        <Link href={campPilotMode ? "/camp/salarpuria-sanctity" : "/book"} className="nv-tabbar-cell nv-tabbar-keycell">
          <span className="nv-tabbar-key">
            {campPilotMode ? (
              <>
                <Stethoscope aria-hidden strokeWidth={2.1} />
                <span className="nv-tabbar-label">
                  Camp<span className="sr-only"> — Salarpuria Sanctity Health Camp</span>
                </span>
              </>
            ) : (
              <>
                <CalendarCheck2 aria-hidden strokeWidth={2.1} />
                <span className="nv-tabbar-label">
                  Book<span className="sr-only"> a nurse visit</span>
                </span>
              </>
            )}
          </span>
        </Link>
      );
    }
    const tab = TABS[slot];
    const href = isHome ? tab.hash : tab.hash === "#top" ? "/" : `/${tab.hash}`;
    if (!isHome) {
      return (
        <Link href={href} className="nv-tabbar-cell">
          <TabGlyph kind={tab.glyph} />
          <span className="nv-tabbar-label">{tab.label}</span>
          <span aria-hidden className="nv-tabbar-ind" />
        </Link>
      );
    }
    return (
      <a
        href={href}
        onClick={onJump}
        aria-current={mark === slot ? "location" : undefined}
        className="nv-tabbar-cell"
      >
        <TabGlyph kind={tab.glyph} />
        <span className="nv-tabbar-label">{tab.label}</span>
        <span aria-hidden className="nv-tabbar-ind" />
      </a>
    );
  };

  return (
    <nav aria-label="Primary" className="nv-tabbar" data-compact={compact ? "" : undefined}>
      <ul role="list" className="nv-tabbar-list">
        {BAR_SLOTS.map((slot) => (
          <li key={slot}>{cell(slot)}</li>
        ))}
      </ul>
      <div ref={probe} aria-hidden className="nv-tabbar-probe">
        {slotLabels().map((label) => (
          <span key={label} className="nv-tabbar-label">
            {label}
          </span>
        ))}
      </div>
    </nav>
  );
}
