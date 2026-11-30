"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, LocateFixed, MapPin, Search, UsersRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { haversineKm } from "@/components/live/geo";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  encodeDigipin,
  type GeocodeResult,
  type MapsProviderName,
  type PlaceSuggestion,
} from "@/lib/maps";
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

function generateSessionToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `nv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const NOISE_ADDRESS_PART =
  /^(india|karnataka(\s+\d{6})?|bengaluru(\s+\d{6})?|bangalore(\s+\d{6})?|\d{6}|[23456789CFGHJMPQRVWX]{4}\+[23456789CFGHJMPQRVWX]{2,3})$/i;

function extractStreetLine(formattedAddress?: string, displayName?: string, area?: string): string {
  const cleanName = displayName?.trim() && !/^DIGIPIN\s+/i.test(displayName.trim()) ? displayName.trim() : "";
  const lowerName = cleanName.toLowerCase();
  const lowerArea = (area ?? "").trim().toLowerCase();

  const parts = (formattedAddress ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => {
      if (!p) return false;
      if (NOISE_ADDRESS_PART.test(p)) return false;
      const lower = p.toLowerCase();
      if (lowerName && (lower === lowerName || lowerName.includes(lower))) return false;
      if (lowerArea && lower === lowerArea) return false;
      return true;
    });

  if (cleanName) {
    const street = parts[0];
    return (street ? `${cleanName}, ${street}` : cleanName).slice(0, 200);
  }
  return parts.slice(0, 2).join(", ").slice(0, 200);
}

function matchBengaluruArea(
  rawArea: string | undefined,
  pincode: string | undefined,
  lat: number | null,
  lng: number | null,
  allowCustomArea: boolean,
): string {
  const trimmed = (rawArea ?? "").trim();
  const candidate = /^(bengaluru|bangalore)$/i.test(trimmed) ? "" : trimmed;

  if (candidate) {
    const lower = candidate.toLowerCase();
    const exact = EXTENDED_BANGALORE_AREAS.find((a) => a.name.toLowerCase() === lower);
    if (exact) return exact.name;

    if (/\bhsr\b/i.test(candidate) || (/^sector\s*\d/i.test(candidate) && pincode === "560102")) {
      return "HSR Layout";
    }
    if (/\bharalur\b|\bkudlu\b/i.test(candidate)) {
      return "Haralur & Kudlu Gate";
    }
    if (/^btm(?:\s+layout)?$/i.test(candidate)) {
      return "BTM Layout";
    }
    if (/^bellandur$|^iblur$/i.test(candidate)) {
      return "Bellandur";
    }
    if (/^koramangala$/i.test(candidate)) {
      return "Koramangala";
    }
    const partial = EXTENDED_BANGALORE_AREAS.find(
      (a) => lower === a.name.toLowerCase() || a.name.toLowerCase() === lower.replace(/\s+layout$/i, ""),
    );
    if (partial) return partial.name;
    if (allowCustomArea) return candidate;
  }

  if (pincode && /^\d{6}$/.test(pincode)) {
    const byPin = EXTENDED_BANGALORE_AREAS.find((a) => a.pincode === pincode);
    if (byPin) return byPin.name;
  }

  if (typeof lat === "number" && Number.isFinite(lat) && typeof lng === "number" && Number.isFinite(lng)) {
    const nearest = EXTENDED_BANGALORE_AREAS.map((a) => ({ a, km: haversineKm({ lat, lng }, a) })).sort(
      (x, y) => x.km - y.km,
    )[0];
    if (nearest && nearest.km <= MAX_KM_TO_NEAREST) return nearest.a.name;
  }

  return "";
}

/**
 * Reusable controlled address fields shared by `AddressForm` and the unified guest-first `/book` Step 2.
 * Includes Bengaluru apartment/street autocomplete, DIGIPIN pinpoint verification, flat/house & MyGate landmark,
 * area/pincode, and explicit "I am at this address now" vs "Booking for a parent at another address" GPS protection.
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
  const [pinSource, setPinSource] = useState<"search" | "gps" | null>(null);
  const [showLine1Hint, setShowLine1Hint] = useState(false);

  // Bengaluru apartment & street search combobox state
  const [searchQuery, setSearchQuery] = useState("");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searchProvider, setSearchProvider] = useState<MapsProviderName | null>(null);
  const [searching, setSearching] = useState(false);
  const [resolvingPlace, setResolvingPlace] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const sessionTokenRef = useRef<string | null>(null);
  const skipNextSearchRef = useRef(false);
  const selectAbortRef = useRef<AbortController | null>(null);
  const gpsGeoAbortRef = useRef<AbortController | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Abort any in-flight geocode requests on unmount
  useEffect(() => {
    return () => {
      selectAbortRef.current?.abort();
      gpsGeoAbortRef.current?.abort();
    };
  }, []);

  // Dismiss autocomplete listbox on outside click
  useEffect(() => {
    if (!dropdownOpen) return;
    const onPointerDown = (e: MouseEvent | PointerEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [dropdownOpen]);

  // Debounced (280ms) autocomplete lookup with sessionToken & AbortController cleanup
  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      setSearching(false);
      return;
    }

    const q = searchQuery.trim();
    if (q.length < 2) {
      return;
    }

    if (!sessionTokenRef.current) {
      sessionTokenRef.current = generateSessionToken();
    }
    const token = sessionTokenRef.current;

    const controller = new AbortController();

    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q, sessionToken: token });
        const res = await fetch(`/api/maps/autocomplete?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          if (!controller.signal.aborted) {
            setSuggestions([]);
            setSearchProvider(null);
            setHasSearched(true);
            setSearching(false);
          }
          return;
        }
        const data = (await res.json()) as {
          suggestions?: PlaceSuggestion[];
          provider?: MapsProviderName;
        };
        if (controller.signal.aborted) return;
        const list = Array.isArray(data.suggestions) ? data.suggestions : [];
        setSuggestions(list);
        setSearchProvider(data.provider ?? list[0]?.provider ?? null);
        setHasSearched(true);
        setActiveIndex(-1);
        setSearching(false);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof Error && err.name === "AbortError") return;
        setSuggestions([]);
        setSearchProvider(null);
        setHasSearched(true);
        setSearching(false);
      }
    }, 280);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const handleSearchChange = (next: string) => {
    skipNextSearchRef.current = false;
    setSearchQuery(next);
    if (next.trim().length < 2) {
      setSuggestions([]);
      setSearchProvider(null);
      setSearching(false);
      setHasSearched(false);
      setDropdownOpen(false);
      setActiveIndex(-1);
    } else {
      setSearching(true);
      setDropdownOpen(true);
    }
  };

  const id = (name: string) => `${idPrefix}-${name}`;
  const listboxId = id("place-listbox");
  const hasCoords =
    typeof value.lat === "number" &&
    Number.isFinite(value.lat) &&
    typeof value.lng === "number" &&
    Number.isFinite(value.lng);
  const digipin = hasCoords ? encodeDigipin(value.lat!, value.lng!) : null;

  const tooFar = (name: string) => `That GPS pin is far from ${name}, so we will use the area coordinates instead.`;

  const reverseGeocodeInBackground = (here: { lat: number; lng: number }) => {
    gpsGeoAbortRef.current?.abort();
    const controller = new AbortController();
    gpsGeoAbortRef.current = controller;

    const params = new URLSearchParams({
      lat: String(here.lat),
      lng: String(here.lng),
    });

    fetch(`/api/maps/geocode?${params.toString()}`, { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<{ result?: GeocodeResult | null }>) : null))
      .then((data) => {
        if (controller.signal.aborted || !data?.result) return;
        const geo = data.result;
        const cur = valueRef.current;

        const nextPin =
          !cur.pincode && geo.pincode && /^\d{6}$/.test(geo.pincode) ? geo.pincode : cur.pincode;
        const nextArea = !cur.area
          ? matchBengaluruArea(geo.area, nextPin || geo.pincode, here.lat, here.lng, allowCustomArea) || cur.area
          : cur.area;
        const streetLine = !cur.line1.trim()
          ? extractStreetLine(geo.formattedAddress, geo.displayName, geo.area ?? nextArea)
          : "";
        const nextLine1 = !cur.line1.trim() && streetLine ? streetLine : cur.line1;

        if (nextArea !== cur.area || nextPin !== cur.pincode || nextLine1 !== cur.line1) {
          if (nextLine1 !== cur.line1) setShowLine1Hint(true);
          onChangeRef.current({
            ...cur,
            line1: nextLine1,
            area: nextArea,
            pincode: nextPin,
          });
        }
      })
      .catch(() => {
        // Silent background enrichment — GPS pin is already saved
      });
  };

  const selectSuggestion = async (suggestion: PlaceSuggestion) => {
    const token = sessionTokenRef.current;
    // Reset session token immediately after picking a place (Google bills Autocomplete + Place Details as 1 session)
    sessionTokenRef.current = null;
    if (suggestion.primaryText !== searchQuery) {
      skipNextSearchRef.current = true;
      setSearchQuery(suggestion.primaryText);
    }
    setSearching(false);
    setDropdownOpen(false);
    setActiveIndex(-1);
    setLocNote(null);

    selectAbortRef.current?.abort();
    const controller = new AbortController();
    selectAbortRef.current = controller;
    setResolvingPlace(true);

    let geo: GeocodeResult | null = null;
    try {
      const isSyntheticPlaceId =
        suggestion.placeId.startsWith("digipin:") || suggestion.placeId.startsWith("fallback:");
      const params = new URLSearchParams({ placeId: suggestion.placeId });
      if (token && !isSyntheticPlaceId) params.set("sessionToken", token);
      if (!isSyntheticPlaceId && suggestion.primaryText) {
        params.set(
          "address",
          suggestion.secondaryText
            ? `${suggestion.primaryText}, ${suggestion.secondaryText}`
            : suggestion.primaryText,
        );
      }
      const res = await fetch(`/api/maps/geocode?${params.toString()}`, {
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: GeocodeResult | null };
        geo = data.result ?? null;
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        return;
      }
    } finally {
      if (!controller.signal.aborted) {
        setResolvingPlace(false);
      }
    }

    if (controller.signal.aborted) return;

    const cur = valueRef.current;
    const lat = geo?.lat ?? suggestion.lat ?? cur.lat;
    const lng = geo?.lng ?? suggestion.lng ?? cur.lng;
    const resolvedPincode =
      (geo?.pincode && /^\d{6}$/.test(geo.pincode) ? geo.pincode : undefined) ??
      (suggestion.pincode && /^\d{6}$/.test(suggestion.pincode) ? suggestion.pincode : undefined);
    const resolvedArea = matchBengaluruArea(
      geo?.area ?? suggestion.area,
      resolvedPincode,
      lat,
      lng,
      allowCustomArea,
    );
    const streetLine =
      extractStreetLine(
        geo?.formattedAddress ?? (suggestion.secondaryText ? `${suggestion.primaryText}, ${suggestion.secondaryText}` : suggestion.primaryText),
        geo?.displayName ?? suggestion.primaryText,
        geo?.area ?? suggestion.area ?? resolvedArea,
      ) || suggestion.primaryText;

    const hasResolvedCoords =
      typeof lat === "number" && Number.isFinite(lat) && typeof lng === "number" && Number.isFinite(lng);
    if (hasResolvedCoords) {
      setPinSource("search");
    }
    setShowLine1Hint(true);

    onChangeRef.current({
      ...cur,
      line1: streetLine || cur.line1,
      area: resolvedArea || cur.area,
      pincode: resolvedPincode ?? cur.pincode,
      lat: hasResolvedCoords ? lat : cur.lat,
      lng: hasResolvedCoords ? lng : cur.lng,
    });
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      if (suggestions.length > 0) {
        e.preventDefault();
        setDropdownOpen(true);
        setActiveIndex((prev) => (prev + 1) % suggestions.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      if (dropdownOpen && suggestions.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
      }
      return;
    }
    if (e.key === "Enter") {
      if (dropdownOpen && suggestions.length > 0) {
        e.preventDefault();
        const target = suggestions[activeIndex >= 0 ? activeIndex : 0];
        if (target) void selectSuggestion(target);
      }
      return;
    }
    if (e.key === "Escape") {
      if (dropdownOpen) {
        e.preventDefault();
        setDropdownOpen(false);
        setActiveIndex(-1);
      }
    }
  };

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
        const cur = valueRef.current;
        const curAreaInfo = EXTENDED_BANGALORE_AREAS.find((a) => a.name.toLowerCase() === cur.area.toLowerCase());

        if (curAreaInfo) {
          if (haversineKm(here, curAreaInfo) > MAX_KM_FROM_AREA) {
            setLocNote(tooFar(curAreaInfo.name));
          } else {
            setPinSource("gps");
            onChangeRef.current({ ...cur, lat: here.lat, lng: here.lng, bookingForParentAtOtherAddress: false });
            reverseGeocodeInBackground(here);
          }
          return;
        }
        if (cur.area && allowCustomArea) {
          // Border locality selected in Step 1 (e.g. Koramangala 2nd Block, Haralur Road): check against HSR hub
          if (haversineKm(here, HSR_CENTER) <= 6) {
            setPinSource("gps");
            onChangeRef.current({ ...cur, lat: here.lat, lng: here.lng, bookingForParentAtOtherAddress: false });
            reverseGeocodeInBackground(here);
          } else {
            setLocNote(tooFar(cur.area));
          }
          return;
        }
        const nearest = EXTENDED_BANGALORE_AREAS.map((a) => ({ a, km: haversineKm(here, a) })).sort((x, y) => x.km - y.km)[0];
        if (nearest && nearest.km < MAX_KM_TO_NEAREST) {
          if (nearest.km <= MAX_KM_FROM_AREA) {
            setPinSource("gps");
            onChangeRef.current({
              ...cur,
              area: nearest.a.name,
              pincode: cur.pincode || nearest.a.pincode,
              lat: here.lat,
              lng: here.lng,
              bookingForParentAtOtherAddress: false,
            });
            reverseGeocodeInBackground(here);
          } else {
            setLocNote(tooFar(nearest.a.name));
            onChangeRef.current({
              ...cur,
              area: nearest.a.name,
              pincode: cur.pincode || nearest.a.pincode,
              bookingForParentAtOtherAddress: false,
            });
            reverseGeocodeInBackground(here);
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
      setPinSource(null);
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
  const showDropdown = dropdownOpen && (searching || suggestions.length > 0 || hasSearched);
  const line1DescribedBy = [
    showLine1Hint ? id("line1-hint") : null,
    problems.line1 ? id("line1-error") : null,
  ]
    .filter(Boolean)
    .join(" ") || undefined;

  return (
    <div className="space-y-4">
      {/* Bengaluru apartment, society & street search combobox */}
      <div ref={searchContainerRef} className="relative space-y-1.5">
        <label htmlFor={id("place-search")} className={fieldLabelClass}>
          Search apartment, society or street in Bengaluru
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id={id("place-search")}
            type="text"
            role="combobox"
            aria-expanded={showDropdown}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={
              activeIndex >= 0 && suggestions[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined
            }
            value={searchQuery}
            onChange={(e) => {
              handleSearchChange(e.target.value);
            }}
            onFocus={() => {
              if (suggestions.length > 0 && searchQuery.trim().length >= 2) {
                setDropdownOpen(true);
              }
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="E.g. Prestige Ferns, Salarpuria Serenity, 27th Main HSR…"
            autoComplete="off"
            enterKeyHint="search"
            className={cn(inputClass, "pr-10 pl-10")}
          />
          {(searching || resolvingPlace) && (
            <LoaderCircle
              className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 animate-spin text-primary"
              aria-hidden
            />
          )}
          {!searching && !resolvingPlace && searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                skipNextSearchRef.current = false;
                sessionTokenRef.current = null;
                setSearchQuery("");
                setSuggestions([]);
                setSearchProvider(null);
                setHasSearched(false);
                setDropdownOpen(false);
                setActiveIndex(-1);
              }}
              className="absolute top-1/2 right-2 grid size-8 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground outline-none focus-ring"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>

        {showDropdown && (
          <div
            id={listboxId}
            role="listbox"
            aria-label="Bengaluru address suggestions"
            className="absolute z-40 mt-1 w-full overflow-hidden rounded-xl border border-border bg-card shadow-lg"
          >
            {searching && suggestions.length === 0 ? (
              <div className="flex items-center gap-2.5 px-3.5 py-3 text-sm text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin text-primary" aria-hidden />
                Searching Bengaluru addresses…
              </div>
            ) : suggestions.length === 0 ? (
              <div className="px-3.5 py-3 text-sm text-muted-foreground">
                No matching places found. Enter your flat and area below instead.
              </div>
            ) : (
              <div className="max-h-64 divide-y divide-border/60 overflow-y-auto">
                {suggestions.map((s, idx) => {
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={s.placeId}
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => void selectSuggestion(s)}
                      className={cn(
                        "flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors outline-none",
                        active ? "bg-accent text-foreground" : "bg-card text-foreground hover:bg-muted/60",
                      )}
                    >
                      <MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-small font-medium text-foreground">
                          {s.primaryText}
                        </span>
                        {s.secondaryText && (
                          <span className="block truncate text-caption text-muted-foreground">
                            {s.secondaryText}
                          </span>
                        )}
                      </span>
                      {s.pincode && (
                        <span className="mt-0.5 shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                          {s.pincode}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {searchProvider === "google" && suggestions.length > 0 && (
              <div className="flex items-center justify-end border-t border-border bg-muted/40 px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                Powered by Google
              </div>
            )}
          </div>
        )}
      </div>

      {/* Remote-booker aware location choice */}
      <div className="space-y-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Are you at this address right now?">
          <button
            type="button"
            role="radio"
            aria-checked={!value.bookingForParentAtOtherAddress}
            onClick={() => {
              setLocNote(null);
              if (!hasCoords || pinSource !== "gps") {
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
                  : hasCoords && pinSource === "gps" && !value.bookingForParentAtOtherAddress
                    ? "GPS pin added"
                    : "Use my GPS"}
              </span>
              <span className="block text-caption text-muted-foreground">
                {hasCoords && pinSource === "gps" && !value.bookingForParentAtOtherAddress
                  ? "Helps your nurse find the gate."
                  : "I am at this address now."}
              </span>
            </span>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={value.bookingForParentAtOtherAddress}
            onClick={() => {
              setLocNote(null);
              const keepSearchedPin = pinSource === "search" && hasCoords;
              if (!keepSearchedPin) setPinSource(null);
              onChange({
                ...value,
                bookingForParentAtOtherAddress: true,
                lat: keepSearchedPin ? value.lat : null,
                lng: keepSearchedPin ? value.lng : null,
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
              <span className="block text-caption text-muted-foreground">Skip my GPS — search or type address.</span>
            </span>
          </button>
        </div>

        {/* Calm verified pinpoint + DIGIPIN pill whenever exact lat/lng are set via search OR GPS */}
        {hasCoords && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/25 bg-success-bg/60 px-3 py-2 text-sm">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-semibold text-success">
                <Check className="size-3.5" aria-hidden />
                Pinpoint set
              </span>
              {digipin && (
                <span className="font-mono text-xs font-medium tracking-wide text-foreground">
                  DIGIPIN: {digipin}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setPinSource(null);
                onChange({ ...value, lat: null, lng: null });
              }}
              className="text-xs font-semibold text-primary underline underline-offset-4 outline-none focus-ring"
            >
              Remove pin
            </button>
          </div>
        )}
        {value.bookingForParentAtOtherAddress && (
          <p className="rounded-xl border border-border bg-muted/60 px-3 py-2 text-sm text-foreground-2">
            We won&apos;t use your current location. Search your parent&apos;s apartment above or enter their flat and gate note below — we&apos;ll keep both of you updated.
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
          aria-describedby={line1DescribedBy}
          className={inputClass}
          autoComplete="street-address"
          enterKeyHint="next"
        />
        {showLine1Hint && !problems.line1 && (
          <p id={id("line1-hint")} className="text-caption text-muted-foreground">
            Add flat / door / floor number if needed
          </p>
        )}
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
 * Preserves full backward compatibility while offering Bengaluru place search, DIGIPIN pinpoint, landmark & remote-parent support.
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
