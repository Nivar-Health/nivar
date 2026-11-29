"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Eye, EyeOff, LoaderCircle, ShieldUser, Stethoscope, UserRoundCog } from "lucide-react";
import { SignedInNotice } from "@/components/signed-in-notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api";
import { UNREACHABLE_MESSAGE, homePathForRole, safeNextPath, useAuth } from "@/lib/auth";
import { bookingEnabled, demoMode } from "@/lib/features";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Demo aids: shown only while demo mode is on (lib/features). */
const DEMO_PASSWORD = "nivar123";

const DEMO_ACCOUNTS = [
  { role: "Admin", name: "Operations", email: "admin@nivar.health", icon: UserRoundCog },
  { role: "Doctor", name: "Dr. Ananya Rao", email: "ananya@nivar.health", icon: Stethoscope },
  { role: "Nurse", name: "Priya Nair", email: "priya@nivar.health", icon: ShieldUser },
] as const;

function destinationFor(user: User, next: string | null): string {
  const home = homePathForRole(user.role);
  const safe = safeNextPath(next);
  return safe && (safe === home || safe.startsWith(`${home}/`)) ? safe : home;
}

const LEGAL_VERSION = "2026-11";

export function StaffLoginForm({ next, oauthBlocked = false }: { next: string | null; oauthBlocked?: boolean }) {
  const router = useRouter();
  const { loginStaff, acceptConsent, logout } = useAuth();
  const submitRef = useRef<HTMLButtonElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // After a failed attempt the password is the field to fix (or retype), so the cursor goes there.
  const fail = (message: string) => {
    setError(message);
    setPending(false);
    requestAnimationFrame(() => passwordRef.current?.focus());
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError("Enter your work email and password.");
      return;
    }
    // A phone with no network must not be told its password is wrong.
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      fail(UNREACHABLE_MESSAGE);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const user = await loginStaff(email.trim().toLowerCase(), password);
      if (user.role === "customer") {
        logout();
        fail("This sign in is for Nivar staff. Patients sign in with their mobile number.");
        return;
      }
      if (!user.termsAcceptedAt || user.termsVersion !== LEGAL_VERSION) {
        await acceptConsent({ termsVersion: LEGAL_VERSION, privacyVersion: LEGAL_VERSION }).catch(() => {});
      }
      router.replace(destinationFor(user, next));
    } catch (err) {
      fail(errorMessage(err, "Couldn't sign you in. Try again."));
    }
  };

  const fillDemo = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword(DEMO_PASSWORD);
    setError(null);
    submitRef.current?.focus();
  };

  return (
    <div>
      <SignedInNotice roles={["admin", "doctor", "nurse"]} />
      {oauthBlocked && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-warning/50 bg-warning-bg px-3.5 py-3 text-xs leading-relaxed text-foreground"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span>
            Clinical and ops staff accounts must sign in with work email and password. Google sign-in is restricted to
            patients.
          </span>
        </div>
      )}
      <h2 className="font-display text-[2rem] leading-tight font-medium tracking-tight">Staff sign in</h2>
      <p className="mt-2 text-[15px] text-muted-foreground">Use your Nivar work account.</p>

      {demoMode && (
        <div className="mt-7">
          <p className="mb-2.5 text-[13px] font-medium text-muted-foreground">Demo accounts</p>
          <div className="grid grid-cols-3 gap-2">
            {DEMO_ACCOUNTS.map((acc) => {
              const selected = email === acc.email;
              return (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => fillDemo(acc.email)}
                  aria-pressed={selected}
                  title={`${acc.name} (${acc.email})`}
                  className={cn(
                    "group flex min-w-0 flex-col items-start gap-2 rounded-xl border bg-card p-2.5 text-left transition-colors outline-none focus-ring",
                    selected ? "border-foreground" : "border-border hover:border-foreground/40",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-7 place-items-center rounded-lg transition-colors",
                      selected ? "bg-foreground text-background" : "border border-border bg-card text-foreground",
                    )}
                  >
                    <acc.icon className="size-4" />
                  </span>
                  <span className="w-full min-w-0">
                    <span className="block text-sm leading-tight font-semibold">{acc.role}</span>
                    <span className="mt-0.5 block truncate text-[11px] leading-tight text-muted-foreground">
                      {acc.name}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <form method="post" onSubmit={onSubmit} className="mt-6 flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Work email</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            inputMode="email"
            placeholder="you@nivar.health"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setError(null);
            }}
            aria-invalid={Boolean(error)}
            className="h-12 rounded-xl bg-card px-3.5 text-base md:text-[15px]"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Password</Label>
          <div className="relative">
            <Input
              ref={passwordRef}
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Your password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "staff-error" : undefined}
              className="h-12 rounded-xl bg-card pr-12 pl-3.5 text-base md:text-[15px]"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute top-1/2 right-0.5 grid size-11 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-ring focus-visible:-outline-offset-2"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>

        {error && (
          <p id="staff-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Button
          ref={submitRef}
          type="submit"
          disabled={pending}
          className="mt-1 h-12 w-full rounded-full text-[15px] font-semibold"
        >
          {pending ? (
            <>
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
              <span className="sr-only">Signing in</span>
            </>
          ) : (
            "Sign in"
          )}
        </Button>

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
          . All clinical record access is audit-logged under DPDP Rules 2025.
        </p>
      </form>

      {/* The patient sign-in does not exist while booking is switched off. */}
      {bookingEnabled && (
        <p className="mt-8 border-t border-border pt-6 text-sm text-muted-foreground">
          Not staff?{" "}
          <Link href="/login" className="font-medium text-primary underline underline-offset-4">
            Patient sign in
          </Link>
        </p>
      )}
    </div>
  );
}
