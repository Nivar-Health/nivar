"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, ClipboardList, Clock, Loader2, Send, Siren } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import {
  BEDSIDE_ACTION_CATEGORIES,
  BEDSIDE_ACTION_PRESETS,
  getBedsideAction,
  type BedsideActionCategory,
  type BedsideActionPreset,
} from "@/lib/bedside-actions";
import { formatTime } from "@/lib/format";
import { useBookingRoom, useSocketEvent } from "@/lib/socket";
import type { BookingCue } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface BedsideSuggestionsTrayProps {
  bookingId: string;
  /** Light card inside ConsultPanel vs dark translucent drawer inside Full-Screen video HUD. */
  variant?: "light" | "dark";
  /** Start expanded (default true in dark HUD, collapsible in light inline card). */
  defaultExpanded?: boolean;
  className?: string;
}

/**
 * 1-Tap Doctor -> Nurse In-Call Bedside Suggestions Tray (#7).
 * Sends structured `bedside_action` cues (`POST /api/bookings/[id]/cues`) and displays live
 * `Pending` -> `Done ✓` state updates via `cue:created` & `cue:updated`.
 */
export function BedsideSuggestionsTray({
  bookingId,
  variant = "light",
  defaultExpanded = false,
  className,
}: BedsideSuggestionsTrayProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [category, setCategory] = useState<"all" | BedsideActionCategory>("all");
  const [actions, setActions] = useState<BookingCue[]>([]);
  const [sendingCode, setSendingCode] = useState<string | null>(null);

  useBookingRoom(bookingId);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    api
      .get<{ cues: BookingCue[] }>(`/bookings/${bookingId}/cues`, { signal: controller.signal })
      .then(({ cues }) => {
        if (!active) return;
        setActions(cues.filter((c) => c.cueType === "bedside_action"));
      })
      .catch(() => {});
    return () => {
      active = false;
      controller.abort();
    };
  }, [bookingId]);

  useSocketEvent<{ cue: BookingCue }>("cue:created", (payload) => {
    const c = payload?.cue;
    if (!c || c.bookingId !== bookingId || c.cueType !== "bedside_action") return;
    setActions((prev) => (prev.some((x) => x.id === c.id) ? prev : [...prev, c]));
  });

  useSocketEvent<{ cue: BookingCue }>("cue:updated", (payload) => {
    const c = payload?.cue;
    if (!c || c.bookingId !== bookingId || c.cueType !== "bedside_action") return;
    setActions((prev) => {
      const exists = prev.some((x) => x.id === c.id);
      if (!exists) return [...prev, c];
      return prev.map((x) => (x.id === c.id ? c : x));
    });
  });

  const latestByCode = useMemo(() => {
    const map = new Map<string, BookingCue>();
    for (const c of actions) {
      if (c.actionCode) map.set(c.actionCode, c);
    }
    return map;
  }, [actions]);

  const pendingCount = useMemo(
    () => actions.filter((a) => a.actionStatus === "pending").length,
    [actions],
  );
  const doneCount = useMemo(
    () => actions.filter((a) => a.actionStatus === "done").length,
    [actions],
  );

  const visiblePresets = useMemo(
    () =>
      category === "all"
        ? BEDSIDE_ACTION_PRESETS
        : BEDSIDE_ACTION_PRESETS.filter((p) => p.category === category),
    [category],
  );

  const sendAction = async (preset: BedsideActionPreset) => {
    if (sendingCode) return;
    setSendingCode(preset.code);
    try {
      const { cue } = await api.post<{ cue: BookingCue }>(`/bookings/${bookingId}/cues`, {
        cueType: "bedside_action",
        actionCode: preset.code,
      });
      setActions((prev) => (prev.some((x) => x.id === cue.id) ? prev : [...prev, cue]));
      toast.success(`Sent to bedside RN: ${preset.title}`);
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't send bedside action."));
    } finally {
      setSendingCode(null);
    }
  };

  const isDark = variant === "dark";

  return (
    <div
      className={cn(
        "rounded-xl border transition-colors",
        isDark
          ? "border-white/15 bg-black/75 text-white backdrop-blur-md"
          : "border-[#147A74]/25 bg-[#F6FAFB]/80 text-foreground",
        className,
      )}
    >
      {/* Header / Toggle Bar */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className={cn(
          "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold outline-none focus-ring rounded-xl",
          isDark ? "text-white hover:bg-white/5" : "text-foreground hover:bg-muted/40",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <ClipboardList className={cn("size-3.5 shrink-0", isDark ? "text-[#5EEAD4]" : "text-primary")} aria-hidden />
          <span className="truncate">1-Tap RN Bedside Suggestions</span>
          {pendingCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#D97706] px-1.5 py-px text-[10px] font-bold text-white tabular-nums">
              <Clock className="size-2.5" aria-hidden />
              {pendingCount} pending
            </span>
          )}
          {doneCount > 0 && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-[#16A34A] px-1.5 py-px text-[10px] font-bold text-white tabular-nums">
              <Check className="size-2.5" aria-hidden />
              {doneCount}
            </span>
          )}
        </span>
        {expanded ? (
          <ChevronUp className="size-4 shrink-0 opacity-70" aria-hidden />
        ) : (
          <ChevronDown className="size-4 shrink-0 opacity-70" aria-hidden />
        )}
      </button>

      {/* Quick Preview Row when Collapsed (top 4 most-used actions + any active pending/done pills) */}
      {!expanded && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2.5">
          {BEDSIDE_ACTION_PRESETS.slice(0, 4).map((preset) => {
            const latest = latestByCode.get(preset.code);
            const status = latest?.actionStatus;
            const busy = sendingCode === preset.code;
            return (
              <button
                key={preset.code}
                type="button"
                disabled={busy}
                onClick={() => void sendAction(preset)}
                title={preset.rnInstruction}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors outline-none focus-ring",
                  status === "done"
                    ? isDark
                      ? "border-[#16A34A]/60 bg-[#16A34A]/25 text-[#86EFAC]"
                      : "border-[#16A34A]/45 bg-[#ECFDF5] text-[#166534]"
                    : status === "pending"
                      ? isDark
                        ? "border-[#F59E0B]/60 bg-[#F59E0B]/20 text-[#FDE68A]"
                        : "border-[#D97706]/50 bg-[#FEF3C7] text-[#92400E]"
                      : isDark
                        ? "border-white/20 bg-white/10 text-white hover:bg-white/20"
                        : "border-border bg-white text-foreground hover:border-primary/40 hover:bg-[#E6F4F3]/60",
                )}
              >
                {busy ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : status === "done" ? (
                  <Check className="size-3" />
                ) : status === "pending" ? (
                  <Clock className="size-3" />
                ) : (
                  <Send className="size-2.5 opacity-65" />
                )}
                <span>{preset.shortLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className={cn(
              "inline-flex h-7 items-center rounded-full px-2 text-[11px] font-semibold",
              isDark ? "text-[#5EEAD4] hover:bg-white/10" : "text-primary hover:bg-muted",
            )}
          >
            +{BEDSIDE_ACTION_PRESETS.length - 4} more
          </button>
        </div>
      )}

      {/* Expanded Category Tabs + All 12 Presets + Live Completed/Pending Tracker */}
      {expanded && (
        <div className={cn("flex flex-col gap-2.5 border-t px-3 py-2.5", isDark ? "border-white/10" : "border-border/70")}>
          {/* Category pills */}
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setCategory("all")}
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-colors",
                category === "all"
                  ? isDark
                    ? "bg-white text-ink"
                    : "bg-primary text-white"
                  : isDark
                    ? "bg-white/10 text-white/80 hover:bg-white/15"
                    : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              All ({BEDSIDE_ACTION_PRESETS.length})
            </button>
            {BEDSIDE_ACTION_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-colors",
                  category === cat.id
                    ? isDark
                      ? "bg-white text-ink"
                      : "bg-primary text-white"
                    : isDark
                      ? "bg-white/10 text-white/80 hover:bg-white/15"
                      : "bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Action Chips Grid */}
          <div className="flex flex-wrap gap-1.5">
            {visiblePresets.map((preset) => {
              const latest = latestByCode.get(preset.code);
              const status = latest?.actionStatus;
              const isStat = preset.urgency === "stat";
              const busy = sendingCode === preset.code;

              return (
                <button
                  key={preset.code}
                  type="button"
                  disabled={busy}
                  onClick={() => void sendAction(preset)}
                  title={preset.rnInstruction}
                  className={cn(
                    "inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors outline-none focus-ring",
                    status === "done"
                      ? isDark
                        ? "border-[#16A34A]/60 bg-[#16A34A]/25 text-[#86EFAC]"
                        : "border-[#16A34A]/45 bg-[#ECFDF5] text-[#166534]"
                      : status === "pending"
                        ? isDark
                          ? "border-[#F59E0B]/60 bg-[#F59E0B]/20 text-[#FDE68A]"
                          : "border-[#D97706]/55 bg-[#FEF3C7] text-[#92400E]"
                        : isStat
                          ? isDark
                            ? "border-[#F87171]/60 bg-[#DC2626]/30 text-[#FECACA] hover:bg-[#DC2626]/45"
                            : "border-[#DC2626]/45 bg-[#FDE8E8]/80 text-[#9B1C1C] hover:bg-[#FDE8E8]"
                          : isDark
                            ? "border-white/20 bg-white/10 text-white hover:bg-white/20"
                            : "border-border bg-white text-foreground hover:border-primary/45 hover:bg-[#E6F4F3]/60",
                  )}
                >
                  {busy ? (
                    <Loader2 className="size-3 animate-spin shrink-0" />
                  ) : status === "done" ? (
                    <Check className="size-3 shrink-0" />
                  ) : status === "pending" ? (
                    <Clock className="size-3 shrink-0" />
                  ) : isStat ? (
                    <Siren className="size-3 shrink-0" />
                  ) : (
                    <Send className="size-2.5 shrink-0 opacity-65" />
                  )}
                  <span>{preset.shortLabel}</span>
                  {status === "pending" && <span className="text-[9.5px] font-bold uppercase opacity-80">· Sent</span>}
                  {status === "done" && <span className="text-[9.5px] font-bold uppercase opacity-90">· Done</span>}
                </button>
              );
            })}
          </div>

          {/* Active Requested Actions Status Strip */}
          {actions.length > 0 && (
            <div className={cn("flex flex-col gap-1 border-t pt-2", isDark ? "border-white/10" : "border-border/70")}>
              <p className={cn("text-[10px] font-bold tracking-wide uppercase", isDark ? "text-white/60" : "text-muted-foreground")}>
                Sent to Bedside RN ({actions.length})
              </p>
              <ul className="flex max-h-28 flex-col gap-1 overflow-y-auto">
                {[...actions].reverse().slice(0, 6).map((a) => {
                  const preset = getBedsideAction(a.actionCode);
                  const done = a.actionStatus === "done";
                  return (
                    <li
                      key={a.id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px]",
                        isDark ? "bg-white/8" : "bg-white border border-border/70",
                      )}
                    >
                      <span className="truncate font-medium">{preset?.title ?? a.message}</span>
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[10px] font-bold",
                          done
                            ? "bg-[#16A34A] text-white"
                            : a.actionStatus === "dismissed"
                              ? "bg-muted text-muted-foreground"
                              : "bg-[#D97706] text-white",
                        )}
                      >
                        {done ? (
                          <>
                            <Check className="size-2.5" aria-hidden />
                            Done {a.completedAt ? formatTime(a.completedAt) : ""}
                          </>
                        ) : a.actionStatus === "dismissed" ? (
                          "Dismissed"
                        ) : (
                          "Pending"
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
