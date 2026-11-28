"use client";

import Image from "next/image";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  Check,
  CheckCheck,
  ChevronDown,
  ClipboardPen,
  Clock3,
  DoorOpen,
  FileHeart,
  FileText,
  Gauge,
  MessageCircle,
  Mic,
  PackageCheck,
  Pause,
  PhoneCall,
  Play,
  RotateCcw,
  Stethoscope,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { LogoMark } from "@/components/brand/logo";
import { SITE } from "@/lib/site-facts";
import { cn } from "@/lib/utils";
import { LANGUAGES } from "./l10n";
import { useMotionPaused } from "./motion";
import { revealProps } from "./primitives";
import "./visit-journey.css";

export type JourneyStep = {
  shortLabel: string;
  title: string;
  text: string;
  time: string;
};

const ICONS: LucideIcon[] = [SITE.whatsapp ? MessageCircle : ClipboardPen, PhoneCall, DoorOpen, FileHeart];
const DWELL_MS = [7500, 8500, 9500, 8500];
const IN_VIEW = 0.35;

type Direction = "next" | "prev" | null;

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/**
 * "How it works" interactive 4-step story — works natively on BOTH mobile (<768px) and desktop (>=768px):
 * - Mobile (<768px): Story-style 4-segment interactive progress tabs + WCAG 2.2.2 Pause/Play/Replay pill,
 *   fixed-height swipeable clinical stage (zero horizontal overflow down to 320px), 0-CLS synced active
 *   caption card (all 4 captions stacked in grid-area: 1/1), and a semantic sr-only ordered list.
 * - Desktop (>=768px): 2-column step list beside the phone stage.
 * Auto-plays once when >= 35% in view, pauses off-screen / hidden tab, and renders clean static final frames
 * immediately under prefers-reduced-motion or html[data-motion="paused"].
 */
