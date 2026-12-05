"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Bandage,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Droplets,
  HeartPulse,
  Info,
  LoaderCircle,
  Lock,
  MapPin,
  ShieldCheck,
  Stethoscope,
  Sun,
  UserPlus,
  Utensils,
} from "lucide-react";
import { toast } from "sonner";
import { AdaptivePatientShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ANALYTICS_EVENTS,
  trackCampAddonToggled,
  trackCampPageViewed,
  trackCampRegistrationConfirmed,
  trackCampSlotSelected,
  trackEvent,
} from "@/lib/analytics";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  findOverlappingCatalogTestCodes,
  formatCampQrPayload,
  type CampCatalogItemDto,
  type CampFastingPlan,
  type CampPublicDto,
  type CampSlotDto,
  type PatientCampRegistrationDto,
} from "@/lib/camp-types";
import { formatINR, formatPhone } from "@/lib/format";
import { checkPhone, phoneDigits } from "@/lib/phone";
import { generateQrDataUri } from "@/lib/qr";
import type { Gender } from "@/lib/types";
import { cn } from "@/lib/utils";
import { istParts } from "@/server/time";
import { fieldLabelClass, inputClass } from "@/app/(product)/app/_components/address-form";
import { ErrorState, GENDER_LABEL, Surface, ageFromDob } from "@/app/(product)/app/_components/shared";

interface CampDetailPayload {
  camp: CampPublicDto;
  slots: CampSlotDto[];
  catalog: CampCatalogItemDto[];
  freeCbcRemaining: number;
  existingRegistration?: PatientCampRegistrationDto | null;
}

interface DuplicatePassSummary {
  id: string;
  bookingCode: string;
  customerCode: string;
  status: string;
  slotLabel: string | null;
  patientName: string;
}

interface CampBookingDraft {
  wantsFreeCbc: boolean;
  wantsFreeEcg: boolean;
  wantsIvTherapy: boolean;
  wantsWoundCare: boolean;
  wantsConsult: boolean;
  selectedItemIds: string[];
  fastingPlan: CampFastingPlan;
  selectedSlotId: string | null;
  wantsHomeVisits: boolean;
  savedAt: number;
}

const DRAFT_TTL_MS = 60 * 60 * 1000; // 1 hour

function draftKey(slug: string): string {
  return `nivar:camp-draft:${slug}`;
}

