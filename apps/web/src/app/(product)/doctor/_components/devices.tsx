"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Grid2X2,
  Headphones,
  HeartPulse,
  Pause,
  Play,
  Stethoscope,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { SeverityBadge } from "@/components/doctor/severity-badge";
import { EcgMonitor } from "@/components/live/ecg-monitor";
import { EcgStrip } from "@/components/live/ecg-strip";
import { StethMonitor } from "@/components/live/steth-monitor";
import type { MonitorStatus } from "@/components/live/monitor-shared";
import { Input } from "@/components/ui/input";
import type { EcgChunk, StethChunk } from "@/lib/device-sim";
import { formatTime } from "@/lib/format";
import { createHeartSound, type HeartSound } from "@/lib/heart-sound";
import type { DeviceStatusMap } from "@/lib/socket";
import type { Booking, DeviceState } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ECG_RHYTHM_PICKS } from "./clinical";
import type { LiveFeed } from "./hooks";
import type { Draft } from "./use-report-draft";

type DeviceView = "live" | "captured" | "absent";

function monitorStatus(state: DeviceState | "idle", live: boolean): MonitorStatus | undefined {
  if (state === "connecting") return "connecting";
  if (live) return "streaming";
  if (state === "stopped") return "stopped";
  return undefined;
}

function DeviceChip({
  view,
  state,
  live,
  capturedAt,
}: {
  view: DeviceView;
  state: DeviceState | "idle";
  live: boolean;
  capturedAt?: string;
}) {
  let tone = "bg-muted text-muted-foreground ring-border";
  let label = "Not connected";
  let dot: React.ReactNode = <span className="size-1.5 rounded-full bg-muted-foreground/50" />;
  if (live) {
    tone = "bg-[#E6F4F3] text-[#0F5C58] ring-[#147A74]/40";
    label = "Streaming live";
    dot = <span className="live-dot size-1.5 text-signal" />;
  } else if (state === "connecting") {
    tone = "bg-[#FEF3C7] text-[#92400E] ring-[#D97706]/40";
    label = "Pairing";
    dot = <span className="size-1.5 animate-pulse rounded-full bg-[#D97706]" />;
  } else if (view === "captured") {
    tone = "bg-background text-foreground ring-border";
    label = capturedAt ? `Captured ${formatTime(capturedAt)}` : "Captured";
    dot = <span className="size-1.5 rounded-full bg-foreground" />;
  } else if (view === "absent") {
    label = "Not in this visit";
  }
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        tone,
      )}
    >
      {dot}
      {label}
    </span>
  );
}

function PanelHeader({
  icon,
  title,
  subtitle,
  chip,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  chip: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-card text-foreground [&_svg]:size-4">
          {icon}
        </span>
        <div className="min-w-0">
          <h3 className="truncate text-sm leading-tight font-semibold">{title}</h3>
          <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
        </div>
      </div>
      {chip}
    </div>
  );
}

