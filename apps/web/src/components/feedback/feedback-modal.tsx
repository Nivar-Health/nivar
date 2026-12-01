"use client";

import { useId, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import {
  Bug,
  CheckCircle2,
  CircleAlert,
  HeartPulse,
  Lightbulb,
  LoaderCircle,
  MessageSquareHeart,
  Sparkles,
  Star,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { errorMessage, requestJson } from "@/lib/http";
import { checkPhone, phoneDigits } from "@/lib/phone";
import type { FeedbackCategory, FeedbackSource } from "@/lib/types";
import { cn } from "@/lib/utils";

interface CategoryOption {
  value: FeedbackCategory;
  label: string;
  placeholder: string;
  icon: LucideIcon;
}

const CATEGORY_OPTIONS: readonly CategoryOption[] = [
  {
    value: "visit_care",
    label: "Care Quality",
    placeholder: "Tell us about your nurse, doctor, or care experience...",
    icon: HeartPulse,
  },
  {
    value: "app_ux",
    label: "App Experience",
    placeholder: "What felt smooth, and what could be easier to find or use?",
    icon: Sparkles,
  },
  {
    value: "bug_report",
    label: "Bug Report",
    placeholder: "What happened, and what did you expect to see?",
    icon: Bug,
  },
  {
    value: "feature_request",
    label: "Suggestion",
    placeholder: "Share an idea that would make Nivar more helpful...",
    icon: Lightbulb,
  },
];

const STAR_LABELS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"] as const;
const NPS_SCORES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const MAX_COMMENT = 1500;

export interface FeedbackModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source?: FeedbackSource;
  /**
   * Set true inside authenticated portals (`StaffShell`, `AppShell`) so feedback submits
   * with the signed-in Bearer token via a lazy import of `@/lib/api`.
   * Public `(site)` pages keep this false so `AuthProvider` / Supabase are never loaded.
   */
  authenticated?: boolean;
  bookingId?: string | null;
  defaultCategory?: FeedbackCategory;
}

export function FeedbackModal({
  open,
  onOpenChange,
  source = "patient_app",
  authenticated = false,
  bookingId = null,
  defaultCategory = "app_ux",
}: FeedbackModalProps) {
  const uid = useId();
  const pathname = usePathname();
  const [category, setCategory] = useState<FeedbackCategory>(defaultCategory);
  const [rating, setRating] = useState<number | null>(null);
  const [hoverStar, setHoverStar] = useState<number | null>(null);
  const [npsScore, setNpsScore] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [allowFollowup, setAllowFollowup] = useState(false);
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const selectedCategory =
    CATEGORY_OPTIONS.find((c) => c.value === category) ?? CATEGORY_OPTIONS[1];

  const resetForm = () => {
    setCategory(defaultCategory);
    setRating(null);
    setHoverStar(null);
    setNpsScore(null);
    setComment("");
    setAllowFollowup(false);
    setContactName("");
    setContactPhone("");
    setWebsite("");
    setError(null);
    setSubmitted(false);
  };

  const handleOpenChange = (next: boolean) => {
    onOpenChange(next);
    if (!next && submitted) {
      resetForm();
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const trimmedComment = comment.trim();
    if (rating === null && npsScore === null && !trimmedComment) {
      setError("Please add a star rating, a recommendation score, or a brief note.");
      return;
    }

    let normalizedPhone: string | undefined;
    const rawDigits = phoneDigits(contactPhone);
    if (!authenticated && rawDigits.length > 0) {
      const check = checkPhone(rawDigits);
      if (!check.ok) {
        setError(check.message);
        return;
      }
      normalizedPhone = check.phone;
    }

    const pagePath =
      pathname || (typeof window !== "undefined" ? window.location.pathname : undefined);

    const payload: Record<string, unknown> = {
      source,
      category,
      comment: trimmedComment,
      allowFollowup,
      ...(bookingId ? { bookingId } : {}),
      ...(rating !== null ? { rating } : {}),
      ...(npsScore !== null ? { npsScore } : {}),
      ...(pagePath ? { pagePath } : {}),
      ...(!authenticated && contactName.trim() ? { contactName: contactName.trim() } : {}),
      ...(!authenticated && normalizedPhone ? { contactPhone: normalizedPhone } : {}),
      ...(website ? { website } : {}),
    };

    setSubmitting(true);
    try {
      if (authenticated) {
        const { api } = await import("@/lib/api");
        await api.post("/feedback", payload);
      } else {
        await requestJson("POST", "/feedback", payload);
      }
      const isLowScore = (rating !== null && rating <= 3) || (npsScore !== null && npsScore <= 6);
      trackEvent(ANALYTICS_EVENTS.FEEDBACK_SUBMITTED, {
        source,
        category,
        overall_rating: rating,
        nps_score: npsScore,
        is_low_score: isLowScore,
      });
      setSubmitted(true);
    } catch (err) {
      setError(errorMessage(err, "Couldn't send feedback right now. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const displayedStar = hoverStar ?? rating ?? 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="theme-light rounded-2xl border border-border bg-card p-5 text-foreground shadow-lift ring-0 sm:max-w-lg sm:p-6">
        {submitted ? (
          <div className="flex flex-col items-center py-5 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-success-bg text-success">
              <CheckCircle2 className="size-6" aria-hidden />
            </span>
            <DialogHeader className="mt-4 items-center">
              <DialogTitle className="pe-0 text-center">Thank you for sharing</DialogTitle>
              <DialogDescription className="max-w-[34ch] text-center">
                Your feedback goes straight to the Nivar care and product team. Every note helps us
                improve home care in Bengaluru.
              </DialogDescription>
            </DialogHeader>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <Button type="button" onClick={() => handleOpenChange(false)}>
                Done
              </Button>
              <Button type="button" variant="outline" onClick={resetForm}>
                Send another note
              </Button>
            </div>
          </div>
        ) : (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-primary uppercase">
                <MessageSquareHeart className="size-3.5" aria-hidden />
                Nivar Feedback
              </div>
              <DialogTitle>How can we make Nivar better?</DialogTitle>
              <DialogDescription>
                Share a quick rating, report an issue, or suggest an improvement.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {/* Hidden anti-bot honeypot field */}
              <input
                type="text"
                name="website"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                className="pointer-events-none absolute -left-[9999px] size-px opacity-0"
              />

              {/* Category pills */}
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-foreground-2">Topic</legend>
                <div className="grid grid-cols-2 gap-2">
                  {CATEGORY_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = category === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCategory(opt.value)}
                        className={cn(
                          "nv-touch flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors outline-none focus-ring sm:text-[13px]",
                          active
                            ? "border-primary bg-aqua font-semibold text-primary"
                            : "border-border bg-card text-foreground-2 hover:border-border-strong hover:bg-wash",
                        )}
                      >
                        <Icon className="size-4 shrink-0" aria-hidden />
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* 1-5 Star Rating */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span id={`${uid}-stars`} className="text-xs font-semibold text-foreground-2">
                    Overall rating <span className="font-normal text-muted-foreground">(optional)</span>
                  </span>
                  {displayedStar > 0 && (
                    <span className="text-xs font-medium text-primary tabular-nums">
                      {displayedStar}/5 · {STAR_LABELS[displayedStar]}
                    </span>
                  )}
                </div>
                <div
                  role="group"
                  aria-labelledby={`${uid}-stars`}
                  onMouseLeave={() => setHoverStar(null)}
                  className="flex items-center gap-1.5"
                >
                  {[1, 2, 3, 4, 5].map((star) => {
                    const filled = star <= displayedStar;
                    const selected = rating === star;
                    return (
                      <button
                        key={star}
                        type="button"
                        aria-label={`Rate ${star} out of 5 (${STAR_LABELS[star]})`}
                        aria-pressed={selected}
                        onMouseEnter={() => setHoverStar(star)}
                        onClick={() => setRating((prev) => (prev === star ? null : star))}
                        className={cn(
                          "nv-touch-square flex size-10 cursor-pointer items-center justify-center rounded-xl border transition-colors outline-none focus-ring",
                          filled
                            ? "border-marigold/60 bg-marigold-tint text-marigold"
                            : "border-border bg-card text-muted-foreground hover:border-border-strong hover:bg-wash",
                        )}
                      >
                        <Star
                          className={cn("size-5 transition-transform", filled && "fill-current")}
                          aria-hidden
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional 0-10 NPS */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span id={`${uid}-nps`} className="text-xs font-semibold text-foreground-2">
                    How likely to recommend Nivar?{" "}
                    <span className="font-normal text-muted-foreground">(optional)</span>
                  </span>
                  {npsScore !== null && (
                    <span className="text-xs font-semibold text-primary tabular-nums">
                      {npsScore}/10
                    </span>
                  )}
                </div>
                <div
                  role="group"
                  aria-labelledby={`${uid}-nps`}
                  className="grid grid-cols-11 gap-1"
                >
                  {NPS_SCORES.map((score) => {
                    const active = npsScore === score;
                    return (
                      <button
                        key={score}
                        type="button"
                        aria-label={`Recommend score ${score} out of 10`}
                        aria-pressed={active}
                        onClick={() => setNpsScore((prev) => (prev === score ? null : score))}
                        className={cn(
                          "flex h-9 cursor-pointer items-center justify-center rounded-lg border text-xs font-semibold tabular-nums transition-colors outline-none focus-ring",
                          active
                            ? "border-primary bg-primary text-white"
                            : "border-border bg-card text-foreground-2 hover:border-border-strong hover:bg-wash",
                        )}
                      >
                        {score}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Not likely</span>
                  <span>Very likely</span>
                </div>
              </div>

              {/* Free-text comment */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={`${uid}-comment`} className="text-xs font-semibold text-foreground-2">
                    Your note
                  </label>
                  {comment.length > 1200 && (
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {comment.length}/{MAX_COMMENT}
                    </span>
                  )}
                </div>
                <Textarea
                  id={`${uid}-comment`}
                  value={comment}
                  onChange={(e) => setComment(e.target.value.slice(0, MAX_COMMENT))}
                  placeholder={selectedCategory.placeholder}
                  rows={3}
                  className="min-h-22 resize-y rounded-xl bg-white"
                />
              </div>

              {/* Optional follow-up & contact details */}
              <div className="space-y-2.5 rounded-xl border border-border/80 bg-wash/60 p-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-foreground-2 select-none">
                  <input
                    type="checkbox"
                    checked={allowFollowup}
                    onChange={(e) => setAllowFollowup(e.target.checked)}
                    className="size-4 rounded border-input accent-primary focus-ring"
                  />
                  It&apos;s okay for the Nivar team to follow up with me
                </label>

                {!authenticated && allowFollowup && (
                  <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                    <Input
                      type="text"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value.slice(0, 80))}
                      placeholder="Your name (optional)"
                      aria-label="Your name"
                      className="bg-white"
                    />
                    <Input
                      type="tel"
                      inputMode="numeric"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value.slice(0, 16))}
                      placeholder="10-digit mobile (optional)"
                      aria-label="Mobile number"
                      className="bg-white"
                    />
                  </div>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-bg px-3 py-2.5 text-xs font-medium text-danger"
                >
                  <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleOpenChange(false)}
                  disabled={submitting}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                  {submitting ? "Sending..." : "Submit feedback"}
                </Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export interface FeedbackTriggerProps {
  variant?: "compact" | "button" | "sidebar";
  tone?: "light" | "dark";
  source?: FeedbackSource;
  authenticated?: boolean;
  bookingId?: string | null;
  defaultCategory?: FeedbackCategory;
  label?: string;
  iconOnlyOnMobile?: boolean;
  className?: string;
}

/**
 * Reusable trigger that opens `<FeedbackModal />`.
 * Safe to mount in both authenticated portals (`authenticated={true}`) and the public `(site)` footer
 * (`authenticated={false}`, default) without loading `AuthProvider` or Supabase.
 */
export function FeedbackTrigger({
  variant = "compact",
  tone = "light",
  source = "patient_app",
  authenticated = false,
  bookingId = null,
  defaultCategory = "app_ux",
  label = "Feedback",
  iconOnlyOnMobile = false,
  className,
}: FeedbackTriggerProps) {
  const [open, setOpen] = useState(false);

  const isDark = tone === "dark";

  return (
    <>
      {variant === "button" ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setOpen(true)}
          className={className}
        >
          <MessageSquareHeart className="size-3.5" aria-hidden />
          {label}
        </Button>
      ) : variant === "sidebar" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cn(
            "flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-muted/70 hover:text-foreground focus-ring",
            className,
          )}
        >
          <MessageSquareHeart className="size-4 shrink-0" aria-hidden />
          <span>{label}</span>
        </button>
      ) : isDark ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className={cn(
            "nv-foot-link -mx-2 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl px-2 text-sm focus-ring",
            className,
          )}
        >
          <MessageSquareHeart className="size-3.5 shrink-0 text-mint-glow" aria-hidden />
          <span>{label}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={iconOnlyOnMobile ? label : undefined}
          aria-haspopup="dialog"
          className={cn(
            "nv-touch inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/80 bg-card/80 px-3 text-xs font-medium text-foreground-2 transition-colors outline-none hover:border-border-strong hover:bg-muted hover:text-foreground focus-ring",
            iconOnlyOnMobile && "max-sm:size-9 max-sm:px-0 pointer-coarse:max-sm:min-w-11",
            className,
          )}
        >
          <MessageSquareHeart className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className={cn(iconOnlyOnMobile && "hidden sm:inline")}>{label}</span>
        </button>
      )}

      <FeedbackModal
        open={open}
        onOpenChange={setOpen}
        source={source}
        authenticated={authenticated}
        bookingId={bookingId}
        defaultCategory={defaultCategory}
      />
    </>
  );
}
