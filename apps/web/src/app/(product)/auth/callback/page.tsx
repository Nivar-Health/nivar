"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Globe2,
  LoaderCircle,
  Phone,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";
import { AuthLayout } from "@/components/auth-layout";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ApiError, api } from "@/lib/api";
import { safeNextPath, useAuth } from "@/lib/auth";
import { mobileOtpEnabled } from "@/lib/features";
import { formatPhone } from "@/lib/format";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import { SITE } from "@/lib/site-facts";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

const LEGAL_VERSION = "2026-11";

type CallbackPhase =
  | { status: "exchanging" }
  | { status: "error"; message: string }
  | { status: "link_phone"; user: User; destination: string };

function OAuthCallbackInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { completeOAuthCallback, acceptConsent, setUser, logout } = useAuth();

  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");
  const oauthErrorDesc = searchParams.get("error_description");
  const mode = searchParams.get("mode");
  const rawNext = searchParams.get("next");
  const destination = safeNextPath(rawNext) ?? (mode === "link" ? "/app/profile" : "/app");

  const urlError = oauthError
    ? oauthErrorDesc || "Google sign-in was cancelled or could not be completed. Please try again."
    : !code
      ? "Missing sign-in authorization code. Please start sign-in again."
      : null;

  const [phase, setPhase] = useState<CallbackPhase>({ status: "exchanging" });
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [existingAccountPhone, setExistingAccountPhone] = useState<string | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);

  // Guard single-use PKCE authorization code against React StrictMode double-effect invocation.
  const handledCodeRef = useRef<string | null>(null);

  useEffect(() => {
    if (urlError || !code) return;
    if (handledCodeRef.current === code) return;
    handledCodeRef.current = code;

    let cancelled = false;
    (async () => {
      try {
        const me = await completeOAuthCallback(code);
        if (cancelled) return;

        // Record versioned Terms & Privacy acceptance on customer Google sign-in.
        let latest = me;
        if (!me.termsAcceptedAt || me.termsVersion !== LEGAL_VERSION) {
          latest = await acceptConsent({
            termsVersion: LEGAL_VERSION,
            privacyVersion: LEGAL_VERSION,
          }).catch(() => me);
        }
        if (cancelled) return;

        if (mode === "link") {
          toast.success("Google account connected");
          router.replace(destination);
          return;
        }

        if (latest.phone) {
          router.replace(destination);
          return;
        }

        setPhase({ status: "link_phone", user: latest, destination });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "staff_google_disabled") {
          router.replace("/staff/login?error=staff_google_disabled");
          return;
        }
        const message =
          err instanceof ApiError
            ? err.message
            : "We couldn't complete Google sign-in right now. Please try signing in again.";
        setPhase({ status: "error", message });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [acceptConsent, code, completeOAuthCallback, destination, mode, router, urlError]);

  const activePhase: CallbackPhase = urlError ? { status: "error", message: urlError } : phase;

  const handleSavePhone = async (e: FormEvent) => {
    e.preventDefault();
    if (savingPhone || phase.status !== "link_phone") return;

    const check = checkPhone(phone);
    if (!check.ok) {
      setPhoneError(check.message);
      return;
    }

    setPhoneError(null);
    setExistingAccountPhone(null);
    setSavingPhone(true);
    try {
      await api.post<{ available: boolean; phone: string }>("/auth/phone/check", { phone: check.phone });
      const { user: updated } = await api.patch<{ user: User }>("/me", { phone: check.phone });
      setUser(updated);
      toast.success("Mobile number saved for nurse updates");
      router.replace(phase.destination);
    } catch (err) {
      if (err instanceof ApiError && err.code === "account_exists") {
        setExistingAccountPhone(check.phone);
      } else if (err instanceof ApiError && err.code === "staff_account") {
        setPhoneError("This mobile number belongs to a Nivar staff account. Enter your personal mobile number.");
      } else {
        setPhoneError(
          err instanceof ApiError
            ? err.message
            : "Couldn't save your mobile number right now. Please try again.",
        );
      }
    } finally {
      setSavingPhone(false);
    }
  };

  const switchToExistingOtpAccount = () => {
    if (!existingAccountPhone || phase.status !== "link_phone") return;
    logout();
    const qs = new URLSearchParams({ phone: existingAccountPhone });
    if (phase.destination && phase.destination !== "/app") {
      qs.set("next", phase.destination);
    }
    router.replace(`/login?${qs.toString()}`);
  };

  if (activePhase.status === "exchanging") {
    return (
      <div className="flex flex-col items-center py-8 text-center">
        <span className="grid size-12 place-items-center rounded-2xl border border-primary/25 bg-aqua text-primary">
          <LoaderCircle className="size-6 animate-spin" aria-hidden />
        </span>
        <h1 className="mt-5 font-display text-2xl font-semibold text-foreground">Completing sign-in…</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Securing your Nivar Health session with Google OAuth PKCE.
        </p>
      </div>
    );
  }

  if (activePhase.status === "error") {
    return (
      <div className="space-y-5">
        <div className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-danger-bg p-4 text-sm text-foreground">
          <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
          <div>
            <h1 className="font-semibold text-destructive">Couldn&apos;t sign in with Google</h1>
            <p className="mt-1 text-foreground-2">{activePhase.message}</p>
          </div>
        </div>
        <div className="flex flex-col gap-2.5">
          <Link
            href={rawNext ? `/login?next=${encodeURIComponent(rawNext)}` : "/login"}
            className="inline-flex h-12 w-full items-center justify-center rounded-full bg-primary px-5 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-ring"
          >
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  // Sleek 1-step Bengaluru Mobile Linking card
  return (
    <div>
      <div className="inline-flex items-center gap-1.5 rounded-full border border-success/35 bg-success-bg px-3 py-1 text-xs font-semibold text-success">
        <ShieldCheck className="size-3.5" aria-hidden />
        Signed in{activePhase.user.name ? ` as ${activePhase.user.name.split(" ")[0]}` : " with Google"}
      </div>

      <h1 className="mt-4 font-display text-[1.75rem] leading-tight font-semibold text-foreground">
        Add your 10-digit mobile for nurse arrival &amp; WhatsApp updates
      </h1>
      <p className="mt-2 text-small text-muted-foreground">
        Your KSNC nurse uses this number for apartment gate approval, live arrival ETA, and doctor call backup.
      </p>

      <form method="post" onSubmit={handleSavePhone} className="mt-6 flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-2">
          <Label htmlFor="callback-phone">Bengaluru / Indian mobile number</Label>
          <div
            className={cn(
              "flex h-13 items-center overflow-hidden rounded-xl border border-input bg-card transition-colors focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring sm:h-12",
              phoneError && "border-destructive focus-within:border-destructive",
            )}
          >
            <span className="flex h-full items-center border-r border-input bg-muted/60 px-3.5 text-base font-medium text-foreground/80">
              +91
            </span>
            <input
              id="callback-phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              autoFocus
              placeholder="98765 43210"
              value={groupDigits(phone)}
              onChange={(e) => {
                setPhone(phoneDigits(e.target.value));
                setPhoneError(null);
                setExistingAccountPhone(null);
              }}
              aria-invalid={Boolean(phoneError)}
              className="tabular h-full min-w-0 flex-1 bg-transparent px-3.5 text-body tracking-wide outline-none placeholder:text-muted-foreground/60"
            />
          </div>
          {phoneError && (
            <p role="alert" className="text-small text-destructive">
              {phoneError}
            </p>
          )}
        </div>

        {/* Split-EHR prevention callout on 409 account_exists */}
        {existingAccountPhone && (
          <div
            role="alert"
            className="space-y-3 rounded-2xl border border-primary/35 bg-aqua/55 p-4 text-xs leading-relaxed text-foreground"
          >
            <div className="flex items-start gap-2.5">
              <Smartphone className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              {mobileOtpEnabled ? (
                <p>
                  An existing Nivar account already uses{" "}
                  <strong className="whitespace-nowrap">{formatPhone(existingAccountPhone)}</strong>. Sign in with
                  Mobile OTP to keep all your past visit reports and vitals together — you can connect Google from your
                  Profile right after.
                </p>
              ) : (
                <p>
                  An existing Nivar account already uses{" "}
                  <strong className="whitespace-nowrap">{formatPhone(existingAccountPhone)}</strong>. Enter a different
                  mobile number, or ask our care desk to update your account number so all your reports stay together.
                </p>
              )}
            </div>
            {mobileOtpEnabled && (
              <Button
                type="button"
                size="sm"
                onClick={switchToExistingOtpAccount}
                className="h-9 w-full rounded-full text-xs font-semibold"
              >
                <Phone className="size-3.5" aria-hidden />
                Switch to Mobile OTP sign in
              </Button>
            )}
          </div>
        )}

        <Button
          type="submit"
          disabled={savingPhone}
          aria-busy={savingPhone}
          className="h-13 w-full rounded-full text-base font-semibold sm:h-12"
        >
          {savingPhone ? (
            <>
              <LoaderCircle className="animate-spin" aria-hidden />
              Checking &amp; saving…
            </>
          ) : (
            <>
              Save &amp; continue
              <ArrowRight aria-hidden />
            </>
          )}
        </Button>

        <button
          type="button"
          disabled={savingPhone}
          onClick={() => router.replace(activePhase.destination)}
          className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm font-medium text-foreground-2 transition-colors hover:bg-muted hover:text-foreground focus-ring"
        >
          <Globe2 className="size-4 shrink-0 text-primary" aria-hidden />
          I&apos;m booking from outside India — skip for now
        </button>
      </form>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <AuthLayout
      eyebrow="Secure sign-in"
      headlineAs="p"
      headline={
        <>
          Calm clinical care,{" "}
          <span className="block font-accent font-normal text-heading-accent">one unified record.</span>
        </>
      }
      points={[
        "Google is used only for sign-in — zero medical data is ever shared with Google",
        "Your mobile number links gate updates, live nurse ETA, and signed reports",
        "All records stay encrypted in India under DPDP Act 2023",
      ]}
      footnote={`Now serving ${SITE.area}, ${SITE.hours.short}`}
    >
      <Suspense
        fallback={
          <div className="flex flex-col items-center py-8 text-center">
            <LoaderCircle className="size-7 animate-spin text-primary" aria-hidden />
            <p className="mt-3 text-sm text-muted-foreground">Loading sign-in…</p>
          </div>
        }
      >
        <OAuthCallbackInner />
      </Suspense>
    </AuthLayout>
  );
}
