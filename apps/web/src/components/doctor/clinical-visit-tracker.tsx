"use client";

import { useMemo } from "react";
import { Check, CircleSlash, Navigation, Radio } from "lucide-react";
import { etaMinutes, haversineKm } from "@/components/live/geo";
import { firstName, formatTime } from "@/lib/format";
import { useNurseLocation } from "@/lib/socket";
import { populated, type Booking, type BookingStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ClinicalStage {
  key: BookingStatus;
  label: string;
  shortLabel: string;
}

const CLINICAL_STAGES: readonly ClinicalStage[] = [
  { key: "confirmed", label: "Confirmed", shortLabel: "Confirmed" },
  { key: "assigned", label: "Assigned", shortLabel: "Assigned" },
  { key: "en_route", label: "En Route", shortLabel: "En Route" },
  { key: "arrived", label: "Arrived", shortLabel: "Arrived" },
  { key: "testing", label: "Vitals/ECG", shortLabel: "Vitals/ECG" },
  { key: "consult", label: "Live Consult", shortLabel: "Consult" },
  { key: "reporting", label: "Reporting", shortLabel: "Reporting" },
  { key: "completed", label: "Completed", shortLabel: "Done" },
] as const;

const LIVE_STAGES = new Set<BookingStatus>(["en_route", "arrived", "testing", "consult"]);

function stageIndexFor(status: BookingStatus): number {
  if (status === "pending_payment") return 0;
  const idx = CLINICAL_STAGES.findIndex((s) => s.key === status);
  return idx >= 0 ? idx : 0;
}

function countSavedVitals(booking: Booking): number {
  const v = booking.vitals;
  if (!v) return 0;
  let count = 0;
  if (typeof v.bpSystolic === "number" && typeof v.bpDiastolic === "number") count += 1;
  if (typeof v.heartRate === "number") count += 1;
  if (typeof v.spo2 === "number") count += 1;
  if (typeof v.sugar === "number") count += 1;
  if (typeof v.temperatureF === "number") count += 1;
  return count;
}

function timelineTime(booking: Booking, status: BookingStatus): string | null {
  const list = booking.timeline ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const item = list[i];
    if (item.status === status || (status === "confirmed" && item.status === "pending_payment")) {
      return formatTime(item.at);
    }
  }
  return null;
}

export interface ClinicalVisitTrackerProps {
  booking: Booking;
  /** Compact horizontal progress strip for Doctor Dashboard cards. Defaults to full 38px cockpit strip. */
  compact?: boolean;
  /** Optional pre-computed ETA in minutes when en route. Falls back to live nurse location socket. */
  etaMin?: number | null;
  className?: string;
}

/**
 * Live Nurse & Patient Visit Progress Tracker (#2).
 * Maps the 8 clinical milestones (`Confirmed -> Assigned -> En Route -> Arrived -> Vitals/ECG -> Live Consult -> Reporting -> Completed`)
 * with real-time nurse ETA, vitals/ECG/consent readiness, and timeline tooltips.
 */