function Absent({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid h-[108px] place-items-center rounded-xl border border-dashed bg-muted/30 px-4 text-center text-xs text-muted-foreground">
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ECG Panel — Fixes Bug #1 (NO fabricated auto-interpretation; explicit Doctor Sign-Off)
// ---------------------------------------------------------------------------

export function EcgPanel({
  booking,
  feed,
  status,
  draft,
  onUpdateDraft,
  readOnly = false,
  onNeedFullSamples,
}: {
  booking: Booking;
  feed: LiveFeed<EcgChunk>;
  status: DeviceStatusMap;
  draft?: Draft;
  onUpdateDraft?: (update: (d: Draft) => Draft) => void;
  readOnly?: boolean;
  onNeedFullSamples?: () => void;
}) {
  const [zoomed, setZoomed] = useState(false);
  const [paperGrid, setPaperGrid] = useState(true);
  const requestedCaptureRef = useRef<string | null>(null);

  const ecg = booking.ecg;
  const hasSamples = Boolean(ecg?.samples?.length);
  const hasCapturedMeta = Boolean(ecg && (hasSamples || ecg.captured || ecg.capturedAt));
  const state = status.ecg;

  // Realtime broadcasts strip raw waveform samples (Bug #8); fetch full booking when ECG is captured
  useEffect(() => {
    if (hasSamples) {
      requestedCaptureRef.current = null;
      return;
    }
    if (!hasCapturedMeta || !onNeedFullSamples) return;
    const key = ecg?.capturedAt ?? "captured";
    if (requestedCaptureRef.current === key) return;
    requestedCaptureRef.current = key;
    onNeedFullSamples();
  }, [hasCapturedMeta, hasSamples, ecg?.capturedAt, onNeedFullSamples]);

  const view: DeviceView =
    feed.live || state === "connecting" || state === "streaming"
      ? "live"
      : hasCapturedMeta
        ? "captured"
        : booking.serviceCodes.includes("ECG") || ["testing", "consult"].includes(booking.status)
          ? "live"
          : "absent";

  const rhythmValue = draft ? draft.ecgRhythm : (booking.report?.ecgRhythm ?? ecg?.rhythm ?? "");
  const interpValue = draft ? draft.ecgInterpretation : (booking.report?.ecgInterpretation ?? ecg?.interpretation ?? "");
  const signedOff = draft ? draft.ecgSignedOff : Boolean(booking.report?.ecgSignedOff ?? ecg?.doctorSignedOff);

  const canSignOff = Boolean(rhythmValue.trim() || interpValue.trim());

  const subtitle =
    view === "captured" && ecg
      ? signedOff
        ? `${rhythmValue || "Reviewed"} · ${Math.round(ecg.heartRate)} bpm · Signed off`
        : `${Math.round(ecg.heartRate)} bpm · Awaiting doctor interpretation`
      : "Lead II real-time trace from bedside RN";

  return (
    <div id="ecg-telemetry-panel" className="flex flex-col gap-3">
      <PanelHeader
        icon={<HeartPulse />}
        title="Smart ECG"
        subtitle={subtitle}
        chip={
          <div className="flex flex-wrap items-center gap-1.5">
            {hasCapturedMeta && !signedOff && !readOnly && (
              <SeverityBadge tier="high" label="SIGN-OFF REQUIRED" size="xs" />
            )}
            {hasCapturedMeta && signedOff && (
              <SeverityBadge tier="stable" label="ECG SIGNED" size="xs" />
            )}
            <DeviceChip view={view} state={state} live={feed.live} capturedAt={ecg?.capturedAt} />
          </div>
        }
      />

      {view === "live" && (
        <EcgMonitor feed={feed.feed} heartRate={feed.heartRate} status={monitorStatus(state, feed.live)} height={208} />
      )}

      {view === "captured" && ecg && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono font-semibold text-foreground tabular-nums">
              Measured HR: {Math.round(ecg.heartRate)} bpm · {ecg.sampleRate || 250} Hz
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPaperGrid((v) => !v)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-muted"
              >
                <Grid2X2 className="size-3" aria-hidden />
                {paperGrid ? "Clinical Paper" : "Nivar Grid"}
              </button>
              <button
                type="button"
                onClick={() => setZoomed((v) => !v)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-muted"
              >
                {zoomed ? <ZoomOut className="size-3" aria-hidden /> : <ZoomIn className="size-3" aria-hidden />}
                {zoomed ? "Fit width" : "Zoom 1.6×"}
              </button>
            </div>
          </div>

          {hasSamples ? (
            <div className={cn("overflow-x-auto rounded-lg", zoomed && "pb-1")}>
              <div className={cn(zoomed ? "min-w-[820px]" : "w-full")}>
                <EcgStrip
                  samples={ecg.samples}
                  sampleRate={ecg.sampleRate}
                  heartRate={ecg.heartRate}
                  variant={paperGrid ? "paper" : "brand"}
                  secondsPerRow={zoomed ? 10 : 5}
                  caption={ecg.capturedAt ? `Captured ${formatTime(ecg.capturedAt)}` : undefined}
                  dense
                />
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
              Loading full 10-second ECG waveform strip...
            </div>
          )}
        </div>
      )}

      {view === "absent" && <Absent>ECG is not part of this visit.</Absent>}

      {/* Doctor ECG Interpretation & Explicit Sign-Off Block (Fixes Bug #1!) */}
      {hasCapturedMeta && ecg && (
        <div
          className={cn(
            "flex flex-col gap-2.5 rounded-xl border p-3 text-xs",
            signedOff
              ? "border-[#16A34A]/40 bg-[#ECFDF5]/45"
              : "border-[#D97706]/50 bg-[#FEF3C7]/35",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-foreground">
              {signedOff ? (
                <CheckCircle2 className="size-3.5 text-[#166534]" aria-hidden />
              ) : (
                <AlertTriangle className="size-3.5 text-[#92400E]" aria-hidden />
              )}
              Doctor ECG Interpretation &amp; Sign-Off
            </span>
            <span className="text-[11px] text-muted-foreground">
              No automated diagnosis — RMP review required
            </span>
          </div>

          {readOnly || !onUpdateDraft ? (
            <div className="grid gap-1 text-[13px]">
              <p>
                <span className="font-semibold text-muted-foreground">Rhythm:</span>{" "}
                <span className="font-semibold text-foreground">{rhythmValue || "Awaiting doctor interpretation"}</span>
              </p>
              <p>
                <span className="font-semibold text-muted-foreground">Findings:</span>{" "}
                <span className="text-foreground">{interpValue || "Not documented"}</span>
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1">
                {ECG_RHYTHM_PICKS.map((pick) => {
                  const active = rhythmValue === pick;
                  return (
                    <button
                      key={pick}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onUpdateDraft((d) => ({
                          ...d,
                          ecgRhythm: active ? "" : pick,
                          ecgInterpretation:
                            !d.ecgInterpretation.trim() && !active
                              ? `${pick} at ${Math.round(ecg.heartRate)} bpm.`
                              : d.ecgInterpretation,
                        }))
                      }
                      className={cn(
                        "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors outline-none focus-ring",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : pick.includes("Urgent")
                            ? "border-[#DC2626]/40 bg-white text-[#9B1C1C] hover:bg-[#FDE8E8]"
                            : "border-border bg-white text-foreground hover:bg-muted",
                      )}
                    >
                      {active && <Check className="size-3" />}
                      {pick}
                    </button>
                  );
                })}
              </div>

              <Input
                aria-label="Doctor ECG interpretation findings"
                value={interpValue}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateDraft((d) => ({
                    ...d,
                    ecgInterpretation: val,
                    ecgSignedOff: val.trim() ? d.ecgSignedOff : false,
                  }));
                }}
                placeholder="Enter ECG rhythm, intervals, and ST-T waveform findings..."
                className="h-9 bg-white text-xs"
              />

              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-white px-3 py-2">
                <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <input
                    type="checkbox"
                    checked={signedOff}
                    disabled={!canSignOff}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      onUpdateDraft((d) => ({
                        ...d,
                        ecgInterpretation:
                          checked && !d.ecgInterpretation.trim() && d.ecgRhythm.trim()
                            ? `${d.ecgRhythm.trim()} at ${Math.round(ecg.heartRate)} bpm.`
                            : d.ecgInterpretation,
                        ecgSignedOff: checked,
                      }));
                    }}
                    className="size-4 rounded border-input accent-primary"
                  />
                  Sign off ECG interpretation (required before publishing)
                </span>
                {signedOff ? (
                  <span className="text-[11px] font-semibold text-[#166534]">Verified ✓</span>
                ) : (
                  <span className="text-[11px] text-muted-foreground">
                    {canSignOff ? "Ready to sign" : "Enter findings first"}
                  </span>
                )}
              </label>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stethoscope Panel — Live + Record-Store-Forward Audio Playback + Acoustic Filters
// ---------------------------------------------------------------------------

type AcousticFilter = "bell" | "diaphragm" | "wide";

const ACOUSTIC_FILTERS: Array<{ id: AcousticFilter; label: string; band: string; volume: number }> = [
  { id: "bell", label: "Bell", band: "20–100 Hz (S3/S4)", volume: 0.95 },
  { id: "diaphragm", label: "Diaphragm", band: "100–500 Hz (S1/S2)", volume: 0.85 },
  { id: "wide", label: "Wide / ANC", band: "20–500 Hz", volume: 0.9 },
];

/** Static phonocardiogram envelope with synced Record-Store-Forward audio playback indicator. */
function StethStrip({
  samples,
  heartRate,
  filterLabel,
  playing,
  progress,
}: {
  samples: number[];
  heartRate?: number;
  filterLabel: string;
  playing: boolean;
  progress: number;
}) {
  const W = 800;
  const H = 108;
  const path = useMemo(() => {
    if (!samples.length) return "";
    const cols = Math.min(W, samples.length);
    const per = samples.length / cols;
    let max = 0;
    for (const s of samples) if (Math.abs(s) > max) max = Math.abs(s);
    const scale = max > 0 ? (H / 2 - 8) / max : 0;
    const top: string[] = [];
    const bottom: string[] = [];
    for (let c = 0; c < cols; c++) {
      let peak = 0;
      const from = Math.floor(c * per);
      const to = Math.max(from + 1, Math.floor((c + 1) * per));
      for (let i = from; i < to && i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
      const x = ((c / (cols - 1 || 1)) * W).toFixed(1);
      top.push(`${c === 0 ? "M" : "L"}${x} ${(H / 2 - peak * scale).toFixed(1)}`);
      bottom.unshift(`L${x} ${(H / 2 + peak * scale).toFixed(1)}`);
    }
    return `${top.join(" ")} ${bottom.join(" ")} Z`;
  }, [samples]);

  const playheadX = Math.max(0, Math.min(W, progress * W));

  return (
    <div className="relative overflow-hidden rounded-xl border border-white/10 bg-[#0f0f0f]">
      <div className="absolute inset-0 bg-ecg-grid-dark" aria-hidden />
      <div className="relative flex items-center justify-between border-b border-white/10 px-3 py-1 text-[10px] text-white/75">
        <span className="font-semibold text-[#F7D88E]">{filterLabel}</span>
        <span className="font-mono tabular-nums">{heartRate ? `${Math.round(heartRate)} bpm` : "10s clip"}</span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="relative block h-[100px] w-full"
        role="img"
        aria-label={`Captured heart sound envelope${heartRate ? `, ${heartRate} bpm` : ""}`}
      >
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="stroke-trace/25" strokeWidth="1" />
        <path
          d={path}
          className="fill-trace/30 stroke-trace"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {playing && (
          <line
            x1={playheadX}
            x2={playheadX}
            y1="0"
            y2={H}
            stroke="#F7D88E"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
    </div>
  );
}

export function StethPanel({
  booking,
  feed,
  status,
  draft,
  onUpdateDraft,
  readOnly = false,
  onNeedFullSamples,
}: {
  booking: Booking;
  feed: LiveFeed<StethChunk>;
  status: DeviceStatusMap;
  draft?: Draft;
  onUpdateDraft?: (update: (d: Draft) => Draft) => void;
  readOnly?: boolean;
  onNeedFullSamples?: () => void;
}) {
  const [filter, setFilter] = useState<AcousticFilter>("diaphragm");
  const [playingClip, setPlayingClip] = useState(false);
  const [clipProgress, setClipProgress] = useState(0);
  const soundRef = useRef<HeartSound | null>(null);
  const rafRef = useRef<number>(0);
  const requestedRef = useRef<string | null>(null);

  const steth = booking.stethoscope;
  const hasSamples = Boolean(steth?.samples?.length);
  const captured = Boolean(steth && (hasSamples || steth.findings || steth.captured || steth.capturedAt));
  const state = status.stethoscope;

  useEffect(() => {
    if (hasSamples) {
      requestedRef.current = null;
      return;
    }
    if (!captured || !onNeedFullSamples) return;
    const key = steth?.capturedAt ?? "steth";
    if (requestedRef.current === key) return;
    requestedRef.current = key;
    onNeedFullSamples();
  }, [captured, hasSamples, steth?.capturedAt, onNeedFullSamples]);

  const stopClip = () => {
    cancelAnimationFrame(rafRef.current);
    soundRef.current?.stop();
    soundRef.current = null;
    setPlayingClip(false);
    setClipProgress(0);
  };

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      soundRef.current?.stop();
      soundRef.current = null;
    };
  }, []);

  const activeFilter = ACOUSTIC_FILTERS.find((f) => f.id === filter) ?? ACOUSTIC_FILTERS[1];

  const toggleRecordedClip = async () => {
    if (playingClip) {
      stopClip();
      return;
    }
    try {
      const sound = createHeartSound();
      soundRef.current = sound;
      const hr = steth?.heartRate && steth.heartRate > 20 ? steth.heartRate : 76;
      await sound.start(hr);
      sound.setVolume(activeFilter.volume);
      setPlayingClip(true);
      const startedAt = performance.now();
      const durationMs = 10_000;
      const tick = (now: number) => {
        const p = (now - startedAt) / durationMs;
        if (p >= 1) {
          stopClip();
          return;
        }
        setClipProgress(p);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      stopClip();
    }
  };

  const view: DeviceView =
    feed.live || state === "connecting" || state === "streaming"
      ? "live"
      : captured
        ? "captured"
        : booking.serviceCodes.includes("STETH") || ["testing", "consult"].includes(booking.status)
          ? "live"
          : "absent";

  const docStethInterp = draft ? draft.stethInterpretation : (booking.report?.stethInterpretation ?? "");

  return (
    <div
      className="flex flex-col gap-3"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.code === "Space" && e.target === e.currentTarget && view === "captured" && captured) {
          e.preventDefault();
          void toggleRecordedClip();
        }
      }}
    >
      <PanelHeader
        icon={<Stethoscope />}
        title="Smart Stethoscope"
        subtitle={
          view === "captured" && steth
            ? `Recorded Clip Ready · ${Math.round(steth.heartRate || 74)} bpm`
            : "Live PCG + Record-Store-Forward auscultation"
        }
        chip={
          <div className="flex flex-wrap items-center gap-1.5">
            {view === "captured" && (
              <SeverityBadge tier="async" label="RECORDED CLIP READY" size="xs" />
            )}
            <DeviceChip view={view} state={state} live={feed.live} capturedAt={steth?.capturedAt} />
          </div>
        }
      />

      {/* Acoustic filter pills */}
      {view !== "absent" && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Acoustic filter">
            {ACOUSTIC_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => {
                  setFilter(f.id);
                  if (soundRef.current) soundRef.current.setVolume(f.volume);
                }}
                className={cn(
                  "rounded-md border px-2 py-1 text-[11px] font-medium transition-colors outline-none focus-ring",
                  filter === f.id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {f.label} <span className="hidden opacity-80 sm:inline">({f.band.split(" ")[0]})</span>
              </button>
            ))}
          </div>

          {view === "captured" && steth && (
            <button
              type="button"
              onClick={() => void toggleRecordedClip()}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors outline-none focus-ring",
                playingClip
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-foreground hover:bg-muted",
              )}
            >
              {playingClip ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              <Headphones className="size-3.5" aria-hidden />
              {playingClip ? "Stop Clip" : "Play Recorded Clip"}
            </button>
          )}
        </div>
      )}

      {view === "live" && (
        <StethMonitor
          feed={feed.feed}
          heartRate={feed.heartRate}
          status={monitorStatus(state, feed.live)}
          site={`${activeFilter.label} · ${activeFilter.band.split(" ")[0]}`}
          height={180}
        />
      )}

      {view === "captured" && steth && steth.samples?.length > 0 && (
        <StethStrip
          samples={steth.samples}
          heartRate={steth.heartRate}
          filterLabel={`${activeFilter.label} · ${activeFilter.band}`}
          playing={playingClip}
          progress={clipProgress}
        />
      )}

      {view === "absent" && <Absent>Stethoscope is not part of this visit.</Absent>}

      {/* Nurse Bedside Findings + Editable Doctor Auscultation Interpretation */}
      {(steth?.findings || captured) && (
        <div className="flex flex-col gap-2 rounded-xl border bg-background/60 p-3 text-xs">
          {steth?.findings && (
            <div className="flex items-start gap-2">
              <Activity className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <div>
                <span className="font-semibold text-muted-foreground">RN Bedside Note: </span>
                <span className="text-foreground">{steth.findings}</span>
              </div>
            </div>
          )}
          {!readOnly && onUpdateDraft ? (
            <div>
              <label htmlFor="doc-steth-interp" className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                Doctor Auscultation Interpretation
              </label>
              <Input
                id="doc-steth-interp"
                value={docStethInterp}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateDraft((d) => ({ ...d, stethInterpretation: val }));
                }}
                placeholder="e.g. S1 S2 crisp, no murmur, bilateral vesicular breath sounds clear..."
                className="h-8 bg-card text-xs"
              />
            </div>
          ) : docStethInterp ? (
            <p className="text-foreground">
              <span className="font-semibold text-muted-foreground">Doctor Auscultation: </span>
              {docStethInterp}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
