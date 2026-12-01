"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  CheckCircle2,
  Compass,
  LoaderCircle,
  LocateFixed,
  MapPin,
  MapPinOff,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { api, errorMessage } from "@/lib/api";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import { SITE } from "@/lib/site-facts";
import type { ServiceZone, ZoneCheckResult } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FALLBACK_SERVICE_ZONES, evaluateServiceZone } from "@/lib/zones";
import { fieldErrorClass, fieldLabelClass, inputClass } from "@/app/(product)/app/_components/address-form";

export interface ZoneState {
  pincode: string;
  locality: string;
  lat: number | null;
  lng: number | null;
  result: ZoneCheckResult | null;
  checking: boolean;
}

const QUICK_POCKETS: { label: string; pincode: string; locality?: string }[] = [
  { label: "HSR Layout · 560102", pincode: "560102", locality: "HSR Layout" },
  { label: "Koramangala 1–4 Blk · 560034", pincode: "560034" },
  { label: "BTM 2nd Stage · 560076", pincode: "560076" },
  { label: "Bellandur / Iblur · 560103", pincode: "560103" },
  { label: "Haralur / Kudlu · 560068", pincode: "560068" },
];

export function ZoneChecker({
  value,
  onChange,
  serviceCategory,
  problem,
  id = "zone-checker",
}: {
  value: ZoneState;
  onChange: (next: ZoneState) => void;
  serviceCategory?: string;
  problem?: string | null;
  id?: string;
}) {
  const uid = useId();
  const [zones, setZones] = useState<ServiceZone[]>(FALLBACK_SERVICE_ZONES);
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [forceWaitlist, setForceWaitlist] = useState(false);

  const mountedRef = useRef(true);
  const checkSeqRef = useRef(0);
  const gpsSeqRef = useRef(0);
  const gpsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const valueRef = useRef(value);
  const zonesRef = useRef(zones);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    zonesRef.current = zones;
  }, [zones]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      checkSeqRef.current += 1;
      gpsSeqRef.current += 1;
      if (gpsTimerRef.current) {
        clearTimeout(gpsTimerRef.current);
        gpsTimerRef.current = null;
      }
    };
  }, []);

  // Waitlist capture state
  const [waitName, setWaitName] = useState("");
  const [waitPhone, setWaitPhone] = useState("");
  const [waitArea, setWaitArea] = useState("");
  const [waitWebsite, setWaitWebsite] = useState("");
  const [waitSaving, setWaitSaving] = useState(false);
  const [waitError, setWaitError] = useState<string | null>(null);
  const [waitSubmitted, setWaitSubmitted] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .get<{ zones: ServiceZone[] }>("/zones?activeOnly=false", { anonymous: true, timeoutMs: 6000 })
      .then((res) => {
        if (active && Array.isArray(res.zones) && res.zones.length > 0) {
          setZones(res.zones);
        }
      })
      .catch(() => {
        // Offline fallback already populated via FALLBACK_SERVICE_ZONES (Tweak #5)
      });
    return () => {
      active = false;
    };
  }, []);

  const runCheck = useCallback(
    async (params: { pincode?: string; locality?: string; lat?: number | null; lng?: number | null; usedGps?: boolean }) => {
      const current = valueRef.current;
      const nextPin = (params.pincode ?? current.pincode).replace(/\D/g, "").slice(0, 6);
      const nextLocality = params.locality !== undefined ? params.locality : current.locality;
      const nextLat = params.lat !== undefined ? params.lat : current.lat;
      const nextLng = params.lng !== undefined ? params.lng : current.lng;
      const usedGps = params.usedGps ?? (typeof nextLat === "number" && typeof nextLng === "number");
      const seq = ++checkSeqRef.current;

      setForceWaitlist(false);
      setGpsError(null);
      setWaitSubmitted(false);
      setWaitError(null);

      onChangeRef.current({
        pincode: nextPin,
        locality: nextLocality,
        lat: nextLat,
        lng: nextLng,
        result: current.result,
        checking: true,
      });

      const payload = {
        pincode: nextPin || undefined,
        locality: nextLocality || undefined,
        area: nextLocality || undefined,
        lat: typeof nextLat === "number" ? nextLat : undefined,
        lng: typeof nextLng === "number" ? nextLng : undefined,
      };

      let result: ZoneCheckResult | null = null;
      try {
        try {
          result = await api.post<ZoneCheckResult>("/zones/check", payload, { anonymous: true, timeoutMs: 6000 });
        } catch {
          // Guaranteed offline/no-Supabase fallback (Tweak #5)
          result = evaluateServiceZone(payload, zonesRef.current);
        }
      } finally {
        if (mountedRef.current && seq === checkSeqRef.current) {
          const finalResult = result ?? evaluateServiceZone(payload, zonesRef.current);
          // Sync inferred pincode/locality if GPS matched an active zone
          const resolvedPin = nextPin || finalResult.zone?.pincodes[0] || "";
          const resolvedLocality =
            nextLocality ||
            (finalResult.mode === "instant" ? finalResult.zone?.approvedLocalities[0] || finalResult.zone?.name || "" : "");

          if (!finalResult.serviceable && finalResult.mode === "waitlist") {
            setWaitArea((prev) => prev || resolvedLocality || finalResult.zone?.name || "");
          }

          onChangeRef.current({
            pincode: resolvedPin,
            locality: resolvedLocality,
            lat: nextLat,
            lng: nextLng,
            result: finalResult,
            checking: false,
          });

          trackEvent(ANALYTICS_EVENTS.ZONE_CHECKED, {
            mode: finalResult.mode,
            serviceable: finalResult.serviceable,
            zone_slug: finalResult.zone?.slug ?? null,
            used_gps: usedGps,
          });
        }
      }
    },
    [],
  );

  const handlePincodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    setForceWaitlist(false);
    setWaitSubmitted(false);
    if (digits.length === 6) {
      // Fresh pincode clears stale locality/coords from a previous pincode check
      void runCheck({ pincode: digits, locality: "", lat: null, lng: null });
    } else {
      // Cancel any in-flight check so a late response never overwrites or leaves `checking` active
      checkSeqRef.current += 1;
      onChange({
        pincode: digits,
        locality: "",
        lat: null,
        lng: null,
        result: null,
        checking: false,
      });
    }
  };

  const handleUseGps = () => {
    if (locating) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsError("GPS is not available on this device. Enter your 6-digit pincode or tap a locality.");
      return;
    }
    const gpsSeq = ++gpsSeqRef.current;
    setLocating(true);
    setGpsError(null);

    if (gpsTimerRef.current) clearTimeout(gpsTimerRef.current);
    // Safety guard so `locating` always clears even if a browser ignores geolocation timeout
    gpsTimerRef.current = setTimeout(() => {
      if (!mountedRef.current || gpsSeq !== gpsSeqRef.current) return;
      gpsSeqRef.current += 1;
      gpsTimerRef.current = null;
      setLocating(false);
      setGpsError("Couldn't read your GPS pin in time. Pick your locality or enter your pincode.");
    }, 10_500);

    const finishGps = () => {
      if (gpsTimerRef.current) {
        clearTimeout(gpsTimerRef.current);
        gpsTimerRef.current = null;
      }
      if (!mountedRef.current || gpsSeq !== gpsSeqRef.current) return false;
      setLocating(false);
      return true;
    };

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!finishGps()) return;
        const current = valueRef.current;
        void runCheck({
          pincode: current.pincode,
          locality: current.locality,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          usedGps: true,
        });
      },
      (err) => {
        if (!finishGps()) return;
        setGpsError(
          err.code === err.PERMISSION_DENIED
            ? "Location access is off for this browser. Select your border locality or enter your pincode."
            : "Couldn't read your GPS pin. Pick your locality below instead.",
        );
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  const submitWaitlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (waitSaving) return;
    if (waitName.trim().length < 2) {
      setWaitError("Please enter your name.");
      return;
    }
    const phoneCheck = checkPhone(waitPhone);
    if (!phoneCheck.ok) {
      setWaitError(phoneCheck.message);
      return;
    }
    setWaitSaving(true);
    setWaitError(null);
    try {
      await api.post(
        "/leads",
        {
          name: waitName.trim(),
          phone: phoneCheck.phone,
          city: SITE.city,
          leadType: "waitlist",
          area: waitArea.trim() || value.locality || value.result?.zone?.name || "Outside HSR coverage",
          pincode: value.pincode || undefined,
          serviceCategory: serviceCategory || "home-checkup",
          message: `Waitlist / expansion request for ${waitArea.trim() || value.pincode || "Bengaluru"}${serviceCategory ? ` (${serviceCategory})` : ""}.`,
          website: waitWebsite,
        },
        { anonymous: true },
      );
      setWaitSubmitted(true);
    } catch (err) {
      setWaitError(errorMessage(err, "Couldn't save your waitlist request. Please try again."));
    } finally {
      setWaitSaving(false);
    }
  };

  const mode = forceWaitlist ? "waitlist" : value.result?.mode ?? null;
  const approvedLocalities = value.result?.approvedLocalities ?? value.result?.zone?.approvedLocalities ?? [];

  return (
    <section id={id} aria-labelledby={`${uid}-heading`} className="rounded-2xl border border-border bg-card p-4 shadow-soft sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={`${uid}-heading`} className="flex items-center gap-2 text-base font-semibold text-foreground">
            <MapPin className="size-4 shrink-0 text-primary" aria-hidden />
            Check home visit coverage
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Currently live in HSR Layout (560102) &amp; immediate border pockets within ~4 km.
          </p>
        </div>
        {value.result?.serviceable && (
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-success-bg px-3 text-sm font-semibold text-success">
            <CheckCircle2 className="size-3.5" aria-hidden /> Serviceable
          </span>
        )}
      </div>

      {/* Pincode + GPS bar */}
      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <label htmlFor={`${uid}-pin`} className="sr-only">
            6-digit Bengaluru pincode
          </label>
          <Input
            id={`${uid}-pin`}
            inputMode="numeric"
            maxLength={6}
            value={value.pincode}
            onChange={(e) => handlePincodeChange(e.target.value)}
            placeholder="Enter 6-digit pincode (e.g. 560102)"
            aria-invalid={Boolean(problem)}
            aria-describedby={problem ? `${uid}-problem` : undefined}
            className={cn(inputClass, "tabular pr-10")}
            autoComplete="postal-code"
          />
          {value.checking && (
            <LoaderCircle className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 animate-spin text-primary" aria-hidden />
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={locating || value.checking}
          onClick={handleUseGps}
          className="h-12 shrink-0 rounded-xl px-4 text-small font-semibold"
        >
          {locating ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <LocateFixed className="size-4 text-primary" aria-hidden />}
          {locating ? "Checking GPS…" : "Use GPS pin"}
        </Button>
      </div>

      {/* Quick-pick live pockets */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Popular HSR & border pockets">
        <span className="mr-1 text-caption font-medium text-muted-foreground">Quick check:</span>
        {QUICK_POCKETS.map((q) => {
          const active = value.pincode === q.pincode;
          return (
            <button
              key={q.pincode}
              type="button"
              onClick={() => void runCheck({ pincode: q.pincode, locality: q.locality ?? "", lat: null, lng: null })}
              className={cn(
                "inline-flex min-h-8 items-center rounded-full border px-3 py-1 text-caption font-medium transition-colors outline-none focus-ring",
                active
                  ? "border-primary bg-accent font-semibold text-primary"
                  : "border-border bg-background text-foreground-2 hover:border-primary/40 hover:text-foreground",
              )}
            >
              {q.label}
            </button>
          );
        })}
      </div>

      {gpsError && (
        <p role="status" className="mt-2.5 text-sm text-warning-ink">
          {gpsError}
        </p>
      )}

      {problem && !value.result?.serviceable && (
        <p id={`${uid}-problem`} role="alert" className={cn("mt-2.5", fieldErrorClass)}>
          {problem}
        </p>
      )}

      {/* Mode 1 & 2: Instant or Border Confirmed */}
      {(mode === "instant" || mode === "border_confirmed") && value.result && (
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-success/25 bg-success-bg/70 px-3.5 py-3">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-small font-semibold text-foreground">
              {value.result.zone?.name || "HSR Layout Coverage"}
              {value.locality && value.result.mode === "border_confirmed" ? ` · ${value.locality}` : ""}
            </p>
            <p className="mt-0.5 text-sm text-foreground-2">
              {value.result.reason} ₹0 travel fee · Full-time KSNC registered nurses.
            </p>
          </div>
        </div>
      )}

      {/* Mode 3: Border pincode requires locality confirmation or GPS pin */}
      {mode === "border_needs_location" && value.result && (
        <div className="mt-4 space-y-3 rounded-xl border border-warning/30 bg-warning-bg/70 p-3.5 sm:p-4">
          <div className="flex items-start gap-2.5">
            <Compass className="mt-0.5 size-5 shrink-0 text-warning-ink" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-small font-semibold text-foreground">
                Confirm your pocket in {value.pincode} ({value.result.zone?.name})
              </p>
              <p className="mt-0.5 text-sm text-foreground-2">
                {value.result.reason}
              </p>
            </div>
          </div>

          {approvedLocalities.length > 0 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Approved border localities">
              {approvedLocalities.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => void runCheck({ pincode: value.pincode, locality: loc, lat: null, lng: null })}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-primary/40 bg-card px-3.5 py-1.5 text-sm font-semibold text-foreground shadow-xs transition-colors outline-none hover:border-primary hover:bg-accent focus-ring"
                >
                  <MapPin className="size-3.5 text-primary" aria-hidden />
                  {loc}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-warning/20 pt-2.5">
            <button
              type="button"
              onClick={handleUseGps}
              disabled={locating}
              className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-primary underline underline-offset-4 outline-none focus-ring"
            >
              <LocateFixed className="size-4" aria-hidden /> Or verify via GPS pin (within {value.result.zone?.radiusKm ?? 4} km)
            </button>
            <button
              type="button"
              onClick={() => {
                setForceWaitlist(true);
                setWaitArea("");
              }}
              className="inline-flex min-h-9 items-center text-sm font-medium text-foreground-2 underline underline-offset-4 outline-none hover:text-foreground focus-ring"
            >
              My area isn&apos;t listed here
            </button>
          </div>
        </div>
      )}

      {/* Mode 4: Out-of-zone empathetic Waitlist / Expansion Callback capture */}
      {mode === "waitlist" && (
        <div className="mt-4 rounded-xl border border-border bg-muted/60 p-4">
          {waitSubmitted ? (
            <div className="space-y-2.5 text-center sm:text-left">
              <p className="flex items-center justify-center gap-2 text-base font-semibold text-success sm:justify-start">
                <Sparkles className="size-5 shrink-0" aria-hidden /> You&apos;re on our priority Bengaluru list
              </p>
              <p className="text-small text-foreground-2">
                We&apos;ve logged your interest for{" "}
                <strong className="font-semibold text-foreground">{waitArea || value.pincode || "your area"}</strong>. Our coordinator
                will call if we can arrange a special slot, and notify you first as we expand from HSR Layout.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setForceWaitlist(false);
                  setWaitSubmitted(false);
                  onChange({ pincode: "", locality: "", lat: null, lng: null, result: null, checking: false });
                }}
                className="mt-1 h-10 rounded-full px-4 text-sm font-semibold"
              >
                Check another Bengaluru pincode
              </Button>
            </div>
          ) : (
            <form onSubmit={submitWaitlist} className="space-y-3" noValidate>
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                value={waitWebsite}
                onChange={(e) => setWaitWebsite(e.target.value)}
                aria-hidden="true"
                className="sr-only"
              />
              <div className="flex items-start gap-2.5">
                <MapPinOff className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-small font-semibold text-foreground">
                    We&apos;re expanding across Bengaluru — join priority access
                  </p>
                  <p className="mt-0.5 text-sm text-foreground-2">
                    {value.result?.reason ||
                      "We currently operate with full-time nurses in HSR Layout and immediate border pockets. Leave your details for priority launch access or a coordinator callback."}
                  </p>
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="space-y-1">
                  <label htmlFor={`${uid}-w-area`} className={fieldLabelClass}>
                    Locality / Area
                  </label>
                  <Input
                    id={`${uid}-w-area`}
                    value={waitArea}
                    onChange={(e) => setWaitArea(e.target.value)}
                    placeholder="e.g. Indiranagar / Panathur"
                    className={inputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={`${uid}-w-name`} className={fieldLabelClass}>
                    Your name
                  </label>
                  <Input
                    id={`${uid}-w-name`}
                    value={waitName}
                    onChange={(e) => {
                      setWaitName(e.target.value);
                      setWaitError(null);
                    }}
                    placeholder="Full name"
                    autoComplete="name"
                    className={inputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={`${uid}-w-phone`} className={fieldLabelClass}>
                    Mobile number
                  </label>
                  <Input
                    id={`${uid}-w-phone`}
                    type="tel"
                    inputMode="numeric"
                    value={groupDigits(waitPhone)}
                    onChange={(e) => {
                      setWaitPhone(phoneDigits(e.target.value));
                      setWaitError(null);
                    }}
                    placeholder="98765 43210"
                    autoComplete="tel-national"
                    className={cn(inputClass, "tabular")}
                  />
                </div>
              </div>

              {waitError && (
                <p role="alert" className={fieldErrorClass}>
                  {waitError}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" disabled={waitSaving} className="h-11 rounded-full px-5 text-small font-semibold">
                  {waitSaving && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                  Join waitlist &amp; request callback
                </Button>
                <button
                  type="button"
                  onClick={() => void runCheck({ pincode: "560102", locality: "HSR Layout", lat: null, lng: null })}
                  className="text-sm font-medium text-primary underline underline-offset-4 outline-none focus-ring"
                >
                  Booking for parents in HSR Layout instead?
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
