"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  LoaderCircle,
  RotateCcw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/api";
import { getBedsideAction, type BedsideActionTargetSection } from "@/lib/bedside-actions";
import { formatTime } from "@/lib/format";
import { useBookingRoom, useOnReconnect, useSocketEvent } from "@/lib/socket";
import type { BookingCue, CueActionStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

function targetJumpLabel(target: BedsideActionTargetSection, actionCode?: string | null): string | null {
  if (actionCode === "REPEAT_BP_5M" || actionCode === "POSTURAL_BP") return "Open BP";
  if (actionCode === "RECHECK_SPO2") return "Open SpO2";
  if (actionCode === "CHECK_GRBS") return "Open Sugar";
  if (actionCode === "TEMP_RECHECK") return "Open Temp";
  switch (target) {
    case "vitals":
      return "Open Vitals";
    case "ecg":
      return "Open ECG";
    case "stethoscope":
      return "Open Steth";
    case "video":
      return "Open Video";
    default:
      return null;
  }
}

function isBedsideAction(cue: BookingCue): boolean {
  return cue.cueType === "bedside_action" || Boolean(cue.actionCode);
}

function sortPendingActions(list: BookingCue[]): BookingCue[] {
  return [...list].sort((a, b) => {
    const aStat = getBedsideAction(a.actionCode)?.urgency === "stat" ? 1 : 0;
    const bStat = getBedsideAction(b.actionCode)?.urgency === "stat" ? 1 : 0;
    if (aStat !== bStat) return bStat - aStat;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/**
 * High-visibility Nurse Live Doctor Bedside Action Suggestions Checklist (#7).
 * Loads existing `bedside_action` cues from `GET /api/bookings/[id]/cues`,
 * stays live via `cue:created` and `cue:updated` on `booking:<id>`, and lets the RN
 * mark actions Done or Dismissed via `PATCH /api/bookings/[id]/cues/[cueId]`.
 */
export function BedsideActionsCard({
  bookingId,
  onJumpToTarget,
}: {
  bookingId: string;
  onJumpToTarget?: (target: BedsideActionTargetSection, actionCode?: string | null) => void;
}) {
  const [cues, setCues] = useState<BookingCue[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  useBookingRoom(bookingId);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    api
      .get<{ cues: BookingCue[] }>(`/bookings/${bookingId}/cues`, { signal: controller.signal })
      .then(({ cues: loaded }) => {
        if (!active) return;
        setCues(loaded.filter(isBedsideAction));
      })
      .catch(() => {
        // Keep current list on transient load error; reconnect handler retries.
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [bookingId, reloadNonce]);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);
  useOnReconnect(reload);

  useSocketEvent<{ cue: BookingCue }>("cue:created", (payload) => {
    const incoming = payload?.cue;
    if (!incoming || incoming.bookingId !== bookingId || !isBedsideAction(incoming)) return;
    setCues((prev) => (prev.some((c) => c.id === incoming.id) ? prev : [...prev, incoming]));
    if (incoming.senderRole !== "nurse") {
      const preset = getBedsideAction(incoming.actionCode);
      const title = preset ? `Doctor request: ${preset.title}` : "New doctor bedside request";
      if (preset?.urgency === "stat") {
        toast.error(title, { description: preset.rnInstruction, duration: 10_000 });
      } else {
        toast.info(title, { description: preset ? preset.rnInstruction : incoming.message, duration: 6_000 });
      }
    }
  });

  useSocketEvent<{ cue: BookingCue }>("cue:updated", (payload) => {
    const updated = payload?.cue;
    if (!updated || updated.bookingId !== bookingId || !isBedsideAction(updated)) return;
    setCues((prev) => {
      if (prev.some((c) => c.id === updated.id)) {
        return prev.map((c) => (c.id === updated.id ? updated : c));
      }
      return [...prev, updated];
    });
  });

  const updateStatus = async (cueId: string, actionStatus: CueActionStatus) => {
    if (busyId) return;
    setBusyId(cueId);
    try {
      const { cue } = await api.patch<{ cue: BookingCue }>(`/bookings/${bookingId}/cues/${cueId}`, {
        actionStatus,
      });
      setCues((prev) => prev.map((c) => (c.id === cue.id ? cue : c)));
      if (actionStatus === "done") {
        toast.success("Marked done — doctor notified");
      } else if (actionStatus === "dismissed") {
        toast("Request dismissed");
      }
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't update request."));
    } finally {
      setBusyId(null);
    }
  };

  if (cues.length === 0) return null;

  const pending = sortPendingActions(cues.filter((c) => !c.actionStatus || c.actionStatus === "pending"));
  const resolved = [...cues]
    .filter((c) => c.actionStatus === "done" || c.actionStatus === "dismissed")
    .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt));

  const hasStat = pending.some((c) => getBedsideAction(c.actionCode)?.urgency === "stat");
  const hasPriority = pending.some((c) => getBedsideAction(c.actionCode)?.urgency === "priority");
  const doneCount = resolved.filter((c) => c.actionStatus === "done").length;

  // When all requests are completed/dismissed, collapse cleanly into a compact confirmation bar.
  if (pending.length === 0) {
    return (
      <section
        aria-label="Completed doctor bedside requests"
        className="flex flex-col gap-2 rounded-2xl border border-[#16A34A]/35 bg-[#ECFDF5]/80 px-4 py-3 text-[#166534]"
      >
        <button
          type="button"
          onClick={() => setShowResolved((v) => !v)}
          aria-expanded={showResolved}
          className="flex w-full items-center justify-between gap-2 text-left outline-none focus-ring"
        >
          <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden />
            <span className="truncate">
              Doctor bedside requests ({doneCount} done{resolved.length > doneCount ? `, ${resolved.length - doneCount} dismissed` : ""})
            </span>
          </span>
          <ChevronDown
            className={cn("size-4 shrink-0 transition-transform", showResolved && "rotate-180")}
            aria-hidden
          />
        </button>

        {showResolved && (
          <ul className="flex flex-col gap-1.5 border-t border-[#16A34A]/20 pt-2">
            {resolved.map((cue) => {
              const preset = getBedsideAction(cue.actionCode);
              const isBusy = busyId === cue.id;
              return (
                <li
                  key={cue.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-white/80 px-3 py-2 text-xs text-foreground"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium line-through decoration-muted-foreground/50">
                      {preset?.title ?? cue.message}
                    </p>
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      {cue.actionStatus === "done" ? "Done" : "Dismissed"}
                      {cue.completedAt ? ` · ${formatTime(cue.completedAt)}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void updateStatus(cue.id, "pending")}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted focus-ring"
                  >
                    {isBusy ? <LoaderCircle className="size-3 animate-spin" /> : <RotateCcw className="size-3" />}
                    Reopen
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section
      role="region"
      aria-label="Doctor bedside requests"
      className={cn(
        "flex flex-col gap-3 rounded-2xl border-2 p-4 shadow-soft",
        hasStat
          ? "border-[#DC2626] bg-[#FEF2F2]/80"
          : hasPriority
            ? "border-[#D97706] bg-[#FFFBEB]/75"
            : "border-primary bg-[#E6F4F3]/60",
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-xl text-white",
              hasStat ? "bg-[#DC2626]" : hasPriority ? "bg-[#D97706]" : "bg-primary",
            )}
          >
            {hasStat ? <AlertTriangle className="size-5" aria-hidden /> : <ClipboardList className="size-5" aria-hidden />}
          </span>
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2 text-sm font-bold text-foreground">
              Doctor Bedside Requests
              <span
                className={cn(
                  "inline-flex h-5 items-center rounded-full px-2 text-[11px] font-bold text-white tabular-nums",
                  hasStat ? "bg-[#DC2626]" : hasPriority ? "bg-[#D97706]" : "bg-primary",
                )}
              >
                {pending.length} pending
              </span>
            </h2>
            <p className="text-xs text-muted-foreground">
              Tap Mark Done once completed — the doctor sees it instantly.
            </p>
          </div>
        </div>
      </div>

      {/* Pending Action Cards */}
      <ul className="flex flex-col gap-2.5">
        {pending.map((cue) => {
          const preset = getBedsideAction(cue.actionCode);
          const urgency = preset?.urgency ?? "priority";
          const isStat = urgency === "stat";
          const isBusy = busyId === cue.id;
          const defaultCombined = preset ? `${preset.title}: ${preset.rnInstruction}` : "";
          const title = preset?.title ?? cue.message;
          const instruction =
            preset && cue.message.trim() === defaultCombined.trim()
              ? preset.rnInstruction
              : preset
                ? cue.message
                : null;
          const jumpLabel =
            preset && onJumpToTarget ? targetJumpLabel(preset.targetSection, cue.actionCode) : null;

          return (
            <li
              key={cue.id}
              className={cn(
                "flex flex-col gap-2.5 rounded-xl border bg-card p-3.5 shadow-soft",
                isStat ? "border-[#DC2626]/55" : urgency === "priority" ? "border-[#D97706]/45" : "border-primary/30",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase",
                        isStat
                          ? "bg-[#FDE8E8] text-[#9B1C1C]"
                          : urgency === "priority"
                            ? "bg-[#FEF3C7] text-[#92400E]"
                            : "bg-[#E6F4F3] text-primary",
                      )}
                    >
                      {isStat ? "STAT" : urgency === "priority" ? "Priority" : "Bedside"}
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {cue.senderRole === "doctor"
                        ? `Dr. ${cue.senderName.replace(/^dr\.?\s*/i, "").trim()}`
                        : cue.senderName}{" "}
                      · {formatTime(cue.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-snug font-semibold text-foreground">{title}</p>
                  {instruction && (
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{instruction}</p>
                  )}
                </div>

                {jumpLabel && preset && onJumpToTarget && (
                  <button
                    type="button"
                    onClick={() => onJumpToTarget(preset.targetSection, cue.actionCode)}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-primary/30 bg-[#E6F4F3]/70 px-2.5 text-xs font-semibold text-primary transition-colors outline-none hover:bg-[#E6F4F3] focus-ring"
                  >
                    {jumpLabel}
                    <ArrowDownRight className="size-3.5" aria-hidden />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void updateStatus(cue.id, "done")}
                  className="h-11 flex-1 rounded-xl text-sm font-semibold"
                >
                  {isBusy ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" strokeWidth={2.75} />}
                  Mark Done
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => void updateStatus(cue.id, "dismissed")}
                  className="h-11 shrink-0 rounded-xl px-3.5 text-sm font-medium text-muted-foreground"
                >
                  <X className="size-4" aria-hidden />
                  Dismiss
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      {/* Completed history toggle when mixed pending + completed */}
      {resolved.length > 0 && (
        <div className="border-t border-border/60 pt-2">
          <button
            type="button"
            onClick={() => setShowResolved((v) => !v)}
            aria-expanded={showResolved}
            className="flex w-full items-center justify-between gap-2 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-ring"
          >
            <span>
              {doneCount} completed{resolved.length > doneCount ? `, ${resolved.length - doneCount} dismissed` : ""}
            </span>
            <ChevronDown
              className={cn("size-3.5 transition-transform", showResolved && "rotate-180")}
              aria-hidden
            />
          </button>
          {showResolved && (
            <ul className="mt-2 flex flex-col gap-1.5">
              {resolved.map((cue) => {
                const preset = getBedsideAction(cue.actionCode);
                const isBusy = busyId === cue.id;
                return (
                  <li
                    key={cue.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-card/85 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-muted-foreground line-through">
                        {preset?.title ?? cue.message}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void updateStatus(cue.id, "pending")}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-muted focus-ring"
                    >
                      Undo
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
