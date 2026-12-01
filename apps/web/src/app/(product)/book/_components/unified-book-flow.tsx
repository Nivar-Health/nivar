"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  ArrowRight,
  Banknote,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  CreditCard,
  FileText,
  Globe2,
  HeartPulse,
  House,
  LoaderCircle,
  MapPin,
  MessageCircle,
  Phone,
  PhoneCall,
  Plus,
  QrCode,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Upload,
  UserRound,
  UsersRound,
  Video,
} from "lucide-react";
import { toast } from "sonner";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { FALLBACK_PACKAGES, FALLBACK_SERVICES } from "@/lib/fallback-catalog";
import { demoMode, onlinePaymentEnabled } from "@/lib/features";
import {
  EARLIEST_VISIT,
  EXPRESS_SLOT,
  checksLabel,
  formatDate,
  formatDayLong,
  formatDayParts,
  formatINR,
  formatPhone,
  initials,
  slotLabel,
  testName,
  todayISO,
} from "@/lib/format";
import { SITE } from "@/lib/site-facts";
import type {
  Address,
  Booking,
  Catalog,
  Gender,
  Package,
  PaymentMode,
  Relation,
  Service,
  ServiceCode,
  Slot,
  SlotsResponse,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { SLOTS, addDays, isSlotPast, istParts } from "@/server/time";
import {
  AddressFields,
  fieldErrorClass,
  fieldLabelClass,
  inputClass,
  saveNewAddress,
  type AddressDraft,
  type InlineAddressValue,
} from "@/app/(product)/app/_components/address-form";
import { CheckoutDialog, DemoTag, chooseWithArrowKeys } from "@/app/(product)/app/_components/checkout-dialog";
import {
  EmergencyLine,
  GENDER_LABEL,
  IndiaTimeNote,
  RELATION_LABEL,
  Surface,
  ageFromDob,
  serviceIcon,
  serviceMap,
} from "@/app/(product)/app/_components/shared";
import { CallbackNriFlow } from "./callback-nri-flow";
import { InlineOtp } from "./inline-otp";
import { RxQuoteFlow, normalizeRxCategory } from "./rx-quote-flow";
import { RxUploader, type UploadedRx } from "./rx-uploader";
import { ZoneChecker, type ZoneState } from "./zone-checker";

type BookMode = "book" | "rx" | "callback";
type PatientMode = "self" | "family";

interface FamilyDraft {
  name: string;
  age: string;
  gender: Gender | "";
  relation: Exclude<Relation, "self"> | "";
}

const STEPS = [
  { title: "Service, area & slot", short: "Service & Slot", mobileShort: "Service" },
  { title: "Patient & visit address", short: "Patient & Address", mobileShort: "Details" },
  { title: "Review & confirm", short: "Review & Confirm", mobileShort: "Confirm" },
] as const;

const QUOTE_SERVICE_TO_CATEGORY: Record<string, string> = {
  INJECTION: "injections",
  IV_DRIP: "iv-drips",
  WOUND_CARE: "wound-care",
  BLOOD_TEST: "blood-tests",
};

const SLOT_GROUPS = [
  { label: "Morning", from: 7, to: 12 },
  { label: "Afternoon", from: 12, to: 16 },
  { label: "Evening", from: 16, to: 21 },
];

const GENDER_OPTIONS = (["male", "female", "other"] as const).map((g) => ({ value: g, label: GENDER_LABEL[g] }));
const RELATION_OPTIONS = (["parent", "spouse", "child", "other"] as const).map((r) => ({
  value: r,
  label: r === "other" ? "Other" : RELATION_LABEL[r],
}));

const FALLBACK_CATALOG: Catalog = {
  services: FALLBACK_SERVICES,
  packages: FALLBACK_PACKAGES,
};

function validAge(v: string): boolean {
  const n = Number(v);
  return v.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 120;
}

function checksInWords(codes: readonly ServiceCode[]): string {
  return codes
    .filter((c) => c !== "CONSULT")
    .map((c, i) => {
      const name = testName(c);
      return i === 0 ? name : name.charAt(0).toLowerCase() + name.slice(1);
    })
    .join(", ");
}

function nextDays(n: number): { iso: string; top: string; bottom: string }[] {
  const today = todayISO();
  return Array.from({ length: n }, (_, i) => {
    const iso = addDays(today, i);
    const parts = formatDayParts(iso);
    return { iso, top: i === 0 ? "Today" : i === 1 ? "Tomorrow" : parts.weekday, bottom: parts.day };
  });
}

function shortSlot(slot: string): string {
  const h = Number(slot.slice(0, 2));
  const fmt = (x: number) => `${x % 12 === 0 ? 12 : x % 12}`;
  const per = (x: number) => (x >= 12 ? "PM" : "AM");
  return per(h) === per(h + 1) ? `${fmt(h)}–${fmt(h + 1)} ${per(h + 1)}` : `${fmt(h)} ${per(h)}–${fmt(h + 1)} ${per(h + 1)}`;
}

/** Synthesizes safe client-side slots when local Supabase / API is unreachable (Tweak #5). */
function fallbackSlotsForDate(date: string): Slot[] {
  const now = new Date();
  const isToday = date === todayISO();
  const hourly: Slot[] = SLOTS.map((slot) => ({
    slot,
    available: !isSlotPast(date, slot, now),
  }));
  if (!isToday) return hourly;
  const { minutes } = istParts(now);
  const withinHours = demoMode || (minutes >= SITE.hours.opensAt && minutes < SITE.hours.closesAt - 60);
  const expressSlot: Slot = {
    slot: EXPRESS_SLOT,
    available: withinHours,
    express: true,
    expressEtaMin: 35,
    expressEtaMax: 55,
    ...(withinHours ? {} : { reason: "Express visits run 7:00 AM to 7:00 PM IST. Pick a slot for tomorrow." }),
  };
  return [expressSlot, ...hourly];
}

function defaultStartDate(): string {
  const now = istParts();
  const tooLate = !demoMode && now.minutes >= SITE.hours.closesAt - 60;
  return tooLate ? addDays(now.date, 1) : now.date;
}

const CHOICE_CARD = "rounded-2xl border bg-card text-left transition-colors outline-none focus-ring";
const chosen = (on: boolean) => (on ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary/40");
const tile = (on: boolean) => (on ? "bg-primary text-primary-foreground" : "border border-border bg-card text-foreground");

function RadioDot({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 transition-colors",
        checked ? "border-primary bg-primary" : "border-input bg-card",
      )}
    >
      {checked && <span className="size-2 rounded-full bg-primary-foreground" />}
    </span>
  );
}