export function VisitJourney({ steps }: { steps: readonly JourneyStep[] }) {
  const uid = useId();
  const stageRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [run, setRun] = useState(0);
  const [dir, setDir] = useState<Direction>(null);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [inView, setInView] = useState(false);
  const [tabVisible, setTabVisible] = useState(true);
  const [userPaused, setUserPaused] = useState(false);
  const [tookOver, setTookOver] = useState(false);
  const reduced = useMotionPaused();
  const held = userPaused || tookOver;
  const auto = !reduced && !ended && !held;
  const playing = auto && started && inView && tabVisible;
  const n = steps.length;

  const seen = useRef(false);
  const clock = useRef({ key: "", ms: 0 });
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        const screen = e.rootBounds?.height || window.innerHeight;
        const shown = e.isIntersecting ? Math.max(e.intersectionRatio, e.intersectionRect.height / screen) : 0;
        const nowInView = shown >= IN_VIEW;
        setInView(nowInView);
        if (nowInView && !seen.current) {
          seen.current = true;
          setStarted(true);
          setRun((r) => r + 1);
        }
      },
      { threshold: [0, 0.1, 0.2, IN_VIEW, 0.5, 0.75, 1] },
    );
    io.observe(el);
    const onVisibility = () => setTabVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const key = `${active}:${run}`;
    if (clock.current.key !== key) clock.current = { key, ms: 0 };
    const startedAt = performance.now();
    const t = window.setTimeout(
      () => {
        if (active >= n - 1) {
          setEnded(true);
          return;
        }
        setActive(active + 1);
        setRun((r) => r + 1);
        setDir(null);
      },
      Math.max(0, (DWELL_MS[active] ?? 8000) - clock.current.ms),
    );
    return () => {
      window.clearTimeout(t);
      if (clock.current.key === key) clock.current.ms += performance.now() - startedAt;
    };
  }, [playing, active, run, n]);

  const show = (i: number, how: Direction) => {
    seen.current = true;
    setStarted(true);
    setEnded(false);
    setActive(i);
    setRun((r) => r + 1);
    setDir(how);
    setTookOver(true);
  };

  const control = ended ? "replay" : held ? "play" : "pause";
  const toggle = () => {
    if (control === "pause") {
      setUserPaused(true);
      return;
    }
    setUserPaused(false);
    setTookOver(false);
    if (control === "replay") {
      setEnded(false);
      setActive(0);
      setDir(null);
    }
    if (control === "replay" || tookOver) setRun((r) => r + 1);
  };

  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    if (!(e.target as HTMLElement).closest("[data-jn-toggle]")) setTookOver(true);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return;
    swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dx) <= 40 || Math.abs(dx) <= 1.5 * Math.abs(dy)) return;
    const to = active + (dx < 0 ? 1 : -1);
    if (to >= 0 && to < n) show(to, dx < 0 ? "next" : "prev");
  };
  const onPointerCancel = () => {
    swipe.current = null;
  };

  const controlLabel =
    control === "replay" ? "Replay the story" : control === "play" ? "Play the story" : "Pause the story";
  const controlText = control === "replay" ? "Replay" : control === "play" ? "Play" : "Pause";
  const ControlIcon = control === "replay" ? RotateCcw : control === "play" ? Play : Pause;

  return (
    <div
      onFocus={onFocus}
      className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,0.92fr)] md:items-center md:gap-6 lg:grid-cols-12 lg:gap-14"
    >
      {/* Desktop (>= 768px) interactive step list */}
      <ol {...revealProps(0)} className="nv-jn-steps max-md:hidden lg:col-span-5">
        {steps.map((s, i) => {
          const Icon = ICONS[i] ?? Check;
          const isActive = i === active;
          return (
            <li key={s.title} className="nv-jn-step" data-state={isActive ? "current" : i < active ? "done" : undefined}>
              {i < n - 1 && (
                <span aria-hidden className="nv-jn-rail">
                  <span />
                </span>
              )}
              <span aria-hidden className="nv-jn-node">
                <Icon className="nv-jn-node-icon" strokeWidth={2} />
                <Check className="nv-jn-node-tick" strokeWidth={2.5} />
              </span>
              <div className="min-w-0">
                <p className="nv-jn-meta">
                  <span className="nv-jn-no">
                    Step {i + 1}
                    <span className="sr-only">,</span>
                  </span>
                  <span id={`${uid}-time-${i}`} className="nv-jn-time">
                    <Clock3 aria-hidden className="size-3.5 shrink-0" />
                    {s.time}
                  </span>
                </p>
                <h3 className="mt-0.5 text-h4 text-ink">{s.title}</h3>
                <p id={`${uid}-text-${i}`} className="mt-1 text-small text-pretty text-ink-2">
                  {s.text}
                </p>
              </div>
              <button
                type="button"
                onClick={() => show(i, null)}
                aria-current={isActive ? "step" : undefined}
                aria-label={`Step ${i + 1}: ${s.title}`}
                aria-describedby={`${uid}-time-${i} ${uid}-text-${i}`}
                className="nv-jn-pick focus-ring"
              />
              {isActive && !reduced && started && !ended && !tookOver && (
                <span aria-hidden className="nv-jn-track">
                  <span
                    key={run}
                    className="jn-progress block h-full rounded-full bg-primary"
                    style={{ "--dwell": `${DWELL_MS[i] ?? 8000}ms` } as CSSProperties}
                    data-paused={playing ? undefined : ""}
                  />
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {/* Shared Animated Stage Column (Story wrapper on mobile <768px, Phone stage on desktop >=768px) */}
      <div className="min-w-0 lg:col-span-7">
        {/* Mobile (< 768px): 4-segment interactive progress tabs + WCAG 2.2.2 Pause/Play/Replay pill */}
        <div className="mb-3 md:hidden">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[0.8125rem] font-semibold text-primary tabular-nums">
              Step {active + 1} of {n} · {steps[active]?.shortLabel}
            </span>
            {!reduced && (
              <button
                type="button"
                data-jn-toggle=""
                onClick={toggle}
                aria-label={controlLabel}
                className="nv-jn-toggle-sm focus-ring"
              >
                <ControlIcon aria-hidden className="size-3.5" />
                <span>{controlText}</span>
              </button>
            )}
          </div>

          <div role="group" aria-label="Visit steps" className="grid grid-cols-4 gap-1.5">
            {steps.map((s, i) => {
              const isActive = i === active;
              const isPast = i < active;
              const showLiveBar = isActive && !reduced && started && !ended && !tookOver;
              return (
                <button
                  key={s.shortLabel}
                  type="button"
                  onClick={() => show(i, i > active ? "next" : i < active ? "prev" : null)}
                  aria-current={isActive ? "step" : undefined}
                  aria-label={`Step ${i + 1}: ${s.title}`}
                  data-state={isActive ? "current" : isPast ? "done" : undefined}
                  className="nv-jn-tab focus-ring"
                >
                  <span aria-hidden className="nv-jn-tab-bar">
                    {showLiveBar ? (
                      <span
                        key={run}
                        className="jn-progress block h-full w-full rounded-full bg-primary"
                        style={{ "--dwell": `${DWELL_MS[i] ?? 8000}ms` } as CSSProperties}
                        data-paused={playing ? undefined : ""}
                      />
                    ) : (
                      <span
                        className={cn(
                          "block h-full w-full rounded-full transition-colors duration-200",
                          isActive || isPast ? "bg-primary" : "bg-transparent",
                        )}
                      />
                    )}
                  </span>
                  <span className="nv-jn-tab-num" aria-hidden>
                    {i + 1}.
                  </span>
                  <span className="nv-jn-tab-label">{s.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Single shared Stage ref so IntersectionObserver works identically on mobile and desktop */}
        <div ref={stageRef} className="relative">
          <Stage
            active={active}
            run={run}
            dir={dir}
            still={!playing}
            waiting={!started}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
          />
          {!reduced && (
            <button
              type="button"
              data-jn-toggle=""
              onClick={toggle}
              aria-label={controlLabel}
              className="nv-jn-toggle focus-ring max-md:hidden"
            >
              <ControlIcon aria-hidden />
              <span>{controlText}</span>
            </button>
          )}
        </div>

        {/* Mobile (< 768px): 0-CLS Synced Active Caption Card (all 4 stacked in grid-area: 1/1) */}
        <div className="nv-jn-captions mt-3 md:hidden">
          {steps.map((s, i) => {
            const Icon = ICONS[i] ?? Check;
            const isActive = i === active;
            return (
              <div
                key={s.title}
                aria-hidden={!isActive}
                data-active={isActive ? "" : undefined}
                className="nv-jn-caption"
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden
                    className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-aqua text-primary"
                  >
                    <Icon className="size-4.5" strokeWidth={2.1} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                      <h3 className="text-[1rem] leading-snug font-semibold text-ink">
                        {i + 1}. {s.title}
                      </h3>
                      <span className="inline-flex items-center gap-1 rounded-full bg-wash px-2 py-0.5 text-[0.75rem] font-medium text-ink-2 tabular-nums">
                        <Clock3 aria-hidden className="size-3" />
                        {s.time}
                      </span>
                    </div>
                    <p className="mt-1 text-small text-pretty text-ink-2">{s.text}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Semantic ordered list of all 4 steps for mobile screen readers & SEO crawlers */}
        <ol className="sr-only md:hidden">
          {steps.map((s, i) => (
            <li key={s.title}>
              Step {i + 1}: {s.title} ({s.time}) — {s.text}
            </li>
          ))}
        </ol>

        <p aria-hidden className="mt-2.5 text-center text-caption text-pretty text-ink-3 md:mt-3 md:text-note md:text-ink-2">
          Illustrative screens with sample readings. Swipe or tap steps to explore.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* The stage and its four clinical scenes                                    */
/* ------------------------------------------------------------------------- */

const SCENES = [SITE.whatsapp ? ChatScene : RequestScene, CallScene, ArriveScene, DoneScene];
const CALLER_ROLE = SITE.firstCall.who.replace(/^an? /, "");

function Stage({
  active,
  run,
  dir,
  still,
  waiting,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
}: {
  active: number;
  run: number;
  dir: Direction;
  still: boolean;
  waiting: boolean;
  onPointerDown(e: PointerEvent<HTMLDivElement>): void;
  onPointerUp(e: PointerEvent<HTMLDivElement>): void;
  onPointerCancel(): void;
}) {
  const Scene = SCENES[active] ?? SCENES[0];
  return (
    <div
      aria-hidden
      data-still={still ? "" : undefined}
      data-waiting={waiting ? "" : undefined}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className="nv-jn-stage relative isolate flex justify-center px-2.5 py-3 md:px-4 md:py-6 lg:py-12"
    >
      <div className="absolute -top-24 -right-24 -z-10 size-72 rounded-full bg-[radial-gradient(closest-side,rgb(142_211_224/0.35),transparent)] md:size-80" />
      <div className="absolute -bottom-28 -left-24 -z-10 size-72 rounded-full bg-[radial-gradient(closest-side,rgb(1_76_94/0.16),transparent)] md:size-80" />
      <div className="nv-jn-fit relative w-full max-w-[20.5rem] md:max-w-[19.5rem]">
        <div className="nv-jn-device relative h-[24.5rem] overflow-hidden rounded-[1.375rem] border border-border-strong/90 bg-white shadow-[0_18px_40px_-24px_rgb(1_43_54/0.32)] md:h-[30.5rem] md:rounded-[2.25rem] md:border-[6px] md:border-pond md:shadow-[0_40px_80px_-36px_rgb(1_43_54/0.6)]">
          {/* Phone notch: desktop phone frame only */}
          <div className="absolute top-2 left-1/2 z-20 hidden h-5 w-24 -translate-x-1/2 rounded-full bg-pond md:block" />
          <div
            key={`${active}-${run}`}
            data-dir={dir ?? undefined}
            className={cn(dir ? "nv-jn-scene" : "jn-scene", "absolute inset-0 px-3 pt-3.5 pb-3 md:px-4 md:pt-11 md:pb-4")}
          >
            <Scene />
          </div>
        </div>
      </div>
    </div>
  );
}

function ScreenTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="jn-in" style={d(0)}>
      <p className="text-[0.875rem] font-semibold text-ink md:text-[0.9375rem]">{children}</p>
      {sub && <p className="text-[0.6875rem] text-ink-3">{sub}</p>}
    </div>
  );
}

function Face({ src, large = false }: { src: string; large?: boolean }) {
  return (
    <span
      className={cn(
        "relative shrink-0 overflow-hidden rounded-full bg-aqua-2",
        large ? "size-10 md:size-12" : "size-8",
      )}
    >
      <Image src={src} alt="" fill sizes={large ? "48px" : "32px"} className="object-cover" />
    </span>
  );
}

function Tick({ large = false, className }: { large?: boolean; className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-full", large ? "size-7 md:size-8" : "size-5", className)}>
      <Check className={large ? "size-3.5 md:size-4" : "size-3"} strokeWidth={3} />
    </span>
  );
}

function Banner({
  delay,
  dark = false,
  lead,
  title,
  children,
}: {
  delay: number;
  dark?: boolean;
  lead: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "jn-drop absolute -inset-x-1 -top-1 z-10 flex items-center gap-2.5 rounded-2xl p-2.5 shadow-lg md:-inset-x-1.5 md:-top-1.5 md:p-3",
        dark ? "bg-pond text-white" : "bg-white text-ink ring-1 ring-border",
      )}
      style={d(delay)}
    >
      {lead}
      <span className="min-w-0">
        <span className="block truncate font-semibold">{title}</span>
        <span className={cn("block text-[0.6875rem] leading-snug", dark ? "text-on-pine-2" : "text-ink-3")}>{children}</span>
      </span>
    </div>
  );
}

function Bubble({ out = false, delay, time, children }: { out?: boolean; delay: number; time: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "jn-in max-w-[88%] rounded-2xl px-2.5 py-1.5 leading-snug text-ink shadow-xs md:max-w-[85%] md:px-3 md:py-2",
        out ? "self-end rounded-br-md bg-[#d9fdd3]" : "self-start rounded-bl-md bg-white",
      )}
      style={d(delay)}
    >
      {children}
      <span className="mt-0.5 flex items-center justify-end gap-1 text-[0.5625rem] text-ink-3">
        {time}
        {out && <CheckCheck className="size-3 text-sky-ink" />}
      </span>
    </div>
  );
}

/** Step 1 (WhatsApp set): family messages Nivar with prescription / ECG request. */
function ChatScene() {
  return (
    <div className="-mx-3 -mt-3.5 flex h-[calc(100%+1.625rem)] flex-col bg-aqua text-[0.75rem] md:-mx-4 md:-mt-11 md:h-[calc(100%+3.75rem)]">
      <div className="jn-in flex items-center gap-2.5 bg-white px-3 pt-3 pb-2 shadow-xs md:px-4 md:pt-10 md:pb-2.5" style={d(0)}>
        <span className="flex size-7 items-center justify-center rounded-full bg-primary text-[0.6875rem] font-semibold text-white md:size-8">
          N
        </span>
        <span className="flex-1">
          <span className="block font-semibold text-ink">Nivar Health</span>
          <span className="block text-[0.625rem] text-signal-ink">online</span>
        </span>
        <PhoneCall className="size-4 text-primary" />
      </div>

      <div className="flex flex-1 flex-col gap-1.5 px-3 pt-2.5 md:gap-2 md:pt-4">
        <Bubble out delay={300} time="4:02 PM">
          Hi, my mother needs a Smart ECG &amp; check-up in HSR Layout Sector 2.
        </Bubble>
        <Bubble out delay={1000} time="4:02 PM">
          <span className="flex items-center gap-2 rounded-lg bg-white/70 p-1.5 md:p-2">
            <span className="flex size-7 items-center justify-center rounded-md bg-sky-tint text-sky-ink md:size-8">
              <FileText className="size-3.5 md:size-4" />
            </span>
            <span>
              <span className="block font-semibold">Prescription.jpg</span>
              <span className="block text-[0.625rem] text-ink-3">Uploaded</span>
            </span>
          </span>
        </Bubble>
        <span className="jn-out flex w-fit gap-1 self-start rounded-2xl bg-white px-3 py-2 shadow-xs" style={d(2200)}>
          {[0, 1, 2].map((k) => (
            <span key={k} className="size-1.5 rounded-full bg-ink-3/50" />
          ))}
        </span>
        <div className="-mt-[1.875rem] flex flex-col md:-mt-[2.125rem]">
          <Bubble delay={2350} time="4:03 PM">
            Thank you. {SITE.firstCall.whoCapital} will confirm within {SITE.callbackWithin}.
          </Bubble>
        </div>
      </div>

      <div className="jn-in flex items-center gap-2 px-3 pt-1.5 pb-3 md:pt-2 md:pb-4" style={d(200)}>
        <span className="flex h-8 flex-1 items-center rounded-full bg-white px-3 text-ink-3 md:h-9 md:px-3.5">Message</span>
        <span className="flex size-8 items-center justify-center rounded-full bg-primary text-white md:size-9">
          <Mic className="size-3.5 md:size-4" />
        </span>
      </div>
    </div>
  );
}

/** Step 1 (default): unified booking / callback request screen. */
function RequestScene() {
  const kannada = LANGUAGES[1];
  return (
    <div className="relative flex h-full flex-col text-[0.75rem]">
      <div className="jn-in flex items-center gap-2.5" style={d(0)}>
        <LogoMark className="size-7 md:size-8" />
        <span>
          <span className="block text-[0.875rem] font-semibold text-ink md:text-[0.9375rem]">Book a home visit</span>
          <span className="block text-[0.6875rem] text-ink-3">Nivar Health</span>
        </span>
      </div>

      <div className="jn-in mt-6 md:mt-11" style={d(300)}>
        <p className="font-semibold text-ink">Who is the visit for?</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5 md:mt-2">
          {["Myself", "A parent", "A child"].map((who) => (
            <span
              key={who}
              className={cn(
                "rounded-full border px-2.5 py-1 font-medium md:py-1.5",
                who === "A parent" ? "nv-jn-select border-primary bg-aqua text-primary" : "border-border-strong bg-white text-ink-2",
              )}
              style={who === "A parent" ? d(750) : undefined}
            >
              {who}
            </span>
          ))}
        </div>
      </div>

      <div className="jn-in mt-3 md:mt-4" style={d(1050)}>
        <p className="font-semibold text-ink">Preferred language</p>
        <p className="mt-1.5 flex h-8 items-center justify-between rounded-xl border border-border-strong bg-white px-3 text-ink md:mt-2 md:h-9">
          <span>{kannada.english}</span>
          <ChevronDown className="size-3.5 text-primary" />
        </p>
      </div>

      <div className="jn-in mt-3 md:mt-4" style={d(1500)}>
        <p className="font-semibold text-ink">Care needed</p>
        <p className="mt-1.5 rounded-xl border border-border-strong bg-white px-3 py-2 leading-snug text-ink md:mt-2 md:py-2.5">
          Smart ECG &amp; vitals check for my mother in HSR Layout.
        </p>
      </div>

      <span
        className="jn-press mt-auto flex h-9 shrink-0 items-center justify-center rounded-full bg-primary text-[0.8125rem] font-semibold text-white md:h-10"
        style={d(200)}
      >
        Confirm request
      </span>

      <Banner delay={2600} lead={<Face src="/img/care-coordinator-1x1.jpg" />} title="Request sent">
        {SITE.firstCall.whoCapital} calls within {SITE.callbackWithin}.
      </Banner>
    </div>
  );
}

/** Step 2: care coordinator confirms upfront price, doctor verification, and slot. */
function CallScene() {
  const plan = ["Smart ECG & vitals", "Verified by Nivar doctor", "Today, 6:00 PM slot", "Price confirmed upfront"];
  return (
    <div className="relative flex h-full flex-col text-[0.75rem]">
      <ScreenTitle sub="Nivar Health">Slot &amp; quote confirmed</ScreenTitle>

      <div className="jn-in mt-3 flex flex-col items-center rounded-2xl bg-pond px-3 py-3 text-white md:mt-6 md:px-4 md:pt-4 md:pb-3.5" style={d(100)}>
        <span className="relative flex rounded-full ring-1 ring-white/20">
          <span className="jn-ripple motion-loop absolute inset-0 rounded-full bg-mint-glow/25" style={d(400)} />
          <Face src="/img/care-coordinator-1x1.jpg" large />
        </span>
        <span className="mt-1.5 text-[0.875rem] font-semibold md:mt-2.5 md:text-[0.9375rem]">Your {CALLER_ROLE}</span>
        <span className="text-[0.6875rem] text-on-pine-2 tabular-nums">Confirmed · 01:48</span>
        <span className="mt-1.5 flex h-4 items-end gap-[3px] md:mt-2.5 md:h-5">
          {[6, 12, 16, 10, 14, 8, 12, 6, 10].map((h, k) => (
            <span key={k} className="jn-grow w-1 rounded-full bg-mint-glow/80" style={{ height: h, "--d": `${400 + k * 60}ms` } as CSSProperties} />
          ))}
        </span>
      </div>

      <p className="jn-in mt-2.5 font-semibold text-ink-3 md:mt-3.5" style={d(700)}>
        Visit plan
      </p>
      <ul className="mt-1 flex flex-col gap-1 md:mt-1.5 md:gap-1.5">
        {plan.map((x, i) => (
          <li key={x} className="jn-in flex items-center gap-2 rounded-xl bg-white px-2.5 py-1.5 ring-1 ring-border md:gap-2.5 md:px-3 md:py-2" style={d(900 + i * 420)}>
            <Tick className="bg-primary text-white" />
            <span className="truncate font-medium text-ink">{x}</span>
          </li>
        ))}
      </ul>

      <Banner delay={3000} lead={<Tick large className="bg-primary text-white" />} title="Visit confirmed">
        Today, 6:00 PM · Full-time RN assigned
      </Banner>
    </div>
  );
}

const UPDATES = [
  { label: "On the way", time: "5:40 PM", at: 450 },
  { label: "Arrived at your door", time: "6:00 PM", at: 2000 },
  { label: "Live Smart ECG streaming", time: null, at: 2450 },
];

/** Step 3: full-time KSNC nurse arrives with sealed kit, Smart ECG & digital stethoscope. */
function ArriveScene() {
  return (
    <div className="flex h-full flex-col text-[0.75rem]">
      <ScreenTitle sub="Live visit updates">Your Nivar nurse</ScreenTitle>

      <div className="jn-in mt-2 flex items-center gap-2.5 rounded-2xl bg-aqua p-2.5 md:mt-3 md:gap-3 md:p-3" style={d(100)}>
        <Face src="/img/nurse-portrait-1x1.jpg" large />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.8125rem] font-semibold text-ink">Full-time KSNC Nurse</span>
          <span className="relative block h-4 text-[0.6875rem]">
            <span className="jn-out absolute inset-0 text-ink-2" style={d(1900)}>
              On the way
            </span>
            <span className="jn-in absolute inset-0 font-semibold text-primary" style={d(2000)}>
              Has arrived at your door
            </span>
          </span>
        </span>
      </div>

      <ul className="mt-2.5 flex flex-col gap-1.5 md:mt-3">
        {UPDATES.map((u) => (
          <li
            key={u.label}
            className={cn(
              "jn-in flex items-center gap-2 rounded-xl border px-2.5 py-1.5 md:gap-2.5 md:px-3 md:py-2",
              u.time ? "border-border bg-white" : "border-primary/30 bg-aqua/40",
            )}
            style={d(u.at)}
          >
            {u.time ? (
              <Tick className="bg-primary text-white" />
            ) : (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-aqua text-primary">
                <span className="live-dot size-2! text-signal" />
              </span>
            )}
            <span className={cn("min-w-0 flex-1 truncate font-medium", u.time ? "text-ink" : "text-primary")}>
              {u.label}
            </span>
            {u.time && <span className="text-[0.6875rem] text-ink-3 tabular-nums">{u.time}</span>}
          </li>
        ))}
      </ul>

      <p className="jn-in mt-auto pt-2 font-semibold text-ink-3 md:pt-4" style={d(2800)}>
        Live clinical kit
      </p>
      <div className="mt-1.5 grid grid-cols-4 gap-1.5">
        {[
          { icon: Activity, label: "Smart ECG" },
          { icon: Stethoscope, label: "Steth" },
          { icon: Gauge, label: "BP & SpO2" },
          { icon: PackageCheck, label: "Sealed kit" },
        ].map((x, i) => (
          <span key={x.label} className="jn-pop flex flex-col items-center gap-1 rounded-xl bg-white py-1.5 ring-1 ring-border md:py-2" style={d(2900 + i * 140)}>
            <span className="flex size-6 items-center justify-center rounded-lg bg-aqua text-primary md:size-7">
              <x.icon className="size-3.5 md:size-4" />
            </span>
            <span className="truncate text-[0.625rem] font-semibold text-ink-2">{x.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Step 4: Nivar doctor reviews Smart ECG & stethoscope live on video and sends signed report. */
function DoneScene() {
  const rows = [
    { label: "Smart ECG", value: "74 bpm", flag: "Normal" },
    { label: "Stethoscope & BP", value: "Clear · 122/78", flag: "Live" },
  ];
  return (
    <div className="relative flex h-full flex-col text-[0.75rem]">
      <ScreenTitle sub="Doctor live review">Your visit &amp; report</ScreenTitle>

      <div className="jn-in relative mt-7 h-[5.25rem] shrink-0 overflow-hidden rounded-2xl bg-pond md:mt-10 md:h-[6.5rem]" style={d(100)}>
        <Image src="/img/doctor.jpg" alt="" fill sizes="(min-width: 1024px) 270px, 230px" className="object-cover object-[50%_30%]" />
        <span className="absolute top-2 left-2 flex items-center gap-1.5 rounded-full bg-pond/88 px-2 py-0.5 text-[0.625rem] font-semibold text-white">
          <span className="size-1.5 rounded-full bg-trace" />
          Live ECG + Video
        </span>
        <span className="absolute bottom-2 left-2 rounded-full bg-white/95 px-2 py-0.5 text-[0.6875rem] font-semibold text-ink">
          Your Nivar doctor
        </span>
        <span className="jn-pop absolute right-2 bottom-2 flex size-9 items-center justify-center rounded-xl bg-aqua-2 text-primary ring-2 ring-white md:size-11" style={d(450)}>
          <UserRound className="size-4 md:size-5" />
        </span>
      </div>

      <div className="mt-2 flex flex-col gap-1.5 md:mt-3">
        {rows.map((r, i) => (
          <div key={r.label} className="jn-in flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5 ring-1 ring-border md:px-3 md:py-2" style={d(650 + i * 400)}>
            <span className="truncate text-ink-3">{r.label}</span>
            <span className="flex shrink-0 items-center gap-1.5">
              <span className="font-semibold text-ink tabular-nums">{r.value}</span>
              <span className="rounded-full bg-aqua px-1.5 py-0.5 text-[0.625rem] font-semibold text-primary">
                {r.flag}
              </span>
            </span>
          </div>
        ))}
      </div>

      <div className="jn-in mt-2 flex flex-1 flex-col justify-end rounded-2xl bg-aqua p-2 md:mt-3 md:p-2.5" style={d(1550)}>
        <Bubble delay={1750} time="6:40 PM">
          <span className="flex items-center gap-2 rounded-lg bg-aqua p-1.5 md:p-2">
            <span className="flex size-7 items-center justify-center rounded-md bg-rose-tint text-rose-ink md:size-8">
              <FileHeart className="size-3.5 md:size-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-semibold">Visit report.pdf</span>
              <span className="block text-[0.625rem] text-ink-3">Signed by KMC doctor</span>
            </span>
          </span>
        </Bubble>
      </div>

      <Banner delay={3100} dark lead={<Tick large className="bg-mint-glow text-pond" />} title="Care done">
        Signed report sent {SITE.report.channel}
      </Banner>
    </div>
  );
}
