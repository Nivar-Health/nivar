"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Loader2,
  Lock,
  MessageSquareLock,
  Send,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getBedsideAction } from "@/lib/bedside-actions";
import { firstName, formatTime } from "@/lib/format";
import { useBookingRoom, useSocketEvent } from "@/lib/socket";
import type { BookingCue, CueActionStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

function formatClinicianLabel(role: string, rawName?: string | null): string {
  const clean = (rawName ?? "").replace(/^dr\.?\s*/i, "").trim();
  const given = firstName(clean);
  if (role === "doctor") return given ? `Dr. ${given}` : "Doctor";
  if (role === "nurse") return given ? `RN ${given}` : "Bedside RN";
  return given || "Ops";
}

const DOCTOR_QUICK_CUES = [
  "Reposition ECG leads",
  "Repeat BP (seated)",
  "Show med strips on cam",
  "Check pedal edema",
  "Confirm known allergies",
] as const;

const NURSE_QUICK_CUES = [
  "Patient ready for video",
  "Rechecking BP now",
  "Adjusting ECG leads",
  "Updated vitals saved",
  "Needs urgent review",
] as const;

export interface CueBarProps {
  bookingId: string;
  role: "doctor" | "nurse";
  patientName?: string;
  bookingCode?: string;
  counterpartName?: string;
  /** Preserved for backwards compatibility. */
  compact?: boolean;
  className?: string;
}

/**
 * LinkedIn-style collapsible floating private RN <-> Doctor clinical chat dock (#3).
 * - Strictly hidden from patients (RLS-enforced `booking_cues`).
 * - Supports both regular chat cues and structured `bedside_action` cards (`cue:created` & `cue:updated`).
 * - Collapsed pill shows unread counter + 5-second non-intrusive peek snippet on incoming messages.
 * - Anchored bottom-right (`right-5 bottom-4` desktop; `right-3 bottom-24` mobile above sticky bars),
 *   so it never collides with the bottom-left floating Video PiP dock.
 */
export function CueBar({
  bookingId,
  role,
  patientName,
  bookingCode,
  counterpartName,
  className,
}: CueBarProps) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [cues, setCues] = useState<BookingCue[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [peekCue, setPeekCue] = useState<BookingCue | null>(null);

  const openRef = useRef(open);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useBookingRoom(bookingId);

  // Initial load of cue thread
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    api
      .get<{ cues: BookingCue[] }>(`/bookings/${bookingId}/cues`, { signal: controller.signal })
      .then(({ cues: loaded }) => {
        if (!active) return;
        setCues(loaded);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [bookingId]);

  const triggerPeek = useCallback((incoming: BookingCue) => {
    setPeekCue(incoming);
    if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
    peekTimerRef.current = setTimeout(() => {
      setPeekCue((cur) => (cur?.id === incoming.id ? null : cur));
      peekTimerRef.current = null;
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
    };
  }, []);

  // Realtime: new cue or bedside action
  useSocketEvent<{ cue: BookingCue }>("cue:created", (payload) => {
    const incoming = payload?.cue;
    if (!incoming || incoming.bookingId !== bookingId) return;
    setCues((prev) => {
      if (prev.some((c) => c.id === incoming.id)) return prev;
      return [...prev, incoming];
    });
    const isMine = user?.id === incoming.senderId;
    if (!isMine && !openRef.current) {
      setUnreadCount((n) => n + 1);
      triggerPeek(incoming);
    }
  });

  // Realtime: bedside action marked done / dismissed
  useSocketEvent<{ cue: BookingCue }>("cue:updated", (payload) => {
    const updated = payload?.cue;
    if (!updated || updated.bookingId !== bookingId) return;
    setCues((prev) => {
      const exists = prev.some((c) => c.id === updated.id);
      if (!exists) return [...prev, updated];
      return prev.map((c) => (c.id === updated.id ? updated : c));
    });
    if (!openRef.current && role === "doctor" && updated.actionStatus === "done") {
      triggerPeek(updated);
    }
  });

  // Scroll thread to bottom on open or new messages
  useEffect(() => {
    if (!open) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, cues.length]);

  // Collapse on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const openDock = useCallback(() => {
    setOpen(true);
    setUnreadCount(0);
    setPeekCue(null);
    if (peekTimerRef.current) {
      clearTimeout(peekTimerRef.current);
      peekTimerRef.current = null;
    }
    window.setTimeout(() => inputRef.current?.focus(), 60);
  }, []);

  const sendCue = async (raw: string) => {
    const message = raw.trim();
    if (!message || sending) return;
    setSending(true);
    try {
      const { cue } = await api.post<{ cue: BookingCue }>(`/bookings/${bookingId}/cues`, {
        message,
        cueType: "chat",
      });
      setCues((prev) => (prev.some((c) => c.id === cue.id) ? prev : [...prev, cue]));
      setText("");
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't send message."));
    } finally {
      setSending(false);
    }
  };

  const updateActionStatus = async (cueId: string, actionStatus: CueActionStatus) => {
    if (updatingId) return;
    setUpdatingId(cueId);
    try {
      const { cue } = await api.patch<{ cue: BookingCue }>(`/bookings/${bookingId}/cues/${cueId}`, {
        actionStatus,
      });
      setCues((prev) => prev.map((c) => (c.id === cue.id ? cue : c)));
      if (actionStatus === "done") toast.success("Bedside action marked done");
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't update bedside action."));
    } finally {
      setUpdatingId(null);
    }
  };

  const pendingActionsCount = useMemo(
    () => cues.filter((c) => c.cueType === "bedside_action" && c.actionStatus === "pending").length,
    [cues],
  );

  const quickCues = role === "doctor" ? DOCTOR_QUICK_CUES : NURSE_QUICK_CUES;
  const counterpartTag = counterpartName
    ? formatClinicianLabel(role === "doctor" ? "nurse" : "doctor", counterpartName)
    : role === "doctor"
      ? "Bedside RN"
      : "Doctor";

  return (
    <div
      className={cn(
        "fixed right-3 bottom-24 z-40 flex flex-col items-end gap-2 md:right-5 md:bottom-4 print:hidden",
        className,
      )}
    >
      {/* 5-second non-intrusive peek snippet when collapsed and a new message arrives */}
      {!open && peekCue && (
        <div
          role="status"
          className="animate-in flex max-w-[300px] items-start gap-2 rounded-2xl border border-[#147A74]/35 bg-card p-2.5 text-xs shadow-lift duration-200 fade-in slide-in-from-bottom-2"
        >
          <button
            type="button"
            onClick={openDock}
            className="min-w-0 flex-1 text-left outline-none focus-ring rounded-lg"
          >
            <p className="flex items-center gap-1.5 text-[11px] font-bold text-[#014C5E]">
              <span className="size-1.5 rounded-full bg-[#147A74]" aria-hidden />
              {peekCue.actionStatus === "done"
                ? `✓ Completed by ${counterpartName ? `RN ${firstName(counterpartName)}` : "the bedside nurse"}`
                : formatClinicianLabel(peekCue.senderRole, peekCue.senderName)}
            </p>
            <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-foreground">
              {peekCue.cueType === "bedside_action"
                ? (getBedsideAction(peekCue.actionCode)?.title ?? peekCue.message)
                : peekCue.message}
            </p>
          </button>
          <button
            type="button"
            aria-label="Dismiss message preview"
            onClick={() => setPeekCue(null)}
            className="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </div>
      )}

      {/* Expanded Floating Drawer */}
      {open ? (
        <section
          aria-label="Private RN and Doctor clinical chat"
          className="animate-in flex h-[420px] max-h-[calc(100dvh-120px)] w-[340px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-[#014C5E]/25 bg-card shadow-lift duration-150 fade-in slide-in-from-bottom-3"
        >
          {/* Deep Nivar Teal Patient-Context Header */}
          <header className="flex shrink-0 items-center justify-between gap-2 bg-primary px-3.5 py-2.5 text-white">
            <div className="flex min-w-0 items-center gap-2">
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-white/15">
                <MessageSquareLock className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs leading-tight font-bold">
                  {patientName ? `${patientName}${bookingCode ? ` · ${bookingCode}` : ""}` : "RN ↔ Doctor Chat"}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-[10px] text-white/80">
                  <Lock className="size-2.5 shrink-0" aria-hidden />
                  <span className="truncate">Private · Hidden from patient · {counterpartTag}</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Collapse clinical chat"
              title="Minimize (Esc)"
              className="grid size-7 shrink-0 place-items-center rounded-lg text-white/85 transition-colors outline-none hover:bg-white/15 hover:text-white focus-ring"
            >
              <ChevronDown className="size-4" />
            </button>
          </header>

          {/* Thread Feed */}
          <div
            ref={listRef}
            className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto bg-muted/35 px-3 py-3"
          >
            {loading ? (
              <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Loading private thread...
              </div>
            ) : cues.length === 0 ? (
              <div className="my-auto flex flex-col items-center gap-1.5 px-3 text-center text-xs text-muted-foreground">
                <Lock className="size-5 text-primary/60" aria-hidden />
                <p className="font-medium text-foreground">Private RN ↔ Doctor channel</p>
                <p className="leading-relaxed">
                  {role === "doctor"
                    ? "Coordinate quietly with the bedside RN without speaking over the patient."
                    : "Private messages and bedside requests from the doctor appear here."}
                </p>
              </div>
            ) : (
              cues.map((c) => {
                const mine = user?.id === c.senderId;
                const isAction = c.cueType === "bedside_action";
                const preset = isAction ? getBedsideAction(c.actionCode) : null;

                if (isAction) {
                  const status = c.actionStatus ?? "pending";
                  const isDone = status === "done";
                  const isDismissed = status === "dismissed";
                  const isStat = preset?.urgency === "stat";

                  return (
                    <div
                      key={c.id}
                      className={cn(
                        "flex flex-col gap-1.5 rounded-xl border p-2.5 text-xs shadow-2xs",
                        isDone
                          ? "border-[#16A34A]/40 bg-[#ECFDF5]/80"
                          : isDismissed
                            ? "border-border bg-muted/50 opacity-75"
                            : isStat
                              ? "border-2 border-[#DC2626] bg-[#FDE8E8]/85"
                              : "border-[#D97706]/50 bg-[#FEF3C7]/45",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold tracking-wide uppercase">
                          <ClipboardCheck className="size-3 shrink-0" aria-hidden />
                          {isStat ? "STAT Bedside Action" : "Bedside Action"}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold",
                            isDone
                              ? "bg-[#16A34A] text-white"
                              : isDismissed
                                ? "bg-muted text-muted-foreground"
                                : "bg-[#D97706] text-white",
                          )}
                        >
                          {isDone ? (
                            <>
                              <Check className="size-2.5" aria-hidden /> Done
                            </>
                          ) : isDismissed ? (
                            "Dismissed"
                          ) : (
                            <>
                              <Clock className="size-2.5" aria-hidden /> Pending
                            </>
                          )}
                        </span>
                      </div>
                      <p className="font-semibold text-foreground">{preset?.title ?? c.message}</p>
                      {preset?.rnInstruction && (
                        <p className="text-[11px] leading-snug text-muted-foreground">{preset.rnInstruction}</p>
                      )}
                      <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-muted-foreground">
                        <span>
                          {formatClinicianLabel(c.senderRole, c.senderName)} · {formatTime(c.createdAt)}
                        </span>
                        {isDone && c.completedAt && (
                          <span className="font-semibold text-[#166534] tabular-nums">
                            Done {formatTime(c.completedAt)}
                          </span>
                        )}
                      </div>
                      {role === "nurse" && status === "pending" && (
                        <div className="mt-1 flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            disabled={updatingId === c.id}
                            onClick={() => void updateActionStatus(c.id, "done")}
                            className="h-7 flex-1 bg-[#16A34A] px-2.5 text-[11px] font-semibold text-white hover:bg-[#15803D]"
                          >
                            {updatingId === c.id ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : (
                              <CheckCircle2 className="size-3" />
                            )}
                            Mark Done
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                }

                return (
                  <div
                    key={c.id}
                    className={cn(
                      "flex max-w-[85%] flex-col gap-0.5 rounded-2xl px-3 py-2 text-xs shadow-2xs",
                      mine
                        ? "self-end rounded-br-sm bg-[#E6F4F3] text-[#013A48] ring-1 ring-[#147A74]/20"
                        : "self-start rounded-bl-sm border border-border bg-card text-foreground",
                    )}
                  >
                    <div className="flex items-center justify-between gap-3 text-[10px] opacity-75">
                      <span className="font-semibold">
                        {mine ? "You" : formatClinicianLabel(c.senderRole, c.senderName)}
                      </span>
                      <span className="tabular-nums">{formatTime(c.createdAt)}</span>
                    </div>
                    <p className="leading-snug break-words">{c.message}</p>
                  </div>
                );
              })
            )}
          </div>

          {/* Quick Clinical Reply Chips (compact horizontal scroll) */}
          <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-border/70 bg-card px-2.5 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {quickCues.map((q) => (
              <button
                key={q}
                type="button"
                disabled={sending}
                onClick={() => void sendCue(q)}
                className="shrink-0 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground/85 transition-colors outline-none hover:border-[#147A74]/50 hover:bg-[#E6F4F3]/70 hover:text-[#014C5E] focus-ring"
              >
                {q}
              </button>
            ))}
          </div>

          {/* Send Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendCue(text);
            }}
            className="flex shrink-0 items-center gap-1.5 border-t border-border bg-card px-2.5 py-2"
          >
            <Input
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={role === "doctor" ? "Message nurse quietly..." : "Reply to doctor..."}
              maxLength={600}
              className="h-9 bg-background text-xs"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!text.trim() || sending}
              aria-label="Send private message"
              className="h-9 shrink-0 px-3"
            >
              {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
            </Button>
          </form>
        </section>
      ) : (
        /* Collapsed High-Contrast Nivar Teal Pill */
        <button
          type="button"
          onClick={openDock}
          aria-expanded={false}
          aria-label={`Open private RN and Doctor chat${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
          className="group flex h-11 items-center gap-2.5 rounded-full bg-primary pr-3.5 pl-3 text-xs font-semibold text-white shadow-lift ring-1 ring-white/15 transition-all outline-none hover:bg-primary-hover focus-ring"
        >
          <span className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-white/15">
            <MessageSquareLock className="size-3.5" aria-hidden />
            {(unreadCount > 0 || pendingActionsCount > 0) && (
              <span className="absolute -top-0.5 -right-0.5 flex size-2.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#38BDF8] opacity-80 motion-reduce:hidden" />
                <span className="relative inline-flex size-2.5 rounded-full bg-[#38BDF8]" />
              </span>
            )}
          </span>
          <span className="whitespace-nowrap">RN ↔ Doctor · Private</span>
          {unreadCount > 0 ? (
            <span className="rounded-full bg-[#DC2626] px-1.5 py-0.5 text-[10px] leading-none font-bold text-white tabular-nums">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          ) : pendingActionsCount > 0 ? (
            <span className="rounded-full bg-[#D97706] px-1.5 py-0.5 text-[10px] leading-none font-bold text-white tabular-nums">
              {pendingActionsCount}
            </span>
          ) : cues.length > 0 ? (
            <span className="rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-white/90 tabular-nums">
              {cues.length}
            </span>
          ) : null}
          <ChevronUp className="size-3.5 text-white/80 transition-transform group-hover:-translate-y-0.5" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Alias for clarity in V2 components. */
export const ClinicalChatDock = CueBar;