export function UnifiedBookFlow() {
  const router = useRouter();
  const search = useSearchParams();
  const { user, setUser, logout } = useAuth();
  const uid = useId();

  // Parse incoming landing & deep-link URL params cleanly
  const initialQuery = useMemo(() => {
    const rawMode = (search.get("mode") ?? "").toLowerCase();
    const rawCategory = search.get("category");
    const rawNeed = search.get("need") ?? "";
    const rawPkg = search.get("package");
    const rawService = search.get("service") ?? search.get("test");
    const rawServices = search.get("services") ?? "";
    const codeList = [rawService ?? "", ...rawServices.split(",")]
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);
    const uniqueCodes = [...new Set(codeList)];

    // If visitor came directly for a quote_required nursing service code (e.g. ?service=INJECTION), route straight to Rx Fast-Track
    const quoteCode = uniqueCodes.find((c) => c in QUOTE_SERVICE_TO_CATEGORY);
    let mode: BookMode = "book";
    let rxCategory = rawCategory;
    let initialNri = false;

    if (rawMode === "rx" || quoteCode) {
      mode = "rx";
      rxCategory = rawCategory || (quoteCode ? QUOTE_SERVICE_TO_CATEGORY[quoteCode] : "injections");
    } else if (rawMode === "callback" || rawMode === "nri") {
      mode = "callback";
      initialNri = rawMode === "nri";
    }

    const fixedCodes = uniqueCodes.filter((c) => !(c in QUOTE_SERVICE_TO_CATEGORY));
    return {
      mode,
      rxCategory: normalizeRxCategory(rxCategory),
      initialNri,
      initialNeed: rawNeed,
      pkgRef: rawPkg,
      extraCodes: fixedCodes,
    };
  }, [search]);

  const querySignature = search.toString();
  const [prevQuerySignature, setPrevQuerySignature] = useState(querySignature);
  const [activeMode, setActiveMode] = useState<BookMode>(initialQuery.mode);
  const [rxCategory, setRxCategory] = useState<string>(initialQuery.rxCategory);
  const [callbackNri, setCallbackNri] = useState<boolean>(initialQuery.initialNri);
  const [callbackNeed, setCallbackNeed] = useState<string>(initialQuery.initialNeed);

  // Sync URL-driven mode changes during render if user navigates via client link
  if (prevQuerySignature !== querySignature) {
    setPrevQuerySignature(querySignature);
    setActiveMode(initialQuery.mode);
    if (initialQuery.mode === "rx") setRxCategory(initialQuery.rxCategory);
    if (initialQuery.mode === "callback") {
      setCallbackNri(initialQuery.initialNri);
      if (initialQuery.initialNeed) setCallbackNeed(initialQuery.initialNeed);
    }
  }

  // Live catalog with guaranteed fallback (Tweak #5)
  const [catalog, setCatalog] = useState<Catalog>(FALLBACK_CATALOG);
  const [catalogLoaded, setCatalogLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .get<Catalog>("/catalog", { anonymous: true })
      .then((c) => {
        if (active && c?.services?.length) setCatalog(c);
      })
      .catch(() => {
        // Fallback catalog already loaded cleanly
      })
      .finally(() => {
        if (active) setCatalogLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Step 1 state: service, zone, date & slot
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const lastTrackedStepRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${activeMode}:${step}`;
    if (lastTrackedStepRef.current === key) return;
    lastTrackedStepRef.current = key;
    trackEvent(ANALYTICS_EVENTS.BOOK_STEP_VIEWED, {
      step: step + 1,
      mode: activeMode,
      is_authenticated: Boolean(user),
    });
  }, [activeMode, step, user]);
  const [pkgRef, setPkgRef] = useState<string | null>(initialQuery.pkgRef);
  const [extraCodes, setExtraCodes] = useState<string[]>(initialQuery.extraCodes);
  const [zone, setZone] = useState<ZoneState>({
    pincode: "",
    locality: "",
    lat: null,
    lng: null,
    result: null,
    checking: false,
  });
  const [date, setDate] = useState<string>(defaultStartDate);
  const [slot, setSlot] = useState<string | null>(null);
  const [slotsData, setSlotsData] = useState<{ date: string; slots: Slot[]; offline: boolean }>({
    date: "",
    slots: [],
    offline: false,
  });
  const [slotNonce, setSlotNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<SlotsResponse>(`/slots?date=${date}`, { signal: controller.signal, anonymous: true })
      .then((res) => setSlotsData({ date, slots: res.slots, offline: Boolean(res.fallback) }))
      .catch(() => {
        if (!controller.signal.aborted) {
          setSlotsData({ date, slots: fallbackSlotsForDate(date), offline: true });
        }
      });
    return () => controller.abort();
  }, [date, slotNonce]);

  // Step 2 state: patient, address & optional Rx
  const [patientMode, setPatientMode] = useState<PatientMode>("self");
  const [selfNameTyped, setSelfNameTyped] = useState<string | null>(null);
  const [selfAgeTyped, setSelfAgeTyped] = useState<string | null>(null);
  const [selfGenderChosen, setSelfGenderChosen] = useState<Gender | null>(null);
  const [family, setFamily] = useState<FamilyDraft>({ name: "", age: "", gender: "", relation: "parent" });
  const [notes, setNotes] = useState("");
  const [optionalRx, setOptionalRx] = useState<UploadedRx | null>(null);
  const [showOptionalRx, setShowOptionalRx] = useState(false);

  const [addressChoice, setAddressChoice] = useState<"auto" | "new" | string>("auto");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("pay_at_visit");
  const effectivePaymentMode: PaymentMode = onlinePaymentEnabled ? paymentMode : "pay_at_visit";

  // Optional returning-patient history (only fetched when signed in as customer) + "Book again" draft restore
  const [pastBookings, setPastBookings] = useState<Booking[]>([]);
  const restoredAgainRef = useRef(false);
  useEffect(() => {
    if (!user || user.role !== "customer") return;
    let active = true;
    api
      .get<{ bookings: Booking[] }>("/bookings")
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res.bookings)) setPastBookings(res.bookings);
        if (!restoredAgainRef.current) {
          restoredAgainRef.current = true;
          try {
            const raw = window.sessionStorage.getItem("nivar:book-draft:v1");
            if (!raw) return;
            const d = JSON.parse(raw) as {
              source?: string;
              mode?: PatientMode;
              selfName?: string | null;
              selfAge?: string | null;
              selfGender?: Gender | null;
              family?: FamilyDraft;
              addressId?: string | null;
              paymentMode?: PaymentMode;
              at?: number;
            } | null;
            if (!d || d.source !== "again" || (typeof d.at === "number" && Date.now() - d.at > 2 * 60 * 60_000)) return;
            if (d.mode) setPatientMode(d.mode);
            if (d.selfName) setSelfNameTyped(d.selfName);
            if (d.selfAge) setSelfAgeTyped(d.selfAge);
            if (d.selfGender) setSelfGenderChosen(d.selfGender);
            if (d.family) setFamily(d.family);
            if (d.addressId) setAddressChoice(d.addressId);
            if (d.paymentMode) {
              setPaymentMode(onlinePaymentEnabled ? d.paymentMode : "pay_at_visit");
            } else if (!onlinePaymentEnabled) {
              setPaymentMode("pay_at_visit");
            }
          } catch {
            // Ignore storage errors
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);
  const [inlineAddress, setInlineAddress] = useState<InlineAddressValue>({
    label: "Home",
    line1: "",
    landmark: "",
    area: "",
    pincode: "",
    city: "Bangalore",
    lat: null,
    lng: null,
    bookingForParentAtOtherAddress: false,
  });

  const handleZoneChange = (nextZone: ZoneState) => {
    setZone(nextZone);
    if (nextZone.result?.serviceable) {
      const areaCandidate =
        nextZone.locality ||
        nextZone.result.zone?.approvedLocalities?.[0] ||
        nextZone.result.zone?.name ||
        "HSR Layout";
      setInlineAddress((prev) => ({
        ...prev,
        area: areaCandidate,
        pincode: nextZone.pincode || nextZone.result?.zone?.pincodes[0] || prev.pincode,
        lat: nextZone.lat ?? prev.lat,
        lng: nextZone.lng ?? prev.lng,
      }));
    }
  };

  // Step 3 state: submission, errors, checkout sheet
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [payAtVisitLimitHit, setPayAtVisitLimitHit] = useState(false);
  const [createdPrepaid, setCreatedPrepaid] = useState<Booking | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [attemptedStep, setAttemptedStep] = useState<number | null>(null);

  const titleRef = useRef<HTMLHeadingElement>(null);

  // Derived saved address selection (zero effects!)
  const savedAddresses = useMemo(() => user?.addresses ?? [], [user?.addresses]);
  const chosenSavedAddress: Address | null =
    savedAddresses.length === 0 || addressChoice === "new"
      ? null
      : addressChoice === "auto"
        ? (zone.pincode ? savedAddresses.find((a) => a.pincode === zone.pincode) : null) ?? savedAddresses[0] ?? null
        : savedAddresses.find((a) => a.id === addressChoice) ?? null;
  const useNewAddress = chosenSavedAddress === null;
  const selectedAddressId = chosenSavedAddress?.id ?? null;

  // Derived family history for returning users
  const history = useMemo(
    () => [...pastBookings].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [pastBookings],
  );
  const lastSelf = history.find((b) => b.patient.relation === "self")?.patient;
  const savedFamily = useMemo(() => {
    const seen = new Map<string, FamilyDraft>();
    for (const b of history) {
      const p = b.patient;
      if (p.relation === "self" || !p.name?.trim()) continue;
      const key = `${p.name.trim().toLowerCase()}|${p.relation}`;
      if (!seen.has(key)) {
        seen.set(key, { name: p.name.trim(), age: String(p.age), gender: p.gender, relation: p.relation });
      }
    }
    return [...seen.values()].slice(0, 4);
  }, [history]);

  const selfName = selfNameTyped ?? user?.name ?? "";
  const selfAge = selfAgeTyped ?? String(ageFromDob(user?.dob) ?? lastSelf?.age ?? "");
  const selfGender: Gender | "" = selfGenderChosen ?? user?.gender ?? lastSelf?.gender ?? "";

  // Derived catalog partitions & pricing
  const servicesByCode = useMemo(() => serviceMap(catalog), [catalog]);
  const fixedServices = useMemo(
    () => catalog.services.filter((s) => s.pricingMode !== "quote_required" && s.isActive !== false),
    [catalog.services],
  );
  const quoteServices = useMemo(
    () => catalog.services.filter((s) => s.pricingMode === "quote_required" && s.isActive !== false),
    [catalog.services],
  );
  const pkg: Package | null = useMemo(
    () => catalog.packages.find((p) => p.id === pkgRef || p.slug === pkgRef) ?? null,
    [catalog.packages, pkgRef],
  );
  const included: ServiceCode[] = pkg?.serviceCodes ?? [];
  const extras = extraCodes.filter(
    (c) => c in servicesByCode && servicesByCode[c]?.pricingMode !== "quote_required" && !included.includes(c),
  );
  const codes: ServiceCode[] = [...included, ...extras];
  const total = (pkg?.price ?? 0) + extras.reduce((sum, c) => sum + (servicesByCode[c]?.price ?? 0), 0);
  const selectionTitle = pkg
    ? `${pkg.name}${extras.length ? ` + ${extras.length} add-on${extras.length === 1 ? "" : "s"}` : ""}`
    : codes.length
      ? checksLabel(codes)
      : "";

  const resolvedAddress: AddressDraft = (() => {
    if (chosenSavedAddress) return chosenSavedAddress;
    // Never attach synthetic HSR_CENTER fallback coordinates; only include lat/lng when explicitly
    // pinned via GPS or apartment/place search (AddressFields already strips GPS coords for remote
    // parent bookings while preserving searched apartment pins).
    const hasExplicitCoords =
      typeof inlineAddress.lat === "number" &&
      Number.isFinite(inlineAddress.lat) &&
      typeof inlineAddress.lng === "number" &&
      Number.isFinite(inlineAddress.lng);
    return {
      label: inlineAddress.label.trim() || (patientMode === "family" ? "Parents" : "Home"),
      line1: inlineAddress.line1.trim(),
      landmark: inlineAddress.landmark.trim() || undefined,
      area: inlineAddress.area.trim() || zone.locality || zone.result?.zone?.name || "HSR Layout",
      city: inlineAddress.city || "Bangalore",
      pincode: inlineAddress.pincode.trim() || zone.pincode,
      ...(hasExplicitCoords ? { lat: inlineAddress.lat!, lng: inlineAddress.lng! } : {}),
    };
  })();

  const patientPayload =
    patientMode === "self"
      ? { name: selfName.trim(), age: selfAge, gender: selfGender, relation: "self" as Relation }
      : {
          name: family.name.trim(),
          age: family.age,
          gender: family.gender,
          relation: (family.relation || "parent") as Relation,
        };

  // Per-step validation
  const step1Problems: { target: string; message: string }[] = [];
  if (codes.length === 0) step1Problems.push({ target: "step1-services", message: "Choose a check-up package or at least one test." });
  if (!zone.result?.serviceable) {
    step1Problems.push({
      target: "zone-checker",
      message:
        zone.result?.mode === "border_needs_location"
          ? "Select your border locality or drop a GPS pin above to confirm coverage."
          : "Enter a serviceable HSR Layout / border pincode (e.g. 560102) to continue.",
    });
  }
  if (!slot) step1Problems.push({ target: "step1-slots", message: "Choose an arrival time slot for your nurse." });

  const step2Problems: { target: string; message: string }[] = [];
  if (patientMode === "self") {
    if (!selfName.trim()) step2Problems.push({ target: "p-name", message: "Enter the patient's full name." });
    if (!validAge(selfAge)) step2Problems.push({ target: "p-age", message: "Enter age in years (0–120)." });
    if (!selfGender) step2Problems.push({ target: "p-gender", message: "Select gender." });
  } else {
    if (!family.relation) step2Problems.push({ target: "f-relation", message: "Select relation." });
    if (!family.name.trim()) step2Problems.push({ target: "f-name", message: "Enter their full name." });
    if (!validAge(family.age)) step2Problems.push({ target: "f-age", message: "Enter their age in years (0–120)." });
    if (!family.gender) step2Problems.push({ target: "f-gender", message: "Select gender." });
  }
  if (!chosenSavedAddress) {
    if (inlineAddress.line1.trim().length <= 3) {
      step2Problems.push({ target: `${uid}-addr-line1`, message: "Enter flat / house number and street." });
    }
    if (!inlineAddress.area.trim()) {
      step2Problems.push({ target: `${uid}-addr-area`, message: "Choose the visit area." });
    }
    if (inlineAddress.pincode && !/^\d{6}$/.test(inlineAddress.pincode)) {
      step2Problems.push({ target: `${uid}-addr-pin`, message: "Pincode must be 6 digits." });
    }
  }

  const activeProblems = step === 0 ? step1Problems : step === 1 ? step2Problems : [];
  const showProblems = attemptedStep === step && activeProblems.length > 0;

  const scrollToStepTop = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.setTimeout(() => titleRef.current?.focus({ preventScroll: true }), 120);
  };

  const goStep = (next: 0 | 1 | 2) => {
    setAttemptedStep(null);
    setPlaceError(null);
    setPayAtVisitLimitHit(false);
    setStep(next);
    scrollToStepTop();
  };

  const handleNext = () => {
    if (step === 0) {
      if (step1Problems.length > 0) {
        setAttemptedStep(0);
        document.getElementById(step1Problems[0].target)?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      goStep(1);
      return;
    }
    if (step === 1) {
      if (step2Problems.length > 0) {
        setAttemptedStep(1);
        document.getElementById(step2Problems[0].target)?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      goStep(2);
      return;
    }
    void confirmBooking();
  };

  const switchToQuoteService = (svc: Service) => {
    const cat = QUOTE_SERVICE_TO_CATEGORY[svc.code] ?? "other";
    setRxCategory(cat);
    setActiveMode("rx");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const confirmBooking = async (overrideMode?: PaymentMode) => {
    if (!user || user.role !== "customer") {
      setPlaceError("Please verify your mobile number above to confirm your visit.");
      return;
    }
    if (!slot) {
      goStep(0);
      return;
    }
    const modeToUse: PaymentMode = onlinePaymentEnabled ? (overrideMode ?? paymentMode) : "pay_at_visit";
    setPlacing(true);
    setPlaceError(null);
    setPayAtVisitLimitHit(false);

    try {
      // Save new address to customer profile quietly if not already saved
      let addressToSubmit = resolvedAddress;
      if (useNewAddress && !chosenSavedAddress) {
        try {
          const updatedUser = await saveNewAddress(user, resolvedAddress);
          setUser(updatedUser);
          const newest = updatedUser.addresses?.[updatedUser.addresses.length - 1];
          if (newest) {
            addressToSubmit = newest;
            setAddressChoice(newest.id);
          }
        } catch {
          // Proceed even if saving address bookmark fails; booking carries full address payload
        }
      }

      const { booking } = await api.post<{ booking: Booking }>("/bookings", {
        patient: {
          name: patientPayload.name,
          age: Number(patientPayload.age),
          gender: patientPayload.gender,
          relation: patientPayload.relation,
        },
        address: addressToSubmit,
        packageId: pkg?.id ?? null,
        serviceCodes: extras,
        scheduledDate: date,
        slot,
        paymentMode: modeToUse,
        prescriptionFileId: optionalRx?.fileId ?? null,
        notes: notes.trim(),
      });

      try {
        window.sessionStorage.removeItem("nivar:book-draft:v1");
      } catch {
        // ignore
      }

      trackEvent(ANALYTICS_EVENTS.BOOKING_CONFIRMED, {
        payment_mode: modeToUse,
        slot_type: slot === EXPRESS_SLOT ? "express" : "scheduled",
        service_count: codes.length,
        has_package: Boolean(pkg?.id),
        zone_slug: zone.result?.zone?.slug ?? null,
        amount_inr: total,
      });

      if (modeToUse === "pay_at_visit") {
        toast.success("Visit confirmed!", {
          description: `${booking.code} confirmed — pay by UPI QR or cash when your nurse arrives.`,
        });
        router.replace(`/app/bookings/${booking.id}`);
        return;
      }

      setCreatedPrepaid(booking);
      setCheckoutOpen(true);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "pay_at_visit_limit" || err.status === 429) {
          setPayAtVisitLimitHit(true);
          setPlaceError(
            onlinePaymentEnabled
              ? err.message
              : "You already have 2 active Pay-at-Visit bookings. Complete or cancel an existing visit in My Visits, or message our Bengaluru care desk if you're booking for another family member.",
          );
          return;
        }
        if (err.code === "online_payment_disabled") {
          setPaymentMode("pay_at_visit");
          setPlaceError(err.message);
          return;
        }
        if (err.code === "slot_unavailable") {
          setSlot(null);
          setSlotNonce((n) => n + 1);
          setStep(0);
          toast.error("That slot was just taken", { description: "Please pick another available slot." });
          return;
        }
        if (err.code === "out_of_service_area") {
          setPlaceError(err.message);
          return;
        }
      }
      setPlaceError(errorMessage(err, "Couldn't place your booking. Please try again."));
    } finally {
      setPlacing(false);
    }
  };

  const onPrepaidPaid = (booking: Booking) => {
    setCheckoutOpen(false);
    router.replace(`/app/bookings/${booking.id}`);
  };

  const days = useMemo(() => nextDays(7), []);
  const slotsLoading = slotsData.date !== date;
  const expressSlot = slotsData.slots.find((s) => s.slot === EXPRESS_SLOT);
  const hourlySlots = slotsData.slots.filter((s) => s.slot !== EXPRESS_SLOT);
  const anyHourly = hourlySlots.some((s) => s.available);
  const nextDayIso = days[days.findIndex((d) => d.iso === date) + 1]?.iso;

  const isSignedInCustomer = Boolean(user && user.role === "customer");
  const isStaffUser = Boolean(user && user.role !== "customer");

  const primaryCtaLabel =
    step === 0
      ? "Continue to patient details"
      : step === 1
        ? "Review booking"
        : effectivePaymentMode === "pay_at_visit"
          ? total > 0
            ? `Confirm visit · Pay ${formatINR(total)} at home`
            : "Confirm visit"
          : `Proceed to pay ${formatINR(total)}`;

  const switchToNriTab = () => {
    setCallbackNri(true);
    setCallbackNeed(selectionTitle || "Home check-up for parents");
    setActiveMode("callback");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* Clean Nivar Teal public booking header */}
      <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" className="rounded-lg outline-none focus-ring" aria-label="Nivar Health home">
              <Logo size="sm" />
            </Link>
            <span className="hidden h-5 w-px bg-border sm:block" aria-hidden />
            <span className="hidden text-sm font-medium text-muted-foreground sm:inline">
              Home Care Booking · HSR Layout &amp; nearby
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isSignedInCustomer ? (
              <Link
                href="/app/bookings"
                className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-background px-3.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-ring"
              >
                <span className="grid size-6 place-items-center rounded-full bg-primary text-caption font-semibold text-primary-foreground">
                  {initials(user?.name || "P")}
                </span>
                <span className="hidden sm:inline">My visits</span>
              </Link>
            ) : (
              <Link
                href="/login?next=%2Fbook"
                className="inline-flex h-10 items-center rounded-full border border-border bg-background px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-ring"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-36 sm:px-6 lg:pb-16">
        {/* Top Mode Switcher: Book a Visit | Upload Prescription | Callback / Outside India */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 ref={titleRef} tabIndex={-1} className="font-display text-[1.75rem] leading-tight font-semibold outline-none sm:text-3xl">
              {activeMode === "book"
                ? STEPS[step].title
                : activeMode === "rx"
                  ? "Upload prescription for a quick quote"
                  : "Request a callback or NRI concierge"}
            </h1>
            <p className="mt-1 text-small text-foreground-2">
              {activeMode === "book"
                ? "Guest-first booking — check coverage, pick your slot, and verify mobile only when confirming."
                : activeMode === "rx"
                  ? "For injections, IV drips, wound care & blood tests — zero OTP required."
                  : "Speak with a Bengaluru care coordinator or book remotely for parents from abroad."}
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Booking track"
          className="mb-6 grid grid-cols-1 gap-2 rounded-2xl border border-border bg-card p-1.5 shadow-xs sm:grid-cols-3"
        >
          {(
            [
              { id: "book" as const, label: "Book a Visit", sub: "ECG, Vitals & Check-ups", icon: HeartPulse },
              { id: "rx" as const, label: "Upload Prescription", sub: "Injections, IV, Wound, Labs", icon: Upload },
              { id: "callback" as const, label: "Callback / Outside India", sub: "Coordinator & NRI desk", icon: PhoneCall },
            ] as const
          ).map((t) => {
            const selected = activeMode === t.id;
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveMode(t.id)}
                className={cn(
                  "flex min-h-13 items-center gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors outline-none focus-ring",
                  selected
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "bg-transparent text-foreground hover:bg-muted/70",
                )}
              >
                <span
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-lg",
                    selected ? "bg-primary-foreground/15 text-primary-foreground" : "bg-accent text-primary",
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-small leading-tight font-semibold">{t.label}</span>
                  <span className={cn("block truncate text-caption", selected ? "text-primary-foreground/80" : "text-muted-foreground")}>
                    {t.sub}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {/* TRACK 2: 1-Screen Prescription Upload Fast-Track */}
        {activeMode === "rx" && (
          <RxQuoteFlow
            key={rxCategory}
            initialCategory={rxCategory}
            defaultName={selfName}
            defaultPhone={user?.phone ?? ""}
            defaultArea={zone.locality || inlineAddress.area}
            defaultPincode={zone.pincode || inlineAddress.pincode}
            onBrowseFixed={() => setActiveMode("book")}
          />
        )}

        {/* TRACK 3: Callback & NRI Concierge */}
        {activeMode === "callback" && (
          <CallbackNriFlow
            key={`${callbackNri}-${callbackNeed}`}
            initialNri={callbackNri}
            initialNeed={callbackNeed}
            defaultArea={zone.locality || inlineAddress.area}
            defaultPincode={zone.pincode || inlineAddress.pincode}
            onBackToBook={() => setActiveMode("book")}
          />
        )}

        {/* TRACK 1: 3-Step Self-Serve Guest-First Flow */}
        {activeMode === "book" && (
          <>
            {/* 3-step progress bar */}
            <nav aria-label="Booking progress" className="mb-6">
              <ol className="grid grid-cols-3 gap-2">
                {STEPS.map((s, i) => {
                  const done = i < step;
                  const current = i === step;
                  const clickable = i < step;
                  return (
                    <li key={s.short}>
                      <button
                        type="button"
                        disabled={!clickable}
                        onClick={() => clickable && goStep(i as 0 | 1 | 2)}
                        className={cn(
                          "w-full text-left outline-none focus-ring rounded-lg",
                          clickable ? "cursor-pointer" : "cursor-default",
                        )}
                      >
                        <span
                          className={cn(
                            "block h-1.5 rounded-full transition-colors",
                            done ? "bg-primary" : current ? "bg-primary/70" : "bg-border",
                          )}
                        />
                        <span className="mt-1.5 flex items-center gap-1.5 text-caption font-semibold sm:text-sm">
                          <span
                            className={cn(
                              "tabular grid size-5 shrink-0 place-items-center rounded-full text-caption",
                              done
                                ? "bg-primary text-primary-foreground"
                                : current
                                  ? "bg-accent text-primary"
                                  : "bg-muted text-muted-foreground",
                            )}
                          >
                            {done ? <Check className="size-3" strokeWidth={3} aria-hidden /> : i + 1}
                          </span>
                          <span className={cn("whitespace-nowrap", current || done ? "text-foreground" : "text-muted-foreground")}>
                            <span className="sm:hidden">{s.mobileShort}</span>
                            <span className="hidden sm:inline">{s.short}</span>
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </nav>

            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
              {/* Left main content column */}
              <div key={step} className={cn("min-w-0 space-y-6", step > 0 && "animate-fade-up")}>
                {/* ---------------- STEP 1: Service, Area Check & Slot ---------------- */}
                {step === 0 && (
                  <>
                    {/* 1A. Packages & Individual Fixed-Price Tests */}
                    <section id="step1-services" className="space-y-5">
                      <div>
                        <h2 className="text-base font-semibold text-foreground">1. Choose your home check-up or tests</h2>
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          All fixed-price visits include ₹0 travel fee &amp; a full-time KSNC registered nurse.
                        </p>
                      </div>

                      {!catalogLoaded && catalog.packages.length === 0 ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          {[0, 1, 2, 3].map((i) => (
                            <Skeleton key={i} className="h-40 rounded-2xl" />
                          ))}
                        </div>
                      ) : (
                        <div className="grid gap-3 sm:grid-cols-2">
                          {catalog.packages.map((p) => {
                            const selected = pkg?.id === p.id;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => setPkgRef((cur) => (cur === p.id || cur === p.slug ? null : p.id))}
                                className={cn(CHOICE_CARD, "relative flex flex-col p-4", chosen(selected))}
                              >
                                <span className="flex w-full items-start justify-between gap-3">
                                  <span className="min-w-0">
                                    <span className="block text-base leading-snug font-semibold text-foreground">{p.name}</span>
                                    <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{p.tagline}</span>
                                  </span>
                                  <span
                                    aria-hidden
                                    className={cn(
                                      "grid size-6 shrink-0 place-items-center rounded-full border-2 transition-colors",
                                      selected ? "border-primary bg-primary text-primary-foreground" : "border-input",
                                    )}
                                  >
                                    {selected && <Check className="size-3.5" strokeWidth={3} />}
                                  </span>
                                </span>
                                <span className="mt-2.5 block text-sm leading-snug text-foreground-2">
                                  {checksInWords(p.serviceCodes)}
                                </span>
                                {p.serviceCodes.includes("CONSULT") && (
                                  <span className="mt-1.5 flex items-center gap-1.5 text-sm font-medium text-primary">
                                    <Video className="size-4 shrink-0" aria-hidden /> Includes live Nivar doctor video consult
                                  </span>
                                )}
                                <span className="mt-auto flex items-baseline justify-between gap-2 pt-3.5">
                                  <span className="tabular text-xl leading-none font-semibold text-foreground">{formatINR(p.price)}</span>
                                  <span className="text-caption font-medium text-success">₹0 travel fee</span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Individual fixed-price tests */}
                      <div>
                        <div className="mb-2.5 flex items-center gap-3">
                          <span className="h-px flex-1 bg-border" />
                          <span className="text-caption font-semibold tracking-wide text-muted-foreground uppercase">
                            {pkg ? "Add individual tests" : "Or pick individual fixed-price tests"}
                          </span>
                          <span className="h-px flex-1 bg-border" />
                        </div>
                        <Surface className="divide-y divide-border overflow-hidden">
                          {fixedServices.map((s) => {
                            const inPkg = included.includes(s.code);
                            const checked = inPkg || extras.includes(s.code);
                            const Icon = serviceIcon(s);
                            return (
                              <button
                                key={s.code}
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                aria-disabled={inPkg}
                                onClick={() => {
                                  if (inPkg) return;
                                  setExtraCodes((cur) =>
                                    cur.includes(s.code) ? cur.filter((c) => c !== s.code) : [...cur, s.code],
                                  );
                                }}
                                className={cn(
                                  "flex w-full items-center gap-3.5 px-4 py-3 text-left transition-colors outline-none focus-visible:bg-muted focus-ring focus-visible:-outline-offset-2",
                                  inPkg ? "cursor-default bg-muted/25" : "hover:bg-muted/50",
                                )}
                              >
                                <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", tile(checked))}>
                                  <Icon className="size-4" aria-hidden />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-small leading-snug font-semibold text-foreground">
                                    {testName(s.code)}
                                  </span>
                                  <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{s.description}</span>
                                </span>
                                <span className="flex shrink-0 items-center gap-3">
                                  {inPkg ? (
                                    <span className="rounded-full bg-secondary px-2.5 py-0.5 text-caption font-semibold text-secondary-foreground">
                                      Included
                                    </span>
                                  ) : (
                                    <span className="tabular text-small font-semibold text-foreground">{formatINR(s.price)}</span>
                                  )}
                                  <span
                                    aria-hidden
                                    className={cn(
                                      "grid size-5 place-items-center rounded-md border-2 transition-colors",
                                      checked ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card",
                                      inPkg && "opacity-50",
                                    )}
                                  >
                                    {checked && <Check className="size-3" strokeWidth={3.5} />}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </Surface>
                      </div>

                      {/* Quote-required Nursing & Lab Procedures -> smooth switch to Rx Upload tab */}
                      {quoteServices.length > 0 && (
                        <div className="rounded-2xl border border-border bg-muted/45 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-small font-semibold text-foreground">
                                Need an injection, IV drip, wound dressing, or blood test?
                              </p>
                              <p className="text-sm text-muted-foreground">
                                Select any below to upload your prescription and get a locked quote in ~15 min.
                              </p>
                            </div>
                          </div>
                          <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            {quoteServices.map((s) => (
                              <button
                                key={s.code}
                                type="button"
                                onClick={() => switchToQuoteService(s)}
                                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 text-left transition-colors outline-none hover:border-primary/50 hover:bg-accent/30 focus-ring"
                              >
                                <span className="min-w-0">
                                  <span className="block text-small font-semibold text-foreground">{s.shortName || s.name}</span>
                                  <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-caption font-semibold text-warning-ink">
                                    Requires Rx · Quote in ~15 min
                                  </span>
                                </span>
                                <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </section>

                    {/* 1B. Config-Driven HSR Layout + Adjacent ~3-4 km Serviceability Check */}
                    <ZoneChecker
                      value={zone}
                      onChange={handleZoneChange}
                      serviceCategory={selectionTitle || "home-checkup"}
                      problem={
                        showProblems
                          ? step1Problems.find((p) => p.target === "zone-checker")?.message ?? null
                          : null
                      }
                    />

                    {/* 1C. Slot Picker (Express + 7-day strip + Morning/Afternoon/Evening grid) */}
                    <section id="step1-slots" className="rounded-2xl border border-border bg-card p-4 shadow-soft sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                          <CalendarDays className="size-4 shrink-0 text-primary" aria-hidden />
                          3. Pick a date and arrival slot
                        </h2>
                        <IndiaTimeNote />
                      </div>

                      {/* 7-day horizontal date strip */}
                      <div className="-mx-1 mt-3.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
                        <div role="radiogroup" aria-label="Visit date" onKeyDown={chooseWithArrowKeys} className="flex gap-2">
                          {days.map((d) => {
                            const selected = d.iso === date;
                            return (
                              <button
                                key={d.iso}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                onClick={() => {
                                  setDate(d.iso);
                                  setSlot(null);
                                }}
                                className={cn(
                                  "flex h-16 w-[5.25rem] shrink-0 flex-col items-center justify-center rounded-2xl border text-center transition-colors outline-none focus-ring sm:w-auto sm:min-w-0 sm:flex-1",
                                  selected
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-background hover:border-primary/40",
                                )}
                              >
                                <span className={cn("text-caption font-medium", selected ? "text-primary-foreground/85" : "text-muted-foreground")}>
                                  {d.top}
                                </span>
                                <span className="tabular text-small font-semibold">{d.bottom}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {showProblems && step1Problems.find((p) => p.target === "step1-slots") && (
                        <p role="alert" className={cn("mt-3", fieldErrorClass)}>
                          {step1Problems.find((p) => p.target === "step1-slots")?.message}
                        </p>
                      )}

                      {slotsLoading ? (
                        <div className="mt-4 space-y-3">
                          {date === todayISO() && <Skeleton className="h-20 rounded-2xl" />}
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {Array.from({ length: 6 }, (_, i) => (
                              <Skeleton key={i} className="h-11 rounded-xl" />
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="mt-4 space-y-5">
                          {/* Express Today card (shows ETA from server or clean disabled reason) */}
                          {expressSlot && (
                            <button
                              type="button"
                              role="radio"
                              aria-checked={slot === EXPRESS_SLOT}
                              disabled={!expressSlot.available}
                              onClick={() => expressSlot.available && setSlot(EXPRESS_SLOT)}
                              className={cn(
                                CHOICE_CARD,
                                "flex w-full items-center gap-3.5 p-4",
                                !expressSlot.available
                                  ? "cursor-not-allowed border-border bg-muted/50 opacity-75"
                                  : chosen(slot === EXPRESS_SLOT),
                              )}
                            >
                              <span
                                className={cn(
                                  "grid size-11 shrink-0 place-items-center rounded-xl",
                                  expressSlot.available ? tile(slot === EXPRESS_SLOT) : "bg-muted text-muted-foreground",
                                )}
                              >
                                <Clock className="size-5" aria-hidden />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-2">
                                  <span className="text-base font-semibold text-foreground">{EARLIEST_VISIT.title}</span>
                                  {expressSlot.available && (
                                    <span className="tabular inline-flex rounded-full bg-success-bg px-2.5 py-0.5 text-caption font-semibold text-success">
                                      ~{expressSlot.expressEtaMin ?? 35}–{expressSlot.expressEtaMax ?? 55} min
                                    </span>
                                  )}
                                </span>
                                <span className="mt-0.5 block text-sm text-foreground-2">
                                  {expressSlot.available
                                    ? "The next available full-time HSR nurse is dispatched immediately."
                                    : expressSlot.reason || "Express visits are currently unavailable. Pick a scheduled slot below."}
                                </span>
                              </span>
                              {expressSlot.available && <RadioDot checked={slot === EXPRESS_SLOT} />}
                            </button>
                          )}

                          {/* Scheduled hourly grid */}
                          {!anyHourly ? (
                            <div className="rounded-xl bg-muted/70 px-4 py-3.5 text-small text-foreground-2">
                              <p>No scheduled hourly slots remain on this date.</p>
                              {nextDayIso && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setDate(nextDayIso);
                                    setSlot(null);
                                  }}
                                  className="mt-2.5 h-10 rounded-full px-4 text-sm font-semibold"
                                >
                                  See tomorrow&apos;s slots <ArrowRight className="size-4" aria-hidden />
                                </Button>
                              )}
                            </div>
                          ) : (
                            <div role="radiogroup" aria-label="Hourly time slots" onKeyDown={chooseWithArrowKeys} className="space-y-4">
                              {SLOT_GROUPS.map((g) => {
                                const items = hourlySlots.filter((s) => {
                                  const h = Number(s.slot.slice(0, 2));
                                  return h >= g.from && h < g.to;
                                });
                                if (!items.length) return null;
                                return (
                                  <div key={g.label}>
                                    <p className="mb-2 text-caption font-semibold tracking-wide text-muted-foreground uppercase">
                                      {g.label}
                                    </p>
                                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                      {items.map((s) => {
                                        const selected = slot === s.slot;
                                        return (
                                          <button
                                            key={s.slot}
                                            type="button"
                                            role="radio"
                                            aria-checked={selected}
                                            disabled={!s.available}
                                            onClick={() => setSlot(s.slot)}
                                            className={cn(
                                              "tabular h-11 rounded-xl border text-small font-medium transition-colors outline-none focus-ring",
                                              selected
                                                ? "border-primary bg-primary text-primary-foreground"
                                                : s.available
                                                  ? "border-border bg-background hover:border-primary/50"
                                                  : "cursor-not-allowed border-transparent bg-muted/60 text-muted-foreground line-through",
                                            )}
                                          >
                                            {shortSlot(s.slot)}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  </>
                )}

                {/* ---------------- STEP 2: Patient, Address & Optional Rx ---------------- */}
                {step === 1 && (
                  <>
                    {/* 2A. Patient details */}
                    <section className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-soft sm:p-5">
                      <h2 className="text-base font-semibold text-foreground">1. Who is the visit for?</h2>

                      <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Patient type" onKeyDown={chooseWithArrowKeys}>
                        {(
                          [
                            { id: "self" as const, label: "Myself", sub: selfName || "Your visit", icon: UserRound },
                            { id: "family" as const, label: "Parent / Family", sub: "Mother, father, spouse", icon: UsersRound },
                          ] as const
                        ).map((o) => {
                          const selected = patientMode === o.id;
                          return (
                            <button
                              key={o.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => {
                                setPatientMode(o.id);
                                if (o.id === "family" && inlineAddress.label === "Home") {
                                  setInlineAddress((prev) => ({ ...prev, label: "Parents" }));
                                }
                              }}
                              className={cn(CHOICE_CARD, "flex items-center gap-3 p-3.5", chosen(selected))}
                            >
                              <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", tile(selected))}>
                                <o.icon className="size-4" aria-hidden />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-small font-semibold text-foreground">{o.label}</span>
                                <span className="block truncate text-caption text-muted-foreground">{o.sub}</span>
                              </span>
                              <RadioDot checked={selected} />
                            </button>
                          );
                        })}
                      </div>

                      {/* Saved family quick-picks when signed in */}
                      {savedFamily.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-caption font-semibold tracking-wide text-muted-foreground uppercase">
                            Booked for before
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {savedFamily.map((p) => {
                              const active =
                                patientMode === "family" &&
                                family.name === p.name &&
                                family.relation === p.relation &&
                                family.age === p.age;
                              return (
                                <button
                                  key={`${p.name}|${p.relation}`}
                                  type="button"
                                  onClick={() => {
                                    setPatientMode("family");
                                    setFamily(p);
                                  }}
                                  className={cn(CHOICE_CARD, "flex items-center gap-3 px-3 py-2.5", chosen(active))}
                                >
                                  <span className={cn("grid size-9 shrink-0 place-items-center rounded-full text-caption font-semibold", tile(active))}>
                                    {initials(p.name)}
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-small font-semibold">{p.name}</span>
                                    <span className="block text-caption text-muted-foreground">
                                      {RELATION_LABEL[p.relation] ?? p.relation} · {p.age} yrs
                                    </span>
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {patientMode === "self" ? (
                        <div className="space-y-4">
                          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
                            <div className="space-y-1.5">
                              <label htmlFor="p-name" className={fieldLabelClass}>
                                Full name
                              </label>
                              <Input
                                id="p-name"
                                value={selfName}
                                onChange={(e) => setSelfNameTyped(e.target.value)}
                                placeholder="e.g. Rahul Mehta"
                                autoComplete="name"
                                className={inputClass}
                              />
                              {showProblems && step2Problems.find((p) => p.target === "p-name") && (
                                <p className={fieldErrorClass}>{step2Problems.find((p) => p.target === "p-name")?.message}</p>
                              )}
                            </div>
                            <div className="space-y-1.5">
                              <label htmlFor="p-age" className={fieldLabelClass}>
                                Age (yrs)
                              </label>
                              <Input
                                id="p-age"
                                inputMode="numeric"
                                value={selfAge}
                                onChange={(e) => setSelfAgeTyped(e.target.value.replace(/\D/g, "").slice(0, 3))}
                                placeholder="e.g. 38"
                                className={cn(inputClass, "tabular")}
                              />
                              {showProblems && step2Problems.find((p) => p.target === "p-age") && (
                                <p className={fieldErrorClass}>{step2Problems.find((p) => p.target === "p-age")?.message}</p>
                              )}
                            </div>
                          </div>

                          <div id="p-gender" className="space-y-1.5">
                            <span className={fieldLabelClass}>Gender</span>
                            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Gender" onKeyDown={chooseWithArrowKeys}>
                              {GENDER_OPTIONS.map((g) => (
                                <button
                                  key={g.value}
                                  type="button"
                                  role="radio"
                                  aria-checked={selfGender === g.value}
                                  onClick={() => setSelfGenderChosen(g.value)}
                                  className={cn(
                                    "h-11 rounded-full border px-5 text-small font-medium transition-colors outline-none focus-ring",
                                    selfGender === g.value
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-border bg-background hover:border-primary/40",
                                  )}
                                >
                                  {g.label}
                                </button>
                              ))}
                            </div>
                            {showProblems && step2Problems.find((p) => p.target === "p-gender") && (
                              <p className={fieldErrorClass}>{step2Problems.find((p) => p.target === "p-gender")?.message}</p>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          <div id="f-relation" className="space-y-1.5">
                            <span className={fieldLabelClass}>Relation to you</span>
                            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Relation" onKeyDown={chooseWithArrowKeys}>
                              {RELATION_OPTIONS.map((r) => (
                                <button
                                  key={r.value}
                                  type="button"
                                  role="radio"
                                  aria-checked={family.relation === r.value}
                                  onClick={() => setFamily({ ...family, relation: r.value })}
                                  className={cn(
                                    "h-11 rounded-full border px-4 text-small font-medium transition-colors outline-none focus-ring",
                                    family.relation === r.value
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-border bg-background hover:border-primary/40",
                                  )}
                                >
                                  {r.label}
                                </button>
                              ))}
                            </div>
                            {showProblems && step2Problems.find((p) => p.target === "f-relation") && (
                              <p className={fieldErrorClass}>{step2Problems.find((p) => p.target === "f-relation")?.message}</p>
                            )}
                          </div>

                          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
                            <div className="space-y-1.5">
                              <label htmlFor="f-name" className={fieldLabelClass}>
                                Patient&apos;s full name
                              </label>
                              <Input
                                id="f-name"
                                value={family.name}
                                onChange={(e) => setFamily({ ...family, name: e.target.value })}
                                placeholder="e.g. Meenakshi Iyer"
                                autoComplete="off"
                                className={inputClass}
                              />
                              {showProblems && step2Problems.find((p) => p.target === "f-name") && (
                                <p className={fieldErrorClass}>{step2Problems.find((p) => p.target === "f-name")?.message}</p>
                              )}
                            </div>
                            <div className="space-y-1.5">
                              <label htmlFor="f-age" className={fieldLabelClass}>
                                Age (yrs)
                              </label>
                              <Input
                                id="f-age"
                                inputMode="numeric"
                                value={family.age}
                                onChange={(e) => setFamily({ ...family, age: e.target.value.replace(/\D/g, "").slice(0, 3) })}
                                placeholder="e.g. 68"
                                className={cn(inputClass, "tabular")}
                              />
                              {showProblems && step2Problems.find((p) => p.target === "f-age") && (
                                <p className={fieldErrorClass}>{step2Problems.find((p) => p.target === "f-age")?.message}</p>
                              )}
                            </div>
                          </div>

                          <div id="f-gender" className="space-y-1.5">
                            <span className={fieldLabelClass}>Gender</span>
                            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Patient gender" onKeyDown={chooseWithArrowKeys}>
                              {GENDER_OPTIONS.map((g) => (
                                <button
                                  key={g.value}
                                  type="button"
                                  role="radio"
                                  aria-checked={family.gender === g.value}
                                  onClick={() => setFamily({ ...family, gender: g.value })}
                                  className={cn(
                                    "h-11 rounded-full border px-5 text-small font-medium transition-colors outline-none focus-ring",
                                    family.gender === g.value
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-border bg-background hover:border-primary/40",
                                  )}
                                >
                                  {g.label}
                                </button>
                              ))}
                            </div>
                            {showProblems && step2Problems.find((p) => p.target === "f-gender") && (
                              <p className={fieldErrorClass}>{step2Problems.find((p) => p.target === "f-gender")?.message}</p>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5 border-t border-border pt-4">
                        <label htmlFor="p-notes" className={fieldLabelClass}>
                          Symptoms or notes for your nurse &amp; doctor{" "}
                          <span className="font-normal text-muted-foreground">(optional)</span>
                        </label>
                        <Textarea
                          id="p-notes"
                          rows={2}
                          maxLength={2000}
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="E.g. mild dizziness since yesterday, takes Telmisartan 40mg daily"
                          className="rounded-xl bg-card px-3.5 py-2.5 text-base md:text-base"
                        />
                        <div className="flex items-start gap-2 pt-1">
                          <Phone className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                          <EmergencyLine />
                        </div>
                      </div>
                    </section>

                    {/* 2B. Visit Address (Saved addresses for signed-in users + Upgraded AddressFields) */}
                    <section className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-soft sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-base font-semibold text-foreground">2. Visit address</h2>
                        {zone.pincode && (
                          <span className="tabular inline-flex items-center gap-1 rounded-full bg-success-bg px-2.5 py-0.5 text-caption font-semibold text-success">
                            <MapPin className="size-3" aria-hidden />
                            {zone.locality || zone.result?.zone?.name} · {zone.pincode}
                          </span>
                        )}
                      </div>

                      {savedAddresses.length > 0 && (
                        <div className="space-y-2.5">
                          <div role="radiogroup" aria-label="Saved addresses" className="grid gap-2">
                            {savedAddresses.map((a) => {
                              const selected = !useNewAddress && selectedAddressId === a.id;
                              return (
                                <button
                                  key={a.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={selected}
                                  onClick={() => setAddressChoice(a.id)}
                                  className={cn(CHOICE_CARD, "flex items-start gap-3 p-3.5", chosen(selected))}
                                >
                                  <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", tile(selected))}>
                                    <House className="size-4" aria-hidden />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block text-small font-semibold text-foreground">{a.label || "Home"}</span>
                                    <span className="block text-sm text-foreground-2">{a.line1}</span>
                                    {a.landmark && <span className="block text-caption text-muted-foreground">{a.landmark}</span>}
                                    <span className="block text-caption text-muted-foreground">
                                      {[a.area, a.city, a.pincode].filter(Boolean).join(", ")}
                                    </span>
                                  </span>
                                  <RadioDot checked={selected} />
                                </button>
                              );
                            })}
                          </div>

                          <button
                            type="button"
                            onClick={() => setAddressChoice(useNewAddress ? "auto" : "new")}
                            className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-primary underline underline-offset-4 outline-none focus-ring"
                          >
                            <Plus className="size-4" aria-hidden />
                            {useNewAddress ? "Cancel new address" : "Use a different address"}
                          </button>
                        </div>
                      )}

                      {useNewAddress && (
                        <AddressFields
                          value={inlineAddress}
                          onChange={setInlineAddress}
                          idPrefix={`${uid}-addr`}
                          allowCustomArea
                          zoneLockedHint={
                            zone.result?.serviceable
                              ? `Synced with your verified Step 1 coverage (${zone.locality || zone.result.zone?.name}${zone.pincode ? `, ${zone.pincode}` : ""}).`
                              : undefined
                          }
                          problems={
                            showProblems
                              ? {
                                  line1: step2Problems.find((p) => p.target === `${uid}-addr-line1`)?.message,
                                  area: step2Problems.find((p) => p.target === `${uid}-addr-area`)?.message,
                                  pincode: step2Problems.find((p) => p.target === `${uid}-addr-pin`)?.message,
                                }
                              : {}
                          }
                        />
                      )}
                    </section>

                    {/* 2C. Optional Collapsible Prescription Attachment */}
                    <section className="rounded-2xl border border-border bg-card shadow-soft overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showOptionalRx || Boolean(optionalRx)}
                        onClick={() => setShowOptionalRx((v) => !v)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left outline-none hover:bg-muted/40 focus-ring sm:px-5"
                      >
                        <span className="flex items-center gap-3">
                          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-primary">
                            <FileText className="size-4" aria-hidden />
                          </span>
                          <span>
                            <span className="block text-small font-semibold text-foreground">
                              Attach prescription or old report <span className="font-normal text-muted-foreground">(optional)</span>
                            </span>
                            <span className="block text-caption text-muted-foreground">
                              {optionalRx ? `Attached: ${optionalRx.filename}` : "Helpful if your doctor should review current medicines"}
                            </span>
                          </span>
                        </span>
                        <ChevronDown
                          className={cn(
                            "size-4 shrink-0 text-muted-foreground transition-transform",
                            (showOptionalRx || Boolean(optionalRx)) && "rotate-180",
                          )}
                          aria-hidden
                        />
                      </button>
                      {(showOptionalRx || Boolean(optionalRx)) && (
                        <div className="border-t border-border px-4 py-4 sm:px-5">
                          <RxUploader
                            compact
                            flow="booking_optional"
                            value={optionalRx}
                            onChange={setOptionalRx}
                            label="Attach optional prescription photo or PDF"
                          />
                        </div>
                      )}
                    </section>
                  </>
                )}

                {/* ---------------- STEP 3: Review, Deferred Inline OTP & Payment Choice ---------------- */}
                {step === 2 && (
                  <>
                    {/* Editable Review Cards */}
                    <div className="space-y-3">
                      <ReviewCard title="Service & slot" icon={CalendarDays} onEdit={() => goStep(0)}>
                        <p className="text-small font-semibold text-foreground">{selectionTitle}</p>
                        <p className="mt-0.5 text-sm text-foreground-2">{checksInWords(codes)}</p>
                        <p className="tabular mt-1.5 flex items-center gap-1.5 text-sm font-medium text-primary">
                          <Clock className="size-4 shrink-0" aria-hidden />
                          {slot === EXPRESS_SLOT
                            ? `${EARLIEST_VISIT.title} (~${expressSlot?.expressEtaMin ?? 35}–${expressSlot?.expressEtaMax ?? 55} min)`
                            : `${formatDayLong(date)} · ${slotLabel(slot)}`}
                        </p>
                      </ReviewCard>

                      <ReviewCard title="Patient" icon={UserRound} onEdit={() => goStep(1)}>
                        <p className="text-small font-semibold text-foreground">{patientPayload.name}</p>
                        <p className="text-sm text-foreground-2">
                          {patientPayload.age} years · {GENDER_LABEL[patientPayload.gender] ?? patientPayload.gender} ·{" "}
                          {RELATION_LABEL[patientPayload.relation] ?? patientPayload.relation}
                        </p>
                        {notes.trim() && (
                          <p className="mt-1.5 rounded-lg bg-muted/60 px-3 py-1.5 text-sm text-foreground-2">
                            &ldquo;{notes.trim()}&rdquo;
                          </p>
                        )}
                        {optionalRx && (
                          <p className="mt-1.5 inline-flex items-center gap-1.5 text-sm font-medium text-success">
                            <FileText className="size-4" aria-hidden /> Prescription attached ({optionalRx.filename})
                          </p>
                        )}
                      </ReviewCard>

                      <ReviewCard title="Visit address" icon={MapPin} onEdit={() => goStep(1)}>
                        <p className="text-small font-semibold text-foreground">{resolvedAddress.label}</p>
                        <p className="text-sm text-foreground-2">
                          {resolvedAddress.line1}
                          {resolvedAddress.landmark ? ` (${resolvedAddress.landmark})` : ""}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {[resolvedAddress.area, resolvedAddress.city, resolvedAddress.pincode].filter(Boolean).join(", ")}
                        </p>
                      </ReviewCard>

                      {/* Itemized Total Card */}
                      <Surface className="p-4 sm:p-5">
                        <p className="mb-3 text-small font-semibold text-foreground">Price breakdown</p>
                        <dl className="space-y-2 text-small">
                          {pkg && (
                            <div className="flex justify-between gap-4">
                              <dt className="text-foreground-2">{pkg.name}</dt>
                              <dd className="tabular font-medium">{formatINR(pkg.price)}</dd>
                            </div>
                          )}
                          {extras.map((c) => (
                            <div key={c} className="flex justify-between gap-4">
                              <dt className="text-foreground-2">{testName(c)}</dt>
                              <dd className="tabular font-medium">{formatINR(servicesByCode[c]?.price ?? 0)}</dd>
                            </div>
                          ))}
                          <div className="flex justify-between gap-4">
                            <dt className="text-foreground-2">Nurse home visit &amp; travel fee</dt>
                            <dd className="font-semibold text-success">₹0 (Free)</dd>
                          </div>
                          <div className="my-2 border-t border-dashed border-border" />
                          <div className="flex items-baseline justify-between">
                            <dt className="font-semibold text-foreground">
                              {effectivePaymentMode === "pay_at_visit" ? "Total payable at home" : "Total payable"}
                            </dt>
                            <dd className="tabular text-xl font-semibold text-foreground">{formatINR(total)}</dd>
                          </div>
                        </dl>
                      </Surface>
                    </div>

                    {/* Deferred Inline OTP (ONLY if not signed in as customer) */}
                    {!isSignedInCustomer && !isStaffUser && (
                      <InlineOtp
                        defaultName={patientMode === "self" ? patientPayload.name : ""}
                        serviceSummary={selectionTitle}
                        onVerified={(signedIn) => {
                          toast.success(`Signed in as ${signedIn.name || formatPhone(signedIn.phone)}`);
                        }}
                        onSwitchToNri={switchToNriTab}
                      />
                    )}

                    {isSignedInCustomer && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-success/25 bg-success-bg/50 px-4 py-3 text-sm">
                        <span className="flex items-center gap-2 font-medium text-foreground">
                          <ShieldCheck className="size-4 shrink-0 text-success" aria-hidden />
                          Booking as <strong>{user?.name || "Patient"}</strong> ({formatPhone(user?.phone)})
                        </span>
                        <button
                          type="button"
                          onClick={switchToNriTab}
                          className="text-sm font-medium text-primary underline underline-offset-4 outline-none focus-ring"
                        >
                          Booking from abroad?
                        </button>
                      </div>
                    )}

                    {isStaffUser && (
                      <div role="alert" className="rounded-2xl border border-warning/35 bg-warning-bg p-4 text-small">
                        <p className="font-semibold text-foreground">Signed in with a Nivar staff account ({user?.role})</p>
                        <p className="mt-1 text-foreground-2">
                          Patient bookings require a customer mobile account. Sign out here to verify a patient mobile number.
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => logout()}
                          className="mt-3 h-10 rounded-full px-4 text-sm font-semibold"
                        >
                          Sign out of staff account
                        </Button>
                      </div>
                    )}

                    {/* Payment Section (Pay-at-Home only by default; 2-option picker when onlinePaymentEnabled) */}
                    <section
                      aria-labelledby="payment-section-heading"
                      className={cn(
                        "space-y-3.5 rounded-2xl border bg-card p-4 shadow-soft sm:p-5",
                        onlinePaymentEnabled ? "border-border" : "border-primary/25",
                      )}
                    >
                      {onlinePaymentEnabled ? (
                        <>
                          <div>
                            <h2 id="payment-section-heading" className="text-base font-semibold text-foreground">
                              Choose how you&apos;d like to pay
                            </h2>
                            <p className="mt-0.5 text-sm text-muted-foreground">
                              No advance payment required — or pay online now for contactless confirmation.
                            </p>
                          </div>

                          <div role="radiogroup" aria-label="Payment choice" onKeyDown={chooseWithArrowKeys} className="space-y-2.5">
                            <button
                              type="button"
                              role="radio"
                              aria-checked={effectivePaymentMode === "pay_at_visit"}
                              onClick={() => {
                                setPaymentMode("pay_at_visit");
                                setPayAtVisitLimitHit(false);
                                setPlaceError(null);
                              }}
                              className={cn(CHOICE_CARD, "flex w-full items-start gap-3.5 p-4", chosen(effectivePaymentMode === "pay_at_visit"))}
                            >
                              <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", tile(effectivePaymentMode === "pay_at_visit"))}>
                                <Banknote className="size-5" aria-hidden />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-2">
                                  <span className="text-small font-semibold text-foreground">Pay at Visit</span>
                                  <span className="rounded-full bg-success-bg px-2.5 py-0.5 text-caption font-semibold text-success">
                                    Most chosen
                                  </span>
                                </span>
                                <span className="mt-0.5 block text-sm text-foreground-2">
                                  UPI QR or Cash when your nurse arrives. Visit confirms immediately.
                                </span>
                              </span>
                              <RadioDot checked={effectivePaymentMode === "pay_at_visit"} />
                            </button>

                            <button
                              type="button"
                              role="radio"
                              aria-checked={effectivePaymentMode === "prepaid"}
                              onClick={() => {
                                setPaymentMode("prepaid");
                                setPayAtVisitLimitHit(false);
                                setPlaceError(null);
                              }}
                              className={cn(CHOICE_CARD, "flex w-full items-start gap-3.5 p-4", chosen(effectivePaymentMode === "prepaid"))}
                            >
                              <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", tile(effectivePaymentMode === "prepaid"))}>
                                <CreditCard className="size-5" aria-hidden />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-2">
                                  <span className="text-small font-semibold text-foreground">Pay Now (Online)</span>
                                  {demoMode && <DemoTag className="h-5 text-caption text-foreground-2" />}
                                </span>
                                <span className="mt-0.5 block text-sm text-foreground-2">
                                  UPI, Card, or Netbanking · 15-minute slot hold during checkout.
                                </span>
                              </span>
                              <RadioDot checked={effectivePaymentMode === "prepaid"} />
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex items-start gap-3.5">
                            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-xs">
                              <QrCode className="size-5" aria-hidden />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h2 id="payment-section-heading" className="text-base font-semibold text-foreground">
                                  Pay at Home — UPI QR or Cash
                                </h2>
                                <span className="inline-flex items-center rounded-full bg-success-bg px-2.5 py-0.5 text-caption font-semibold text-success">
                                  ₹0 advance today · ₹0 travel fee
                                </span>
                              </div>
                              <p className="mt-1 text-sm text-foreground-2">
                                Pay{" "}
                                <strong className="tabular font-semibold text-foreground">{formatINR(total)}</strong>{" "}
                                directly when your nurse reaches your home.
                              </p>
                            </div>
                          </div>

                          <ul className="space-y-2.5 rounded-xl border border-border/80 bg-muted/35 p-3.5 text-sm text-foreground-2">
                            <li className="flex items-start gap-2.5">
                              <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-success-bg text-success">
                                <Check className="size-3" strokeWidth={3} aria-hidden />
                              </span>
                              <span>
                                <strong className="font-semibold text-foreground">₹0 advance today</strong> ·{" "}
                                <strong className="font-semibold text-foreground">₹0 travel fee</strong> — no upfront
                                payment or card details required.
                              </span>
                            </li>
                            <li className="flex items-start gap-2.5">
                              <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent text-primary">
                                <Banknote className="size-3" aria-hidden />
                              </span>
                              <span>
                                <strong className="font-semibold text-foreground">
                                  Your nurse carries a verified UPI QR code &amp; accepts cash
                                </strong>{" "}
                                when they arrive.
                              </span>
                            </li>
                            <li className="flex items-start gap-2.5">
                              <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent text-primary">
                                <ShieldCheck className="size-3" aria-hidden />
                              </span>
                              <span>
                                <strong className="font-semibold text-foreground">Instant slot confirmation</strong> ·{" "}
                                <strong className="font-semibold text-foreground">
                                  Free cancellation until your nurse starts the trip
                                </strong>
                                .
                              </span>
                            </li>
                          </ul>
                        </>
                      )}

                      {placeError && (
                        <div
                          role="alert"
                          className={cn(
                            "rounded-xl border px-4 py-3.5 text-small",
                            payAtVisitLimitHit && !onlinePaymentEnabled
                              ? "border-warning/40 bg-warning-bg/70"
                              : "border-destructive/30 bg-danger-bg",
                          )}
                        >
                          <p
                            className={cn(
                              "font-semibold",
                              payAtVisitLimitHit && !onlinePaymentEnabled ? "text-foreground" : "text-destructive",
                            )}
                          >
                            {payAtVisitLimitHit ? "Pay-at-Visit limit reached" : "Couldn't confirm booking"}
                          </p>
                          <p className="mt-1 leading-relaxed text-foreground-2">{placeError}</p>
                          {payAtVisitLimitHit && onlinePaymentEnabled && (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => {
                                setPaymentMode("prepaid");
                                setPayAtVisitLimitHit(false);
                                setPlaceError(null);
                                void confirmBooking("prepaid");
                              }}
                              className="mt-3 h-10 rounded-full px-4 text-sm font-semibold"
                            >
                              Switch to Pay Now ({formatINR(total)})
                            </Button>
                          )}
                          {payAtVisitLimitHit && !onlinePaymentEnabled && (
                            <div className="mt-3 flex flex-wrap items-center gap-2.5">
                              <Link
                                href="/app"
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-ring"
                              >
                                Open My Visits
                                <ArrowRight className="size-3.5" aria-hidden />
                              </Link>
                              {SITE.whatsapp && (
                                <a
                                  href={`https://wa.me/${SITE.whatsapp.number}?text=${encodeURIComponent(
                                    `Hi Nivar Bengaluru care desk, I already have 2 active visits and would like to book ${selectionTitle || "a home visit"} for another family member.`,
                                  )}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-semibold text-primary transition-colors hover:bg-muted focus-ring"
                                >
                                  <MessageCircle className="size-4 shrink-0" aria-hidden />
                                  Message care desk
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </section>

                    {/* Overseas / NRI reassurance strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-muted/40 px-4 py-3 text-sm text-foreground-2">
                      <span className="flex items-center gap-2">
                        <Globe2 className="size-4 shrink-0 text-primary" aria-hidden />
                        Booking from outside India for parents in Bengaluru?
                      </span>
                      <div className="flex items-center gap-3">
                        {SITE.whatsapp && (
                          <a
                            href={`https://wa.me/${SITE.whatsapp.number}?text=${encodeURIComponent(`Hi Nivar, I'm booking from abroad for my parents (${selectionTitle}).`)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-4"
                          >
                            <MessageCircle className="size-3.5" aria-hidden /> WhatsApp
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={switchToNriTab}
                          className="font-semibold text-primary underline underline-offset-4 outline-none focus-ring"
                        >
                          NRI Callback (no OTP)
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Right sticky desktop summary & clinical-trust rail */}
              <aside className="hidden space-y-4 lg:sticky lg:top-24 lg:block">
                <Surface className="overflow-hidden">
                  <div className="border-b border-border bg-primary/5 px-4 py-3.5">
                    <p className="text-small font-semibold text-foreground">Visit summary</p>
                    <p className="text-sm text-muted-foreground">
                      {codes.length ? `${checksLabel(codes)}, at home` : "Select a check-up to begin"}
                    </p>
                  </div>

                  <div className="space-y-2.5 px-4 py-3.5 text-small">
                    {!pkg && extras.length === 0 && (
                      <p className="py-1 text-sm text-muted-foreground">Choose a package or test on the left.</p>
                    )}
                    {pkg && (
                      <div className="flex justify-between gap-3">
                        <span className="truncate font-medium text-foreground">{pkg.name}</span>
                        <span className="tabular shrink-0">{formatINR(pkg.price)}</span>
                      </div>
                    )}
                    {extras.map((c) => (
                      <div key={c} className="flex justify-between gap-3">
                        <span className="truncate text-foreground-2">+ {testName(c)}</span>
                        <span className="tabular shrink-0">{formatINR(servicesByCode[c]?.price ?? 0)}</span>
                      </div>
                    ))}
                    {zone.result?.serviceable && (
                      <div className="flex items-center gap-2 rounded-lg bg-success-bg/70 px-2.5 py-1.5 text-caption font-medium text-success">
                        <MapPin className="size-3.5 shrink-0" aria-hidden />
                        <span className="truncate">
                          {zone.locality || zone.result.zone?.name} ({zone.pincode})
                        </span>
                      </div>
                    )}
                    {slot && (
                      <div className="flex items-center gap-2 rounded-lg bg-muted/70 px-2.5 py-1.5 text-caption font-medium text-foreground">
                        <Clock className="size-3.5 shrink-0 text-primary" aria-hidden />
                        <span className="tabular truncate">
                          {slot === EXPRESS_SLOT ? EARLIEST_VISIT.title : `${formatDate(date)}, ${slotLabel(slot)}`}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-baseline justify-between border-t border-dashed border-border px-4 py-3">
                    <div>
                      <span className="block text-small font-semibold text-foreground">Total</span>
                      <span className="block text-caption text-success">
                        {effectivePaymentMode === "pay_at_visit" ? "₹0 travel fee · Pay at home" : "₹0 travel fee included"}
                      </span>
                    </div>
                    <span className="tabular text-xl font-semibold text-foreground">{formatINR(total)}</span>
                  </div>
                </Surface>

                {showProblems && (
                  <p role="alert" className={fieldErrorClass}>
                    {activeProblems[0].message}
                  </p>
                )}

                <Button
                  type="button"
                  onClick={handleNext}
                  disabled={placing || (step === 2 && !isSignedInCustomer)}
                  className="h-12 w-full rounded-full text-base font-semibold"
                >
                  {placing && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                  {step === 2 && !isSignedInCustomer ? "Verify mobile to confirm" : primaryCtaLabel}
                  {step < 2 && <ArrowRight className="size-4" aria-hidden />}
                </Button>

                {step > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => goStep((step - 1) as 0 | 1)}
                    className="h-10 w-full rounded-full text-sm text-foreground-2"
                  >
                    <ChevronLeft className="size-4" aria-hidden /> Back to {STEPS[step - 1].short}
                  </Button>
                )}

                {/* Clinical-trust rail */}
                <div className="rounded-2xl border border-border bg-card p-4 text-sm text-foreground-2 shadow-xs">
                  <p className="mb-2.5 flex items-center gap-1.5 text-caption font-semibold tracking-wide text-primary uppercase">
                    <Sparkles className="size-3.5" aria-hidden /> The Nivar clinical standard
                  </p>
                  <ul className="space-y-2">
                    <li className="flex items-start gap-2">
                      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      <span>Full-time KSNC Registered Nurses (never gig phlebotomists)</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Activity className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      <span>Live Smart ECG &amp; Digital Stethoscope streamed to your doctor</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Stethoscope className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      <span>Signed clinical report &amp; e-Rx {SITE.report.checkup}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                      <span>₹0 travel fee · {SITE.cancellation}</span>
                    </li>
                  </ul>
                </div>
              </aside>
            </div>

            {/* Mobile & Tablet Sticky Bottom CTA Bar */}
            <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card/95 backdrop-blur-md pb-safe shadow-[0_-10px_30px_-18px_color-mix(in_oklab,var(--foreground)_35%,transparent)] lg:hidden">
              <div className="mx-auto flex max-w-2xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center justify-between gap-2 sm:block">
                  {showProblems ? (
                    <p role="alert" className={fieldErrorClass}>
                      {activeProblems[0].message}
                    </p>
                  ) : codes.length > 0 ? (
                    <>
                      <span className="tabular text-lg font-semibold text-foreground">{formatINR(total)}</span>
                      <span className="truncate text-sm text-foreground-2 sm:block">{selectionTitle}</span>
                    </>
                  ) : (
                    <span className="text-sm text-muted-foreground">Choose a check-up to see price</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {step > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => goStep((step - 1) as 0 | 1)}
                      aria-label="Previous step"
                      className="h-12 shrink-0 rounded-full px-3.5"
                    >
                      <ChevronLeft className="size-4" aria-hidden />
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={handleNext}
                    disabled={placing || (step === 2 && !isSignedInCustomer)}
                    className="h-12 flex-1 rounded-full px-5 text-small font-semibold sm:flex-none"
                  >
                    {placing && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                    {step === 2 && !isSignedInCustomer ? "Verify mobile above" : primaryCtaLabel}
                    {step < 2 && <ArrowRight className="size-4" aria-hidden />}
                  </Button>
                </div>
              </div>
            </div>

            {/* Prepaid Checkout Dialog (only mounted when online prepayment is enabled) */}
            {onlinePaymentEnabled && (
              <CheckoutDialog
                booking={createdPrepaid}
                open={checkoutOpen}
                onOpenChange={(open) => {
                  setCheckoutOpen(open);
                  if (!open && createdPrepaid) {
                    toast("Slot held for 15 minutes", {
                      description: `Complete payment for ${createdPrepaid.code} from My bookings.`,
                      action: { label: "View booking", onClick: () => router.push(`/app/bookings/${createdPrepaid.id}`) },
                    });
                  }
                }}
                onPaid={onPrepaidPaid}
                onExpired={() => {
                  setCreatedPrepaid(null);
                  setSlot(null);
                  setSlotNonce((n) => n + 1);
                  goStep(0);
                }}
                onSwitchToPayAtVisit={() => {
                  setPaymentMode("pay_at_visit");
                  setCreatedPrepaid(null);
                }}
                phone={user?.phone}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

function ReviewCard({
  title,
  icon: Icon,
  onEdit,
  children,
}: {
  title: string;
  icon: typeof MapPin;
  onEdit: () => void;
  children: React.ReactNode;
}) {
  return (
    <Surface className="px-4 pt-3 pb-4">
      <div className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-background text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
        <h3 className="min-w-0 flex-1 text-caption font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex h-9 items-center rounded-full px-3 text-sm font-semibold text-primary underline underline-offset-4 hover:bg-muted focus-ring"
        >
          Edit
        </button>
      </div>
      <div className="mt-2">{children}</div>
    </Surface>
  );
}