function loadCampDraft(slug: string): CampBookingDraft | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.sessionStorage.getItem(draftKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CampBookingDraft>;
    if (!parsed || typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > DRAFT_TTL_MS) {
      window.sessionStorage.removeItem(draftKey(slug));
      return null;
    }
    return {
      wantsFreeCbc: Boolean(parsed.wantsFreeCbc ?? true),
      wantsFreeEcg: Boolean(parsed.wantsFreeEcg ?? false),
      wantsIvTherapy: Boolean(parsed.wantsIvTherapy ?? false),
      wantsWoundCare: Boolean(parsed.wantsWoundCare ?? false),
      wantsConsult: Boolean(parsed.wantsConsult ?? true),
      selectedItemIds: Array.isArray(parsed.selectedItemIds) ? parsed.selectedItemIds : [],
      fastingPlan:
        parsed.fastingPlan === "fasting" || parsed.fastingPlan === "after_breakfast"
          ? parsed.fastingPlan
          : "not_sure",
      selectedSlotId: typeof parsed.selectedSlotId === "string" ? parsed.selectedSlotId : null,
      wantsHomeVisits: Boolean(parsed.wantsHomeVisits ?? true),
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

function saveCampDraft(slug: string, draft: Omit<CampBookingDraft, "savedAt">) {
  try {
    window.sessionStorage.setItem(draftKey(slug), JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch {
    // ignore private-mode storage errors
  }
}

function clearCampDraft(slug: string) {
  try {
    window.sessionStorage.removeItem(draftKey(slug));
  } catch {
    // ignore
  }
}

const GENDER_OPTIONS: Array<{ value: Gender; label: string }> = [
  { value: "male", label: GENDER_LABEL.male },
  { value: "female", label: GENDER_LABEL.female },
  { value: "other", label: GENDER_LABEL.other },
];

const CHOICE_CARD =
  "rounded-2xl border bg-card text-left transition duration-150 outline-none focus-ring active:scale-[0.985] motion-reduce:transform-none";
const chosen = (on: boolean) => (on ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary/40");

function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-4 shrink-0", className)}>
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

function formatClock(hhmm: string): string {
  const [hRaw, mRaw] = (hhmm || "").split(":");
  const h = Number(hRaw);
  const m = Number(mRaw || 0);
  if (!Number.isFinite(h)) return hhmm;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const period = h >= 12 ? "PM" : "AM";
  return m ? `${h12}:${String(m).padStart(2, "0")} ${period}` : `${h12} ${period}`;
}

function slotHour(startTime: string): number {
  const h = Number((startTime || "").split(":")[0]);
  return Number.isFinite(h) ? h : 0;
}

function parseTimeMinutes(hhmm: string): number {
  const [hRaw, mRaw] = (hhmm || "0:0").split(":");
  const h = Number(hRaw);
  const m = Number(mRaw || 0);
  if (!Number.isFinite(h)) return 0;
  return h * 60 + (Number.isFinite(m) ? m : 0);
}

/** A slot on a past date, or one whose window has already closed today, cannot be booked. */
function isCampSlotPast(slot: CampSlotDto, dateTbd: boolean, nowIst: { date: string; minutes: number }): boolean {
  if (dateTbd || !slot.slotDate) return false;
  if (slot.slotDate > nowIst.date) return false;
  if (slot.slotDate < nowIst.date) return true;
  return parseTimeMinutes(slot.endTime) <= nowIst.minutes;
}

function formatCampDateIst(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function downloadCampCalendarIcs(reg: PatientCampRegistrationDto) {
  const slot = reg.bookedSlot;
  if (!slot || !slot.slotDate) return;
  const stamp = (date: string, time: string) => `${date.replace(/-/g, "")}T${(time || "07:00").slice(0, 5).replace(":", "")}00`;
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nivar Health//Camp//EN",
    "BEGIN:VEVENT",
    `UID:nivar-camp-${reg.id}`,
    `DTSTART;TZID=Asia/Kolkata:${stamp(slot.slotDate, slot.startTime)}`,
    `DTEND;TZID=Asia/Kolkata:${stamp(slot.slotDate, slot.endTime)}`,
    `SUMMARY:${reg.campTitle} (${reg.bookingCode})`,
    `LOCATION:${reg.venue}`,
    `DESCRIPTION:Show Booking ID ${reg.bookingCode} at the Nivar desk.`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `nivar-camp-${reg.bookingCode}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

/** A numbered step heading, so the page reads as three short moves and nothing else. */
function StepHead({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <div className="flex items-baseline gap-2.5">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-caption font-bold text-primary-foreground">
        {n}
      </span>
      <h2 className="font-display text-lg font-semibold text-foreground">
        {title}
        {hint && <span className="ml-1.5 text-sm font-normal text-muted-foreground">{hint}</span>}
      </h2>
    </div>
  );
}

/**
 * Society health camp pre-registration:
 * - Step 1: Pick what you need (zero login wall — builds value & savings first)
 *   Includes Later-Half Afternoon services (Free ECG, IV Drip Care, Wound Care) with clear 3-6 PM note.
 * - Step 2: Pick your 30-min slot (endowment effect: user chooses their exact slot).
 * - Step 3: Sign in with Google (1 tap, preserves Steps 1+2 across OAuth redirect, auto-fills name/email/phone)
 *   and confirm slot. Nobody can book slots without signing in.
 */
export function CampRegistrationFlow({ slug }: { slug: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const { user, loading: authLoading, loginWithGoogle, logout } = useAuth();
  const uid = useId();

  const isWalkInMode = search.get("mode") === "walkin";
  const isResuming = search.get("resume") === "1";
  const urlSource = search.get("src") || search.get("utm_source") || "";
  const urlUtmSource = search.get("utm_source");
  const urlUtmMedium = search.get("utm_medium");
  const urlUtmCampaign = search.get("utm_campaign");

  const [initialDraft] = useState<CampBookingDraft | null>(() => loadCampDraft(slug));

  const [data, setData] = useState<CampDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [campNonce, setCampNonce] = useState(0);

  // Step 1: what the resident wants (restored seamlessly after Google OAuth redirect)
  const [wantsFreeCbc, setWantsFreeCbc] = useState(() => initialDraft?.wantsFreeCbc ?? true);
  const [wantsFreeEcg, setWantsFreeEcg] = useState(() => initialDraft?.wantsFreeEcg ?? false);
  const [wantsIvTherapy, setWantsIvTherapy] = useState(() => initialDraft?.wantsIvTherapy ?? false);
  const [wantsWoundCare, setWantsWoundCare] = useState(() => initialDraft?.wantsWoundCare ?? false);
  const [wantsConsult, setWantsConsult] = useState(() => initialDraft?.wantsConsult ?? true);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>(() => initialDraft?.selectedItemIds ?? []);
  const [testsOpen, setTestsOpen] = useState(false);
  const [fastingPlan, setFastingPlan] = useState<CampFastingPlan>(() => initialDraft?.fastingPlan ?? "not_sure");

  // Step 2: when
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(() => initialDraft?.selectedSlotId ?? null);

  // Step 3: who (auto-filled from Google + Nivar profile once signed in)
  const [nameTyped, setNameTyped] = useState<string | null>(null);
  const [ageTyped, setAgeTyped] = useState<string | null>(null);
  const [genderChosen, setGenderChosen] = useState<Gender | null>(null);
  const [phoneTyped, setPhoneTyped] = useState<string | null>(null);
  const [emailTyped, setEmailTyped] = useState<string | null>(null);
  const [wantsHomeVisits, setWantsHomeVisits] = useState(() => initialDraft?.wantsHomeVisits ?? true);

  const [familyMemberMode, setFamilyMemberMode] = useState(false);
  const [googlePending, setGooglePending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicatePass, setDuplicatePass] = useState<DuplicatePassSummary | null>(null);
  const [confirmedFamilyPass, setConfirmedFamilyPass] = useState<PatientCampRegistrationDto | null>(null);

  const trackedViewRef = useRef(false);
  const scrolledResumeRef = useRef(false);
  const slotsSectionRef = useRef<HTMLElement>(null);
  const detailsSectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<CampDetailPayload>(`/camp/${encodeURIComponent(slug)}`, { signal: controller.signal })
      .then((res) => {
        setData(res);
        setLoadError(null);
        if (!trackedViewRef.current) {
          trackedViewRef.current = true;
          trackCampPageViewed({
            campSlug: res.camp.slug,
            source: urlSource || "direct",
            freeCbcRemaining: res.freeCbcRemaining,
            isAuthenticated: Boolean(user),
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setLoadError(errorMessage(err, "Couldn't load camp details right now."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [campNonce, slug, urlSource, user]);

  const isSignedInCustomer = Boolean(user && user.role === "customer");
  const isStaffUser = Boolean(user && user.role !== "customer");

  // Smoothly scroll to Step 3 right after returning from Google OAuth redirect
  useEffect(() => {
    if (!isResuming || loading || !isSignedInCustomer || scrolledResumeRef.current) return;
    scrolledResumeRef.current = true;
    const t = window.setTimeout(() => {
      detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 180);
    return () => window.clearTimeout(t);
  }, [isResuming, loading, isSignedInCustomer]);

  const refreshCamp = (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setCampNonce((n) => n + 1);
  };

  const verifiedAccountPhone = isSignedInCustomer && user?.phone ? phoneDigits(user.phone) : "";

  const patientName = familyMemberMode ? (nameTyped ?? "") : (nameTyped ?? user?.name ?? "");
  const patientAge = familyMemberMode
    ? (ageTyped ?? "")
    : (ageTyped ?? (ageFromDob(user?.dob) != null ? String(ageFromDob(user?.dob)) : ""));
  const patientGender: Gender | "" = familyMemberMode ? (genderChosen ?? "") : (genderChosen ?? user?.gender ?? "");
  const phone = familyMemberMode ? (phoneTyped ?? "") : (phoneTyped ?? verifiedAccountPhone);
  const email = familyMemberMode ? (emailTyped ?? "") : (emailTyped ?? user?.email ?? "");

  const camp = data?.camp ?? null;
  const slots = useMemo(() => data?.slots ?? [], [data?.slots]);
  const catalog = useMemo(() => data?.catalog ?? [], [data?.catalog]);
  const freeCbcRemaining = data?.freeCbcRemaining ?? camp?.freeCbcRemaining ?? 0;
  const freeCbcAvailable = (camp?.freeCbcMode ?? "capped_fcfs") === "unlimited" || freeCbcRemaining > 0;

  const packages = useMemo(
    () => catalog.filter((i) => i.itemType === "subsidized_package" && i.isActive),
    [catalog],
  );
  const tests = useMemo(() => catalog.filter((i) => i.itemType === "subsidized_test" && i.isActive), [catalog]);
  const freeEcgItem = useMemo(() => catalog.find((i) => i.code === "FREE_ECG" && i.isActive) ?? null, [catalog]);
  const ivTherapyItem = useMemo(() => catalog.find((i) => i.code === "CAMP_IV_THERAPY" && i.isActive) ?? null, [catalog]);
  const woundCareItem = useMemo(() => catalog.find((i) => i.code === "CAMP_WOUND_CARE" && i.isActive) ?? null, [catalog]);

  const overlappingTestsByCode = useMemo(
    () => findOverlappingCatalogTestCodes(selectedItemIds, catalog),
    [selectedItemIds, catalog],
  );
  const selectedItems = useMemo(
    () => catalog.filter((i) => selectedItemIds.includes(i.id)),
    [catalog, selectedItemIds],
  );
  const payableTotal = useMemo(() => selectedItems.reduce((sum, i) => sum + i.campPrice, 0), [selectedItems]);
  const totalSavings = useMemo(() => selectedItems.reduce((sum, i) => sum + i.savings, 0), [selectedItems]);
  const needsFasting = useMemo(() => selectedItems.some((i) => i.requiresFasting), [selectedItems]);

  const selectedAfternoonServices = useMemo(() => {
    const names: string[] = [];
    if (wantsFreeEcg && freeEcgItem) names.push("Free ECG");
    if (wantsIvTherapy && ivTherapyItem) names.push("IV Care");
    if (wantsWoundCare && woundCareItem) names.push("Wound Care");
    return names;
  }, [wantsFreeEcg, freeEcgItem, wantsIvTherapy, ivTherapyItem, wantsWoundCare, woundCareItem]);

  const finalCatalogItemIds = useMemo(
    () => [
      ...selectedItemIds,
      ...(wantsFreeEcg && freeEcgItem ? [freeEcgItem.id] : []),
      ...(wantsIvTherapy && ivTherapyItem ? [ivTherapyItem.id] : []),
      ...(wantsWoundCare && woundCareItem ? [woundCareItem.id] : []),
    ],
    [selectedItemIds, wantsFreeEcg, freeEcgItem, wantsIvTherapy, ivTherapyItem, wantsWoundCare, woundCareItem],
  );
  const requestFreeCbc = wantsFreeCbc && freeCbcAvailable;
  const drawsBlood = requestFreeCbc || selectedItems.length > 0;

  // Past and full slots cannot be picked; evaluated in IST so the camp day behaves correctly.
  const slotStatusById = useMemo(() => {
    const nowIst = istParts();
    const dateTbd = camp?.dateTbd ?? true;
    const map = new Map<string, boolean>();
    for (const slot of slots) {
      map.set(slot.id, isCampSlotPast(slot, dateTbd, nowIst) || slot.isFull || slot.remaining <= 0);
    }
    return map;
  }, [slots, camp?.dateTbd]);

  /** Morning and afternoon sittings, derived from the slots the camp actually publishes. */
  const groupedSlots = useMemo(() => {
    const groups: Array<{ label: string; isAfternoon: boolean; items: CampSlotDto[] }> = [
      { label: "Morning", isAfternoon: false, items: [] },
      { label: "Afternoon", isAfternoon: true, items: [] },
    ];
    for (const slot of slots) {
      if (!slot.isActive) continue;
      groups[slotHour(slot.startTime) < 12 ? 0 : 1].items.push(slot);
    }
    return groups
      .filter((g) => g.items.length > 0)
      .map((g) => ({
        ...g,
        window: `${formatClock(g.items[0].startTime)} – ${formatClock(g.items[g.items.length - 1].endTime)}`,
      }));
  }, [slots]);

  const suggestedWalkInSlotId = useMemo(() => {
    if (!isWalkInMode) return null;
    return slots.find((s) => s.isActive && !slotStatusById.get(s.id))?.id ?? null;
  }, [isWalkInMode, slots, slotStatusById]);

  const effectiveSlotId = selectedSlotId ?? suggestedWalkInSlotId;
  const selectedSlot = useMemo(() => slots.find((s) => s.id === effectiveSlotId) ?? null, [slots, effectiveSlotId]);
  const selectedMorningWithAfternoonService =
    selectedAfternoonServices.length > 0 && selectedSlot !== null && slotHour(selectedSlot.startTime) < 12;

  const toggleCatalogItem = (item: CampCatalogItemDto) => {
    if (item.itemType === "subsidized_test" && overlappingTestsByCode[item.code]) return;

    const already = selectedItemIds.includes(item.id);
    if (already) {
      setSelectedItemIds((cur) => cur.filter((id) => id !== item.id));
    } else {
      const nextIds = [...selectedItemIds, item.id];
      if (item.itemType === "subsidized_package") {
        const overlapping = new Set(Object.keys(findOverlappingCatalogTestCodes(nextIds, catalog)));
        const byId = new Map(catalog.map((c) => [c.id, c]));
        const removed: string[] = [];
        const cleaned = nextIds.filter((id) => {
          const entry = byId.get(id);
          if (entry && entry.itemType === "subsidized_test" && overlapping.has(entry.code)) {
            removed.push(entry.name);
            return false;
          }
          return true;
        });
        setSelectedItemIds(cleaned);
        if (removed.length > 0) {
          toast.info(`Already in ${item.name}`, { description: `Removed ${removed.join(", ")}` });
        }
      } else {
        setSelectedItemIds(nextIds);
      }
    }
    setFormError(null);
    if (camp) {
      trackCampAddonToggled({
        campSlug: camp.slug,
        itemCode: item.code,
        itemType: item.itemType,
        selected: !already,
        priceInr: item.campPrice,
      });
    }
  };

  const handleSelectSlot = (slot: CampSlotDto) => {
    if (slotStatusById.get(slot.id)) return;
    setSelectedSlotId(slot.id);
    setFormError(null);
    if (camp) {
      trackCampSlotSelected({ campSlug: camp.slug, slotLabel: slot.label, spotsRemaining: slot.remaining });
    }
  };

  const handleContinueWithGoogle = async () => {
    if (googlePending) return;
    setFormError(null);

    if (!effectiveSlotId || slotStatusById.get(effectiveSlotId)) {
      setFormError("Pick a time slot above first — we'll hold your selection while you sign in with Google.");
      slotsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    saveCampDraft(slug, {
      wantsFreeCbc,
      wantsFreeEcg,
      wantsIvTherapy,
      wantsWoundCare,
      wantsConsult,
      selectedItemIds,
      fastingPlan,
      selectedSlotId: effectiveSlotId,
      wantsHomeVisits,
    });

    setGooglePending(true);
    trackEvent(ANALYTICS_EVENTS.AUTH_METHOD_SELECTED, { method: "google", surface: "camp_slot_lock" });
    try {
      const nextParams = new URLSearchParams(search.toString());
      nextParams.set("resume", "1");
      await loginWithGoogle(`/camp/${encodeURIComponent(slug)}?${nextParams.toString()}`);
    } catch (err) {
      setGooglePending(false);
      setFormError(errorMessage(err, "Couldn't start Google sign-in right now. Please try again."));
    }
  };

  const startFamilyMemberForm = () => {
    setFamilyMemberMode(true);
    setConfirmedFamilyPass(null);
    setDuplicatePass(null);
    setNameTyped("");
    setAgeTyped("");
    setGenderChosen(null);
    setPhoneTyped("");
    setEmailTyped("");
    setSelectedItemIds([]);
    setWantsFreeEcg(false);
    setWantsIvTherapy(false);
    setWantsWoundCare(false);
    setSelectedSlotId(null);
    setFormError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!camp || submitting) return;

    setFormError(null);
    setDuplicatePass(null);

    if (!effectiveSlotId || slotStatusById.get(effectiveSlotId)) {
      setFormError("Pick a time slot to continue.");
      slotsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    if (!isSignedInCustomer) {
      void handleContinueWithGoogle();
      return;
    }

    const trimmedName = patientName.trim();
    const ageNum = Number(patientAge);
    const phoneCheck = checkPhone(phone);
    const stumble = (message: string) => {
      setFormError(message);
      detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };

    if (trimmedName.length < 2) return stumble("Enter your full name.");
    if (!patientAge.trim() || !Number.isInteger(ageNum) || ageNum < 1 || ageNum > 120) {
      return stumble("Enter your age in years.");
    }
    if (!patientGender) return stumble("Select gender — lab reference ranges depend on it.");
    if (!phoneCheck.ok) return stumble(phoneCheck.message);

    setSubmitting(true);
    try {
      const resolvedSource = urlSource || (isWalkInMode ? "canopy_walk_in_qr" : "pre_reg_link");
      const res = await api.post<{
        registration: PatientCampRegistrationDto;
        freeCbcRemaining: number;
        slotRemaining: number | null;
      }>(`/camp/${encodeURIComponent(camp.slug)}/register`, {
        slotId: effectiveSlotId,
        patientName: trimmedName,
        patientAge: ageNum,
        patientGender,
        phone: phoneCheck.phone,
        email: email.trim() || undefined,
        isWalkIn: isWalkInMode,
        requestFreeCbc,
        allowPaidFallback: false,
        wantsPreTestDoctorConsult: wantsConsult,
        fastingPlan: needsFasting ? fastingPlan : "not_sure",
        catalogItemIds: finalCatalogItemIds,
        source: resolvedSource,
        utmSource: urlUtmSource,
        utmMedium: urlUtmMedium,
        utmCampaign: urlUtmCampaign,
        wantsHomeVisitLaunchNotify: wantsHomeVisits,
        homeVisitInterests: wantsHomeVisits ? ["home_visit"] : [],
        whatsappOptIn: true,
        emailOptIn: Boolean(email.trim()),
      });

      clearCampDraft(slug);

      trackCampRegistrationConfirmed({
        campSlug: camp.slug,
        wantsConsult,
        freeCbcClaimed: res.registration.freeCbcGranted,
        addonCount: selectedItemIds.length,
        totalInr: res.registration.totalAmount,
        source: resolvedSource,
        waitlistOptIn: wantsHomeVisits,
      });

      toast.success(`Slot confirmed · ${res.registration.bookingCode}`, {
        description: res.registration.bookedSlot
          ? `${res.registration.bookedSlot.label} IST`
          : "Show your pass at the Nivar desk.",
      });

      if (!familyMemberMode) {
        router.replace(`/app/camp/${res.registration.id}`);
        return;
      }
      setConfirmedFamilyPass(res.registration);
      refreshCamp(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          void handleContinueWithGoogle();
          return;
        }
        if (err.code === "slot_full") {
          setSelectedSlotId(null);
          refreshCamp(false);
          setFormError("That slot just filled up. Pick another time above.");
          slotsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        }
        if (err.code === "free_cbc_already_claimed") {
          const payload = err.data as
            | { error?: { details?: { existingRegistration?: DuplicatePassSummary } } }
            | undefined;
          const existing = payload?.error?.details?.existingRegistration;
          if (existing) setDuplicatePass(existing);
          setFormError(err.message);
          return;
        }
        if (err.code === "free_cbc_quota_exhausted") {
          refreshCamp(false);
          setFormError(err.message);
          return;
        }
      }
      setFormError(errorMessage(err, "Couldn't complete your registration. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <AdaptivePatientShell maxWidth="5xl">
        <div className="mx-auto max-w-3xl space-y-5">
          <Skeleton className="h-40 w-full rounded-3xl" />
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      </AdaptivePatientShell>
    );
  }

  if (loadError || !camp) {
    return (
      <AdaptivePatientShell maxWidth="5xl">
        <ErrorState
          title="Couldn't load this health camp"
          message={loadError ?? "This camp link may have moved."}
          onRetry={() => refreshCamp(true)}
        />
      </AdaptivePatientShell>
    );
  }

  // ---- Confirmed pass (additional family member) ---------------------------
  if (confirmedFamilyPass) {
    const pass = confirmedFamilyPass;
    const qrUri = generateQrDataUri(pass.qrPayload || formatCampQrPayload(pass.bookingCode, pass.passCodeShort), {
      size: 220,
      darkColor: "#013A48",
      lightColor: "#FFFFFF",
    });

    return (
      <AdaptivePatientShell maxWidth="5xl" guestBadge={`${camp.society.name} · Camp Pass`}>
        <div className="mx-auto max-w-xl space-y-5 animate-fade-up">
          <div className="flex items-start gap-3 rounded-2xl border border-success/30 bg-success-bg p-4 text-sm">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
            <div>
              <p className="font-semibold text-success">Family member registered</p>
              <p className="mt-0.5 text-foreground-2">
                Confirmation sent to {formatPhone(pass.phone)}. Screenshot this pass for instant check-in.
              </p>
            </div>
          </div>

          <section className="theme-pine overflow-hidden rounded-[1.75rem] bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_58%,#012B36_100%)] p-6 text-white shadow-soft">
            <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
              <div className="shrink-0 rounded-2xl bg-white p-3 shadow-soft">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrUri}
                  alt={`QR pass for ${pass.bookingCode}`}
                  width={160}
                  height={160}
                  className="size-36 rounded-lg"
                />
                <p className="mt-1.5 text-center font-mono text-[11px] font-semibold tracking-wider text-ink">
                  {pass.passCodeShort}
                </p>
              </div>

              <div className="min-w-0 flex-1 space-y-3 text-center sm:text-left">
                <div>
                  <h1 className="font-display text-2xl font-semibold text-white">{pass.patientName}</h1>
                  <p className="text-sm text-on-pine">
                    {pass.patientAge}y · {GENDER_LABEL[pass.patientGender] ?? pass.patientGender}
                  </p>
                </div>
                <div className="rounded-xl bg-white/10 px-3 py-2 text-left ring-1 ring-white/12">
                  <p className="text-[11px] uppercase text-on-pine-2">Booking ID</p>
                  <p className="tabular font-mono text-lg font-bold text-white">{pass.bookingCode}</p>
                </div>
                {pass.bookedSlot && (
                  <p className="flex items-center justify-center gap-2 text-sm font-semibold text-mint-glow sm:justify-start">
                    <Clock className="size-4 shrink-0" aria-hidden />
                    {pass.bookedSlot.label} IST
                    {!pass.dateTbd && pass.campDate ? ` · ${formatCampDateIst(pass.campDate)}` : ""}
                  </p>
                )}
                <p className="text-xs text-on-pine-2">{pass.venue}</p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-2.5 border-t border-white/15 pt-4">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(pass.bookingCode);
                  toast.success("Booking ID copied");
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/14 px-4 text-xs font-semibold text-white hover:bg-white/22 focus-ring"
              >
                <Copy className="size-3.5" aria-hidden />
                Copy ID
              </button>
              {!pass.dateTbd && (
                <button
                  type="button"
                  onClick={() => downloadCampCalendarIcs(pass)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/14 px-4 text-xs font-semibold text-white hover:bg-white/22 focus-ring"
                >
                  <Download className="size-3.5" aria-hidden />
                  Add to calendar
                </button>
              )}
              <Link
                href={`/app/camp/${pass.id}`}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-marigold px-4 text-xs font-semibold text-ink hover:bg-marigold-hover focus-ring"
              >
                Open live pass
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          </section>

          <Surface className="flex flex-col items-start justify-between gap-3 p-4 sm:flex-row sm:items-center">
            <p className="text-small font-semibold text-foreground">Registering another parent or spouse?</p>
            <Button
              type="button"
              variant="outline"
              onClick={startFamilyMemberForm}
              className="h-11 shrink-0 rounded-full px-4 text-sm font-semibold"
            >
              <UserPlus className="size-4" aria-hidden />
              Register another
            </Button>
          </Surface>
        </div>
      </AdaptivePatientShell>
    );
  }

  // ---- Registration form --------------------------------------------------
  const existing = data?.existingRegistration ?? null;
  const dateLine = camp.dateTbd ? "Date announcing soon" : formatCampDateIst(camp.campDate);
  const windowLine = groupedSlots.map((g) => g.window).join(" · ");
  const hasAfternoonServices = Boolean(freeEcgItem || ivTherapyItem || woundCareItem);
  const slotDisplayLabel = selectedSlot
    ? `${formatClock(selectedSlot.startTime)} – ${formatClock(selectedSlot.endTime)}`
    : null;

  return (
    // hideBottomNav: a signed-in customer's floating tab dock would sit on the sticky confirm bar
    // below (both fixed to the bottom on phones), hiding "Confirm slot".
    <AdaptivePatientShell maxWidth="5xl" hideBottomNav>
      <div className="mx-auto max-w-3xl space-y-5 pb-28 sm:pb-6">
        {existing && !familyMemberMode && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-aqua/60 p-4">
            <p className="text-small text-foreground">
              You&apos;re already registered · <span className="font-mono font-semibold">{existing.bookingCode}</span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={startFamilyMemberForm}
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-primary/30 bg-card px-3.5 text-xs font-semibold text-primary hover:bg-white focus-ring"
              >
                <UserPlus className="size-3.5" aria-hidden />
                Book for family
              </button>
              <Link
                href={`/app/camp/${existing.id}`}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground focus-ring"
              >
                Open my pass
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          </div>
        )}

        {/* Compact hero: what, where, when */}
        <section className="theme-pine overflow-hidden rounded-[1.75rem] bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_56%,#012B36_100%)] p-5 text-white shadow-soft sm:p-6">
          <p className="text-caption font-semibold tracking-wide text-mint-glow uppercase">{camp.society.name}</p>
          <h1 className="mt-1 font-display text-2xl leading-tight font-semibold text-white sm:text-3xl">
            {camp.title}
          </h1>
          <div className="mt-3 space-y-1 text-sm text-on-pine">
            <p className="flex items-center gap-2">
              <Clock className="size-4 shrink-0 text-trace" aria-hidden />
              {dateLine}
              {windowLine ? ` · ${windowLine}` : ""}
            </p>
            <p className="flex items-center gap-2">
              <MapPin className="size-4 shrink-0 text-trace" aria-hidden />
              {camp.venue}
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-semibold">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-white ring-1 ring-white/15">
              <ShieldCheck className="size-3.5 text-trace" aria-hidden />
              NABL partner labs
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-white ring-1 ring-white/15">
              <Stethoscope className="size-3.5 text-trace" aria-hidden />
              KSNC nurses · Live Google Meet doctor
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-white ring-1 ring-white/15">
              Reports &amp; e-Rx in app
            </span>
          </div>
        </section>

        <form id="register" onSubmit={handleSubmit} className="scroll-mt-20 space-y-7">
          {/* ---- STEP 1: what you want (zero login friction) ---- */}
          <section aria-labelledby={`${uid}-what`} className="space-y-3">
            <div id={`${uid}-what`}>
              <StepHead n={1} title="Pick what you need" hint="free items included" />
            </div>

            {/* All-day free camp items */}
            <Surface className="divide-y divide-border overflow-hidden">
              <div className="flex items-center gap-3 px-4 py-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
                  <HeartPulse className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-small font-semibold text-foreground">Basic vitals check</span>
                  <span className="block text-sm text-muted-foreground">BP · SpO₂ · sugar · height &amp; weight</span>
                </span>
                <span className="shrink-0 rounded-full bg-success-bg px-2.5 py-0.5 text-caption font-semibold text-success">
                  Free
                </span>
              </div>

              <button
                type="button"
                role="checkbox"
                aria-checked={requestFreeCbc}
                aria-disabled={!freeCbcAvailable}
                onClick={() => freeCbcAvailable && setWantsFreeCbc((v) => !v)}
                className={cn(
                  "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors focus-ring focus-visible:-outline-offset-2",
                  freeCbcAvailable ? "hover:bg-muted/50" : "cursor-default bg-muted/25",
                )}
              >
                <span
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-xl",
                    requestFreeCbc ? "bg-primary text-primary-foreground" : "border border-border bg-card",
                  )}
                >
                  <Drop />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-small font-semibold text-foreground">Complete Blood Count (CBC)</span>
                  <span className="block text-sm text-muted-foreground">
                    {freeCbcAvailable
                      ? `Free for the first 100 residents · ${freeCbcRemaining} left`
                      : "All 100 free CBCs are claimed — add a package below instead"}
                  </span>
                </span>
                {freeCbcAvailable && <Box checked={requestFreeCbc} />}
              </button>

              <button
                type="button"
                role="checkbox"
                aria-checked={wantsConsult}
                onClick={() => setWantsConsult((v) => !v)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-ring focus-visible:-outline-offset-2"
              >
                <span
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-xl",
                    wantsConsult ? "bg-primary text-primary-foreground" : "border border-border bg-card",
                  )}
                >
                  <Stethoscope className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-small font-semibold text-foreground">Doctor consultation &amp; digital Rx</span>
                  <span className="block text-sm text-muted-foreground">Live on Google Meet · signed e-prescription · free</span>
                </span>
                <Box checked={wantsConsult} />
              </button>
            </Surface>

            {/* Later-Half Afternoon Services: Free ECG + IV Care + Wound Care */}
            {hasAfternoonServices && (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-small font-semibold text-foreground">
                    Afternoon clinical care{" "}
                    <span className="font-normal text-muted-foreground">(later half of camp only)</span>
                  </p>
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                    <Sun className="size-3" aria-hidden />
                    3:00 – 6:00 PM only
                  </span>
                </div>

                <div className="flex items-start gap-2 rounded-xl border border-amber-200/90 bg-amber-50/70 px-3.5 py-2.5 text-xs leading-relaxed text-amber-950">
                  <Info className="mt-0.5 size-3.5 shrink-0 text-amber-700" aria-hidden />
                  <p>
                    <strong>Schedule note:</strong> Free 12-lead ECG, IV Drip / Infusion Care, and Wound Care take place
                    only in the <strong>later half of the camp (Afternoon · 3:00–6:00 PM)</strong>.
                  </p>
                </div>

                <Surface className="divide-y divide-border overflow-hidden">
                  {freeEcgItem && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={wantsFreeEcg}
                      onClick={() => setWantsFreeEcg((v) => !v)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-ring focus-visible:-outline-offset-2"
                    >
                      <span
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-xl",
                          wantsFreeEcg ? "bg-primary text-primary-foreground" : "border border-border bg-card",
                        )}
                      >
                        <Activity2 />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5 text-small font-semibold text-foreground">
                          <span>12-lead Smart ECG</span>
                          <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10.5px] font-semibold text-success">
                            Free · Worth ₹399
                          </span>
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          Later half of camp only (Afternoon · 3–6 PM)
                        </span>
                      </span>
                      <Box checked={wantsFreeEcg} />
                    </button>
                  )}

                  {ivTherapyItem && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={wantsIvTherapy}
                      onClick={() => setWantsIvTherapy((v) => !v)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-ring focus-visible:-outline-offset-2"
                    >
                      <span
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-xl",
                          wantsIvTherapy ? "bg-primary text-primary-foreground" : "border border-border bg-card text-primary",
                        )}
                      >
                        <Droplets className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5 text-small font-semibold text-foreground">
                          <span>IV Drip / Infusion Care</span>
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-900 ring-1 ring-amber-200">
                            Afternoon only
                          </span>
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          KSNC nurse assessment &amp; prescribed IV care · 3–6 PM only
                        </span>
                      </span>
                      <Box checked={wantsIvTherapy} />
                    </button>
                  )}

                  {woundCareItem && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={wantsWoundCare}
                      onClick={() => setWantsWoundCare((v) => !v)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-ring focus-visible:-outline-offset-2"
                    >
                      <span
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-xl",
                          wantsWoundCare ? "bg-primary text-primary-foreground" : "border border-border bg-card text-primary",
                        )}
                      >
                        <Bandage className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5 text-small font-semibold text-foreground">
                          <span>Wound Care &amp; Dressing</span>
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-900 ring-1 ring-amber-200">
                            Afternoon only
                          </span>
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          Sterile dressing &amp; nursing wound care · 3–6 PM only
                        </span>
                      </span>
                      <Box checked={wantsWoundCare} />
                    </button>
                  )}
                </Surface>
              </div>
            )}

            {/* Subsidized packages */}
            {packages.length > 0 && (
              <>
                <p className="pt-1 text-small font-semibold text-foreground">
                  Add a subsidized package <span className="font-normal text-muted-foreground">(optional)</span>
                </p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {packages.map((p) => {
                    const on = selectedItemIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleCatalogItem(p)}
                        className={cn(CHOICE_CARD, "flex flex-col p-3.5", chosen(on))}
                      >
                        <span className="flex w-full items-center gap-2.5">
                          <span className="min-w-0 flex-1 text-small leading-snug font-semibold text-foreground">
                            {p.name}
                          </span>
                          <span className="tabular shrink-0 text-small font-semibold text-foreground">
                            {formatINR(p.campPrice)}
                          </span>
                          <Box checked={on} round />
                        </span>
                        <span className="mt-1 block text-sm leading-snug text-muted-foreground">{p.subtitle}</span>
                        {p.savings > 0 && (
                          <span className="mt-1.5 text-sm font-medium text-success">
                            Save {formatINR(p.savings)} vs MRP
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* Individual tests, collapsed by default */}
            {tests.length > 0 && (
              <div>
                <button
                  type="button"
                  aria-expanded={testsOpen}
                  aria-controls={`${uid}-tests`}
                  onClick={() => setTestsOpen((v) => !v)}
                  className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-2.5 text-left text-small font-semibold text-foreground transition-colors hover:bg-muted/50 focus-ring"
                >
                  <span>
                    Or pick individual tests
                    <span className="font-medium text-muted-foreground"> (from {formatINR(79)})</span>
                  </span>
                  <ChevronDown
                    className={cn("size-4 shrink-0 text-muted-foreground transition-transform", testsOpen && "rotate-180")}
                    aria-hidden
                  />
                </button>
                {testsOpen && (
                  <Surface id={`${uid}-tests`} className="mt-2.5 divide-y divide-border overflow-hidden">
                    {tests.map((t) => {
                      const coveredBy = overlappingTestsByCode[t.code];
                      const on = selectedItemIds.includes(t.id) || Boolean(coveredBy);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          aria-disabled={Boolean(coveredBy)}
                          onClick={() => toggleCatalogItem(t)}
                          className={cn(
                            "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors focus-ring focus-visible:-outline-offset-2",
                            coveredBy ? "cursor-default bg-muted/25" : "hover:bg-muted/50",
                          )}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block text-small leading-snug font-semibold text-foreground">
                              {t.name}
                            </span>
                            <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">
                              {coveredBy ? "Included in your package" : t.subtitle}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-3">
                            {coveredBy ? (
                              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-caption font-semibold text-secondary-foreground">
                                Included
                              </span>
                            ) : (
                              <span className="tabular text-small font-semibold text-foreground">
                                {formatINR(t.campPrice)}
                              </span>
                            )}
                            <Box checked={on} dim={Boolean(coveredBy)} />
                          </span>
                        </button>
                      );
                    })}
                  </Surface>
                )}
              </div>
            )}

            {/* Fasting only becomes a question when a selected test actually needs it. */}
            {needsFasting && (
              <div className="rounded-2xl border border-warning/35 bg-warning-bg p-4">
                <p className="flex items-center gap-2 text-small font-semibold text-foreground">
                  <Utensils className="size-4 shrink-0 text-warning" aria-hidden />
                  One of your tests needs 8–12 hrs fasting
                </p>
                <p className="mt-0.5 text-sm text-foreground-2">Plain water is fine. How will you come?</p>
                <div className="mt-2.5 flex gap-2">
                  {([
                    { value: "fasting", label: "Fasting" },
                    { value: "after_breakfast", label: "After breakfast" },
                  ] as const).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={fastingPlan === opt.value}
                      onClick={() => setFastingPlan(opt.value)}
                      className={cn(
                        "h-10 flex-1 rounded-full border text-sm font-semibold transition-colors focus-ring",
                        fastingPlan === opt.value
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-foreground hover:bg-muted/50",
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* ---- STEP 2: when ---- */}
          <section ref={slotsSectionRef} aria-labelledby={`${uid}-when`} className="space-y-3">
            <div id={`${uid}-when`}>
              <StepHead n={2} title="Pick your time" hint="30-min slots" />
            </div>

            {groupedSlots.length === 0 ? (
              <Surface className="p-4 text-small text-muted-foreground">
                Slots open shortly — check back soon or walk in on the day.
              </Surface>
            ) : (
              groupedSlots.map((group) => (
                <div key={group.label}>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-muted-foreground">
                      {group.label} <span className="font-normal">· {group.window}</span>
                    </p>
                    {group.isAfternoon && (
                      <span className="rounded-full bg-aqua px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                        ECG, IV &amp; Wound Care available
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {group.items.map((slot) => {
                      const disabled = Boolean(slotStatusById.get(slot.id));
                      const on = effectiveSlotId === slot.id && !disabled;
                      return (
                        <button
                          key={slot.id}
                          type="button"
                          aria-pressed={on}
                          disabled={disabled}
                          onClick={() => handleSelectSlot(slot)}
                          className={cn(
                            "flex min-h-14 flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-colors focus-ring",
                            disabled
                              ? "cursor-not-allowed border-border bg-muted/40 text-muted-foreground"
                              : on
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-card text-foreground hover:border-primary/40",
                          )}
                        >
                          <span className="text-small font-semibold">{formatClock(slot.startTime)}</span>
                          <span className={cn("text-caption", on ? "text-primary-foreground/80" : "text-muted-foreground")}>
                            {disabled ? "Full" : `${slot.remaining} left`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}

            {selectedMorningWithAfternoonService && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300/80 bg-amber-50/80 px-4 py-3 text-xs leading-relaxed text-amber-950">
                <Sun className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
                <p>
                  <strong>Two-part visit heads-up:</strong> Your morning slot covers vitals &amp; blood collection.{" "}
                  <strong>{selectedAfternoonServices.join(", ")}</strong> run only in the{" "}
                  <strong>Afternoon session (3:00–6:00 PM)</strong> — simply walk back in during the afternoon with the
                  same Camp Pass!
                </p>
              </div>
            )}

            <p className="text-sm text-muted-foreground">
              Slots just keep the queue short. Arrive early and we&apos;ll take you if the desk is free.
            </p>
          </section>

          {/* ---- STEP 3: Sign in with Google (endowment lock) -> Auto-filled Details ---- */}
          <section
            id="register-details"
            ref={detailsSectionRef}
            aria-labelledby={`${uid}-who`}
            className="scroll-mt-24 space-y-3"
          >
            <div id={`${uid}-who`}>
              <StepHead
                n={3}
                title={isSignedInCustomer ? "Confirm your details" : "Sign in to lock your slot"}
                hint={isSignedInCustomer ? "auto-filled from your account" : "takes 5 seconds"}
              />
            </div>

            {authLoading ? (
              <Surface className="space-y-3 p-5">
                <Skeleton className="h-6 w-52" />
                <Skeleton className="h-12 w-full rounded-full" />
              </Surface>
            ) : isStaffUser ? (
              <Surface className="space-y-3 border-warning/40 bg-warning-bg p-5">
                <p className="text-small font-semibold text-foreground">
                  Signed in with a Nivar staff account ({user?.role})
                </p>
                <p className="text-sm text-foreground-2">
                  Patient camp slots require a resident Google account. Sign out of staff mode to register as a
                  resident, or use Camp Desk to register walk-ins.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => logout()}
                    className="h-10 rounded-full px-4 text-sm font-semibold"
                  >
                    Sign out of staff account
                  </Button>
                  <Link
                    href="/camp-desk"
                    className="inline-flex h-10 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
                  >
                    Open Camp Desk
                  </Link>
                </div>
              </Surface>
            ) : !isSignedInCustomer ? (
              /* Psychologically optimal Endowment-Effect Google Sign-In Gate right before slot confirmation */
              <Surface className="overflow-hidden border-primary/25 p-5 sm:p-6">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-aqua px-3 py-1 text-xs font-semibold text-primary">
                    <Lock className="size-3" aria-hidden />
                    {slotDisplayLabel ? `Ready to lock ${slotDisplayLabel} IST` : "Pick a slot above to lock"}
                  </span>
                  <span className="rounded-full bg-success-bg px-2.5 py-1 text-xs font-semibold text-success">
                    ₹0 online · Pay at desk
                  </span>
                </div>

                <h3 className="mt-3.5 font-display text-xl font-semibold text-foreground">
                  {slotDisplayLabel
                    ? `Continue with Google to lock your ${formatClock(selectedSlot!.startTime)} slot`
                    : "Continue with Google to reserve your camp slot"}
                </h3>
                <p className="mt-1.5 text-small text-foreground-2">
                  Your selected tests and time slot stay saved right here. Google sign-in auto-fills your name &amp;
                  email and keeps your Digital QR Pass, doctor prescriptions, ECG, and lab reports private.
                </p>

                <button
                  type="button"
                  disabled={googlePending}
                  aria-busy={googlePending}
                  onClick={() => void handleContinueWithGoogle()}
                  className="mt-5 inline-flex h-13 w-full items-center justify-center gap-3 rounded-full bg-primary px-6 text-base font-semibold text-primary-foreground shadow-sm transition-colors outline-none hover:bg-primary/92 focus-ring disabled:opacity-60"
                >
                  {googlePending ? (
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
                      <ArrowRight className="size-4" aria-hidden />
                    </>
                  )}
                </button>

                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="size-3.5 text-primary" aria-hidden />
                    Zero medical data shared with Google
                  </span>
                  <span>Mobile number confirmed right after sign-in</span>
                </div>
              </Surface>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-success/30 bg-success-bg/60 px-4 py-2.5 text-xs text-foreground">
                  <span className="flex items-center gap-2 font-medium">
                    <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
                    Signed in as <strong>{user?.name || user?.email || "Resident"}</strong>
                    {user?.email ? <span className="hidden text-muted-foreground sm:inline">({user.email})</span> : null}
                  </span>
                  <span className="font-semibold text-success">Auto-filled</span>
                </div>

                <Surface className="space-y-4 p-4">
                  <div>
                    <label htmlFor={`${uid}-name`} className={fieldLabelClass}>
                      Full name
                    </label>
                    <Input
                      id={`${uid}-name`}
                      value={patientName}
                      onChange={(e) => setNameTyped(e.target.value)}
                      autoComplete="name"
                      placeholder="As you'd like it on your report"
                      className={cn(inputClass, "mt-1.5")}
                    />
                  </div>

                  <div className="grid grid-cols-[6.5rem_1fr] gap-3">
                    <div>
                      <label htmlFor={`${uid}-age`} className={fieldLabelClass}>
                        Age
                      </label>
                      <Input
                        id={`${uid}-age`}
                        value={patientAge}
                        onChange={(e) => setAgeTyped(e.target.value.replace(/\D/g, "").slice(0, 3))}
                        inputMode="numeric"
                        className={cn(inputClass, "mt-1.5")}
                      />
                    </div>
                    <div>
                      <span className={fieldLabelClass}>Gender</span>
                      <div className="mt-1.5 flex gap-2">
                        {GENDER_OPTIONS.map((g) => (
                          <button
                            key={g.value}
                            type="button"
                            aria-pressed={patientGender === g.value}
                            onClick={() => setGenderChosen(g.value)}
                            className={cn(
                              "h-12 flex-1 rounded-xl border text-sm font-semibold transition-colors focus-ring",
                              patientGender === g.value
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-card text-foreground hover:bg-muted/50",
                            )}
                          >
                            {g.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label htmlFor={`${uid}-phone`} className={fieldLabelClass}>
                      Mobile number
                    </label>
                    <Input
                      id={`${uid}-phone`}
                      value={phone}
                      onChange={(e) => setPhoneTyped(e.target.value.replace(/\D/g, "").slice(0, 10))}
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="10-digit mobile"
                      className={cn(inputClass, "mt-1.5")}
                    />
                    <p className="mt-1 text-sm text-muted-foreground">
                      Your report link and WhatsApp camp pass updates come here.
                    </p>
                  </div>

                  <div>
                    <label htmlFor={`${uid}-email`} className={fieldLabelClass}>
                      Email <span className="font-normal text-muted-foreground">(optional)</span>
                    </label>
                    <Input
                      id={`${uid}-email`}
                      value={email}
                      onChange={(e) => setEmailTyped(e.target.value)}
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      className={cn(inputClass, "mt-1.5")}
                    />
                  </div>

                  <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-muted/40 p-3">
                    <input
                      type="checkbox"
                      checked={wantsHomeVisits}
                      onChange={(e) => setWantsHomeVisits(e.target.checked)}
                      className="mt-0.5 size-4.5 shrink-0 accent-primary"
                    />
                    <span className="text-sm text-foreground-2">
                      Tell me when Nivar nurse-at-home visits open in my area.
                    </span>
                  </label>
                </Surface>

                <p className="text-sm text-muted-foreground">
                  We ask for your flat number at the desk when you arrive — nothing more needed now.
                </p>
              </>
            )}
          </section>

          {duplicatePass && (
            <div className="rounded-2xl border border-warning/35 bg-warning-bg p-4">
              <p className="text-small font-semibold text-foreground">
                {duplicatePass.patientName} is already registered
              </p>
              <p className="mt-0.5 text-sm text-foreground-2">
                Booking ID <span className="font-mono font-semibold">{duplicatePass.bookingCode}</span>
                {duplicatePass.slotLabel ? ` · ${duplicatePass.slotLabel}` : ""}. One free CBC per mobile number.
              </p>
              <Link
                href={`/app/camp/${duplicatePass.id}`}
                className="mt-2.5 inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground focus-ring"
              >
                Open that pass
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          )}

          {formError && (
            <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-small font-medium text-destructive">
              {formError}
            </p>
          )}

          {/* Desktop confirm. On phones the sticky bar below carries it. */}
          <div className="hidden sm:block">
            <SummaryAndConfirm
              payableTotal={payableTotal}
              totalSavings={totalSavings}
              drawsBlood={drawsBlood}
              slotLabel={slotDisplayLabel}
              submitting={submitting || googlePending}
              isWalkInMode={isWalkInMode}
              isSignedIn={isSignedInCustomer}
              disabled={isStaffUser}
            />
          </div>
        </form>
      </div>

      {/* Mobile sticky confirm: the total and the action always in reach. */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
        <SummaryAndConfirm
          payableTotal={payableTotal}
          totalSavings={totalSavings}
          drawsBlood={drawsBlood}
          slotLabel={slotDisplayLabel}
          submitting={submitting || googlePending}
          isWalkInMode={isWalkInMode}
          isSignedIn={isSignedInCustomer}
          disabled={isStaffUser}
          compact
          onConfirm={handleSubmit}
        />
      </div>
    </AdaptivePatientShell>
  );
}

/** The total the resident pays at the desk, plus the confirm / Google sign-in action. */
function SummaryAndConfirm({
  payableTotal,
  totalSavings,
  drawsBlood,
  slotLabel,
  submitting,
  isWalkInMode,
  isSignedIn,
  disabled,
  compact,
  onConfirm,
}: {
  payableTotal: number;
  totalSavings: number;
  drawsBlood: boolean;
  slotLabel: string | null;
  submitting: boolean;
  isWalkInMode: boolean;
  isSignedIn: boolean;
  disabled?: boolean;
  compact?: boolean;
  onConfirm?: (e?: React.FormEvent) => void;
}) {
  return (
    <div className={cn("flex items-center gap-3", !compact && "rounded-2xl border border-border bg-card p-4")}>
      <div className="min-w-0 flex-1">
        <p className="tabular truncate text-base font-semibold text-foreground">
          {payableTotal > 0 ? `${formatINR(payableTotal)} at the desk` : "Nothing to pay"}
        </p>
        <p className="truncate text-sm text-muted-foreground">
          {slotLabel ?? "Pick a slot"} · {drawsBlood ? "blood draw" : "vitals only"}
          {totalSavings > 0 && <span className="font-medium text-success"> · save {formatINR(totalSavings)}</span>}
        </p>
      </div>
      <Button
        type={onConfirm ? "button" : "submit"}
        onClick={onConfirm}
        disabled={submitting || disabled}
        className="h-12 shrink-0 rounded-full px-5 text-small font-semibold"
      >
        {submitting ? (
          isSignedIn ? "Confirming…" : "Connecting…"
        ) : !isSignedIn ? (
          <>
            <span className="grid size-5 place-items-center rounded-full bg-white">
              <GoogleMark className="size-3.5" />
            </span>
            <span>{compact ? "Google Sign-In" : "Continue with Google"}</span>
          </>
        ) : isWalkInMode ? (
          "Register at desk"
        ) : (
          "Confirm slot"
        )}
        {!submitting && <ArrowRight className="size-4" aria-hidden />}
      </Button>
    </div>
  );
}

/** A square tick box, or a round one for the package cards. */
function Box({ checked, round, dim }: { checked: boolean; round?: boolean; dim?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center border-2 transition-colors",
        round ? "size-6 rounded-full" : "size-5 rounded-md",
        checked ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card",
        dim && "opacity-50",
      )}
    >
      {checked && <Check className={round ? "size-3.5" : "size-3"} strokeWidth={3.5} />}
    </span>
  );
}

/** ECG trace glyph — the one icon lucide has no good match for. */
function Activity2() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className="size-4">
      <path
        d="M2 12h3l2-5 3 10 3-7 2 2h7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Blood-drop glyph for the CBC row. */
function Drop() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className="size-4">
      <path
        d="M12 3s6 6.5 6 10.5a6 6 0 0 1-12 0C6 9.5 12 3 12 3Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
