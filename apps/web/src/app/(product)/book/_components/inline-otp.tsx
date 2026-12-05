"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { OTPField } from "@base-ui/react/otp-field";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Globe2,
  LoaderCircle,
  MessageCircle,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { demoMode, mobileOtpEnabled } from "@/lib/features";
import { formatPhone } from "@/lib/format";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import { SITE } from "@/lib/site-facts";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

const OTP_LENGTH = 6;
const RESEND_SECONDS = 30;
const DEMO_PHONE = "9876543210";
const LEGAL_VERSION = "2026-11";

function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-4.5 shrink-0", className)}>
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.27v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.38l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.62l4.01 3.1c.95-2.85 3.6-4.95 6.72-4.95Z"
      />
    </svg>
  );
}

function otpErrorCopy(err: unknown, step: "send" | "verify"): string {
  const apiErr = err instanceof ApiError ? err : null;
  if (apiErr?.status === 0) return apiErr.message;
  if (apiErr?.code === "staff_account") {
    return "This number belongs to a Nivar staff account. Use a patient mobile number to book.";
  }
  if (apiErr?.code === "validation_error") return "Check the 10-digit Indian mobile number and try again.";
  if (apiErr?.code === "invalid_otp") {
    return "That OTP isn't right or has expired. Check the SMS and try again, or tap Resend.";
  }
  if (apiErr?.status === 429) return "Too many attempts. Please wait a minute and try again.";
  return step === "send"
    ? "Couldn't send the OTP just now. Please try again in a moment."
    : "Couldn't verify the OTP just now. Please try again.";
}