export function ClinicalVisitTracker({
  booking,
  compact = false,
  etaMin,
  className,
}: ClinicalVisitTrackerProps) {
  const nurse = populated(booking.nurse);
  const isEnRoute = booking.status === "en_route";
  const liveLoc = useNurseLocation(isEnRoute && etaMin == null ? booking.id : null, booking.nurseLocation);

  const addrLat = booking.address?.lat;
  const addrLng = booking.address?.lng;
  const computedEta =
    typeof etaMin === "number" && Number.isFinite(etaMin)
      ? Math.max(1, Math.round(etaMin))
      : isEnRoute && liveLoc && addrLat && addrLng
        ? etaMinutes(haversineKm(liveLoc, { lat: addrLat, lng: addrLng }))
        : null;

  const cancelled = booking.status === "cancelled";
  const currentIdx = stageIndexFor(booking.status);
  const activeStage = CLINICAL_STAGES[currentIdx] ?? CLINICAL_STAGES[0];
  const isLive = LIVE_STAGES.has(booking.status);

  const nurseFirst = nurse ? firstName(nurse.name) : null;
  const patientFirst = firstName(booking.patient.name);
  const vitalsSaved = countSavedVitals(booking);
  const wantsEcg = booking.serviceCodes.includes("ECG");
  const ecgCaptured = Boolean(
    booking.ecg && (booking.ecg.captured || booking.ecg.capturedAt || booking.ecg.samples?.length),
  );
  const consentGranted = Boolean(booking.telemedConsent?.granted);

  const liveReadout = useMemo(() => {
    if (cancelled) return booking.cancelReason ? `Cancelled · ${booking.cancelReason}` : "Visit cancelled";
    const rnTag = nurseFirst ? `RN ${nurseFirst}` : "Bedside RN";
    switch (booking.status) {
      case "pending_payment":
      case "confirmed":
        return "Awaiting RN assignment";
      case "assigned":
        return `${rnTag} assigned`;
      case "en_route":
        return `${rnTag} en route${computedEta ? ` · ~${computedEta}m ETA` : ""}`;
      case "arrived":
        return `${rnTag} at bedside · Consent ${consentGranted ? "✓" : "pending"}`;
      case "testing": {
        const parts = [`${rnTag}`, `${vitalsSaved} vital${vitalsSaved === 1 ? "" : "s"}`];
        if (wantsEcg) parts.push(`ECG ${ecgCaptured ? "✓" : "pending"}`);
        parts.push(`Consent ${consentGranted ? "✓" : "pending"}`);
        return parts.join(" · ");
      }
      case "consult":
        return `${rnTag} & ${patientFirst} live`;
      case "reporting":
        return `${rnTag} done · Awaiting RMP signature`;
      case "completed": {
        const doneAt = timelineTime(booking, "completed");
        return doneAt ? `Signed & published · ${doneAt}` : "Signed & published";
      }
      default:
        return activeStage.label;
    }
  }, [
    cancelled,
    booking,
    nurseFirst,
    computedEta,
    consentGranted,
    vitalsSaved,
    wantsEcg,
    ecgCaptured,
    patientFirst,
    activeStage.label,
  ]);

  if (compact) {
    return (
      <div
        className={cn("flex flex-col gap-1.5", className)}
        aria-label={`Visit progress: Stage ${currentIdx + 1} of ${CLINICAL_STAGES.length}, ${activeStage.label}`}
      >
        {/* 8-segment slim horizontal progress bar */}
        <div className="grid grid-cols-8 gap-1" role="progressbar" aria-valuenow={cancelled ? 0 : currentIdx + 1} aria-valuemin={1} aria-valuemax={CLINICAL_STAGES.length}>
          {CLINICAL_STAGES.map((stage, idx) => {
            const done = !cancelled && idx < currentIdx;
            const current = !cancelled && idx === currentIdx;
            const at = timelineTime(booking, stage.key);
            return (
              <span
                key={stage.key}
                title={at ? `${stage.label} · ${at}` : stage.label}
                className={cn(
                  "h-1.5 rounded-full transition-colors",
                  cancelled
                    ? "bg-destructive/25"
                    : done
                      ? "bg-primary"
                      : current
                        ? isLive
                          ? "bg-[#147A74] animate-pulse motion-reduce:animate-none"
                          : "bg-primary"
                        : "bg-border",
                )}
              />
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] leading-tight">
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            {cancelled ? (
              <CircleSlash className="size-3 shrink-0 text-destructive" aria-hidden />
            ) : isLive ? (
              <span className="live-dot size-1.5 shrink-0 text-signal" aria-hidden />
            ) : (
              <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
            )}
            <span>
              {cancelled
                ? "Cancelled"
                : `Stage ${currentIdx + 1}/8 · ${activeStage.label}${isEnRoute && computedEta ? ` (~${computedEta}m)` : ""}`}
            </span>
          </span>
          <span className="truncate text-muted-foreground">{liveReadout}</span>
        </div>
      </div>
    );
  }

  // Full 38px pinned strip for Doctor Consult Cockpit (right under ClinicalSafetyTopBar)
  return (
    <nav
      aria-label="Live nurse and patient visit progress"
      className={cn(
        "flex min-h-[38px] shrink-0 items-center justify-between gap-3 border-b border-border bg-card/95 px-3 py-1.5 backdrop-blur-sm lg:px-4",
        className,
      )}
    >
      <ol className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {CLINICAL_STAGES.map((stage, idx) => {
          const done = !cancelled && idx < currentIdx;
          const current = !cancelled && idx === currentIdx;
          const at = timelineTime(booking, stage.key);
          const stageLabel =
            stage.key === "en_route" && current && computedEta
              ? `En Route (~${computedEta}m)`
              : stage.shortLabel;

          return (
            <li key={stage.key} className="flex shrink-0 items-center gap-1">
              <span
                title={at ? `${stage.label} · ${at}` : stage.label}
                aria-current={current ? "step" : undefined}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] leading-none transition-colors whitespace-nowrap",
                  cancelled
                    ? "text-muted-foreground/60"
                    : current
                      ? "border border-[#147A74]/45 bg-[#E6F4F3] font-bold text-[#014C5E] shadow-2xs"
                      : done
                        ? "bg-primary/10 font-medium text-primary"
                        : "text-muted-foreground/70",
                )}
              >
                {done ? (
                  <Check className="size-3 shrink-0 text-primary" aria-hidden />
                ) : current && isLive ? (
                  <span className="live-dot size-1.5 shrink-0 text-signal" aria-hidden />
                ) : (
                  <span
                    className={cn(
                      "grid size-3.5 shrink-0 place-items-center rounded-full text-[9px] font-bold tabular-nums",
                      current ? "bg-primary text-white" : "bg-muted text-muted-foreground",
                    )}
                    aria-hidden
                  >
                    {idx + 1}
                  </span>
                )}
                <span>{stageLabel}</span>
              </span>
              {idx < CLINICAL_STAGES.length - 1 && (
                <span
                  aria-hidden
                  className={cn(
                    "h-px w-2.5 shrink-0 lg:w-4",
                    !cancelled && idx < currentIdx ? "bg-primary/50" : "bg-border",
                  )}
                />
              )}
            </li>
          );
        })}
      </ol>

      {/* Live Contextual Readout (RN name + ETA / Vitals / ECG / Consent) */}
      <div className="hidden shrink-0 items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground md:inline-flex">
        {cancelled ? (
          <CircleSlash className="size-3 text-destructive" aria-hidden />
        ) : isEnRoute ? (
          <Navigation className="size-3 text-[#147A74]" aria-hidden />
        ) : isLive ? (
          <Radio className="size-3 text-[#147A74]" aria-hidden />
        ) : null}
        <span className="max-w-[300px] truncate tabular-nums">{liveReadout}</span>
      </div>
    </nav>
  );
}
