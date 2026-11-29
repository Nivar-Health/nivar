"use client";

// Shared smart status-transition auto-scroll hook (#12).
// - Fires ONLY on real `prevStatus !== status` transitions (never on initial mount/hydration).
// - Respects `prefers-reduced-motion: reduce`.
// - Never hijacks focus when the clinician/patient is actively typing in an input/textarea;
//   instead surfaces a non-intrusive `jumpPrompt` so they can jump with 1 tap.
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { BookingStatus } from "@/lib/types";

const DEFAULT_STAGE_LABELS: Partial<Record<BookingStatus, string>> = {
  en_route: "Nurse is on the way",
  arrived: "Nurse has arrived",
  testing: "Tests in progress",
  consult: "Video consult is live",
  reporting: "Doctor is preparing the report",
  completed: "Report is ready",
  cancelled: "Booking cancelled",
};

export interface StatusAutoScrollOptions {
  /** Which target statuses should trigger an auto-scroll / jump prompt. */
  triggerStatuses: BookingStatus[];
  /** CSS selector or element resolver for the target container to scroll into view. */
  resolveTarget: (status: BookingStatus) => HTMLElement | string | null;
  /** Optional hook run before/alongside scroll (e.g. switching mobile cockpit pane). */
  onBeforeScroll?: (next: BookingStatus, prev: BookingStatus) => void;
  /** Scroll alignment (default `"start"`). */
  block?: ScrollLogicalPosition;
  /** Protect active `<input>` / `<textarea>` / `<select>` / contentEditable (default `true`). */
  guardTyping?: boolean;
  /** Custom human-readable labels for the deferred jump pill. */
  labels?: Partial<Record<BookingStatus, string>>;
}

export interface StatusJumpPrompt {
  status: BookingStatus;
  label: string;
}

export interface UseStatusAutoScrollResult {
  jumpPrompt: StatusJumpPrompt | null;
  scrollToTarget: () => void;
  dismissPrompt: () => void;
}

function isUserTyping(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  const tag = active.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(active.isContentEditable);
}

function performScroll(
  target: HTMLElement | string | null,
  block: ScrollLogicalPosition,
): void {
  if (typeof window === "undefined" || !target) return;
  const el = typeof target === "string" ? document.querySelector<HTMLElement>(target) : target;
  if (!el) return;
  const reduceMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block });
}

export function useStatusAutoScroll(
  status: BookingStatus | null | undefined,
  opts: StatusAutoScrollOptions,
): UseStatusAutoScrollResult {
  const { triggerStatuses, resolveTarget, onBeforeScroll, block = "start", guardTyping = true, labels } = opts;
  const prevRef = useRef<BookingStatus | null | undefined>(status);
  const [jumpPrompt, setJumpPrompt] = useState<StatusJumpPrompt | null>(null);

  const triggerKey = triggerStatuses.join(",");
  const handleTransition = useEffectEvent((next: BookingStatus, prev: BookingStatus) => {
    if (guardTyping && isUserTyping()) {
      const label = labels?.[next] ?? DEFAULT_STAGE_LABELS[next] ?? `Status updated: ${next}`;
      setJumpPrompt({ status: next, label });
      return;
    }
    setJumpPrompt(null);
    onBeforeScroll?.(next, prev);
    performScroll(resolveTarget(next), block);
  });

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = status;
    // Never fire on initial mount or when status has not genuinely transitioned
    if (!status || !prev || prev === status) return;
    if (!triggerKey.split(",").includes(status)) return;

    // Schedule onto next animation frame + short settle delay so newly mounted stage cards exist in DOM
    let timerId: number | null = null;
    const rafId = window.requestAnimationFrame(() => {
      timerId = window.setTimeout(() => {
        handleTransition(status, prev);
      }, 80);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [status, triggerKey]);

  const scrollToTarget = useCallback(() => {
    if (!jumpPrompt) return;
    const targetStatus = jumpPrompt.status;
    setJumpPrompt(null);
    if (prevRef.current) onBeforeScroll?.(targetStatus, prevRef.current);
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        performScroll(resolveTarget(targetStatus), block);
      }, 80);
    });
  }, [jumpPrompt, onBeforeScroll, resolveTarget, block]);

  const dismissPrompt = useCallback(() => setJumpPrompt(null), []);

  return { jumpPrompt, scrollToTarget, dismissPrompt };
}
