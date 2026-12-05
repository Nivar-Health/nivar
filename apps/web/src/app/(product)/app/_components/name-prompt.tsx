"use client";

import { useRef, useState } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Globe2, LoaderCircle, Phone } from "lucide-react";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";
import { SHEET_BACKDROP, SHEET_POPUP } from "./checkout-dialog";

const PHONE_SKIP_KEY = "nivar:onboarding-phone-skipped";

function wasPhoneSkipped(): boolean {
  try {
    return typeof window !== "undefined" && window.sessionStorage.getItem(PHONE_SKIP_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Post-login onboarding sheet inside `/app/*`:
 * Asks newly signed-in customers for any missing required contact field (full name and/or 10-digit
 * Indian mobile number right after Google sign-in) so camp passes, WhatsApp updates, and signed
 * clinical reports work seamlessly.
 */
export function NamePrompt() {
  const { user, setUser } = useAuth();
  const popupRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneSkipped, setPhoneSkipped] = useState(wasPhoneSkipped);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsName = Boolean(user && user.role === "customer" && !user.name?.trim());
  const needsPhone = Boolean(user && user.role === "customer" && !user.phone?.trim() && !phoneSkipped);
  const open = needsName || needsPhone;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const payload: { name?: string; phone?: string } = {};

    if (needsName) {
      if (name.trim().length < 2) {
        setError("Enter your full name.");
        return;
      }
      payload.name = name.trim();
    }

    if (needsPhone) {
      const check = checkPhone(phone);
      if (!check.ok) {
        setError(check.message);
        return;
      }
      payload.phone = check.phone;
    }

    setSaving(true);
    setError(null);
    try {
      if (payload.phone) {
        await api.post<{ available: boolean }>("/auth/phone/check", { phone: payload.phone });
      }
      const { user: next } = await api.patch<{ user: User }>("/me", payload);
      setUser(next);
    } catch (err) {
      if (err instanceof ApiError && err.code === "account_exists") {
        setError(
          "This mobile number is already linked to another Nivar account. Try another number or ask our care desk to update it.",
        );
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const skipPhoneForNri = () => {
    try {
      window.sessionStorage.setItem(PHONE_SKIP_KEY, "1");
    } catch {
      // ignore storage errors
    }
    setPhoneSkipped(true);
    setError(null);
  };

  return (
    <DialogPrimitive.Root open={open} disablePointerDismissal>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className={SHEET_BACKDROP} />
        <DialogPrimitive.Popup
          ref={popupRef}
          className={SHEET_POPUP}
          initialFocus={() => (window.matchMedia("(pointer: coarse)").matches ? popupRef.current : true)}
        >
          <div className="overflow-y-auto px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:p-6">
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />
            <LogoMark className="size-11" />
            <DialogPrimitive.Title className="mt-4 font-display text-2xl leading-tight font-semibold">
              {needsName && needsPhone
                ? "Complete your Nivar profile"
                : needsPhone
                  ? "Add your mobile number"
                  : "Welcome to Nivar"}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="mt-1 text-small text-foreground-2">
              {needsPhone
                ? "Your 10-digit mobile number links your Camp Pass, WhatsApp report delivery, and nurse arrival updates."
                : "What should we call you? Your nurse and doctor will see this name."}
            </DialogPrimitive.Description>

            <form method="post" onSubmit={save} className="mt-5 space-y-3.5" noValidate>
              {needsName && (
                <div>
                  <label htmlFor="welcome-name" className="mb-1.5 block text-xs font-semibold text-foreground">
                    Full name
                  </label>
                  <Input
                    id="welcome-name"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setError(null);
                    }}
                    placeholder="Your full name"
                    autoComplete="name"
                    autoCapitalize="words"
                    enterKeyHint={needsPhone ? "next" : "done"}
                    maxLength={80}
                    aria-invalid={error ? true : undefined}
                    className="h-13 rounded-xl px-3.5 text-base sm:h-12 md:text-base"
                  />
                </div>
              )}

              {needsPhone && (
                <div>
                  <label htmlFor="welcome-phone" className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Phone className="size-3.5 text-primary" aria-hidden />
                    10-digit Indian mobile number
                  </label>
                  <div
                    className={cn(
                      "flex h-13 items-center overflow-hidden rounded-xl border border-input bg-card transition-colors focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring sm:h-12",
                      error && "border-destructive",
                    )}
                  >
                    <span className="flex h-full items-center border-r border-input bg-muted/60 px-3.5 text-sm font-medium text-foreground/80">
                      +91
                    </span>
                    <input
                      id="welcome-phone"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      enterKeyHint="done"
                      placeholder="10-digit mobile number"
                      value={groupDigits(phone)}
                      onChange={(e) => {
                        setPhone(phoneDigits(e.target.value));
                        setError(null);
                      }}
                      className="tabular h-full min-w-0 flex-1 bg-transparent px-3.5 text-base tracking-wide outline-none placeholder:text-muted-foreground/60"
                    />
                  </div>
                </div>
              )}

              {error && (
                <p id="welcome-onboarding-error" role="alert" className="text-small font-medium text-destructive">
                  {error}
                </p>
              )}

              <Button
                type="submit"
                disabled={saving}
                aria-busy={saving}
                className="h-13 w-full rounded-full text-base font-semibold sm:h-12"
              >
                {saving && <LoaderCircle className="animate-spin" aria-hidden />} Save &amp; continue
              </Button>

              {needsPhone && !needsName && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={skipPhoneForNri}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground focus-ring"
                >
                  <Globe2 className="size-3.5 text-primary" aria-hidden />
                  Booking from outside India? Skip for now
                </button>
              )}
            </form>
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
