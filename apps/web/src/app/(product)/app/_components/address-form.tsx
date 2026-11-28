"use client";

import { useId, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, LocateFixed, MapPin, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { haversineKm } from "@/components/live/geo";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { SITE } from "@/lib/site-facts";
import type { Address, User } from "@/lib/types";
import { cn } from "@/lib/utils";
import { HSR_CENTER } from "@/lib/zones";
import { BANGALORE_AREAS } from "./shared";

const LABELS = ["Home", "Work", "Parents", "Other"];

/** Extended area list including HSR border pockets while preserving all existing Bengaluru areas. */
export const EXTENDED_BANGALORE_AREAS: { name: string; lat: number; lng: number; pincode: string }[] = [
  { name: "HSR Layout", lat: 12.9121, lng: 77.6446, pincode: "560102" },
  { name: "Koramangala", lat: 12.9352, lng: 77.6245, pincode: "560034" },
  { name: "BTM Layout", lat: 12.9166, lng: 77.6101, pincode: "560076" },
  { name: "Bellandur", lat: 12.9257, lng: 77.6764, pincode: "560103" },
  { name: "Haralur & Kudlu Gate", lat: 12.9008, lng: 77.6512, pincode: "560068" },
  ...BANGALORE_AREAS.filter((a) => !["HSR Layout", "Koramangala", "BTM Layout", "Bellandur"].includes(a.name)),
];

/** A phone's location is kept only when it is this close to the centre of the chosen area. */
const MAX_KM_FROM_AREA = 5;
/** With no area chosen yet, the nearest area we know is filled in when it is this close. */
const MAX_KM_TO_NEAREST = 8;

export type AddressDraft = Omit<Address, "id" | "lat" | "lng"> & { id?: string; lat?: number; lng?: number };

/** Saves a new address onto the user's profile and returns the updated user. */
export async function saveNewAddress(user: User, draft: AddressDraft): Promise<User> {
  const addresses = [...(user.addresses ?? []), draft];
  const { user: next } = await api.patch<{ user: User }>("/me", { addresses });
  return next;
}

/** Saves a correction to one of the user's saved addresses and returns the updated user. */
export async function saveEditedAddress(user: User, id: string, draft: AddressDraft): Promise<User> {
  const addresses = (user.addresses ?? []).map((a) => (a.id === id ? { ...draft, id } : a));
  const { user: next } = await api.patch<{ user: User }>("/me", { addresses });
  return next;
}

// 16px text: a smaller field makes iPhones zoom the page on focus and leave it zoomed.
export const selectClass =
  "h-12 w-full appearance-none rounded-xl border border-input bg-card pr-10 pl-3.5 text-base outline-none transition-colors focus-visible:border-ring focus-ring";

export const inputClass = "h-12 rounded-xl bg-card px-3.5 text-base md:text-base";

/** The label over a field, and the words under it when it needs fixing. */
export const fieldLabelClass = "block text-sm font-medium text-foreground";
export const fieldErrorClass = "text-small font-medium text-destructive";

type Field = "line1" | "area" | "pincode";

export interface InlineAddressValue {
  label: string;
  line1: string;
  landmark: string;
  area: string;
  pincode: string;
  city: string;
  lat: number | null;
  lng: number | null;
  bookingForParentAtOtherAddress: boolean;
}

/**
 * Reusable controlled address fields shared by `AddressForm` and the unified guest-first `/book` Step 2.
 * Includes flat/house, floor/apartment/MyGate landmark, area/pincode, and explicit
 * "I am at this address now" vs "Booking for a parent at another address" GPS protection.
 */
export function AddressFields({
  value,
  onChange,
  problems = {},
  idPrefix,
  onFieldRef,
  allowCustomArea = false,
  zoneLockedHint,
}: {
  value: InlineAddressValue;
  onChange: (next: InlineAddressValue) => void;
  problems?: Partial<Record<Field, string>>;
  idPrefix: string;
  onFieldRef?: (field: Field, el: HTMLElement | null) => void;
  allowCustomArea?: boolean;
  zoneLockedHint?: string | null;
}) {
  const [locating, setLocating] = useState(false);
  const [locNote, setLocNote] = useState<string | null>(null);

  const areaInfo = EXTENDED_BANGALORE_AREAS.find((a) => a.name.toLowerCase() === value.area.toLowerCase());
  const id = (name: string) => `${idPrefix}-${name}`;
  const hasCoords = typeof value.lat === "number" && typeof value.lng === "number";

  const tooFar = (name: string) => `That GPS pin is far from ${name}, so we will use the area coordinates instead.`;

  const requestGpsLocation = () => {
    if (!navigator.geolocation) {
      setLocNote("Location is not available on this device. Enter your flat & landmark below.");
      return;
    }
    setLocating(true);
    setLocNote(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (areaInfo) {
          if (haversineKm(here, areaInfo) > MAX_KM_FROM_AREA) {
            setLocNote(tooFar(areaInfo.name));
          } else {
            onChange({ ...value, lat: here.lat, lng: here.lng, bookingForParentAtOtherAddress: false });
          }
          return;
        }
        if (value.area && allowCustomArea) {
          // Border locality selected in Step 1 (e.g. Koramangala 2nd Block, Haralur Road): check against HSR hub
          if (haversineKm(here, HSR_CENTER) <= 6) {
            onChange({ ...value, lat: here.lat, lng: here.lng, bookingForParentAtOtherAddress: false });
          } else {
            setLocNote(tooFar(value.area));
          }
          return;
        }
        const nearest = EXTENDED_BANGALORE_AREAS.map((a) => ({ a, km: haversineKm(here, a) })).sort((x, y) => x.km - y.km)[0];
        if (nearest && nearest.km < MAX_KM_TO_NEAREST) {
          if (nearest.km <= MAX_KM_FROM_AREA) {
            onChange({
              ...value,
              area: nearest.a.name,
              pincode: value.pincode || nearest.a.pincode,
              lat: here.lat,
              lng: here.lng,
              bookingForParentAtOtherAddress: false,
            });
          } else {
            setLocNote(tooFar(nearest.a.name));
            onChange({
              ...value,
              area: nearest.a.name,
              pincode: value.pincode || nearest.a.pincode,
              bookingForParentAtOtherAddress: false,
            });
          }
        } else {
          setLocNote("That location is outside our Bengaluru areas. Choose the home's area below instead.");
        }
      },
      (err) => {
        setLocating(false);
        setLocNote(
          err.code === err.PERMISSION_DENIED
            ? "Location is switched off for this browser. Enter your apartment & landmark below instead."
            : "Couldn't get your location. Enter your area below instead.",
        );
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  const onAreaSelect = (nextArea: string) => {
    const info = EXTENDED_BANGALORE_AREAS.find((a) => a.name === nextArea);
    let nextLat = value.lat;
    let nextLng = value.lng;
    if (info && hasCoords && haversineKm({ lat: value.lat!, lng: value.lng! }, info) > MAX_KM_FROM_AREA) {
      nextLat = null;
      nextLng = null;
      setLocNote(tooFar(info.name));
    }
    const nextPin =
      info && (!value.pincode || EXTENDED_BANGALORE_AREAS.some((a) => a.pincode === value.pincode))
        ? info.pincode
        : value.pincode;
    onChange({ ...value, area: nextArea, pincode: nextPin, lat: nextLat, lng: nextLng });
  };

  // Ensure custom border locality (e.g. "Koramangala 2nd Block") appears cleanly in options if present
  const hasAreaInList = !value.area || EXTENDED_BANGALORE_AREAS.some((a) => a.name === value.area);

  return (
    <div className="space-y-4">
      {/* Remote-booker aware location choice */}
      <div className="space-y-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Are you at this address right now?">
          <button
            type="button"
            role="radio"
            aria-checked={!value.bookingForParentAtOtherAddress}
            onClick={() => {
              setLocNote(null);
              if (!hasCoords) {
                onChange({ ...value, bookingForParentAtOtherAddress: false });
                requestGpsLocation();
              } else {
                onChange({ ...value, bookingForParentAtOtherAddress: false });
              }
            }}
            disabled={locating}
            className={cn(
              "flex items-start gap-3 rounded-xl border p-3 text-left transition-colors outline-none focus-ring",
              !value.bookingForParentAtOtherAddress && hasCoords
                ? "border-primary bg-accent/50"
                : !value.bookingForParentAtOtherAddress
                  ? "border-primary/50 bg-card hover:bg-muted/40"
                  : "border-border bg-card hover:border-primary/40",
            )}
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-card text-primary">
              {locating ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden />
              ) : hasCoords && !value.bookingForParentAtOtherAddress ? (
                <Check className="size-4 text-success" aria-hidden />
              ) : (
                <LocateFixed className="size-4" aria-hidden />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-small font-semibold text-foreground">
                {locating
                  ? "Finding GPS pin…"
                  : hasCoords && !value.bookingForParentAtOtherAddress
                    ? "GPS pin added"
                    : "I am at this address now"}
              </span>
              <span className="block text-caption text-muted-foreground">
                {hasCoords && !value.bookingForParentAtOtherAddress
                  ? "Helps your nurse find the gate."
                  : "Drop phone GPS pin for the nurse."}
              </span>
            </span>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={value.bookingForParentAtOtherAddress}
            onClick={() => {
              setLocNote(null);
              onChange({
                ...value,
                bookingForParentAtOtherAddress: true,
                lat: null,
                lng: null,
                label: value.label === "Home" ? "Parents" : value.label,
              });
            }}
            className={cn(
              "flex items-start gap-3 rounded-xl border p-3 text-left transition-colors outline-none focus-ring",
              value.bookingForParentAtOtherAddress
                ? "border-primary bg-accent/50"
                : "border-border bg-card hover:border-primary/40",
            )}
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-card text-primary">
              <UsersRound className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-small font-semibold text-foreground">Booking for a parent elsewhere</span>
              <span className="block text-caption text-muted-foreground">Skip my GPS — use typed address.</span>
            </span>
          </button>
        </div>

        {hasCoords && !value.bookingForParentAtOtherAddress && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-success/25 bg-success-bg/60 px-3 py-2 text-sm">
            <span className="text-foreground">GPS pin saved for nurse navigation.</span>
            <button
              type="button"
              onClick={() => onChange({ ...value, lat: null, lng: null })}
              className="font-semibold text-primary underline underline-offset-4 outline-none focus-ring"
            >
              Remove pin
            </button>
          </div>
        )}
        {value.bookingForParentAtOtherAddress && (
          <p className="rounded-xl border border-border bg-muted/60 px-3 py-2 text-sm text-foreground-2">
            We won&apos;t use your current location. Enter your parent&apos;s flat, apartment, and gate note below — we&apos;ll keep both of you updated.
          </p>
        )}
        {locNote && (
          <p role="status" className="text-sm text-warning-ink">
            {locNote}
          </p>
        )}
      </div>

      {/* Save as label chips */}
      <div className="space-y-1.5">
        <span id={id("label")} className={fieldLabelClass}>
          Save as
        </span>
        <div role="group" aria-labelledby={id("label")} className="flex flex-wrap gap-2">
          {LABELS.map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => onChange({ ...value, label: l })}
              aria-pressed={value.label === l}
              className={cn(
                "h-10 rounded-full border px-4 text-sm font-medium transition-colors outline-none focus-ring",
                value.label === l
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-foreground hover:border-primary/40",
              )}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      {/* Flat / House */}
      <div className="space-y-1.5">
        <label htmlFor={id("line1")} className={fieldLabelClass}>
          Flat / house no., building, street
        </label>
        <Input
          id={id("line1")}
          ref={(el) => {
            onFieldRef?.("line1", el);
          }}
          value={value.line1}
          onChange={(e) => onChange({ ...value, line1: e.target.value })}
          placeholder="Flat 12B, Tower 3, Prestige Ferns / 14th Main"
          aria-invalid={problems.line1 ? true : undefined}
          aria-describedby={problems.line1 ? id("line1-error") : undefined}
          className={inputClass}
          autoComplete="street-address"
          enterKeyHint="next"
        />
        {problems.line1 && (
          <p id={id("line1-error")} className={fieldErrorClass}>
            {problems.line1}
          </p>
        )}
      </div>

      {/* Floor / Apartment / Gated Community MyGate Landmark */}
      <div className="space-y-1.5">
        <label htmlFor={id("landmark")} className={fieldLabelClass}>
          Floor, landmark or gated community / MyGate note{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Input
          id={id("landmark")}
          value={value.landmark}
          onChange={(e) => onChange({ ...value, landmark: e.target.value })}
          placeholder="E.g. 4th floor, Gate 2 entry, approve on MyGate / near BDA Complex"
          maxLength={160}
          className={inputClass}
          enterKeyHint="next"
        />
      </div>

      {/* Area & Pincode */}
      <div className="grid gap-4 sm:grid-cols-[1fr_9rem] sm:gap-3">
        <div className="space-y-1.5">
          <label htmlFor={id("area")} className={fieldLabelClass}>
            Area / Locality
          </label>
          <div className="relative">
            <select
              id={id("area")}
              ref={(el) => {
                onFieldRef?.("area", el);
              }}
              value={value.area}
              onChange={(e) => onAreaSelect(e.target.value)}
              aria-invalid={problems.area ? true : undefined}
              aria-describedby={problems.area ? id("area-error") : undefined}
              className={cn(selectClass, !value.area && "text-muted-foreground", "aria-invalid:border-destructive")}
            >
              <option value="" disabled>
                Select area
              </option>
              {!hasAreaInList && (
                <option value={value.area}>{value.area}</option>
              )}
              {EXTENDED_BANGALORE_AREAS.map((a) => (
                <option key={a.name} value={a.name}>
                  {a.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          </div>
          {problems.area && (
            <p id={id("area-error")} className={fieldErrorClass}>
              {problems.area}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <label htmlFor={id("pin")} className={fieldLabelClass}>
            Pincode
          </label>
          <Input
            id={id("pin")}
            ref={(el) => {
              onFieldRef?.("pincode", el);
            }}
            inputMode="numeric"
            maxLength={6}
            value={value.pincode}
            onChange={(e) => onChange({ ...value, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) })}
            placeholder="560102"
            aria-invalid={problems.pincode ? true : undefined}
            aria-describedby={problems.pincode ? id("pin-error") : undefined}
            className={cn(inputClass, "tabular w-36 sm:w-full")}
            autoComplete="postal-code"
            enterKeyHint="done"
          />
          {problems.pincode && (
            <p id={id("pin-error")} className={fieldErrorClass}>
              {problems.pincode}
            </p>
          )}
        </div>
      </div>

      <p className="flex items-start gap-2 text-sm text-foreground-2">
        <MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <span>
          {zoneLockedHint || `We visit homes in ${SITE.area}, ${SITE.city}.`}
        </span>
      </p>
    </div>
  );
}

/**
 * Standalone Address form (used in Profile and standalone address editors).
 * Preserves full backward compatibility while offering landmark & remote-parent support.
 */
export function AddressForm({
  onSave,
  onCancel,
  submitLabel = "Save address",
  cancelLabel = "Cancel",
  initial,
  formId,
  hideSubmit = false,
  defaultArea,
  defaultPincode,
  defaultCoords,
  defaultRemote = false,
}: {
  onSave: (draft: AddressDraft) => Promise<void>;
  onCancel?: () => void;
  submitLabel?: string;
  cancelLabel?: string;
  initial?: AddressDraft;
  /** Lets a button outside the form submit it (`<button type="submit" form={formId}>`). */
  formId?: string;
  /** Hide the form's own buttons when an outside button submits it. */
  hideSubmit?: boolean;
  defaultArea?: string;
  defaultPincode?: string;
  defaultCoords?: { lat: number; lng: number } | null;
  defaultRemote?: boolean;
}) {
  const { user } = useAuth();
  const uid = useId();
  const [value, setValue] = useState<InlineAddressValue>(() => {
    const used = new Set((user?.addresses ?? []).map((a) => a.label));
    const defaultLabel = initial?.label || (defaultRemote ? "Parents" : LABELS.find((l) => !used.has(l)) ?? "Other");
    return {
      label: defaultLabel,
      line1: initial?.line1 ?? "",
      landmark: initial?.landmark ?? "",
      area: initial?.area ?? defaultArea ?? "",
      pincode: initial?.pincode ?? defaultPincode ?? "",
      city: initial?.city ?? "Bangalore",
      lat: defaultCoords?.lat ?? null,
      lng: defaultCoords?.lng ?? null,
      bookingForParentAtOtherAddress: defaultRemote,
    };
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const refs = useRef<Partial<Record<Field, HTMLElement | null>>>({});

  const problems: Partial<Record<Field, string>> = {};
  if (value.line1.trim().length <= 3) problems.line1 = "Add the flat or house number and street.";
  if (!value.area) problems.area = "Choose your area.";
  if (value.pincode !== "" && !/^\d{6}$/.test(value.pincode)) problems.pincode = "A pincode has 6 digits.";
  const firstProblem = (["line1", "area", "pincode"] as const).find((f) => problems[f]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (saving) return;
    if (firstProblem) {
      const el = refs.current[firstProblem];
      el?.scrollIntoView({ block: "center" });
      el?.focus({ preventScroll: true });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const areaInfo = EXTENDED_BANGALORE_AREAS.find((a) => a.name === value.area);
      const kept = initial && initial.area === value.area ? { lat: initial.lat, lng: initial.lng } : undefined;
      const explicitCoords =
        typeof value.lat === "number" && typeof value.lng === "number" ? { lat: value.lat, lng: value.lng } : undefined;
      const point = explicitCoords ?? kept ?? (areaInfo ? { lat: areaInfo.lat, lng: areaInfo.lng } : HSR_CENTER);
      await onSave({
        label: value.label.trim() || "Home",
        line1: value.line1.trim(),
        landmark: value.landmark.trim() || undefined,
        area: value.area,
        city: value.city || "Bangalore",
        pincode: value.pincode.trim(),
        lat: point.lat,
        lng: point.lng,
      });
    } catch (err) {
      setError(errorMessage(err, "Couldn't save this address."));
      setSaving(false);
    }
  };

  return (
    <form id={formId} method="post" onSubmit={submit} className="space-y-4" noValidate>
      <AddressFields
        value={value}
        onChange={setValue}
        problems={touched ? problems : {}}
        idPrefix={uid}
        onFieldRef={(field, el) => {
          refs.current[field] = el;
        }}
        allowCustomArea
      />

      {error && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-background px-3.5 py-2.5 text-small text-destructive">
          {error}
        </p>
      )}

      {!hideSubmit && (
        <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
          {onCancel && (
            <Button type="button" variant="outline" onClick={onCancel} className="h-12 w-full rounded-full text-small sm:w-auto sm:flex-1">
              {cancelLabel}
            </Button>
          )}
          <Button type="submit" disabled={saving} className="h-14 w-full rounded-full text-base font-semibold sm:h-12 sm:w-auto sm:flex-1 sm:text-small">
            {saving && <LoaderCircle className="animate-spin" aria-hidden />}
            {submitLabel}
          </Button>
        </div>
      )}
      {hideSubmit && onCancel && (
        <Button type="button" variant="outline" onClick={onCancel} className="h-12 w-full rounded-full text-small">
          {cancelLabel}
        </Button>
      )}
    </form>
  );
}
