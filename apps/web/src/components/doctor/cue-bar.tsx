"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Lock, MessageSquareLock, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatTime } from "@/lib/format";
import { useBookingRoom, useSocketEvent } from "@/lib/socket";
import type { BookingCue } from "@/lib/types";
import { cn } from "@/lib/utils";

const DOCTOR_QUICK_CUES = [
  "Reposition V4 lead",
  "Recheck BP on left arm",
  "Check patient's medicine strip",
  "Ask for deep slow breaths",
  "Confirm known allergies",
] as const;

const NURSE_QUICK_CUES = [
  "Patient ready for video",
  "Rechecking BP now",
  "Adjusting ECG leads",
  "Updated vitals saved",
] as const;

/**
 * Private RN <-> Doctor bedside cue channel (`GET/POST /api/bookings/[id]/cues` + `cue:created`).
 * Strictly hidden from the customer so doctor and bedside RN can coordinate silently.
 */
export function CueBar({
  bookingId,
  role,
  compact = false,
  className,
}: {
  bookingId: string;
  role: "doctor" | "nurse";
  compact?: boolean;
  className?: string;
}) {
  const { user } = useAuth();
  const [cues, setCues] = useState<BookingCue[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useBookingRoom(bookingId);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    api
      .get<{ cues: BookingCue[] }>(`/bookings/${bookingId}/cues`, { signal: controller.signal })
      .then(({ cues: loaded }) => {
        if (active) {
          setCues(loaded);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [bookingId]);

  useSocketEvent<{ cue: BookingCue }>("cue:created", (payload) => {
    const incoming = payload?.cue;
    if (!incoming || incoming.bookingId !== bookingId) return;
    setCues((prev) => (prev.some((c) => c.id === incoming.id) ? prev : [...prev, incoming]));
  });

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [cues.length]);

  const sendCue = async (raw: string) => {
    const message = raw.trim();
    if (!message || sending) return;
    setSending(true);
    try {
      const { cue } = await api.post<{ cue: BookingCue }>(`/bookings/${bookingId}/cues`, { message });
      setCues((prev) => (prev.some((c) => c.id === cue.id) ? prev : [...prev, cue]));
      setText("");
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't send cue."));
    } finally {
      setSending(false);
    }
  };

  const quickCues = role === "doctor" ? DOCTOR_QUICK_CUES : NURSE_QUICK_CUES;

  return (
    <section
      aria-label="Private RN and Doctor bedside cues"
      className={cn(
        "flex flex-col gap-2 rounded-2xl border border-[#147A74]/25 bg-card p-3 shadow-soft",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-[#E6F4F3] text-[#0F5C58]">
            <MessageSquareLock className="size-3.5" aria-hidden />
          </span>
          <h3 className="truncate text-xs font-semibold text-foreground">
            Private RN ↔ Doctor Cues
          </h3>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
          <Lock className="size-2.5" aria-hidden /> Hidden from patient
        </span>
      </div>

      {/* Messages feed */}
      <div
        ref={listRef}
        className={cn(
          "flex flex-col gap-1.5 overflow-y-auto rounded-xl bg-muted/40 p-2",
          compact ? "max-h-28 min-h-14" : "max-h-40 min-h-16",
        )}
      >
        {loading ? (
          <p className="py-2 text-center text-xs text-muted-foreground">Loading cues...</p>
        ) : cues.length === 0 ? (
          <p className="py-2 text-center text-xs text-muted-foreground">
            {role === "doctor"
              ? "Send a silent cue to the bedside RN without speaking over the patient."
              : "Silent cues from the reviewing doctor appear here."}
          </p>
        ) : (
          cues.map((c) => {
            const mine = user?.id === c.senderId;
            return (
              <div
                key={c.id}
                className={cn(
                  "flex flex-col gap-0.5 rounded-lg px-2.5 py-1.5 text-xs",
                  mine
                    ? "ml-6 bg-[#E6F4F3] text-[#0F5C58]"
                    : "mr-6 border border-border bg-card text-foreground",
                )}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] opacity-75">
                  <span className="font-semibold">
                    {c.senderRole === "doctor" ? "Dr." : c.senderRole === "nurse" ? "RN" : "Ops"} {c.senderName}
                  </span>
                  <span className="tabular-nums">{formatTime(c.createdAt)}</span>
                </div>
                <p className="leading-snug">{c.message}</p>
              </div>
            );
          })
        )}
      </div>

      {/* Quick one-tap cues */}
      <div className="flex flex-wrap gap-1">
        {quickCues.map((q) => (
          <button
            key={q}
            type="button"
            disabled={sending}
            onClick={() => void sendCue(q)}
            className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground/85 transition-colors outline-none hover:border-[#147A74]/50 hover:bg-[#E6F4F3]/60 hover:text-[#0F5C58] focus-ring"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendCue(text);
        }}
        className="flex items-center gap-1.5"
      >
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={role === "doctor" ? "Message nurse quietly..." : "Reply to doctor..."}
          maxLength={600}
          className="h-8 bg-background text-xs"
        />
        <Button
          type="submit"
          size="sm"
          disabled={!text.trim() || sending}
          aria-label="Send private cue"
          className="h-8 shrink-0 px-2.5"
        >
          {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
        </Button>
      </form>
    </section>
  );
}