export function InlineOtp({
  defaultName = "",
  onVerified,
  onSwitchToNri,
  onBeforeGoogleSignIn,
  serviceSummary,
}: {
  defaultName?: string;
  onVerified: (user: User) => void;
  onSwitchToNri?: () => void;
  onBeforeGoogleSignIn?: () => void;
  serviceSummary?: string;
}) {
  const { requestOtp, loginWithOtp, loginWithGoogle, acceptConsent } = useAuth();
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [typedName, setTypedName] = useState<string | null>(null);
  const [isNewUser, setIsNewUser] = useState(false);
  const [demoOtp, setDemoOtp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [smsUnconfigured, setSmsUnconfigured] = useState(false);
  const [pending, setPending] = useState<"send" | "verify" | "google" | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const autoSubmittedCode = useRef<string | null>(null);

  const name = typedName ?? defaultName;

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  const sendOtp = async (digits = phone) => {
    if (pending) return;
    const check = checkPhone(digits);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    setError(null);
    setSmsUnconfigured(false);
    setPending("send");
    trackEvent(ANALYTICS_EVENTS.AUTH_METHOD_SELECTED, { method: "mobile_otp", surface: "book_inline" });
    try {
      const res = await requestOtp(check.phone);
      setDemoOtp(demoMode ? (res.demoOtp ?? null) : null);
      setIsNewUser(Boolean(res.isNewUser));
      setOtp("");
      autoSubmittedCode.current = null;
      setStep("otp");
      setResendIn(RESEND_SECONDS);
    } catch (err) {
      if (err instanceof ApiError && err.code === "sms_provider_unconfigured") {
        setSmsUnconfigured(true);
      } else {
        setError(otpErrorCopy(err, "send"));
      }
    } finally {
      setPending(null);
    }
  };

  const startGoogleSignIn = async () => {
    if (pending) return;
    setError(null);
    setSmsUnconfigured(false);
    setPending("google");
    trackEvent(ANALYTICS_EVENTS.AUTH_METHOD_SELECTED, { method: "google", surface: "book_inline" });
    try {
      onBeforeGoogleSignIn?.();
      const nextUrl =
        typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/book";
      await loginWithGoogle(nextUrl);
    } catch (err) {
      setPending(null);
      setError(err instanceof ApiError ? err.message : "Couldn't start Google sign-in right now. Please try again.");
    }
  };

  const verify = useCallback(
    async (codeToVerify: string, currentName = name) => {
      if (pending) return;
      const effectiveName = (currentName || defaultName).trim();
      if (isNewUser && effectiveName.length < 2) {
        setError("Enter your name (at least 2 characters) so your nurse knows who to ask for.");
        return;
      }
      if (codeToVerify.length !== OTP_LENGTH) {
        setError("Enter all 6 digits of the OTP.");
        return;
      }
      setError(null);
      setPending("verify");
      try {
        const signedIn = await loginWithOtp(phone, codeToVerify, isNewUser ? effectiveName : undefined);
        await acceptConsent({ termsVersion: LEGAL_VERSION, privacyVersion: LEGAL_VERSION }).catch(() => {});
        onVerified(signedIn);
      } catch (err) {
        setPending(null);
        setError(otpErrorCopy(err, "verify"));
      }
    },
    [acceptConsent, defaultName, isNewUser, loginWithOtp, name, onVerified, pending, phone],
  );

  const handleOtpChange = (val: string) => {
    if (pending === "verify") return;
    setOtp(val);
    setError(null);
    const effectiveName = (name || defaultName).trim();
    if (val.length === OTP_LENGTH && autoSubmittedCode.current !== val && (!isNewUser || effectiveName.length >= 2)) {
      autoSubmittedCode.current = val;
      void verify(val, name);
    }
  };

  const nriWaHref = SITE.whatsapp
    ? `https://wa.me/${SITE.whatsapp.number}?text=${encodeURIComponent(
        `Hi Nivar, I'm booking from outside India for my parents in Bengaluru${serviceSummary ? ` (${serviceSummary})` : ""}.`,
      )}`
    : null;

  return (
    <div className="rounded-2xl border border-primary/30 bg-card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-base font-semibold text-foreground">
            {!mobileOtpEnabled
              ? "Sign in with Google to lock your slot"
              : step === "phone"
                ? "Sign in to confirm your booking"
                : "Enter the 6-digit OTP"}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {!mobileOtpEnabled
              ? "One tap saves your chosen slot, auto-fills your details, and keeps your signed reports secure."
              : step === "phone"
                ? "Quick mobile OTP or Google sign-in — your visit details stay right here."
                : `Sent to ${formatPhone(phone)} for live nurse tracking & report delivery.`}
          </p>
        </div>
        {mobileOtpEnabled && step === "otp" && (
          <button
            type="button"
            onClick={() => {
              setStep("phone");
              setError(null);
              setOtp("");
            }}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-ring"
          >
            <ArrowLeft className="size-3.5" aria-hidden /> Change
          </button>
        )}
      </div>

      {!mobileOtpEnabled ? (
        <div className="mt-4 space-y-3">
          <button
            type="button"
            disabled={pending !== null}
            aria-busy={pending === "google"}
            onClick={() => void startGoogleSignIn()}
            className="inline-flex h-12 w-full items-center justify-center gap-3 rounded-full bg-primary px-5 text-small font-semibold text-primary-foreground shadow-sm transition-colors outline-none hover:bg-primary/92 focus-ring disabled:opacity-60"
          >
            {pending === "google" ? (
              <>
                <LoaderCircle className="size-4 animate-spin" aria-hidden /> Connecting to Google…
              </>
            ) : (
              <>
                <span className="grid size-6 place-items-center rounded-full bg-white">
                  <GoogleMark className="size-3.5" />
                </span>
                <span>Continue with Google</span>
              </>
            )}
          </button>
          {error && (
            <p role="alert" className="text-small font-medium text-destructive">
              {error}
            </p>
          )}
        </div>
      ) : step === "phone" ? (
        <form
          className="mt-4 space-y-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void sendOtp();
          }}
        >
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <div
              className={cn(
                "flex h-12 flex-1 items-center overflow-hidden rounded-xl border border-input bg-card transition-colors focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
                error && "border-destructive",
              )}
            >
              <span className="flex h-full items-center border-r border-input bg-muted/60 px-3 text-small font-semibold text-foreground/80">
                +91
              </span>
              <input
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="10-digit mobile number"
                aria-label="10-digit Indian mobile number"
                value={groupDigits(phone)}
                onChange={(e) => {
                  setPhone(phoneDigits(e.target.value));
                  setError(null);
                  setSmsUnconfigured(false);
                }}
                className="tabular h-full min-w-0 flex-1 bg-transparent px-3 text-base outline-none placeholder:text-muted-foreground/60"
              />
            </div>
            <Button type="submit" disabled={pending !== null} className="h-12 shrink-0 rounded-full px-6 text-small font-semibold">
              {pending === "send" ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden /> Sending…
                </>
              ) : (
                <>
                  Send OTP <ArrowRight className="size-4" aria-hidden />
                </>
              )}
            </Button>
          </div>

          {smsUnconfigured && (
            <div
              role="alert"
              className="rounded-xl border border-warning/50 bg-warning-bg px-3.5 py-2.5 text-xs leading-relaxed text-foreground"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                <div>
                  {demoMode ? (
                    <p>
                      SMS OTP for live numbers isn&apos;t connected yet — use{" "}
                      <strong>Continue with Google</strong> or demo number{" "}
                      <strong className="whitespace-nowrap">98765 43210</strong> (OTP{" "}
                      <strong className="font-mono">123456</strong>).
                    </p>
                  ) : (
                    <p>
                      SMS delivery is temporarily unavailable — try <strong>Continue with Google</strong> or request a
                      callback below.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="text-small font-medium text-destructive">
              {error}
            </p>
          )}

          {/* Clean divider + Continue with Google (ONLY 2 customer sign-in options) */}
          <div className="relative flex items-center py-0.5" aria-hidden>
            <div className="flex-1 border-t border-border" />
            <span className="px-3 text-xs font-medium text-muted-foreground">or</span>
            <div className="flex-1 border-t border-border" />
          </div>

          <button
            type="button"
            disabled={pending !== null}
            aria-busy={pending === "google"}
            onClick={() => void startGoogleSignIn()}
            className="inline-flex h-11 w-full items-center justify-center gap-2.5 rounded-full border border-input bg-card px-4 text-small font-semibold text-foreground transition-colors outline-none hover:bg-muted focus-ring disabled:opacity-60"
          >
            {pending === "google" ? (
              <>
                <LoaderCircle className="size-4 animate-spin" aria-hidden /> Connecting to Google…
              </>
            ) : (
              <>
                <GoogleMark />
                <span>Continue with Google</span>
              </>
            )}
          </button>

          {demoMode && (
            <button
              type="button"
              disabled={pending !== null}
              onClick={() => {
                setPhone(DEMO_PHONE);
                void sendOtp(DEMO_PHONE);
              }}
              className="inline-flex min-h-10 items-center gap-2 rounded-full border border-border bg-muted/60 px-3.5 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-ring"
            >
              <Sparkles className="size-3.5 text-primary" aria-hidden />
              Use demo patient Rahul ({formatPhone(DEMO_PHONE)})
            </button>
          )}
        </form>
      ) : (
        <form
          className="mt-4 space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void verify(otp);
          }}
        >
          {demoOtp && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted px-3.5 py-2">
              <p className="text-sm">
                <span className="text-muted-foreground">Demo OTP: </span>
                <span className="tabular font-semibold tracking-[0.2em] text-foreground">{demoOtp}</span>
              </p>
              <button
                type="button"
                disabled={pending !== null}
                onClick={() => handleOtpChange(demoOtp)}
                className="inline-flex h-9 items-center rounded-full bg-card px-3.5 text-sm font-semibold text-foreground ring-1 ring-border hover:bg-muted focus-ring"
              >
                Autofill
              </button>
            </div>
          )}

          {isNewUser && (
            <div className="space-y-1.5">
              <Label htmlFor="inline-otp-name">Your name (for your Nivar account)</Label>
              <Input
                id="inline-otp-name"
                value={name}
                onChange={(e) => {
                  setTypedName(e.target.value);
                  setError(null);
                }}
                placeholder="Full name"
                autoComplete="name"
                className="h-12 rounded-xl bg-card px-3.5 text-base md:text-base"
              />
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="inline-otp-input">6-digit SMS code</Label>
            <OTPField.Root
              id="inline-otp-input"
              length={OTP_LENGTH}
              value={otp}
              onValueChange={handleOtpChange}
              className="grid max-w-xs grid-cols-6 gap-2"
            >
              {Array.from({ length: OTP_LENGTH }, (_, i) => (
                <OTPField.Input
                  key={i}
                  autoFocus={i === 0 && (!isNewUser || (name || defaultName).trim().length >= 2)}
                  autoComplete={i === 0 ? "one-time-code" : "off"}
                  aria-label={i === 0 ? "6-digit OTP" : `Digit ${i + 1} of 6`}
                  className={cn(
                    "tabular h-12 w-full min-w-0 rounded-xl border border-input bg-card text-center text-lg font-semibold text-foreground caret-primary outline-none focus-ring focus-visible:border-ring",
                    error && "border-destructive",
                  )}
                />
              ))}
            </OTPField.Root>
          </div>

          {error && (
            <p role="alert" className="text-small font-medium text-destructive">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={pending !== null} className="h-12 rounded-full px-6 text-small font-semibold">
              {pending === "verify" ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden /> Verifying…
                </>
              ) : (
                "Verify mobile"
              )}
            </Button>
            {resendIn > 0 ? (
              <span className="tabular text-sm text-muted-foreground">
                Resend in 0:{String(resendIn).padStart(2, "0")}
              </span>
            ) : (
              <button
                type="button"
                disabled={pending !== null}
                onClick={() => void sendOtp(phone)}
                className="inline-flex min-h-10 items-center text-sm font-semibold text-primary underline underline-offset-4 outline-none focus-ring"
              >
                Resend OTP
              </button>
            )}
          </div>
        </form>
      )}

      {/* Terms & Privacy acceptance notice */}
      <p className="mt-3.5 text-xs leading-relaxed text-muted-foreground">
        By signing in or continuing, you agree to Nivar Health&apos;s{" "}
        <Link
          href="/terms"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary focus-ring"
        >
          Terms &amp; Conditions
        </Link>{" "}
        and{" "}
        <Link
          href="/privacy"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary focus-ring"
        >
          Privacy Policy
        </Link>
        .
      </p>

      {/* Privacy reassurance & Overseas / NRI concierge handoff */}
      <div className="mt-3.5 space-y-2 border-t border-border pt-3.5 text-sm text-foreground-2">
        <p className="flex items-center gap-2">
          <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
          Used only for live nurse tracking &amp; your doctor&apos;s report — never spam.
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <Globe2 className="size-4 shrink-0 text-primary" aria-hidden />
            Booking from outside India for parents in Bengaluru?
          </span>
          {nriWaHref ? (
            <a
              href={nriWaHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-4 focus-ring"
            >
              <MessageCircle className="size-3.5" aria-hidden /> WhatsApp concierge
            </a>
          ) : null}
          {onSwitchToNri && (
            <button
              type="button"
              onClick={onSwitchToNri}
              className="font-semibold text-primary underline underline-offset-4 outline-none focus-ring"
            >
              {nriWaHref ? "Or request NRI callback (no OTP)" : "Request NRI callback (no OTP needed)"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
