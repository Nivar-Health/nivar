"use client";

import { Dialog } from "@base-ui/react/dialog";
import {
  Activity,
  ArrowRight,
  Bandage,
  CalendarCheck2,
  Check,
  ChevronRight,
  Droplets,
  FileText,
  HeartPulse,
  Search,
  Syringe,
  TestTubeDiagonal,
  Video,
  X,
  type LucideIcon,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { SITE } from "@/lib/site-facts";
import type { Catalog, ServiceCode } from "@/lib/types";
import { cn } from "@/lib/utils";
import { modified } from "./bottom-bar";
import { focusLanding, hopTowards, motionOff, replaceHash } from "./page-history";
import { CALLBACK_HREF, buttonClass, inr } from "./primitives";
import { WhatsAppIcon, WhatsAppLink, whatsappHref } from "./whatsapp";
import "./quick-book.css";

export type QuickCategory = {
  id: "ecg" | "check-ups" | "injections" | "iv-drips" | "wound-care" | "blood-tests";
  /** Minimalist 1–2 word label shown on the chip. */
  shortName: string;
  /** Full title shown in the quick-book sheet and search results. */
  name: string;
  ask: string;
  summary: string;
  highlights: readonly string[];
  keywords: readonly string[];
  photo: string;
  photoAlt: string;
  photoPos?: string;
  icon: LucideIcon;
  price: number | null;
  exact?: boolean;
  /** Unified booking route (/book?service=..., /book?mode=rx&category=..., or /book). */
  bookHref: string;
  requiresRx?: boolean;
  detailHref: `#${string}`;
};

type SearchItem = {
  key: string;
  title: string;
  subtitle: string;
  priceLabel: string | null;
  icon: LucideIcon;
  keywords: string;
  category?: QuickCategory;
  route?: string;
  href?: `#${string}`;
  need?: string;
  needLabel?: string;
};

type QuickBookContextValue = {
  catalog: Pick<Catalog, "packages" | "services">;
  categories: QuickCategory[];
  openCategory: (cat: QuickCategory, opts?: { fromSearch?: boolean }) => void;
};

const QuickBookContext = createContext<QuickBookContextValue | null>(null);

function useQuickBook(): QuickBookContextValue {
  const ctx = useContext(QuickBookContext);
  if (!ctx) throw new Error("useQuickBook must be used inside QuickBookProvider");
  return ctx;
}

const QUICK_SUGGESTIONS = ["ECG", "Check-up", "Injection", "IV drip", "Wound care", "Blood test"] as const;

export function buildQuickCategories({ packages, services }: Pick<Catalog, "packages" | "services">): QuickCategory[] {
  const minPkg = packages.length ? Math.min(...packages.map((p) => p.price)) : null;
  const priceOf = (code: ServiceCode) => services.find((s) => s.code === code)?.price ?? null;

  return [
    {
      id: "ecg",
      shortName: "ECG",
      name: "Smart ECG at home",
      ask: "an ECG",
      summary: "Smart ECG recorded at your bedside by a full-time KSNC nurse and reviewed live by a Nivar doctor.",
      highlights: ["Live Smart ECG at home", "Reviewed by a KMC-registered doctor", `Signed report ${SITE.report.channel}`],
      keywords: ["ecg", "ekg", "heart", "cardiac", "chest", "pulse", "rhythm"],
      photo: "/img/nurse-ecg-home.jpg",
      photoAlt: "A Nivar nurse records a smart ECG for a patient at home",
      photoPos: "50% 30%",
      icon: Activity,
      price: priceOf("ECG"),
      exact: true,
      bookHref: "/book?service=ECG",
      detailHref: "#service-ecg",
    },
    {
      id: "check-ups",
      shortName: "Check-ups",
      name: "Health check-ups",
      ask: "a health check-up",
      summary: "BP, blood sugar, SpO2, digital stethoscope and Smart ECG at home with a doctor-signed report.",
      highlights: ["BP, sugar, SpO2 & heart checks", "Live doctor review + written report", "Home visit included (₹0 travel)"],
      keywords: ["checkup", "check-up", "vitals", "bp", "pressure", "diabetes", "oxygen", "spo2", "senior", "parents"],
      photo: "/img/nurse-bp-home-3x2.jpg",
      photoAlt: "A Nivar nurse checks blood pressure for a senior at home",
      photoPos: "45% 28%",
      icon: HeartPulse,
      price: minPkg,
      exact: false,
      bookHref: "/book",
      detailHref: "#check-ups",
    },
    {
      id: "injections",
      shortName: "Injections",
      name: "Injections & vaccines",
      ask: "an injection or vaccine",
      summary: "B12, tetanus, antibiotics and prescribed injections administered safely by a full-time RN.",
      highlights: ["Full-time KSNC registered nurse", "Sealed single-use sterile kit", "Upfront quote confirmed before visit"],
      keywords: ["injection", "injections", "vaccine", "vaccination", "b12", "tetanus", "shot", "im", "sc"],
      photo: "/img/nurse-injection-swab-1x1.jpg",
      photoAlt: "A Nivar nurse administers an injection at home",
      icon: Syringe,
      price: null,
      bookHref: "/book?mode=rx&category=injections",
      requiresRx: true,
      detailHref: "#service-injections",
    },
    {
      id: "iv-drips",
      shortName: "IV Drips",
      name: "IV drips at home",
      ask: "an IV drip",
      summary: "Prescribed IV fluids and infusions set up and monitored safely at home with doctor video backup.",
      highlights: ["Set up by a full-time KSNC nurse", "Nivar doctor reachable on video", "₹0 travel charge"],
      keywords: ["iv", "drip", "drips", "infusion", "fluid", "saline", "cannula", "hydration"],
      photo: "/img/nurse-iv-drip-1x1.jpg",
      photoAlt: "A Nivar nurse adjusts an IV drip at home",
      icon: Droplets,
      price: null,
      bookHref: "/book?mode=rx&category=iv-drips",
      requiresRx: true,
      detailHref: "#service-iv-drips",
    },
    {
      id: "wound-care",
      shortName: "Wound Care",
      name: "Wound care & dressing",
      ask: "wound care",
      summary: "Sterile dressing changes and post-surgery or injury wound care at your doorstep.",
      highlights: ["Sealed sterile dressing supplies", "Post-surgical & chronic wound care", "Visit summary on WhatsApp"],
      keywords: ["wound", "dressing", "stitch", "suture", "bandage", "surgery", "post-op", "burn", "cut"],
      photo: "/img/nurse-wound-care-1x1.jpg",
      photoAlt: "A Nivar nurse dresses a forearm wound at home",
      icon: Bandage,
      price: null,
      bookHref: "/book?mode=rx&category=wound-care",
      requiresRx: true,
      detailHref: "#service-wound-care",
    },
    {
      id: "blood-tests",
      shortName: "Blood Tests",
      name: "Blood tests at home",
      ask: "a blood test",
      summary: "Gentle home sample collection by a registered nurse for our accredited partner lab.",
      highlights: ["Trained RN phlebotomy", "Upload your lab prescription", "Reports delivered on WhatsApp"],
      keywords: ["blood", "lab", "pathology", "sample", "cbc", "thyroid", "sugar", "hba1c", "lipid", "test"],
      photo: "/img/nurse-blood-sample-1x1.jpg",
      photoAlt: "A Nivar nurse seals a collected blood sample at home",
      icon: TestTubeDiagonal,
      price: null,
      bookHref: "/book?mode=rx&category=blood-tests",
      requiresRx: true,
      detailHref: "#service-blood-tests",
    },
  ];
}

function scrollToTarget(hash: `#${string}`) {
  const el = document.getElementById(hash.slice(1));
  if (!el) return;
  replaceHash(hash);
  if (!hopTowards(el)) {
    el.scrollIntoView({ behavior: motionOff() ? "instant" : "smooth", block: "start" });
  }
  focusLanding(el);
}

/**
 * Shared client provider + smooth clinical Quick Book preview sheet.
 * Primary actions route directly into /book?... (unified guest-first booking), keeping WhatsApp
 * as a clean optional secondary shortcut when configured.
 */
export function QuickBookProvider({
  catalog,
  children,
}: {
  catalog: Pick<Catalog, "packages" | "services">;
  children: ReactNode;
}) {
  const categories = useMemo(() => buildQuickCategories(catalog), [catalog]);
  const [selected, setSelected] = useState<QuickCategory | null>(null);
  const [shown, setShown] = useState<QuickCategory | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const landingRef = useRef<HTMLElement | null>(null);
  const sheetPopupRef = useRef<HTMLDivElement>(null);
  const sheetCloseRef = useRef<HTMLButtonElement>(null);
  const pendingScrollRef = useRef<`#${string}` | null>(null);
  const openedFromSearchRef = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  const dragStartY = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);

  useEffect(() => {
    landingRef.current = rootRef.current?.closest<HTMLElement>("[data-landing]") ?? null;
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  const openCategory = useCallback((cat: QuickCategory, opts?: { fromSearch?: boolean }) => {
    pendingScrollRef.current = null;
    openedFromSearchRef.current = Boolean(opts?.fromSearch);
    setDragY(0);
    setShown(cat);
    setSelected(cat);
  }, []);

  const contextValue = useMemo(
    () => ({ catalog, categories, openCategory }),
    [catalog, categories, openCategory],
  );

  const onSheetComplete = (open: boolean) => {
    if (open) return;
    setDragY(0);
    const target = pendingScrollRef.current;
    if (!target) return;
    pendingScrollRef.current = null;
    if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      scrollToTarget(target);
    });
  };

  const onSheetTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (window.matchMedia("(min-width: 40rem)").matches) return;
    const popup = sheetPopupRef.current;
    if (!popup || popup.scrollTop > 0) return;
    dragStartY.current = e.touches[0]?.clientY ?? null;
  };

  const onSheetTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (dragStartY.current === null) return;
    const y = e.touches[0]?.clientY ?? dragStartY.current;
    const delta = y - dragStartY.current;
    if (delta > 0) setDragY(Math.min(delta, 220));
    else {
      dragStartY.current = null;
      setDragY(0);
    }
  };

  const onSheetTouchEnd = () => {
    if (dragStartY.current === null) return;
    dragStartY.current = null;
    if (dragY > 72) {
      setDragY(0);
      setSelected(null);
    } else {
      setDragY(0);
    }
  };

  const active = shown;
  const activeWa = active
    ? whatsappHref(
        active.price === null
          ? `Hi Nivar, what's the price for ${active.ask} at home?`
          : `Hi Nivar, I'd like to book ${active.ask} at home.`,
      )
    : null;

  return (
    <QuickBookContext.Provider value={contextValue}>
      <div ref={rootRef}>
        {children}

        <Dialog.Root
          open={selected !== null}
          onOpenChange={(open) => {
            if (!open) setSelected(null);
          }}
          onOpenChangeComplete={onSheetComplete}
        >
          <Dialog.Portal container={landingRef}>
            <Dialog.Backdrop className="nv-qb-dim" />
            <Dialog.Popup
              ref={sheetPopupRef}
              data-landing=""
              data-dragging={dragY > 0 ? "" : undefined}
              style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
              onTouchStart={onSheetTouchStart}
              onTouchMove={onSheetTouchMove}
              onTouchEnd={onSheetTouchEnd}
              onTouchCancel={onSheetTouchEnd}
              initialFocus={(type) => (type === "touch" ? sheetPopupRef.current : sheetCloseRef.current)}
              finalFocus={() => pendingScrollRef.current === null && !openedFromSearchRef.current}
              className="nv-qb-sheet"
            >
              {active && (
                <>
                  <div className="grid grid-cols-[2.75rem_1fr_2.75rem] items-center px-4 pt-2.5 pb-1.5 sm:px-5">
                    <span aria-hidden />
                    <span aria-hidden className="mx-auto h-1 w-10 rounded-full bg-border-strong sm:hidden" />
                    <Dialog.Close
                      ref={sheetCloseRef}
                      aria-label="Close service details"
                      className="nv-qb-press inline-flex size-11 items-center justify-center justify-self-end rounded-full bg-wash text-ink-2 transition-[background-color,scale] duration-180 hover:bg-aqua active:scale-95 motion-reduce:active:scale-100 focus-ring"
                    >
                      <X aria-hidden className="size-4.5" />
                    </Dialog.Close>
                  </div>

                  <div className="px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
                    <div className="flex items-center gap-3.5">
                      <div className="relative size-18 shrink-0 overflow-hidden rounded-2xl bg-aqua ring-1 ring-border/80">
                        <Image
                          src={active.photo}
                          alt={active.photoAlt}
                          fill
                          sizes="72px"
                          className="object-cover"
                          style={active.photoPos ? { objectPosition: active.photoPos } : undefined}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <Dialog.Title className="text-[1.25rem] leading-tight font-semibold tracking-[-0.02em] text-ink">
                          {active.name}
                        </Dialog.Title>
                        <p className="mt-1 text-small font-semibold text-primary tabular-nums">
                          {active.price !== null
                            ? active.exact
                              ? `${inr(active.price)} · Home visit included`
                              : `From ${inr(active.price)} · Home visit included`
                            : "Prescription required · Price upfront"}
                        </p>
                      </div>
                    </div>

                    <Dialog.Description className="mt-3.5 text-small leading-relaxed text-ink-2">
                      {active.summary}
                    </Dialog.Description>

                    <ul role="list" className="mt-3.5 space-y-2 rounded-2xl bg-mist p-3.5">
                      {active.highlights.map((point) => (
                        <li key={point} className="flex items-center gap-2.5 text-small font-medium text-ink">
                          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-aqua text-primary">
                            <Check aria-hidden className="size-3" strokeWidth={2.5} />
                          </span>
                          {point}
                        </li>
                      ))}
                    </ul>

                    <div className="mt-4 flex flex-col gap-2">
                      <Link
                        href={active.bookHref}
                        onClick={() => setSelected(null)}
                        className={buttonClass("accent", "h-12 w-full rounded-2xl text-base active:scale-[0.98]", "lg")}
                      >
                        {active.requiresRx ? (
                          <FileText aria-hidden className="size-4.5" strokeWidth={2} />
                        ) : (
                          <CalendarCheck2 aria-hidden className="size-4.5" strokeWidth={2} />
                        )}
                        {active.requiresRx ? `Upload Rx & book ${active.shortName}` : `Book ${active.shortName}`}
                      </Link>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        {activeWa ? (
                          <WhatsAppLink
                            href={activeWa}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-note font-semibold text-primary underline underline-offset-2 focus-ring"
                          >
                            <WhatsAppIcon className="size-4 text-whatsapp-ink" />
                            Prefer WhatsApp?
                          </WhatsAppLink>
                        ) : (
                          <Link
                            href="/book?mode=callback"
                            onClick={() => setSelected(null)}
                            className="inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-note font-medium text-ink-2 hover:text-ink focus-ring"
                          >
                            Request a callback
                          </Link>
                        )}
                        <a
                          href={active.detailHref}
                          onClick={(e) => {
                            if (modified(e)) return;
                            e.preventDefault();
                            pendingScrollRef.current = active.detailHref;
                            setSelected(null);
                          }}
                          className="inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-note font-semibold text-primary hover:bg-wash focus-ring"
                        >
                          View details
                          <ArrowRight aria-hidden className="size-3.5" />
                        </a>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </QuickBookContext.Provider>
  );
}

/** Compact clinical service search pill. */
export function ServiceSearch({ className }: { className?: string }) {
  const { catalog, categories, openCategory } = useQuickBook();
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const searchItems = useMemo<SearchItem[]>(() => {
    const consultPrice = catalog.services.find((s) => s.code === "CONSULT")?.price ?? null;
    const catItems: SearchItem[] = categories.map((c) => ({
      key: `cat-${c.id}`,
      title: c.name,
      subtitle: c.summary,
      priceLabel: c.price !== null ? (c.exact ? inr(c.price) : `from ${inr(c.price)}`) : "Upload Rx",
      icon: c.icon,
      keywords: `${c.name} ${c.shortName} ${c.summary} ${c.keywords.join(" ")}`.toLowerCase(),
      category: c,
    }));

    const consultItem: SearchItem = {
      key: "service-consult",
      title: "Doctor's video call",
      subtitle: "A Nivar doctor on video, with your nurse at your side.",
      priceLabel: consultPrice !== null ? inr(consultPrice) : null,
      icon: Video,
      keywords: "doctor video consult consultation prescription gp physician",
      route: "/book?service=CONSULT",
    };

    const pkgItems: SearchItem[] = catalog.packages.map((p) => ({
      key: `pkg-${p.slug}`,
      title: p.name,
      subtitle: p.tagline,
      priceLabel: inr(p.price),
      icon: HeartPulse,
      keywords: `${p.name} ${p.tagline} ${p.description} checkup package`.toLowerCase(),
      route: `/book?package=${p.slug}`,
    }));

    return [...catItems, consultItem, ...pkgItems];
  }, [categories, catalog.packages, catalog.services]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return searchItems.slice(0, 6);
    const terms = q.split(/\s+/).filter(Boolean);
    return searchItems.filter((item) => terms.every((t) => item.keywords.includes(t))).slice(0, 6);
  }, [query, searchItems]);

  useEffect(() => {
    if (!focused) return;
    const onPointerDown = (e: PointerEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFocused(false);
        inputRef.current?.blur();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [focused]);

  return (
    <div ref={searchBoxRef} className={cn("relative z-30", className)}>
      <div
        className={cn(
          "nv-app-search flex h-12 items-center gap-2.5 rounded-full border bg-white/95 px-4 shadow-[0_4px_16px_-10px_rgb(1_43_54/0.22)] transition-[border-color,box-shadow] duration-180",
          focused ? "border-primary ring-2 ring-primary/15" : "border-border-strong/80",
        )}
      >
        <Search aria-hidden className="size-[1.0625rem] shrink-0 text-primary" strokeWidth={2.1} />
        <input
          ref={inputRef}
          type="text"
          inputMode="search"
          role="searchbox"
          autoComplete="off"
          value={query}
          onFocus={() => setFocused(true)}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setFocused(false);
              inputRef.current?.blur();
            }
          }}
          placeholder="Search Smart ECG, IV drip, blood test…"
          aria-label="Search for a home healthcare service"
          className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] text-ink placeholder:text-ink-3 focus:outline-none focus-visible:outline-2 focus-visible:outline-transparent"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              setFocused(false);
              inputRef.current?.blur();
            }}
            className="nv-qb-press relative inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-wash text-ink-2 transition-transform active:scale-95 motion-reduce:active:scale-100 focus-ring before:absolute before:-inset-2"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        )}
      </div>

      {focused && (
        <div
          role="region"
          aria-label="Matching services"
          className="absolute inset-x-0 top-full mt-2 max-h-[min(22rem,55dvh)] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-white shadow-[0_20px_48px_-16px_rgb(1_43_54/0.26)]"
        >
          {!query.trim() && (
            <div className="flex flex-wrap gap-1.5 border-b border-border/80 bg-mist/70 px-3.5 py-2.5">
              {QUICK_SUGGESTIONS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setQuery(chip)}
                  className="nv-qb-press relative min-h-9 rounded-full border border-border bg-white px-3 py-1 text-[0.8125rem] font-medium text-ink transition-[background-color,border-color,scale] duration-180 hover:border-primary/40 hover:bg-aqua/60 active:scale-95 motion-reduce:active:scale-100 focus-ring before:absolute before:inset-x-0 before:-inset-y-1"
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          {matches.length > 0 ? (
            <ul role="list" className="divide-y divide-border/70">
              {matches.map((item) => {
                const Icon = item.icon;
                if (item.category) {
                  const cat = item.category;
                  return (
                    <li key={item.key}>
                      <button
                        type="button"
                        onClick={() => {
                          setFocused(false);
                          setQuery("");
                          openCategory(cat, { fromSearch: true });
                        }}
                        className="flex min-h-14 w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-mist active:bg-aqua/60 focus-ring focus-visible:-outline-offset-2"
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-aqua text-primary">
                          <Icon aria-hidden className="size-4.5" strokeWidth={2} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[0.9375rem] font-semibold text-ink">{item.title}</span>
                          <span className="block truncate text-[0.8125rem] text-ink-3">{item.subtitle}</span>
                        </span>
                        {item.priceLabel && (
                          <span className="shrink-0 text-[0.8125rem] font-semibold text-primary tabular-nums">
                            {item.priceLabel}
                          </span>
                        )}
                        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
                      </button>
                    </li>
                  );
                }
                if (item.route) {
                  return (
                    <li key={item.key}>
                      <Link
                        href={item.route}
                        onClick={() => {
                          setFocused(false);
                          setQuery("");
                        }}
                        className="flex min-h-14 w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-mist active:bg-aqua/60 focus-ring focus-visible:-outline-offset-2"
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-aqua text-primary">
                          <Icon aria-hidden className="size-4.5" strokeWidth={2} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[0.9375rem] font-semibold text-ink">{item.title}</span>
                          <span className="block truncate text-[0.8125rem] text-ink-3">{item.subtitle}</span>
                        </span>
                        {item.priceLabel && (
                          <span className="shrink-0 text-[0.8125rem] font-semibold text-primary tabular-nums">
                            {item.priceLabel}
                          </span>
                        )}
                        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
                      </Link>
                    </li>
                  );
                }
                return (
                  <li key={item.key}>
                    <a
                      href={item.href ?? "#services"}
                      data-need={item.need}
                      data-need-label={item.needLabel}
                      onClick={() => {
                        setFocused(false);
                        setQuery("");
                      }}
                      className="flex min-h-14 w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-mist active:bg-aqua/60 focus-ring focus-visible:-outline-offset-2"
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-aqua text-primary">
                        <Icon aria-hidden className="size-4.5" strokeWidth={2} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.9375rem] font-semibold text-ink">{item.title}</span>
                        <span className="block truncate text-[0.8125rem] text-ink-3">{item.subtitle}</span>
                      </span>
                      {item.priceLabel && (
                        <span className="shrink-0 text-[0.8125rem] font-semibold text-primary tabular-nums">
                          {item.priceLabel}
                        </span>
                      )}
                      <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
                    </a>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-4 py-4 text-center">
              <p className="text-small text-ink-2">Not listed? Our care coordinator can help.</p>
              <a
                href={CALLBACK_HREF}
                data-need={`I'm looking for ${query.trim()} at home.`}
                data-need-label={query.trim()}
                onClick={() => {
                  setFocused(false);
                  inputRef.current?.blur();
                }}
                className="relative mt-2 inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-small font-semibold text-primary underline underline-offset-2 focus-ring"
              >
                Request a callback for &ldquo;{query.trim()}&rdquo;
                <ArrowRight aria-hidden className="size-3.5" />
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Lightweight icon + price Quick-Book chips (zero duplicate photo cards; zero LCP contention).
 * Mobile: compact 2-col grid of crisp clinical tiles (3-col at sm). Desktop: compact wrapping pill bar.
 */
export function QuickBookChips({ className }: { className?: string }) {
  const { categories, openCategory } = useQuickBook();
  return (
    <div className={className}>
      <ul
        role="list"
        aria-label="Quick book home care services"
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:flex md:flex-wrap md:gap-2"
      >
        {categories.map((cat) => {
          const Icon = cat.icon;
          const badge =
            cat.price !== null ? (cat.exact ? inr(cat.price) : `${inr(cat.price)}+`) : null;
          return (
            <li key={cat.id}>
              <button
                type="button"
                aria-label={
                  cat.price !== null
                    ? `${cat.name}, ${cat.exact ? inr(cat.price) : `from ${inr(cat.price)}`}`
                    : `${cat.name}, upload prescription`
                }
                onClick={() => openCategory(cat)}
                className="nv-qb-chip group flex min-h-11 w-full items-center gap-2 rounded-xl border border-border/90 bg-white/95 px-2.5 py-2 text-left shadow-[0_2px_10px_-6px_rgb(1_43_54/0.14)] transition-[border-color,background-color,scale,box-shadow] duration-180 hover:border-primary/35 hover:bg-white active:scale-[0.97] motion-reduce:active:scale-100 focus-ring md:w-auto md:rounded-full md:py-1.5 md:pr-3 md:pl-2"
              >
                <span
                  aria-hidden
                  className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-aqua text-primary transition-colors group-hover:bg-primary group-hover:text-white md:rounded-full"
                >
                  <Icon className="size-3.5" strokeWidth={2.1} />
                </span>
                <span aria-hidden className="min-w-0 flex-1 md:flex-none">
                  <span className="block truncate text-[0.8125rem] leading-tight font-semibold text-ink md:inline md:text-[0.875rem]">
                    {cat.shortName}
                  </span>
                  {badge && (
                    <span className="mt-0.5 block text-[0.75rem] leading-tight font-semibold text-primary tabular-nums md:mt-0 md:ml-1.5 md:inline">
                      {badge}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
