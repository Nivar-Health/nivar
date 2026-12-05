"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { OTPField } from "@base-ui/react/otp-field";
import { AlertCircle, ArrowLeft, ArrowRight, Info, LoaderCircle, ShieldCheck, Sparkles } from "lucide-react";
import { FullScreenLoader } from "@/components/full-screen-loader";
import { SignedInNotice } from "@/components/signed-in-notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { ApiError, tokenStore } from "@/lib/api";
import { homePathForRole, safeNextPath, useAuth } from "@/lib/auth";
import { demoMode, mobileOtpEnabled } from "@/lib/features";
import { formatPhone } from "@/lib/format";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

const OTP_LENGTH = 6;
const RESEND_SECONDS = 30;
/** How long "We sent a new OTP." stands in for the resend countdown. */
const RESENT_NOTE_SECONDS = 4;
const DEMO_PHONE = "9876543210";
const LEGAL_VERSION = "2026-11";

type Field = "phone" | "name" | "otp" | "google";

function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-5 shrink-0", className)}>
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

function destinationFor(user: User, next: string | null): string {
  const home = homePathForRole(user.role);
  const safe = safeNextPath(next);
  return safe &&
    (safe === home ||
      safe.startsWith(`${home}/`) ||
      safe === "/book" ||
      safe.startsWith("/book?") ||
      safe === "/camp" ||
      safe.startsWith("/camp/") ||
      safe.startsWith("/camp?"))
    ? safe
    : home;
}

/**
 * What to say when a step fails. Only wording written here (or the app's own offline line) is ever
 * shown: the SMS provider's text can come back from the API and must not reach a patient.
 */
function signInError(err: unknown, step: "send" | "check"): string {
  const api = err instanceof ApiError ? err : null;
  if (api?.status === 0) return api.message;
  if (api?.code === "staff_account") {
    return "This number belongs to a Nivar staff account. Use Staff sign in below.";
  }
  if (api?.code === "validation_error") return "Check the mobile number and try again.";
  if (api?.code === "invalid_otp") {
    return "That OTP isn't right or has expired. Check the SMS and try again, or tap Resend OTP.";
  }
  if (api?.status === 429) return "Too many tries. Wait a minute, then try again.";
  return step === "send"
    ? "We couldn't send the OTP just now. Try again in a minute."
    : "We couldn't check the OTP just now. Try again in a minute.";
}

/** The id Base UI gives each OTP box: the root's id, then `-2`, `-3` and so on. */
const otpBoxId = (index: number) => (index === 0 ? "otp" : `otp-${index + 1}`);

const fieldError = "text-small text-destructive";
const submitButton = "h-14 w-full rounded-full text-base font-semibold sm:h-12";

export function CustomerLoginForm({
  next,
  signedOut = false,
  initialPhone = "",
}: {
  next: string | null;
  signedOut?: boolean;
  initialPhone?: string;
}) {
  const router = useRouter();
  const { user, loading, requestOtp, loginWithOtp, loginWithGoogle, acceptConsent } = useAuth();
  const hasSession = useSyncExternalStore(
    tokenStore.subscribe,
    () => tokenStore.get() !== null,
    () => false,
  );

  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [phone, setPhone] = useState(() => phoneDigits(initialPhone));
  const [otp, setOtp] = useState("");
  const [name, setName] = useState("");
  const [isNewUser, setIsNewUser] = useState(false);
  const [demoOtp, setDemoOtp] = useState<string | null>(null);
  const [error, setError] = useState<{ field: Field; message: string } | null>(null);
  const [smsUnconfigured, setSmsUnconfigured] = useState(false);
  const [pending, setPending] = useState<"otp" | "verify" | "google" | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [resent, setResent] = useState(false);
  const phoneRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  // Outside the demo a signed-in patient has no use for this form: take them to the app.
  const alreadyIn = !demoMode && user?.role === "customer";
  useEffect(() => {
    if (alreadyIn && user && pending === null) router.replace(destinationFor(user, next));
  }, [alreadyIn, user, pending, next, router]);

  /**
   * Shows what is wrong and puts the cursor where it can be fixed. Nothing typed is cleared. For the
   * OTP that is the first empty box, or the last one when all six are filled.
   */
  const fail = (field: Field, message: string, otpDigits = otp.length) => {
    setError({ field, message });
    if (field === "phone") phoneRef.current?.focus();
    else if (field === "name") nameRef.current?.focus();
    else if (field === "otp") document.getElementById(otpBoxId(Math.min(otpDigits, OTP_LENGTH - 1)))?.focus();
  };

  const sendOtp = async (digits = phone, resend = false) => {
    if (pending) return;
    const check = checkPhone(digits);
    if (!check.ok) {
      fail("phone", check.message);
      return;
    }
    setError(null);
    setSmsUnconfigured(false);
    setPending("otp");
    trackEvent(ANALYTICS_EVENTS.AUTH_METHOD_SELECTED, { method: "mobile_otp", surface: "login" });
    try {
      const res = await requestOtp(check.phone);
      setDemoOtp(demoMode ? (res.demoOtp ?? null) : null);
      setIsNewUser(Boolean(res.isNewUser));
      setOtp("");
      setStep("otp");
      setResendIn(RESEND_SECONDS);
      setResent(resend);
      // The Resend button gives way to the countdown, so the cursor goes back to the empty boxes.
      if (resend) requestAnimationFrame(() => document.getElementById(otpBoxId(0))?.focus());
    } catch (err) {
      if (err instanceof ApiError && err.code === "sms_provider_unconfigured") {
        setSmsUnconfigured(true);
      } else {
        fail(resend ? "otp" : "phone", signInError(err, "send"));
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
    trackEvent(ANALYTICS_EVENTS.AUTH_METHOD_SELECTED, { method: "google", surface: "login" });
    try {
      await loginWithGoogle(next ?? undefined);
    } catch (err) {
      setPending(null);
      const msg =
        err instanceof ApiError ? err.message : "Google sign-in couldn't start right now. Try Mobile OTP instead.";
      fail("google", msg);
    }
  };

  const verify = async (code = otp) => {
    if (pending) return;
    if (isNewUser && name.trim().length < 2) {
      fail("name", "Tell us your name so your nurse knows who to ask for.");
      return;
    }
    if (code.length !== OTP_LENGTH) {
      fail("otp", "Enter all 6 digits of the OTP.", code.length);
      return;
    }
    setError(null);
    setPending("verify");
    try {
      const signedIn = await loginWithOtp(phone, code, isNewUser ? name.trim() : undefined);
      await acceptConsent({ termsVersion: LEGAL_VERSION, privacyVersion: LEGAL_VERSION }).catch(() => {});
      router.replace(destinationFor(signedIn, next));
    } catch (err) {
      setPending(null);
      fail("otp", signInError(err, "check"), code.length);
    }
  };

  const onPhoneSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendOtp();
  };

  const onOtpSubmit = (e: FormEvent) => {
    e.preventDefault();
    void verify();
  };

  const legalNotice = (
    <p className="text-center text-xs leading-relaxed text-muted-foreground">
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
  );

  if (!demoMode && hasSession && (loading || alreadyIn) && pending === null) {
    return <FullScreenLoader label="One moment" />;
  }

  if (step === "phone") {
    const phoneError = error?.field === "phone" ? error.message : null;
    const googleError = error?.field === "google" ? error.message : null;
    return (
      <div>
        {demoMode && <SignedInNotice roles={["customer"]} />}
        {signedOut && (
          <p
            role="status"
            className="mb-6 flex items-start gap-2.5 rounded-xl border border-border bg-card px-4 py-3 text-small text-foreground"
          >
            <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            You have been signed out. Sign in again to continue.
          </p>
        )}
        <h1 className="font-display text-[2rem] leading-tight font-semibold">Welcome to Nivar</h1>
        <p className="mt-2 text-base text-muted-foreground">
          {mobileOtpEnabled
            ? "Sign in or create an account with your mobile number or Google."
            : "Sign in in one tap with Google — we'll auto-fill your details and confirm your mobile number right after."}
        </p>
        {/* From 1024px the brand panel beside the form says this. */}
        <p className="mt-2 text-base text-muted-foreground lg:hidden">
          A registered nurse comes to your home, and a Nivar doctor joins on video when needed.
        </p>

        {!mobileOtpEnabled ? (
          <div className="mt-7 flex flex-col gap-4">
            <button
              type="button"
              disabled={pending !== null}
              aria-busy={pending === "google"}
              onClick={() => void startGoogleSignIn()}
              className="inline-flex h-14 w-full items-center justify-center gap-3 rounded-full bg-primary px-6 text-base font-semibold text-primary-foreground shadow-sm transition-colors outline-none hover:bg-primary/92 focus-ring disabled:opacity-60 sm:h-12"
            >
              {pending === "google" ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                  Connecting to Google…
                </>
              ) : (
                <>
                  <span className="grid size-7 place-items-center rounded-full bg-white">
                    <GoogleMark className="size-4" />
                  </span>
                  <span>Continue with Google</span>
                </>
              )}
            </button>

            {googleError && (
              <p role="alert" className={cn("text-center", fieldError)}>
                {googleError}
              </p>
            )}

            <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs leading-relaxed text-foreground-2">
              <strong className="font-semibold text-foreground">Quick 2-step setup:</strong> Sign in with Google, then
              confirm your 10-digit mobile number once for camp passes, WhatsApp updates, and lab reports.
            </div>

            <div className="pt-0.5">{legalNotice}</div>
          </div>
        ) : (
          <form method="post" onSubmit={onPhoneSubmit} className="mt-7 flex flex-col gap-4" noValidate>
            <div className="flex flex-col gap-2">
              <Label htmlFor="phone">Mobile number</Label>
              <div
                className={cn(
                  "flex h-14 items-center overflow-hidden rounded-xl border border-input bg-card transition-colors focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring sm:h-12",
                  phoneError && "border-destructive focus-within:border-destructive",
                )}
              >
                <span className="flex h-full items-center border-r border-input bg-muted/60 px-3.5 text-base font-medium text-foreground/80">
                  +91
                </span>
                {/* No maxLength: a pasted "+91 98450 12345" must arrive whole for phoneDigits to read it. */}
                <input
                  ref={phoneRef}
                  id="phone"
                  name="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  enterKeyHint="send"
                  autoFocus
                  placeholder="98765 43210"
                  value={groupDigits(phone)}
                  onChange={(e) => {
                    setPhone(phoneDigits(e.target.value));
                    setError(null);
                    setSmsUnconfigured(false);
                  }}
                  aria-invalid={Boolean(phoneError)}
                  aria-describedby={phoneError ? "phone-error" : "phone-hint"}
                  className="tabular h-full min-w-0 flex-1 bg-transparent px-3.5 text-body tracking-wide outline-none placeholder:text-muted-foreground/60"
                />
              </div>
              {phoneError ? (
                <p id="phone-error" role="alert" className={fieldError}>
                  {phoneError}
                </p>
              ) : (
                <p id="phone-hint" className="text-small text-foreground-2">
                  10-digit Indian mobile number
                </p>
              )}
            </div>

            {smsUnconfigured && (
              <div
                role="alert"
                className="rounded-xl border border-warning/50 bg-warning-bg px-3.5 py-3 text-xs leading-relaxed text-foreground"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                  <div className="space-y-1.5">
                    {demoMode ? (
                      <p>
                        SMS OTP for live numbers isn&apos;t connected yet — use{" "}
                        <strong>Continue with Google</strong> or demo number{" "}
                        <strong className="whitespace-nowrap">98765 43210</strong> (OTP{" "}
                        <strong className="font-mono">123456</strong>).
                      </p>
                    ) : (
                      <p>
                        SMS delivery is temporarily unavailable — try <strong>Continue with Google</strong> or{" "}
                        <Link
                          href="/book?mode=callback"
                          className="font-semibold text-primary underline underline-offset-2"
                        >
                          request a callback
                        </Link>
                        .
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <Button type="submit" disabled={pending !== null} aria-busy={pending === "otp"} className={submitButton}>
              {pending === "otp" ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden />
                  Sending OTP…
                </>
              ) : (
                <>
                  Get OTP
                  <ArrowRight aria-hidden />
                </>
              )}
            </Button>

            {/* Clean divider between Mobile OTP and Continue with Google (ONLY 2 options) */}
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
              className="inline-flex h-14 w-full items-center justify-center gap-2.5 rounded-full border border-input bg-card px-5 text-base font-semibold text-foreground shadow-xs transition-colors outline-none hover:bg-muted focus-ring disabled:opacity-60 sm:h-12"
            >
              {pending === "google" ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                  Connecting to Google…
                </>
              ) : (
                <>
                  <GoogleMark />
                  <span>Continue with Google</span>
                </>
              )}
            </button>

            {googleError && (
              <p role="alert" className={cn("text-center", fieldError)}>
                {googleError}
              </p>
            )}

            <div className="pt-0.5">{legalNotice}</div>

            {demoMode && (
              <button
                type="button"
                disabled={pending !== null}
                onClick={() => {
                  setPhone(DEMO_PHONE);
                  void sendOtp(DEMO_PHONE);
                }}
                className="mx-auto inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted focus-ring disabled:opacity-60"
              >
                <Sparkles className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span>
                  Use demo patient, Rahul <span className="whitespace-nowrap">({formatPhone(DEMO_PHONE)})</span>
                </span>
              </button>
            )}
          </form>
        )}

        <p className="mt-7 flex items-start gap-2.5 text-small text-foreground-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          We use your account only for visit updates and signed clinical reports.
        </p>
        <p className="mt-6 border-t border-border pt-6 text-small text-muted-foreground">
          Nivar doctor, nurse or admin?{" "}
          <Link
            href={next ? `/staff/login?next=${encodeURIComponent(next)}` : "/staff/login"}
            className="relative rounded-sm font-medium text-primary underline decoration-primary/40 underline-offset-4 before:absolute before:-inset-x-2 before:-inset-y-3.5 hover:decoration-primary focus-ring"
          >
            Staff sign in
          </Link>
        </p>
      </div>
    );
  }

  const nameError = error?.field === "name" ? error.message : null;
  const otpError = error?.field === "otp" ? error.message : null;
  const justResent = resent && resendIn > RESEND_SECONDS - RESENT_NOTE_SECONDS;

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setStep("phone");
          setError(null);
        }}
        className="-ml-3 mb-4 inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-ring"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Change number
      </button>
      <h1 className="font-display text-[2rem] leading-tight font-semibold">
        {isNewUser ? "Create your account" : "Enter the OTP"}
      </h1>
      <p className="mt-2 text-base text-muted-foreground">
        We sent a 6-digit OTP by SMS to{" "}
        <span className="tabular font-medium whitespace-nowrap text-foreground">{formatPhone(phone)}</span>
      </p>

      {demoOtp && (
        <div className="mt-6 flex items-center justify-between gap-3 rounded-xl border border-border bg-muted px-4 py-2.5">
          <p className="text-small">
            <span className="text-muted-foreground">Demo OTP: </span>
            <span className="tabular font-semibold tracking-[0.2em] text-foreground">{demoOtp}</span>
          </p>
          <button
            type="button"
            disabled={pending !== null}
            onClick={() => {
              setOtp(demoOtp);
              setError(null);
              if (!isNewUser || name.trim().length >= 2) void verify(demoOtp);
            }}
            className="inline-flex min-h-11 items-center rounded-full bg-card px-4 text-sm font-semibold text-foreground shadow-soft ring-1 ring-border transition-colors hover:bg-muted focus-ring disabled:opacity-60"
          >
            Autofill
          </button>
        </div>
      )}

      <form method="post" onSubmit={onOtpSubmit} className="mt-6 flex flex-col gap-5" noValidate>
        {isNewUser && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="name">Your full name</Label>
            <Input
              ref={nameRef}
              id="name"
              name="name"
              autoComplete="name"
              autoCapitalize="words"
              enterKeyHint="next"
              autoFocus
              placeholder="e.g. Rahul Mehta"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? "name-error" : undefined}
              className="h-14 rounded-xl bg-card px-3.5 text-base sm:h-12 md:text-base"
            />
            {nameError && (
              <p id="name-error" role="alert" className={fieldError}>
                {nameError}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2">
          <Label htmlFor="otp">6-digit OTP</Label>
          {/* Never disabled: a disabled box drops focus and closes the keyboard. Edits made while a
              check is running are ignored instead. Pasting all six digits fills every box. */}
          <OTPField.Root
            id="otp"
            length={OTP_LENGTH}
            value={otp}
            onValueChange={(value) => {
              if (pending === "verify") return;
              setOtp(value);
              setError(null);
            }}
            className="grid grid-cols-6 gap-2 sm:gap-2.5"
          >
            {Array.from({ length: OTP_LENGTH }, (_, i) => (
              <OTPField.Input
                key={i}
                autoFocus={i === 0 && !isNewUser}
                aria-label={i === 0 ? undefined : `Digit ${i + 1} of ${OTP_LENGTH}`}
                aria-invalid={otpError ? true : undefined}
                aria-describedby={otpError ? "otp-error" : undefined}
                className={cn(
                  "tabular h-14 w-full min-w-0 rounded-xl border border-input bg-card text-center text-[1.375rem] font-semibold text-foreground caret-primary transition-colors outline-none focus-ring focus-visible:border-ring",
                  otpError && "border-destructive focus-visible:border-destructive",
                )}
              />
            ))}
          </OTPField.Root>
          {otpError && (
            <p id="otp-error" role="alert" className={fieldError}>
              {otpError}
            </p>
          )}
        </div>

        <Button type="submit" disabled={pending !== null} aria-busy={pending === "verify"} className={submitButton}>
          {pending === "verify" ? (
            <>
              <LoaderCircle className="animate-spin" aria-hidden />
              Checking…
            </>
          ) : isNewUser ? (
            "Create account"
          ) : (
            "Verify and continue"
          )}
        </Button>

        {legalNotice}

        <div className="flex min-h-11 flex-col items-center justify-center text-center text-sm text-muted-foreground">
          <p role="status">{justResent ? "We sent a new OTP." : ""}</p>
          {justResent ? null : resendIn > 0 ? (
            <p>
              Resend OTP in{" "}
              <span className="tabular font-medium text-foreground">0:{String(resendIn).padStart(2, "0")}</span>
            </p>
          ) : (
            <button
              type="button"
              disabled={pending !== null}
              aria-busy={pending === "otp"}
              onClick={() => void sendOtp(phone, true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 font-medium text-primary underline underline-offset-4 focus-ring disabled:opacity-50"
            >
              {pending === "otp" && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
              Resend OTP
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
