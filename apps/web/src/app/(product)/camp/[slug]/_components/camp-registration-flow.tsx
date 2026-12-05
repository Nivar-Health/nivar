"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  Copy,
  Download,
  HeartPulse,
  Info,
  LoaderCircle,
  MapPin,
  MessageCircle,
  QrCode,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  TestTubeDiagonal,
  UserPlus,
  Users,
  Utensils,
} from "lucide-react";
import { toast } from "sonner";
import { AdaptivePatientShell } from "@/components/app-shell";
import { FreeVitalsImportance } from "@/components/camp/free-vitals-importance";
import { LiveDoctorConsultShowcase } from "@/components/camp/live-doctor-consult-showcase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  trackCampAddonToggled,
  trackCampConsultChoice,
  trackCampPageViewed,
  trackCampRegistrationConfirmed,
  trackCampSlotSelected,
  trackHomeVisitWaitlistJoined,
} from "@/lib/analytics";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  findOverlappingCatalogTestCodes,
  formatCampQrPayload,
  type CampCatalogItemDto,
  type CampFastingPlan,
  type CampFreeCbcMode,
  type CampPublicDto,
  type CampSlotDto,
  type PatientCampRegistrationDto,
} from "@/lib/camp-types";
import { formatINR, formatPhone } from "@/lib/format";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import { generateQrDataUri } from "@/lib/qr";
import { SITE } from "@/lib/site-facts";
import type { Gender } from "@/lib/types";
import { cn } from "@/lib/utils";
import { istParts } from "@/server/time";
import { fieldErrorClass, fieldLabelClass, inputClass } from "@/app/(product)/app/_components/address-form";
import { ErrorState, GENDER_LABEL, Surface, ageFromDob } from "@/app/(product)/app/_components/shared";
import { InlineOtp } from "@/app/(product)/book/_components/inline-otp";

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

const GENDER_OPTIONS: Array<{ value: Gender; label: string }> = [
  { value: "male", label: GENDER_LABEL.male },
  { value: "female", label: GENDER_LABEL.female },
  { value: "other", label: GENDER_LABEL.other },
];

const FASTING_PLANS: Array<{ value: CampFastingPlan; label: string; hint: string }> = [
  { value: "fasting", label: "Fasting (10–12 hrs)", hint: "Plain water only" },
  { value: "after_breakfast", label: "After breakfast", hint: "Non-fasting tests" },
  { value: "not_sure", label: "Not sure yet", hint: "Decide later" },
];

const SOURCE_OPTIONS = [
  { value: "rwa_whatsapp", label: "Society WhatsApp" },
  { value: "mygate", label: "MyGate / App" },
  { value: "lobby_poster_qr", label: "Lobby Poster" },
  { value: "neighbor_referral", label: "Neighbor / Friend" },
] as const;

const HOME_VISIT_INTEREST_OPTIONS = [
  "Senior & parent check-ups",
  "Smart ECG at home",
  "Home blood collection",
  "Injections & wound care",
] as const;

function formatClock(hhmm: string): string {
  const [hRaw, mRaw] = (hhmm || "").split(":");
  const h = Number(hRaw);
  const m = Number(mRaw || 0);
  if (!Number.isFinite(h)) return hhmm;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const period = h >= 12 ? "PM" : "AM";
  return m ? `${h12}:${String(m).padStart(2, "0")} ${period}` : `${h12}:00 ${period}`;
}

function slotHour(startTime: string): number {
  const h = Number((startTime || "0").split(":")[0]);
  return Number.isFinite(h) ? h : 7;
}

function parseTimeMinutes(hhmm: string): number {
  const [hRaw, mRaw] = (hhmm || "0:0").split(":");
  const h = Number(hRaw);
  const m = Number(mRaw || 0);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function isCampSlotPast(slot: CampSlotDto, dateTbd: boolean, nowIst: { date: string; minutes: number }): boolean {
  if (dateTbd || !slot.slotDate) return false;
  if (slot.slotDate < nowIst.date) return true;
  if (slot.slotDate > nowIst.date) return false;
  const endMin = parseTimeMinutes(slot.endTime);
  return endMin > 0 && endMin <= nowIst.minutes;
}

function isCampSlotCurrentWindow(slot: CampSlotDto, dateTbd: boolean, nowIst: { date: string; minutes: number }): boolean {
  if (dateTbd || !slot.slotDate || slot.slotDate !== nowIst.date) return false;
  const startMin = parseTimeMinutes(slot.startTime);
  const endMin = parseTimeMinutes(slot.endTime);
  return nowIst.minutes >= startMin && nowIst.minutes < endMin;
}

function getFreeCbcScarcity(
  freeCbcRemaining: number,
  freeCbcQuota: number,
  freeCbcMode: CampFreeCbcMode,
): {
  tier: "unlimited" | "plenty" | "filling" | "final" | "exhausted";
  heroPill: string;
  meterTitle: string;
  meterCount: string;
  meterCopy: string;
  barClass: string;
  barPct: number;
} {
  if (freeCbcMode === "unlimited") {
    return {
      tier: "unlimited",
      heroPill: "Complimentary CBC · Open for All Residents",
      meterTitle: "Complimentary CBC Blood Test",
      meterCount: "Open for all",
      meterCopy:
        "Every registered resident receives a Free Complete Blood Count (1 per mobile number), Free 5-Parameter Vitals & Free Live Nivar Doctor Consultation.",
      barClass: "bg-trace",
      barPct: 100,
    };
  }

  const pctRemaining = freeCbcQuota > 0 ? Math.min(100, Math.round((freeCbcRemaining / freeCbcQuota) * 100)) : 0;

  if (freeCbcRemaining > 30) {
    return {
      tier: "plenty",
      heroPill: `${freeCbcRemaining} of ${freeCbcQuota} Free CBC spots left`,
      meterTitle: `${freeCbcQuota} Free CBC Blood Tests (FCFS)`,
      meterCount: `${freeCbcRemaining}/${freeCbcQuota} left`,
      meterCopy: `First ${freeCbcQuota} residents receive a complimentary Complete Blood Count (1 per mobile number). Free 5-Parameter Vitals & Free Doctor Consult are open for all residents.`,
      barClass: "bg-trace",
      barPct: Math.max(8, pctRemaining),
    };
  }

  if (freeCbcRemaining >= 11) {
    return {
      tier: "filling",
      heroPill: `Filling steadily · ${freeCbcRemaining} of ${freeCbcQuota} Free CBC left`,
      meterTitle: `Free CBC Quota Filling Steadily`,
      meterCount: `${freeCbcRemaining}/${freeCbcQuota} left`,
      meterCopy: `Slots are filling steadily across towers — reserve your 30-min window to lock in a complimentary CBC alongside Free 5-Parameter Vitals & Free Doctor Consult.`,
      barClass: "bg-marigold",
      barPct: Math.max(10, pctRemaining),
    };
  }

  if (freeCbcRemaining >= 1) {
    return {
      tier: "final",
      heroPill: `Final ${freeCbcRemaining} Free CBC spot${freeCbcRemaining === 1 ? "" : "s"} remaining`,
      meterTitle: `Final Complimentary CBC Spots`,
      meterCount: `${freeCbcRemaining} left`,
      meterCopy: `Only ${freeCbcRemaining} complimentary CBC spot${freeCbcRemaining === 1 ? "" : "s"} remaining out of ${freeCbcQuota}. Even after CBC fills, Free 5-Parameter Vitals & Free Doctor Consult stay open for every resident.`,
      barClass: "bg-marigold",
      barPct: Math.max(6, pctRemaining),
    };
  }

  return {
    tier: "exhausted",
    heroPill: "Free Vitals, Doctor Consult & Subsidized Panels Open",
    meterTitle: "Complimentary CBC Quota Reached",
    meterCount: "0 left",
    meterCopy:
      "All complimentary CBC slots are booked — no worries! Your Free 5-Parameter Vitals Check (BP, SpO₂, Instant Sugar, Weight & Height + BMI), Free Live Doctor Consult, and heavily subsidized packages are still waiting for you.",
    barClass: "bg-white/35",
    barPct: 100,
  };
}

function formatCampDateIst(iso: string | null | undefined): string {
  const clean = (iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return "";
  const d = new Date(`${clean}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return clean;
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(d);
}

function downloadCampCalendarIcs(reg: PatientCampRegistrationDto) {
  const datePart = (reg.bookedSlot?.slotDate || reg.campDate || "").slice(0, 10).replace(/-/g, "");
  if (datePart.length !== 8) return;
  const startRaw = (reg.bookedSlot?.startTime || "07:00").replace(/:/g, "").slice(0, 4).padEnd(4, "0");
  const endRaw = (reg.bookedSlot?.endTime || "07:30").replace(/:/g, "").slice(0, 4).padEnd(4, "0");
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nivar Health//Society Health Camp//EN",
    "BEGIN:VEVENT",
    `UID:${reg.bookingCode}@nivarhealth.com`,
    `DTSTART;TZID=Asia/Kolkata:${datePart}T${startRaw}00`,
    `DTEND;TZID=Asia/Kolkata:${datePart}T${endRaw}00`,
    `SUMMARY:Nivar Health Camp · ${reg.societyName} (${reg.bookingCode})`,
    `LOCATION:${reg.venue}`,
    `DESCRIPTION:Booking ID: ${reg.bookingCode}\\nCustomer ID: ${reg.customerCode}\\nShow your Digital Camp Pass QR at the Nivar canopy desk.`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Nivar-Camp-${reg.bookingCode}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export function CampRegistrationFlow({ slug }: { slug: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const { user } = useAuth();
  const uid = useId();

  const isWalkInMode = search.get("mode") === "walkin";
  const urlSource = search.get("src") || search.get("utm_source") || "";
  const urlUtmSource = search.get("utm_source");
  const urlUtmMedium = search.get("utm_medium");
  const urlUtmCampaign = search.get("utm_campaign");

  const [data, setData] = useState<CampDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [campNonce, setCampNonce] = useState(0);

  // Registration selections
  const [wantsConsult, setWantsConsult] = useState<boolean>(true);
  const [bookingIntent, setBookingIntent] = useState<"with_blood" | "vitals_only">("with_blood");
  const [wantsFreeEcg, setWantsFreeEcg] = useState<boolean>(false);
  const [catalogTab, setCatalogTab] = useState<"packages" | "tests">("packages");
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [fastingPlan, setFastingPlan] = useState<CampFastingPlan>("not_sure");

  // Resident details (pre-filled cleanly from auth profile where available)
  const [nameTyped, setNameTyped] = useState<string | null>(null);
  const [ageTyped, setAgeTyped] = useState<string | null>(null);
  const [genderChosen, setGenderChosen] = useState<Gender | null>(null);
  const [phoneTyped, setPhoneTyped] = useState<string | null>(null);
  const [emailTyped, setEmailTyped] = useState<string | null>(null);
  const [towerBlock, setTowerBlock] = useState<string>("");
  const [flatNumber, setFlatNumber] = useState<string>("");
  const [sourceChoice, setSourceChoice] = useState<string>(urlSource || "rwa_whatsapp");
  const [wantsHomeVisits, setWantsHomeVisits] = useState<boolean>(true);
  const [homeVisitInterests, setHomeVisitInterests] = useState<string[]>(["Senior & parent check-ups"]);
  const [whatsappOptIn, setWhatsappOptIn] = useState<boolean>(true);

  // Optional inline OTP verification drawer for guests who want to sign in before confirming
  const [showInlineOtp, setShowInlineOtp] = useState(false);

  // Family member mode (allows registering a second person on the same device with their mobile)
  const [familyMemberMode, setFamilyMemberMode] = useState(false);

  // Submission / errors / confirmed guest pass
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicatePass, setDuplicatePass] = useState<DuplicatePassSummary | null>(null);
  const [confirmedGuestPass, setConfirmedGuestPass] = useState<PatientCampRegistrationDto | null>(null);

  const trackedViewRef = useRef(false);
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
        if (!controller.signal.aborted) {
          setLoadError(errorMessage(err, "Couldn't load camp details right now."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [campNonce, slug, urlSource, user]);

  const refreshCamp = (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setCampNonce((n) => n + 1);
  };

  const isSignedInCustomer = Boolean(user && user.role === "customer");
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
  const freeCbcMode: CampFreeCbcMode = camp?.freeCbcMode ?? "capped_fcfs";
  const freeCbcAvailable = freeCbcMode === "unlimited" || freeCbcRemaining > 0;
  const isVitalsOnlySelection = bookingIntent === "vitals_only";

  const subsidizedPackages = useMemo(
    () => catalog.filter((item) => item.itemType === "subsidized_package" && item.isActive),
    [catalog],
  );
  const subsidizedTests = useMemo(
    () => catalog.filter((item) => item.itemType === "subsidized_test" && item.isActive),
    [catalog],
  );
  const freeEcgItem = useMemo(
    () => catalog.find((item) => item.code === "FREE_ECG" && item.isActive) ?? null,
    [catalog],
  );
  const activeSelectedIds = useMemo(
    () => (isVitalsOnlySelection ? [] : selectedItemIds),
    [isVitalsOnlySelection, selectedItemIds],
  );
  const finalCatalogItemIds = useMemo(
    () => [
      ...activeSelectedIds,
      ...(wantsFreeEcg && freeEcgItem ? [freeEcgItem.id] : []),
    ],
    [activeSelectedIds, wantsFreeEcg, freeEcgItem],
  );
  const overlappingTestsByCode = useMemo(
    () => findOverlappingCatalogTestCodes(activeSelectedIds, catalog),
    [activeSelectedIds, catalog],
  );
  const selectedItems = useMemo(
    () => catalog.filter((item) => activeSelectedIds.includes(item.id)),
    [catalog, activeSelectedIds],
  );

  // Evaluate past & current 30-min slots in IST so past camp-day slots are disabled
  const slotStatusById = useMemo(() => {
    const nowIst = istParts();
    const dateTbd = camp?.dateTbd ?? true;
    const map = new Map<string, { isPast: boolean; isCurrent: boolean; isDisabled: boolean }>();
    for (const slot of slots) {
      const isPast = isCampSlotPast(slot, dateTbd, nowIst);
      const isCurrent = !isPast && isCampSlotCurrentWindow(slot, dateTbd, nowIst);
      const isDisabled = isPast || slot.isFull || slot.remaining <= 0;
      map.set(slot.id, { isPast, isCurrent, isDisabled });
    }
    return map;
  }, [slots, camp?.dateTbd]);

  const suggestedWalkInSlotId = useMemo(() => {
    if (!isWalkInMode) return null;
    const currentOpen = slots.find((s) => {
      const meta = slotStatusById.get(s.id);
      return meta && meta.isCurrent && !meta.isDisabled;
    });
    if (currentOpen) return currentOpen.id;
    const nextOpen = slots.find((s) => !slotStatusById.get(s.id)?.isDisabled);
    return nextOpen?.id ?? null;
  }, [isWalkInMode, slots, slotStatusById]);

  const effectiveSlotId = selectedSlotId ?? suggestedWalkInSlotId;

  const selectedSlot = useMemo(
    () => slots.find((s) => s.id === effectiveSlotId) ?? null,
    [slots, effectiveSlotId],
  );

  const deskPayableTotal = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.campPrice, 0),
    [selectedItems],
  );
  const totalSavings = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.savings, 0),
    [selectedItems],
  );
  const anySelectedRequiresFasting = useMemo(
    () => !isVitalsOnlySelection && selectedItems.some((item) => item.requiresFasting),
    [isVitalsOnlySelection, selectedItems],
  );

  const groupedSlots = useMemo(() => {
    const groups: Array<{ label: string; items: CampSlotDto[] }> = [
      { label: "Early Morning (7:00 – 9:00 AM)", items: [] },
      { label: "Morning (9:00 AM – 12:00 PM)", items: [] },
      { label: "Afternoon (12:00 – 5:00 PM)", items: [] },
    ];
    for (const slot of slots) {
      const h = slotHour(slot.startTime);
      if (h < 9) groups[0].items.push(slot);
      else if (h < 12) groups[1].items.push(slot);
      else groups[2].items.push(slot);
    }
    return groups.filter((g) => g.items.length > 0);
  }, [slots]);

  const handleSelectBookingIntent = (next: "with_blood" | "vitals_only") => {
    setBookingIntent(next);
    if (next === "vitals_only") {
      setSelectedItemIds([]);
    }
  };

  const toggleCatalogItem = (item: CampCatalogItemDto) => {
    if (item.itemType === "subsidized_test" && overlappingTestsByCode[item.code]) {
      return;
    }
    if (bookingIntent === "vitals_only") {
      setBookingIntent("with_blood");
    }
    const already = selectedItemIds.includes(item.id);
    if (already) {
      setSelectedItemIds((cur) => cur.filter((id) => id !== item.id));
    } else {
      const nextIds = [...selectedItemIds, item.id];
      if (item.itemType === "subsidized_package") {
        const nextOverlaps = findOverlappingCatalogTestCodes(nextIds, catalog);
        const overlappingCodes = new Set(Object.keys(nextOverlaps));
        const catalogById = new Map(catalog.map((c) => [c.id, c]));
        const removedNames: string[] = [];
        const cleaned = nextIds.filter((id) => {
          const entry = catalogById.get(id);
          if (entry && entry.itemType === "subsidized_test" && overlappingCodes.has(entry.code)) {
            removedNames.push(entry.name);
            return false;
          }
          return true;
        });
        setSelectedItemIds(cleaned);
        if (removedNames.length > 0) {
          toast.info(`Already included in ${item.name}`, {
            description: `Removed duplicate individual test${removedNames.length > 1 ? "s" : ""}: ${removedNames.join(", ")}`,
          });
        }
      } else {
        setSelectedItemIds(nextIds);
      }
    }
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

  const toggleFreeEcg = () => {
    const next = !wantsFreeEcg;
    setWantsFreeEcg(next);
    if (camp && freeEcgItem) {
      trackCampAddonToggled({
        campSlug: camp.slug,
        itemCode: freeEcgItem.code,
        itemType: freeEcgItem.itemType,
        selected: next,
        priceInr: 0,
      });
    }
  };

  const handleSelectConsult = (next: boolean) => {
    setWantsConsult(next);
    if (camp) trackCampConsultChoice({ campSlug: camp.slug, wantsConsult: next });
  };

  const handleSelectSlot = (slot: CampSlotDto) => {
    const meta = slotStatusById.get(slot.id);
    if (meta?.isDisabled || slot.isFull || slot.remaining <= 0) return;
    setSelectedSlotId(slot.id);
    setFormError(null);
    if (camp) {
      trackCampSlotSelected({
        campSlug: camp.slug,
        slotLabel: slot.label,
        spotsRemaining: slot.remaining,
      });
    }
  };

  const startFamilyMemberForm = () => {
    setFamilyMemberMode(true);
    setConfirmedGuestPass(null);
    setDuplicatePass(null);
    setNameTyped("");
    setAgeTyped("");
    setGenderChosen(null);
    setPhoneTyped("");
    setEmailTyped("");
    setSelectedItemIds([]);
    setWantsFreeEcg(false);
    setSelectedSlotId(null);
    setFormError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!camp || submitting) return;

    setFormError(null);
    setDuplicatePass(null);

    if (!effectiveSlotId || slotStatusById.get(effectiveSlotId)?.isDisabled) {
      setFormError("Please pick an available 30-minute time slot before confirming.");
      slotsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    const trimmedName = patientName.trim();
    if (trimmedName.length < 2) {
      setFormError("Enter the resident's full name.");
      detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const ageNum = Number(patientAge);
    if (!patientAge.trim() || !Number.isInteger(ageNum) || ageNum < 1 || ageNum > 120) {
      setFormError("Enter a valid age in years (1–120).");
      detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (!patientGender) {
      setFormError("Select gender (required for accurate lab reference ranges).");
      detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (!towerBlock.trim()) {
      setFormError(`Select or enter your Tower / Block in ${camp.society.name}.`);
      detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (!flatNumber.trim()) {
      setFormError("Enter your Flat number.");
      detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const phoneCheck = checkPhone(phone);
    if (!phoneCheck.ok) {
      setFormError(phoneCheck.message);
      detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    setSubmitting(true);
    try {
      const resolvedSource = urlSource || (isWalkInMode ? "canopy_walk_in_qr" : sourceChoice || "pre_reg_link");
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
        towerBlock: towerBlock.trim(),
        flatNumber: flatNumber.trim(),
        isWalkIn: isWalkInMode,
        requestFreeCbc: !isVitalsOnlySelection && freeCbcAvailable,
        allowPaidFallback: false,
        wantsPreTestDoctorConsult: wantsConsult,
        fastingPlan,
        catalogItemIds: finalCatalogItemIds,
        source: resolvedSource,
        utmSource: urlUtmSource,
        utmMedium: urlUtmMedium,
        utmCampaign: urlUtmCampaign,
        wantsHomeVisitLaunchNotify: wantsHomeVisits,
        homeVisitInterests: wantsHomeVisits ? homeVisitInterests : [],
        whatsappOptIn,
        emailOptIn: Boolean(email.trim()),
      });

      trackCampRegistrationConfirmed({
        campSlug: camp.slug,
        wantsConsult,
        freeCbcClaimed: res.registration.freeCbcGranted,
        addonCount: isVitalsOnlySelection ? 0 : activeSelectedIds.length,
        totalInr: res.registration.totalAmount,
        source: resolvedSource,
        waitlistOptIn: wantsHomeVisits,
      });
      if (wantsHomeVisits) {
        trackHomeVisitWaitlistJoined({
          surface: "camp_registration",
          campSlug: camp.slug,
          interestCount: homeVisitInterests.length,
        });
      }

      toast.success(`Camp slot confirmed! Booking ID ${res.registration.bookingCode}`, {
        description: res.registration.bookedSlot
          ? `${res.registration.bookedSlot.label} IST · Show your pass at the Nivar desk.`
          : "Show your Digital Camp Pass at the Nivar desk.",
      });

      // Signed-in customer registering for self -> jump straight to live authenticated Digital Camp Pass
      if (isSignedInCustomer && !familyMemberMode) {
        router.replace(`/app/camp/${res.registration.id}`);
        return;
      }

      // Guest or family-member flow -> render the full Digital Camp Pass + QR immediately in place
      setConfirmedGuestPass(res.registration);
      refreshCamp(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "slot_full") {
          setSelectedSlotId(null);
          refreshCamp(false);
          toast.error("That 30-min slot just filled up", {
            description: "Your details are still saved — please choose another available slot.",
          });
          setFormError("That 30-minute slot just reached its 5-resident cap. Please pick another time above.");
          slotsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        }
        if (err.code === "free_cbc_already_claimed") {
          const payload = err.data as
            | { error?: { details?: { existingRegistration?: DuplicatePassSummary } } }
            | undefined;
          const existingReg = payload?.error?.details?.existingRegistration;
          if (existingReg) {
            setDuplicatePass(existingReg);
          }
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
      <AdaptivePatientShell maxWidth="6xl" guestBadge="Society Health Camp">
        <div className="space-y-6">
          <Skeleton className="h-56 w-full rounded-3xl" />
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
            <div className="space-y-4">
              <Skeleton className="h-48 rounded-2xl" />
              <Skeleton className="h-56 rounded-2xl" />
            </div>
            <Skeleton className="hidden h-72 rounded-2xl lg:block" />
          </div>
        </div>
      </AdaptivePatientShell>
    );
  }

  if (loadError || !camp) {
    return (
      <AdaptivePatientShell maxWidth="5xl" guestBadge="Society Health Camp">
        <ErrorState
          title="Couldn't load this society health camp"
          message={loadError ?? "This camp link may have moved."}
          onRetry={() => refreshCamp(true)}
        />
      </AdaptivePatientShell>
    );
  }

  // Confirmed Guest / Family Digital Camp Pass screen
  if (confirmedGuestPass) {
    const qrUri = generateQrDataUri(
      confirmedGuestPass.qrPayload || formatCampQrPayload(confirmedGuestPass.bookingCode, confirmedGuestPass.passCodeShort),
      { size: 220, darkColor: "#013A48", lightColor: "#FFFFFF" },
    );

    return (
      <AdaptivePatientShell maxWidth="5xl" guestBadge={`${camp.society.name} · Camp Pass`}>
        <div className="mx-auto max-w-2xl space-y-6 animate-fade-up">
          <div className="flex items-start gap-3 rounded-2xl border border-success/30 bg-success-bg p-4 text-sm text-foreground">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
            <div>
              <p className="font-semibold text-success">Pre-Registration Confirmed!</p>
              <p className="mt-0.5 text-foreground-2">
                We&apos;ve sent your confirmation to {formatPhone(confirmedGuestPass.phone)}
                {confirmedGuestPass.email ? ` and ${confirmedGuestPass.email}` : ""}. Save or screenshot your Digital
                Camp Pass below for instant check-in at the Nivar canopy.
              </p>
            </div>
          </div>

          <section className="theme-pine overflow-hidden rounded-[1.75rem] bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_58%,#012B36_100%)] p-6 text-white shadow-soft">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-mint-glow">
                <Check className="size-3.5" strokeWidth={2.75} aria-hidden />
                Confirmed Camp Pass
              </span>
              <span className="text-xs font-medium text-on-pine-2">{confirmedGuestPass.societyName}</span>
            </div>

            <div className="mt-5 flex flex-col items-center gap-5 sm:flex-row sm:items-start">
              <div className="shrink-0 rounded-2xl bg-white p-3 shadow-soft">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrUri}
                  alt={`QR Pass for ${confirmedGuestPass.bookingCode}`}
                  width={168}
                  height={168}
                  className="size-40 rounded-lg"
                />
                <p className="mt-1.5 text-center font-mono text-[11px] font-semibold tracking-wider text-ink">
                  {confirmedGuestPass.passCodeShort}
                </p>
              </div>

              <div className="min-w-0 flex-1 space-y-3 text-center sm:text-left">
                <div>
                  <h1 className="font-display text-2xl font-semibold text-white">{confirmedGuestPass.patientName}</h1>
                  <p className="text-sm text-on-pine">
                    {confirmedGuestPass.towerBlock}, Flat {confirmedGuestPass.flatNumber} ·{" "}
                    {confirmedGuestPass.patientAge}y{" "}
                    {GENDER_LABEL[confirmedGuestPass.patientGender] ?? confirmedGuestPass.patientGender}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-white/10 px-3 py-2 text-left ring-1 ring-white/12">
                    <p className="text-[11px] text-on-pine-2 uppercase">Booking ID</p>
                    <p className="tabular font-mono text-base font-bold text-white">{confirmedGuestPass.bookingCode}</p>
                  </div>
                  <div className="rounded-xl bg-white/10 px-3 py-2 text-left ring-1 ring-white/12">
                    <p className="text-[11px] text-on-pine-2 uppercase">Customer ID</p>
                    <p className="tabular font-mono text-base font-bold text-white">
                      {confirmedGuestPass.customerCode}
                    </p>
                  </div>
                </div>

                {confirmedGuestPass.bookedSlot && (
                  <p className="flex items-center justify-center gap-2 text-sm font-semibold text-mint-glow sm:justify-start">
                    <Clock className="size-4 shrink-0" aria-hidden />
                    {confirmedGuestPass.bookedSlot.label} IST
                    {!confirmedGuestPass.dateTbd && confirmedGuestPass.campDate
                      ? ` · ${formatCampDateIst(confirmedGuestPass.campDate)}`
                      : ""}
                  </p>
                )}

                <p className="text-xs leading-relaxed text-on-pine-2">
                  {(() => {
                    const hasEcg = confirmedGuestPass.items.some((i) => i.code === "FREE_ECG");
                    const vitalsStep = hasEcg ? "Free 5-Parameter Vitals & Free ECG" : "Free 5-Parameter Vitals";
                    if (confirmedGuestPass.isVitalsOnly) {
                      return confirmedGuestPass.wantsPreTestDoctorConsult
                        ? `Route: Check-In → ${vitalsStep} → Free Doctor Consult (No Blood Draw)`
                        : `Route: Check-In → ${vitalsStep} (No Blood Draw)`;
                    }
                    return confirmedGuestPass.wantsPreTestDoctorConsult
                      ? `Route: Check-In → ${vitalsStep} → Free Doctor Consult → Blood Draw`
                      : `Route: Check-In → ${vitalsStep} → Blood Draw`;
                  })()}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-2.5 border-t border-white/15 pt-4">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(confirmedGuestPass.bookingCode);
                  toast.success("Booking ID copied", { description: confirmedGuestPass.bookingCode });
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/14 px-4 text-xs font-semibold text-white hover:bg-white/22 focus-ring"
              >
                <Copy className="size-3.5" aria-hidden />
                Copy Booking ID
              </button>
              {!confirmedGuestPass.dateTbd && (
                <button
                  type="button"
                  onClick={() => downloadCampCalendarIcs(confirmedGuestPass)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/14 px-4 text-xs font-semibold text-white hover:bg-white/22 focus-ring"
                >
                  <Download className="size-3.5" aria-hidden />
                  Add to Calendar
                </button>
              )}
              <Link
                href={
                  isSignedInCustomer
                    ? `/app/camp/${confirmedGuestPass.id}`
                    : `/login?phone=${encodeURIComponent(confirmedGuestPass.phone)}&next=${encodeURIComponent(
                        `/app/camp/${confirmedGuestPass.id}`,
                      )}`
                }
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-marigold px-4 text-xs font-semibold text-ink hover:bg-marigold-hover focus-ring"
              >
                {isSignedInCustomer ? "Open Live Pass & Reports" : "Sign in to Track Live & View Reports"}
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          </section>

          <Surface className="flex flex-col items-start justify-between gap-3 p-5 sm:flex-row sm:items-center">
            <div>
              <p className="text-small font-semibold text-foreground">Registering a spouse or parent?</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Pilot camp allows 1 free CBC per mobile number; multi-member family booking under one account opens with
                our general launch.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={startFamilyMemberForm}
              className="h-11 shrink-0 rounded-full px-4 text-sm font-semibold"
            >
              <UserPlus className="size-4" aria-hidden />
              Register another resident
            </Button>
          </Surface>
        </div>
      </AdaptivePatientShell>
    );
  }

  const existingPass = data?.existingRegistration ?? null;
  const scarcity = getFreeCbcScarcity(freeCbcRemaining, camp.freeCbcQuota, freeCbcMode);
  const dateDisplay = camp.dateTbd ? "Date announcing soon · Pre-registrations open" : formatCampDateIst(camp.campDate);
  const campSupportWaHref = `https://wa.me/${SITE.whatsapp?.number ?? "919538942727"}?text=${encodeURIComponent(
    `Hi Nivar Health! I have a question about the ${camp.society.name} Health Camp (${dateDisplay}).`,
  )}`;

  return (
    <AdaptivePatientShell
      maxWidth="6xl"
      hideBottomNav
      guestBadge={`${camp.society.name} · Society Health Camp`}
      mainClassName="pb-36 lg:pb-16"
    >
      <div className="space-y-6">
        {/* On-Spot Canopy Walk-In Banner (?mode=walkin) */}
        {isWalkInMode && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-2xl border border-primary/30 bg-aqua/75 p-4 text-sm text-ink shadow-xs"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-white">
              <QrCode className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">On-Spot Canopy Walk-In Registration</p>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-2 sm:text-sm">
                Welcome to the Nivar canopy! Pick the current or next available 30-minute slot below to get your
                instant Digital Camp Pass QR —{" "}
                <strong className="font-semibold text-ink">₹0 payable online</strong> (pay at camp desk via UPI / Cash
                only if you add subsidized panels).
              </p>
            </div>
          </div>
        )}

        {/* Already-registered banner for signed-in residents */}
        {existingPass && !familyMemberMode && (
          <div className="flex flex-col gap-3 rounded-2xl border border-primary/30 bg-aqua/75 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-small font-semibold text-ink">
                You&apos;re already registered! Booking ID{" "}
                <span className="font-mono">{existingPass.bookingCode}</span>
              </p>
              <p className="mt-0.5 text-sm text-ink-2">
                {existingPass.bookedSlot ? `Slot: ${existingPass.bookedSlot.label} IST · ` : ""}
                Status: {existingPass.statusLabel}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                href={`/app/camp/${existingPass.id}`}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover focus-ring"
              >
                Open My Camp Pass
                <ArrowRight className="size-4" aria-hidden />
              </Link>
              <button
                type="button"
                onClick={startFamilyMemberForm}
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-primary/30 bg-card px-4 text-sm font-semibold text-primary hover:bg-white focus-ring"
              >
                <UserPlus className="size-4" aria-hidden />
                Register a family member
              </button>
            </div>
          </div>
        )}

        {/* ABOVE-THE-FOLD HERO: Mission, Event Details & Tiered Live FCFS Free CBC Meter */}
        <section className="theme-pine relative overflow-hidden rounded-[1.75rem] bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_56%,#012B36_100%)] p-5 text-white shadow-soft sm:p-7 lg:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/14 px-3 py-1 text-caption font-semibold text-mint-glow ring-1 ring-white/15">
              <span className="live-dot size-2! text-trace" aria-hidden />
              {camp.society.name} · Society Health Camp
            </span>
            <span
              className={cn(
                "tabular rounded-full px-3 py-1 text-caption font-semibold ring-1",
                scarcity.tier === "final" || scarcity.tier === "filling"
                  ? "bg-marigold/20 text-marigold ring-marigold/35"
                  : "bg-white/12 text-white ring-white/15",
              )}
            >
              {scarcity.heroPill}
            </span>
          </div>

          <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] lg:items-center">
            <div className="space-y-3.5">
              <h1 className="font-display text-2xl leading-tight font-semibold text-white sm:text-3xl lg:text-[2.125rem]">
                {camp.title}
              </h1>
              <p className="max-w-2xl text-small leading-relaxed text-on-pine sm:text-base">
                {camp.missionStatement}
              </p>

              <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-white/95">
                <span className="inline-flex items-center gap-1.5">
                  <CalendarDays className="size-4 shrink-0 text-trace" aria-hidden />
                  {dateDisplay}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="size-4 shrink-0 text-trace" aria-hidden />
                  {formatClock(camp.startTime)} – {formatClock(camp.endTime)} IST
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-4 shrink-0 text-trace" aria-hidden />
                  {camp.venue}
                </span>
              </div>
            </div>

            {/* Live Tiered FCFS Meter Card */}
            <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/15 backdrop-blur-sm">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                <span className="inline-flex items-center gap-1.5 text-mint-glow">
                  <TestTubeDiagonal className="size-4" aria-hidden />
                  {scarcity.meterTitle}
                </span>
                <span className="tabular text-white">{scarcity.meterCount}</span>
              </div>
              <div className="mt-2.5 h-2.5 overflow-hidden rounded-full bg-white/15">
                <div
                  className={cn("h-full rounded-full transition-all duration-500", scarcity.barClass)}
                  style={{ width: `${scarcity.barPct}%` }}
                />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-on-pine">{scarcity.meterCopy}</p>
            </div>
          </div>

          {/* 4 Mission Pillars */}
          <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: HeartPulse,
                title: "5 Free Vitals + Free ECG · ₹0",
                sub: "BP, SpO₂, Instant Sugar, Weight, Height + BMI & On-Site ECG (worth ₹399)",
              },
              {
                icon: TestTubeDiagonal,
                title: freeCbcMode === "unlimited" ? "Free CBC · All Residents" : `Free CBC · First ${camp.freeCbcQuota}`,
                sub: "Complete Blood Count (Hb, RBC, WBC, Platelets) · 1 per mobile",
              },
              {
                icon: Stethoscope,
                title: "Free Live Doctor Consult",
                sub: "1-on-1 online video with a KMC-registered Nivar doctor at the canopy",
              },
              {
                icon: ShieldCheck,
                title: "Subsidized Lab Panels",
                sub: "Packages from ₹399 · Individual tests from ₹79 · Pay at desk (UPI / Cash)",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/12">
                  <div className="flex items-center gap-2">
                    <Icon className="size-4 shrink-0 text-trace" aria-hidden />
                    <p className="text-sm font-semibold text-white">{item.title}</p>
                  </div>
                  <p className="mt-1 text-xs leading-snug text-on-pine-2">{item.sub}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Warm Recovery Banner when 0 complimentary CBC spots remain */}
        {scarcity.tier === "exhausted" && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-2xl border border-primary/25 bg-aqua/65 p-4 text-sm text-ink"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-white">
              <HeartPulse className="size-4.5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="font-semibold text-ink">
                All {camp.freeCbcQuota} complimentary CBC slots are booked — no worries!
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-2 sm:text-sm">
                Your <strong className="font-semibold text-ink">Free 5-Parameter Vitals Check</strong> (BP, SpO₂,
                Instant Sugar, Weight &amp; Height + BMI),{" "}
                <strong className="font-semibold text-ink">Free Live Doctor Consultation</strong>, and heavily
                subsidized diagnostic packages are still waiting for you.
              </p>
            </div>
          </div>
        )}

        {/* EDUCATIONAL SHOWCASES: 5 Free Basic Vitals & Live Free Online Doctor Consultation */}
        {!isWalkInMode && (
          <div className="space-y-5">
            <FreeVitalsImportance compact societyName={camp.society.name} />
            <LiveDoctorConsultShowcase
              compact
              ctaHref="#register"
              ctaLabel="Continue to slot booking"
            />
          </div>
        )}

        {/* MAIN 2-COLUMN REGISTRATION FORM + STICKY DESKTOP SUMMARY */}
        <form id="register" onSubmit={handleSubmit} noValidate className="scroll-mt-24">
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
            <div className="min-w-0 space-y-6">
              {/* STEP 1: PRE-TEST FREE DOCTOR CONSULTATION (DEEP CLINICAL CHOICE) */}
              {camp.preTestConsultEnabled && (
                <section aria-labelledby="consult-choice-heading" className="space-y-3">
                  <div>
                    <span className="text-caption font-semibold text-primary uppercase">Step 1 of 3 · Clinical Care</span>
                    <h2 id="consult-choice-heading" className="mt-0.5 font-display text-xl font-semibold text-foreground">
                      Would you like a Free Doctor Consultation before your blood test?
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Our KMC-registered Nivar doctor is right at the canopy — choose how you&apos;d like to flow
                      through the camp stations.
                    </p>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Pre-test doctor consultation preference">
                    {/* Option A: YES (Recommended) */}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={wantsConsult}
                      onClick={() => handleSelectConsult(true)}
                      className={cn(
                        "flex flex-col rounded-2xl border bg-card p-4 text-left transition-all outline-none focus-ring",
                        wantsConsult
                          ? "border-primary ring-2 ring-primary/20"
                          : "border-border hover:border-primary/40",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-aqua px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                          <Sparkles className="size-3" aria-hidden />
                          Recommended · Free
                        </span>
                        <span
                          aria-hidden
                          className={cn(
                            "grid size-5 shrink-0 place-items-center rounded-full border-2",
                            wantsConsult ? "border-primary bg-primary text-white" : "border-input",
                          )}
                        >
                          {wantsConsult && <Check className="size-3" strokeWidth={3} />}
                        </span>
                      </div>

                      <p className="mt-2.5 text-base font-semibold text-foreground">
                        Yes — Free Doctor Consult before blood draw
                      </p>

                      <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-foreground-2">
                        <li className="flex items-start gap-2">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-signal" strokeWidth={2.75} aria-hidden />
                          <span>
                            <strong className="font-semibold text-foreground">One single needle prick:</strong> if the
                            doctor recommends HbA1c, Thyroid, Lipid or Vitamin tests, all tubes are drawn once.
                          </span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-signal" strokeWidth={2.75} aria-hidden />
                          <span>
                            <strong className="font-semibold text-foreground">Vitals-guided advice:</strong> review
                            your fresh BP, SpO₂, weight, height/BMI &amp; sugar before picking extra tests.
                          </span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-signal" strokeWidth={2.75} aria-hidden />
                          <span>
                            <strong className="font-semibold text-foreground">Fasting &amp; meds check:</strong> safe
                            guidance on morning tablets &amp; immediate triage for borderline readings.
                          </span>
                        </li>
                      </ul>

                      <div className="mt-auto pt-3">
                        <p className="rounded-xl bg-aqua/55 px-2.5 py-1.5 text-[11px] font-semibold text-primary">
                          Flow: Check-In → Free Vitals → Doctor (~5m) → Blood Draw
                        </p>
                      </div>
                    </button>

                    {/* Option B: NO (Fastest Direct Draw) */}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!wantsConsult}
                      onClick={() => handleSelectConsult(false)}
                      className={cn(
                        "flex flex-col rounded-2xl border bg-card p-4 text-left transition-all outline-none focus-ring",
                        !wantsConsult
                          ? "border-primary ring-2 ring-primary/20"
                          : "border-border hover:border-primary/40",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-semibold text-foreground-2">
                          <Clock className="size-3" aria-hidden />
                          Fastest · ~10 mins
                        </span>
                        <span
                          aria-hidden
                          className={cn(
                            "grid size-5 shrink-0 place-items-center rounded-full border-2",
                            !wantsConsult ? "border-primary bg-primary text-white" : "border-input",
                          )}
                        >
                          {!wantsConsult && <Check className="size-3" strokeWidth={3} />}
                        </span>
                      </div>

                      <p className="mt-2.5 text-base font-semibold text-foreground">
                        No — Go straight to Vitals &amp; Blood Draw
                      </p>

                      <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-foreground-2">
                        <li className="flex items-start gap-2">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={2.5} aria-hidden />
                          <span>Ideal if you already know exactly which tests you want or are in a hurry.</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={2.5} aria-hidden />
                          <span>Still includes all 5 Free Basic Vitals (BP, SpO₂, instant sugar, weight &amp; height + BMI).</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={2.5} aria-hidden />
                          <span>You can always ask our camp desk to add a free doctor consult on-site.</span>
                        </li>
                      </ul>

                      <div className="mt-auto pt-3">
                        <p className="rounded-xl bg-muted px-2.5 py-1.5 text-[11px] font-semibold text-foreground-2">
                          Flow: Check-In → Free Vitals → Blood Draw
                        </p>
                      </div>
                    </button>
                  </div>
                </section>
              )}

              {/* OPTIONAL SUBSIDIZED PACKAGES & INDIVIDUAL TESTS + VITALS-ONLY OPTION */}
              <section aria-labelledby="catalog-heading" className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 id="catalog-heading" className="font-display text-xl font-semibold text-foreground">
                      Choose Your Screening Scope &amp; Optional Subsidized Tests
                    </h2>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      All 5 Free Basic Vitals are always included. Choose whether you&apos;d also like blood tests or
                      prefer a Free Vitals &amp; Doctor Check only —{" "}
                      <strong className="font-semibold text-foreground">₹0 payable online</strong> (pay at camp desk via
                      UPI / Cash only for optional add-ons).
                    </p>
                  </div>
                </div>

                {/* Explicit Choice: Include Free CBC & Blood Panels vs Free Vitals & Doctor Check Only */}
                <div
                  className="grid gap-3 sm:grid-cols-2"
                  role="radiogroup"
                  aria-label="Choose whether to include blood tests"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!isVitalsOnlySelection}
                    onClick={() => handleSelectBookingIntent("with_blood")}
                    className={cn(
                      "flex flex-col rounded-2xl border bg-card p-4 text-left transition-all outline-none focus-ring",
                      !isVitalsOnlySelection
                        ? "border-primary bg-aqua/35 ring-2 ring-primary/20"
                        : "border-border hover:border-primary/40",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="rounded-full bg-success-bg px-2.5 py-0.5 text-[11px] font-bold text-success">
                        {freeCbcAvailable ? "₹0 · Free Vitals + Free CBC" : "Free Vitals + Subsidized Panels"}
                      </span>
                      <span
                        aria-hidden
                        className={cn(
                          "grid size-5 shrink-0 place-items-center rounded-full border-2",
                          !isVitalsOnlySelection ? "border-primary bg-primary text-white" : "border-input",
                        )}
                      >
                        {!isVitalsOnlySelection && <Check className="size-3" strokeWidth={3} />}
                      </span>
                    </div>
                    <p className="mt-2 text-small font-semibold text-foreground">
                      {freeCbcAvailable
                        ? "Include Free CBC Blood Test (& Optional Panels)"
                        : "Free 5-Parameter Vitals + Optional Subsidized Panels"}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-foreground-2">
                      BP, SpO₂, Instant Sugar, Weight, Height + BMI
                      {freeCbcAvailable
                        ? " + Complimentary Complete Blood Count (1 per mobile)"
                        : ""}{" "}
                      plus optional subsidized NABL packages below.
                    </p>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={isVitalsOnlySelection}
                    onClick={() => handleSelectBookingIntent("vitals_only")}
                    className={cn(
                      "flex flex-col rounded-2xl border bg-card p-4 text-left transition-all outline-none focus-ring",
                      isVitalsOnlySelection
                        ? "border-primary bg-aqua/35 ring-2 ring-primary/20"
                        : "border-border hover:border-primary/40",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="rounded-full bg-aqua px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                        ₹0 · No Blood Draw
                      </span>
                      <span
                        aria-hidden
                        className={cn(
                          "grid size-5 shrink-0 place-items-center rounded-full border-2",
                          isVitalsOnlySelection ? "border-primary bg-primary text-white" : "border-input",
                        )}
                      >
                        {isVitalsOnlySelection && <Check className="size-3" strokeWidth={3} />}
                      </span>
                    </div>
                    <p className="mt-2 text-small font-semibold text-foreground">
                      Free Vitals &amp; Doctor Check Only (No Blood Test)
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-foreground-2">
                      Get all 5 Free Basic Vitals &amp; Free Live Doctor Consult with zero blood draw — keeps
                      complimentary CBC spots open for neighbors.
                    </p>
                  </button>
                </div>

                {/* Pilot 1-Free-CBC-per-phone transparency bar */}
                {!isVitalsOnlySelection && (
                  <p className="flex items-start gap-2 rounded-xl border border-primary/15 bg-aqua/35 px-3.5 py-2.5 text-xs text-ink-2">
                    <Users className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
                    <span>
                      <strong>1 Free CBC per mobile number</strong>
                      {freeCbcMode === "unlimited" ? "" : ` (first ${camp.freeCbcQuota} residents)`}. Pilot camp allows
                      1 free CBC per mobile number; multi-member family booking opens with general launch.
                    </span>
                  </p>
                )}

                {isVitalsOnlySelection && (
                  <div className="space-y-3">
                    <Surface className="flex flex-wrap items-center justify-between gap-3 border-primary/25 bg-aqua/40 p-4 text-xs text-ink-2">
                      <p className="min-w-0 flex-1 leading-relaxed">
                        <strong className="font-semibold text-ink">Free Vitals &amp; Doctor Check Only selected.</strong>{" "}
                        No blood tests will be booked today — you can always add a Free CBC (if available) or subsidized
                        panel later on your Digital Camp Pass or at the camp desk.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleSelectBookingIntent("with_blood")}
                        className="shrink-0 font-semibold text-primary underline underline-offset-4 focus-ring"
                      >
                        Want blood tests instead?
                      </button>
                    </Surface>

                    {/* On-Site Free ECG Toggle Card (available even with zero blood draw!) */}
                    {freeEcgItem && (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={wantsFreeEcg}
                        onClick={toggleFreeEcg}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-all outline-none focus-ring",
                          wantsFreeEcg
                            ? "border-signal bg-success-bg/75 ring-2 ring-signal/25"
                            : "border-primary/25 bg-aqua/50 hover:border-primary/50",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-small font-semibold text-ink">{freeEcgItem.name}</span>
                            <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10.5px] font-bold text-success ring-1 ring-signal/25">
                              {freeEcgItem.badgeText || "FREE · Worth ₹399"}
                            </span>
                            <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10.5px] font-medium text-ink-2">
                              No blood draw
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-ink-2">
                            {freeEcgItem.subtitle || "On-site 12-lead Smart ECG by KSNC nurse · Worth ₹399"}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <div className="text-right">
                            <span className="tabular block text-xs text-muted-foreground line-through">
                              {formatINR(freeEcgItem.mrpPrice || 399)}
                            </span>
                            <span className="block text-sm font-bold text-success">FREE</span>
                          </div>
                          <span
                            aria-hidden
                            className={cn(
                              "grid size-5 place-items-center rounded-md border-2",
                              wantsFreeEcg ? "border-signal bg-signal text-white" : "border-primary/40 bg-card",
                            )}
                          >
                            {wantsFreeEcg && <Check className="size-3.5" strokeWidth={3} />}
                          </span>
                        </div>
                      </button>
                    )}
                  </div>
                )}

                {!isVitalsOnlySelection && camp.pricingStatus === "finalized" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/20 bg-aqua/45 px-3.5 py-2.5 text-xs text-ink">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                      <ShieldCheck className="size-4 shrink-0" aria-hidden />
                      Official Camp Rates · Pay at Desk (UPI / Cash)
                    </span>
                    <span className="text-ink-2">
                      Packages from ₹399 · Individual tests from ₹79 · Free ECG (worth ₹399)
                    </span>
                  </div>
                )}

                {!isVitalsOnlySelection && camp.pricingStatus === "provisional" && camp.pricingBannerNote && (
                  <p className="flex items-start gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
                    <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                    <span>{camp.pricingBannerNote}</span>
                  </p>
                )}

                {/* Segmented Toggle: Curated Packages | Individual Tests */}
                {!isVitalsOnlySelection && (subsidizedPackages.length > 0 || subsidizedTests.length > 0 || freeEcgItem) && (
                  <>
                    <div
                      role="tablist"
                      aria-label="Subsidized camp diagnostics"
                      className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-card p-1"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={catalogTab === "packages"}
                        onClick={() => setCatalogTab("packages")}
                        className={cn(
                          "min-h-10 rounded-xl px-3 text-sm font-semibold transition-colors outline-none focus-ring",
                          catalogTab === "packages"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Curated Packages ({subsidizedPackages.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={catalogTab === "tests"}
                        onClick={() => setCatalogTab("tests")}
                        className={cn(
                          "min-h-10 rounded-xl px-3 text-sm font-semibold transition-colors outline-none focus-ring",
                          catalogTab === "tests"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Individual Tests ({subsidizedTests.length + (freeEcgItem ? 1 : 0)})
                      </button>
                    </div>

                    {catalogTab === "packages" ? (
                      <div className="space-y-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          {subsidizedPackages.map((item) => {
                            const selected = activeSelectedIds.includes(item.id);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => toggleCatalogItem(item)}
                                className={cn(
                                  "flex flex-col rounded-2xl border bg-card p-4 text-left transition-all outline-none focus-ring",
                                  selected
                                    ? "border-primary ring-2 ring-primary/20"
                                    : "border-border hover:border-primary/40",
                                )}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {item.badgeText && (
                                      <span className="rounded-full bg-marigold-tint px-2 py-0.5 text-[11px] font-semibold text-marigold-ink">
                                        {item.badgeText}
                                      </span>
                                    )}
                                    {item.requiresFasting ? (
                                      <span className="rounded-full bg-warning-bg px-2 py-0.5 text-[11px] font-semibold text-warning-ink">
                                        {item.fastingHours ?? 10}–12h Fast
                                      </span>
                                    ) : (
                                      <span className="rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-semibold text-success">
                                        No Fasting
                                      </span>
                                    )}
                                  </div>
                                  <span
                                    aria-hidden
                                    className={cn(
                                      "grid size-5 shrink-0 place-items-center rounded-md border-2",
                                      selected ? "border-primary bg-primary text-white" : "border-input",
                                    )}
                                  >
                                    {selected && <Check className="size-3.5" strokeWidth={3} />}
                                  </span>
                                </div>

                                <p className="mt-2 text-base font-semibold text-foreground">{item.name}</p>
                                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                  {item.includedTests.length > 0 ? item.includedTests.join(" · ") : item.subtitle}
                                </p>

                                <div className="mt-auto flex items-baseline justify-between gap-2 pt-3">
                                  <div className="flex items-baseline gap-2">
                                    <span className="tabular text-lg font-bold text-foreground">
                                      {formatINR(item.campPrice)}
                                    </span>
                                    {item.mrpPrice > item.campPrice && (
                                      <span className="tabular text-xs text-muted-foreground line-through">
                                        {formatINR(item.mrpPrice)}
                                      </span>
                                    )}
                                  </div>
                                  {item.savings > 0 && (
                                    <span className="text-xs font-semibold text-signal-ink">
                                      Save {formatINR(item.savings)}
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        {/* Highlighted Free ECG (Worth ₹399) add-on card below Packages too */}
                        {freeEcgItem && (
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={wantsFreeEcg}
                            onClick={toggleFreeEcg}
                            className={cn(
                              "flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-all outline-none focus-ring",
                              wantsFreeEcg
                                ? "border-signal bg-success-bg/75 ring-2 ring-signal/25"
                                : "border-primary/25 bg-aqua/45 hover:border-primary/50",
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-small font-semibold text-ink">{freeEcgItem.name}</span>
                                <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10.5px] font-bold text-success ring-1 ring-signal/25">
                                  {freeEcgItem.badgeText || "FREE · Worth ₹399"}
                                </span>
                                <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10.5px] font-medium text-ink-2">
                                  On-site Smart ECG · No fasting
                                </span>
                              </div>
                              <p className="mt-0.5 text-xs text-ink-2">
                                {freeEcgItem.subtitle || "On-site 12-lead Smart ECG by KSNC nurse · Worth ₹399"}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-3">
                              <div className="text-right">
                                <span className="tabular block text-xs text-muted-foreground line-through">
                                  {formatINR(freeEcgItem.mrpPrice || 399)}
                                </span>
                                <span className="block text-sm font-bold text-success">FREE</span>
                              </div>
                              <span
                                aria-hidden
                                className={cn(
                                  "grid size-5 place-items-center rounded-md border-2",
                                  wantsFreeEcg ? "border-signal bg-signal text-white" : "border-primary/40 bg-card",
                                )}
                              >
                                {wantsFreeEcg && <Check className="size-3.5" strokeWidth={3} />}
                              </span>
                            </div>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <Surface className="divide-y divide-border overflow-hidden">
                          {subsidizedTests.map((item) => {
                            const coveredByPackage = overlappingTestsByCode[item.code] ?? null;
                            const selected = activeSelectedIds.includes(item.id);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                role="checkbox"
                                disabled={Boolean(coveredByPackage)}
                                aria-disabled={Boolean(coveredByPackage)}
                                aria-checked={Boolean(coveredByPackage) || selected}
                                onClick={() => toggleCatalogItem(item)}
                                className={cn(
                                  "flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors outline-none focus-ring focus-visible:-outline-offset-2",
                                  coveredByPackage
                                    ? "cursor-not-allowed bg-aqua/25 opacity-80"
                                    : selected
                                      ? "bg-aqua/40"
                                      : "hover:bg-muted/40",
                                )}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-small font-semibold text-foreground">{item.name}</span>
                                    {coveredByPackage ? (
                                      <span className="rounded-full bg-aqua px-2 py-0.5 text-[10.5px] font-semibold text-primary">
                                        Included in {coveredByPackage}
                                      </span>
                                    ) : item.requiresFasting ? (
                                      <span className="rounded-full bg-warning-bg px-2 py-0.5 text-[10.5px] font-semibold text-warning-ink">
                                        Fasting
                                      </span>
                                    ) : (
                                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                                        No fasting
                                      </span>
                                    )}
                                  </div>
                                  {item.subtitle && (
                                    <p className="mt-0.5 text-xs text-muted-foreground">{item.subtitle}</p>
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-3">
                                  <div className="text-right">
                                    {coveredByPackage ? (
                                      <span className="block text-xs font-semibold text-primary">Covered</span>
                                    ) : (
                                      <>
                                        <span className="tabular block text-small font-semibold text-foreground">
                                          {formatINR(item.campPrice)}
                                        </span>
                                        {item.mrpPrice > item.campPrice && (
                                          <span className="tabular block text-[11px] text-muted-foreground line-through">
                                            {formatINR(item.mrpPrice)}
                                          </span>
                                        )}
                                      </>
                                    )}
                                  </div>
                                  <span
                                    aria-hidden
                                    className={cn(
                                      "grid size-5 place-items-center rounded-md border-2",
                                      coveredByPackage
                                        ? "border-primary/40 bg-aqua text-primary"
                                        : selected
                                          ? "border-primary bg-primary text-white"
                                          : "border-input bg-card",
                                    )}
                                  >
                                    {(coveredByPackage || selected) && <Check className="size-3.5" strokeWidth={3} />}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </Surface>

                        {/* Highlighted Free ECG (~~₹399~~ FREE) card right alongside Individual Tests */}
                        {freeEcgItem && (
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={wantsFreeEcg}
                            onClick={toggleFreeEcg}
                            className={cn(
                              "flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-all outline-none focus-ring",
                              wantsFreeEcg
                                ? "border-signal bg-success-bg/75 ring-2 ring-signal/25"
                                : "border-primary/25 bg-aqua/50 hover:border-primary/50",
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-small font-semibold text-ink">{freeEcgItem.name}</span>
                                <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10.5px] font-bold text-success ring-1 ring-signal/25">
                                  {freeEcgItem.badgeText || "FREE · Worth ₹399"}
                                </span>
                                <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10.5px] font-medium text-ink-2">
                                  On-site Smart ECG · No fasting
                                </span>
                              </div>
                              <p className="mt-0.5 text-xs text-ink-2">
                                {freeEcgItem.subtitle || "On-site 12-lead Smart ECG by KSNC nurse · Worth ₹399"}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-3">
                              <div className="text-right">
                                <span className="tabular block text-xs text-muted-foreground line-through">
                                  {formatINR(freeEcgItem.mrpPrice || 399)}
                                </span>
                                <span className="block text-sm font-bold text-success">FREE</span>
                              </div>
                              <span
                                aria-hidden
                                className={cn(
                                  "grid size-5 place-items-center rounded-md border-2",
                                  wantsFreeEcg ? "border-signal bg-signal text-white" : "border-primary/40 bg-card",
                                )}
                              >
                                {wantsFreeEcg && <Check className="size-3.5" strokeWidth={3} />}
                              </span>
                            </div>
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* Dynamic Fasting Guidance Card */}
                <div
                  className={cn(
                    "flex items-start gap-3 rounded-2xl border p-3.5 text-xs leading-relaxed",
                    anySelectedRequiresFasting
                      ? "border-warning/40 bg-warning-bg/70 text-foreground"
                      : "border-primary/20 bg-aqua/45 text-ink",
                  )}
                >
                  {anySelectedRequiresFasting ? (
                    <Utensils className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-hidden />
                  ) : (
                    <Coffee className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  )}
                  <div>
                    {anySelectedRequiresFasting ? (
                      <>
                        <p className="font-semibold text-warning-ink">Fasting required for your selected panel</p>
                        <p className="mt-0.5 text-foreground-2">
                          Fast 10–12 hours overnight (plain water is allowed; avoid tea, coffee, milk &amp; food). Take
                          routine morning BP medication with a sip of water unless advised otherwise.
                        </p>
                      </>
                    ) : wantsConsult ? (
                      <>
                        <p className="font-semibold text-primary">Fasting tip for Pre-Test Doctor Consult</p>
                        <p className="mt-0.5 text-ink-2">
                          Free Vitals &amp; Free CBC need no fasting. If you&apos;d like our doctor to consider adding
                          Lipid Profile or Fasting Sugar during consult, arriving on a 10–12 hr fast (water allowed)
                          saves a second visit!
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="font-semibold text-primary">No fasting needed!</p>
                        <p className="mt-0.5 text-ink-2">
                          Free Basic Vitals, Free CBC, HbA1c, Thyroid, Vitamin D, Vitamin B12, LFT, KFT &amp; Uric Acid
                          can be done anytime — even after breakfast.
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </section>

              {/* STEP 2: 30-MINUTE SLOT PICKER (MAX 5 BOOKINGS/SLOT) */}
              <section ref={slotsSectionRef} aria-labelledby="slots-heading" className="space-y-3">
                <div>
                  <span className="text-caption font-semibold text-primary uppercase">Step 2 of 3 · Queue Management</span>
                  <h2 id="slots-heading" className="mt-0.5 font-display text-xl font-semibold text-foreground">
                    Pick Your 30-Minute Arrival Slot
                  </h2>
                </div>

                <p className="flex items-start gap-2 rounded-2xl border border-primary/20 bg-card px-4 py-3 text-sm text-foreground-2">
                  <Clock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  <span>
                    {isWalkInMode
                      ? "We've highlighted the current or next open 30-min slot for your walk-in check-in. You can also choose a later window today."
                      : camp.publicMetadata?.slotQueueNote ||
                        "Slots help keep wait times under 10 mins (max 5 residents per 30-min slot) — if you arrive early and the desk is free, we'll happily take you!"}
                  </span>
                </p>

                {groupedSlots.length === 0 ? (
                  <Surface className="p-5 text-center text-sm text-muted-foreground">
                    No active slots found for this camp right now. Please check back shortly or walk in at the canopy.
                  </Surface>
                ) : (
                  <div className="space-y-4">
                    {groupedSlots.map((group) => (
                      <div key={group.label} className="space-y-2">
                        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                          {group.label}
                        </p>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                          {group.items.map((slot) => {
                            const meta = slotStatusById.get(slot.id);
                            const past = meta?.isPast ?? false;
                            const isCurrent = meta?.isCurrent ?? false;
                            const full = slot.isFull || slot.remaining <= 0;
                            const disabled = past || full;
                            const chosen = effectiveSlotId === slot.id && !disabled;
                            const fillingFast = !disabled && slot.remaining <= 2;
                            return (
                              <button
                                key={slot.id}
                                type="button"
                                disabled={disabled}
                                aria-disabled={disabled}
                                aria-pressed={chosen}
                                onClick={() => handleSelectSlot(slot)}
                                className={cn(
                                  "flex min-h-[4.25rem] flex-col items-start justify-between rounded-2xl border px-3 py-2.5 text-left transition-all outline-none focus-ring",
                                  disabled
                                    ? "cursor-not-allowed border-border/60 bg-muted/60 text-muted-foreground opacity-65"
                                    : chosen
                                      ? "border-primary bg-primary text-primary-foreground shadow-xs"
                                      : "border-border bg-card text-foreground hover:border-primary/50 hover:bg-aqua/30",
                                )}
                              >
                                <span
                                  className={cn(
                                    "tabular text-xs font-semibold sm:text-sm",
                                    disabled && "line-through",
                                  )}
                                >
                                  {slot.label}
                                </span>
                                <span
                                  className={cn(
                                    "mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
                                    disabled
                                      ? "bg-border/70 text-muted-foreground"
                                      : chosen
                                        ? "bg-white/20 text-white"
                                        : isCurrent
                                          ? "bg-success-bg text-success"
                                          : fillingFast
                                            ? "bg-warning-bg text-warning-ink"
                                            : "bg-aqua/75 text-primary",
                                  )}
                                >
                                  {past
                                    ? "Slot passed"
                                    : full
                                      ? "Full"
                                      : isCurrent
                                        ? `Now · ${slot.remaining} left`
                                        : fillingFast
                                          ? `${slot.remaining} spot${slot.remaining === 1 ? "" : "s"} left`
                                          : `${slot.remaining} of ${slot.capacity} left`}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* STEP 3: RESIDENT DETAILS (LOW FRICTION ~20 SEC) */}
              <section ref={detailsSectionRef} aria-labelledby="details-heading" className="space-y-4">
                <div>
                  <span className="text-caption font-semibold text-primary uppercase">Step 3 of 3 · Resident Details</span>
                  <h2 id="details-heading" className="mt-0.5 font-display text-xl font-semibold text-foreground">
                    {familyMemberMode
                      ? "Register Another Resident (With Their Mobile)"
                      : "Your Details for Your Digital Camp Pass"}
                  </h2>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    Takes 20 seconds. Used strictly for your camp pass QR, lab accuracy, and report delivery.
                  </p>
                </div>

                <Surface className="space-y-4 p-4 sm:p-6">
                  {/* Name + Age + Gender */}
                  <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_6.5rem]">
                    <div className="space-y-1.5">
                      <label htmlFor={`${uid}-name`} className={fieldLabelClass}>
                        Resident full name
                      </label>
                      <Input
                        id={`${uid}-name`}
                        value={patientName}
                        onChange={(e) => {
                          setNameTyped(e.target.value);
                          setFormError(null);
                        }}
                        placeholder="e.g. Ananya Rao"
                        autoComplete="name"
                        autoCapitalize="words"
                        className={inputClass}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor={`${uid}-age`} className={fieldLabelClass}>
                        Age (yrs)
                      </label>
                      <Input
                        id={`${uid}-age`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={120}
                        value={patientAge}
                        onChange={(e) => {
                          setAgeTyped(e.target.value.replace(/\D/g, "").slice(0, 3));
                          setFormError(null);
                        }}
                        placeholder="34"
                        className={cn(inputClass, "tabular")}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className={fieldLabelClass}>Gender</span>
                    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Resident gender">
                      {GENDER_OPTIONS.map((g) => {
                        const active = patientGender === g.value;
                        return (
                          <button
                            key={g.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => {
                              setGenderChosen(g.value);
                              setFormError(null);
                            }}
                            className={cn(
                              "h-11 rounded-xl border text-sm font-semibold transition-colors outline-none focus-ring",
                              active
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-background text-foreground hover:border-primary/40",
                            )}
                          >
                            {g.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Tower/Block + Flat No. */}
                  <div className="space-y-2">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label htmlFor={`${uid}-tower`} className={fieldLabelClass}>
                          Tower / Block ({camp.society.name})
                        </label>
                        <Input
                          id={`${uid}-tower`}
                          value={towerBlock}
                          onChange={(e) => {
                            setTowerBlock(e.target.value);
                            setFormError(null);
                          }}
                          placeholder="e.g. Tower A / Block 2"
                          className={inputClass}
                        />
                        {camp.society.towers.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {camp.society.towers.slice(0, 8).map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => {
                                  setTowerBlock(t);
                                  setFormError(null);
                                }}
                                className={cn(
                                  "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-ring",
                                  towerBlock === t
                                    ? "border-primary bg-aqua text-primary"
                                    : "border-border bg-background text-foreground-2 hover:border-primary/40",
                                )}
                              >
                                {t}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor={`${uid}-flat`} className={fieldLabelClass}>
                          Flat number
                        </label>
                        <Input
                          id={`${uid}-flat`}
                          value={flatNumber}
                          onChange={(e) => {
                            setFlatNumber(e.target.value);
                            setFormError(null);
                          }}
                          placeholder="e.g. 402"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Mobile Number + Optional Email */}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor={`${uid}-phone`} className={fieldLabelClass}>
                          Mobile number (WhatsApp &amp; Reports)
                        </label>
                        {!familyMemberMode && verifiedAccountPhone && phone === verifiedAccountPhone && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-success">
                            <CheckCircle2 className="size-3.5" aria-hidden /> Verified
                          </span>
                        )}
                      </div>
                      <div className="flex h-12 items-center overflow-hidden rounded-xl border border-input bg-card focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
                        <span className="flex h-full items-center border-r border-input bg-muted/60 px-3 text-small font-semibold text-foreground/80">
                          +91
                        </span>
                        <input
                          id={`${uid}-phone`}
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel-national"
                          placeholder="98765 43210"
                          value={groupDigits(phone)}
                          onChange={(e) => {
                            setPhoneTyped(phoneDigits(e.target.value));
                            setFormError(null);
                            setDuplicatePass(null);
                          }}
                          className="tabular h-full min-w-0 flex-1 bg-transparent px-3 text-base outline-none"
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        1 free CBC per mobile number. Your pass &amp; report come here on WhatsApp.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor={`${uid}-email`} className={fieldLabelClass}>
                        Email <span className="font-normal text-muted-foreground">(optional · secure report link)</span>
                      </label>
                      <Input
                        id={`${uid}-email`}
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmailTyped(e.target.value)}
                        placeholder="you@example.com"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  {/* Optional Inline OTP for guests who want to link their Nivar account right away */}
                  {!isSignedInCustomer && (
                    <div className="rounded-2xl border border-border/80 bg-muted/35 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-foreground-2">
                          Already have a Nivar account or want live in-app tracking immediately?
                        </p>
                        <button
                          type="button"
                          onClick={() => setShowInlineOtp((v) => !v)}
                          className="text-xs font-semibold text-primary underline underline-offset-4 focus-ring"
                        >
                          {showInlineOtp ? "Hide sign-in" : "Sign in with OTP / Google"}
                        </button>
                      </div>
                      {showInlineOtp && (
                        <div className="mt-3">
                          <InlineOtp
                            defaultName={patientName}
                            serviceSummary={`${camp.society.name} Health Camp`}
                            onVerified={() => {
                              setShowInlineOtp(false);
                              toast.success("Signed in! Complete your camp slot confirmation below.");
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Fasting Plan 1-Tap Chips */}
                  <div className="space-y-1.5">
                    <span className={fieldLabelClass}>
                      Your fasting plan <span className="font-normal text-muted-foreground">(helps us prep trays)</span>
                    </span>
                    <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Fasting readiness">
                      {FASTING_PLANS.map((fp) => {
                        const active = fastingPlan === fp.value;
                        return (
                          <button
                            key={fp.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => setFastingPlan(fp.value)}
                            className={cn(
                              "rounded-xl border px-3 py-2 text-left transition-colors outline-none focus-ring",
                              active
                                ? "border-primary bg-aqua/60 text-ink"
                                : "border-border bg-background text-foreground hover:border-primary/40",
                            )}
                          >
                            <span className="block text-xs font-semibold">{fp.label}</span>
                            <span className="block text-[11px] text-muted-foreground">{fp.hint}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Non-blocking Clinical Fasting Mismatch Tip */}
                    {anySelectedRequiresFasting && fastingPlan === "after_breakfast" && (
                      <div
                        role="note"
                        className="mt-2 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-bg/75 px-3 py-2.5 text-xs leading-relaxed text-foreground"
                      >
                        <Utensils className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-hidden />
                        <div>
                          <p className="font-semibold text-warning-ink">
                            Clinical tip: Selected panel works best on an empty stomach
                          </p>
                          <p className="mt-0.5 text-foreground-2">
                            Lipid Profile &amp; Fasting Blood Sugar are most accurate after a 10–12 hr overnight fast
                            (plain water is fine). You can still keep this slot — our nurse or doctor will help adjust
                            your tests at the canopy if you&apos;ve already had breakfast.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Source capture only when no UTM/src param arrived */}
                  {!urlSource && (
                    <div className="space-y-1.5">
                      <span className={fieldLabelClass}>
                        How did you hear about the camp? <span className="font-normal text-muted-foreground">(optional)</span>
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {SOURCE_OPTIONS.map((opt) => {
                          const active = sourceChoice === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setSourceChoice(opt.value)}
                              className={cn(
                                "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-ring",
                                active
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-background text-foreground hover:border-primary/40",
                              )}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Post-Camp Home-Visit Waitlist 1-Tap Opt-In */}
                  <div className="space-y-2.5 rounded-2xl border border-primary/20 bg-aqua/35 p-3.5">
                    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        checked={wantsHomeVisits}
                        onChange={(e) => setWantsHomeVisits(e.target.checked)}
                        className="mt-0.5 size-4 rounded border-primary accent-primary"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 font-semibold text-foreground">
                          <Bell className="size-3.5 text-primary" aria-hidden />
                          Notify me when Nivar Home Nurse Visits launch in {camp.society.name}
                        </span>
                        <span className="mt-0.5 block text-xs text-foreground-2">
                          Get priority slots &amp; ₹0 travel fee for home check-ups, Smart ECG, injections &amp; blood
                          tests.
                        </span>
                      </span>
                    </label>
                    {wantsHomeVisits && (
                      <div className="flex flex-wrap gap-1.5 pl-6">
                        {HOME_VISIT_INTEREST_OPTIONS.map((interest) => {
                          const on = homeVisitInterests.includes(interest);
                          return (
                            <button
                              key={interest}
                              type="button"
                              onClick={() =>
                                setHomeVisitInterests((cur) =>
                                  on ? cur.filter((x) => x !== interest) : [...cur, interest],
                                )
                              }
                              className={cn(
                                "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors focus-ring",
                                on
                                  ? "border-primary bg-primary text-white"
                                  : "border-border bg-card text-foreground-2 hover:border-primary/40",
                              )}
                            >
                              {interest}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <label className="flex cursor-pointer items-center gap-2.5 pt-1 text-xs text-foreground-2">
                      <input
                        type="checkbox"
                        checked={whatsappOptIn}
                        onChange={(e) => setWhatsappOptIn(e.target.checked)}
                        className="size-4 rounded border-primary accent-primary"
                      />
                      Send my Digital Camp Pass, slot reminders &amp; lab report on WhatsApp
                    </label>
                  </div>

                  {/* Friendly Duplicate-Phone Card */}
                  {duplicatePass && (
                    <div
                      role="status"
                      className="space-y-3 rounded-2xl border border-primary/35 bg-aqua/65 p-4 text-sm text-foreground"
                    >
                      <div className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                        <div>
                          <p className="font-semibold text-ink">
                            This mobile number is already registered for {camp.society.name} Camp!
                          </p>
                          <p className="mt-1 text-xs text-ink-2">
                            Booking ID: <strong className="font-mono">{duplicatePass.bookingCode}</strong> · Customer
                            ID: <strong className="font-mono">{duplicatePass.customerCode}</strong>
                            {duplicatePass.slotLabel ? ` · Slot: ${duplicatePass.slotLabel} IST` : ""}
                          </p>
                          <p className="mt-1 text-xs text-ink-2">
                            During our pilot camp, 1 free CBC is allotted per mobile number. Registering a family
                            member? Enter their mobile number above.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={
                            isSignedInCustomer
                              ? `/app/camp/${duplicatePass.id}`
                              : `/login?phone=${encodeURIComponent(phoneDigits(phone))}&next=${encodeURIComponent(
                                  `/app/camp/${duplicatePass.id}`,
                                )}`
                          }
                          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-white hover:bg-primary-hover focus-ring"
                        >
                          View Existing Camp Pass
                          <ArrowRight className="size-3.5" aria-hidden />
                        </Link>
                      </div>
                    </div>
                  )}

                  {formError && !duplicatePass && (
                    <p role="alert" className={fieldErrorClass}>
                      {formError}
                    </p>
                  )}
                </Surface>
              </section>
            </div>

            {/* RIGHT STICKY DESKTOP SUMMARY RAIL */}
            <aside className="hidden space-y-4 lg:sticky lg:top-24 lg:block">
              <Surface className="overflow-hidden">
                <div className="border-b border-border bg-primary/5 px-4 py-3.5">
                  <p className="text-small font-semibold text-foreground">Your Camp Summary</p>
                  <p className="text-xs text-muted-foreground">{camp.society.name} · Health Camp</p>
                </div>

                <div className="space-y-2.5 px-4 py-3.5 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium text-foreground">5 Free Basic Vitals</span>
                    <span className="font-semibold text-success">FREE</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-medium text-foreground">CBC Blood Test</span>
                    <span
                      className={cn(
                        "font-semibold",
                        isVitalsOnlySelection
                          ? "text-muted-foreground"
                          : freeCbcAvailable
                            ? "text-success"
                            : "text-muted-foreground",
                      )}
                    >
                      {isVitalsOnlySelection
                        ? "Skipped (Vitals only)"
                        : freeCbcMode === "unlimited"
                          ? "FREE"
                          : freeCbcRemaining > 0
                            ? "FREE (FCFS)"
                            : "Quota full"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-foreground-2">Pre-test Doctor Consult</span>
                    <span className="font-semibold text-primary">{wantsConsult ? "Included · FREE" : "Skipped"}</span>
                  </div>
                  {wantsFreeEcg && freeEcgItem && (
                    <div className="flex justify-between gap-2 border-t border-border/60 pt-2">
                      <span className="truncate font-medium text-foreground">{freeEcgItem.name}</span>
                      <span className="shrink-0 font-semibold text-success">
                        <span className="tabular mr-1 text-xs font-normal text-muted-foreground line-through">
                          {formatINR(freeEcgItem.mrpPrice || 399)}
                        </span>
                        FREE
                      </span>
                    </div>
                  )}

                  {selectedItems.map((item) => (
                    <div key={item.id} className="flex justify-between gap-2 border-t border-border/60 pt-2">
                      <span className="truncate text-foreground-2">+ {item.name}</span>
                      <span className="tabular shrink-0 font-semibold">{formatINR(item.campPrice)}</span>
                    </div>
                  ))}

                  {selectedSlot && (
                    <div className="flex items-center gap-2 rounded-xl bg-aqua/65 px-3 py-2 text-xs font-semibold text-primary">
                      <Clock className="size-3.5 shrink-0" aria-hidden />
                      <span className="tabular truncate">{selectedSlot.label} IST</span>
                    </div>
                  )}
                </div>

                <div className="border-t border-dashed border-border px-4 py-3">
                  <div className="flex items-baseline justify-between">
                    <div>
                      <span className="block text-small font-semibold text-foreground">Pay at Camp Desk</span>
                      <span className="block text-xs font-medium text-success">
                        ₹0 Payable Online · Pay at Camp Desk (UPI / Cash)
                      </span>
                    </div>
                    <span className="tabular text-xl font-bold text-foreground">
                      {deskPayableTotal > 0 ? formatINR(deskPayableTotal) : "₹0"}
                    </span>
                  </div>
                  {totalSavings > 0 && (
                    <p className="mt-1 text-right text-xs font-semibold text-signal-ink">
                      You save {formatINR(totalSavings)} with camp pricing
                    </p>
                  )}
                </div>
              </Surface>

              <Button
                type="submit"
                disabled={submitting}
                className="h-12 w-full rounded-full bg-marigold text-small font-semibold text-ink hover:bg-marigold-hover"
              >
                {submitting ? (
                  <>
                    <LoaderCircle className="size-4 animate-spin" aria-hidden /> Confirming slot…
                  </>
                ) : (
                  <>
                    Confirm Camp Slot
                    <ArrowRight className="size-4" aria-hidden />
                  </>
                )}
              </Button>

              <div className="rounded-2xl border border-border bg-card p-4 text-xs text-foreground-2">
                <p className="mb-2 flex items-center gap-1.5 font-semibold text-primary">
                  <Activity className="size-3.5" aria-hidden /> Nivar Camp Clinical Standards
                </p>
                <ul className="space-y-1.5">
                  <li>• Full-time KSNC registered nurses &amp; sterile single-use kits</li>
                  <li>• NABL-accredited partner lab processing</li>
                  <li>• Digital reports in 12–24 hrs on WhatsApp &amp; in your Nivar account</li>
                </ul>
                <a
                  href={campSupportWaHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 font-semibold text-primary underline underline-offset-4 hover:text-primary-hover focus-ring"
                >
                  <MessageCircle className="size-3.5 shrink-0" aria-hidden />
                  Questions? WhatsApp +91 95389 42727
                </a>
              </div>
            </aside>
          </div>

          {/* MOBILE STICKY BOTTOM CTA BAR */}
          <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card/95 backdrop-blur-md pb-safe lg:hidden">
            <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="tabular text-base font-bold text-foreground">
                  {deskPayableTotal > 0
                    ? `${formatINR(deskPayableTotal)} at camp desk`
                    : isVitalsOnlySelection
                      ? "₹0 · Vitals & Doctor Only"
                      : "₹0 · Free Camp Slot"}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  ₹0 online · {selectedSlot ? `${selectedSlot.label} IST` : "Pick a 30-min slot"}
                </p>
              </div>
              <Button
                type="submit"
                disabled={submitting}
                className="h-11 shrink-0 rounded-full bg-marigold px-5 text-sm font-semibold text-ink hover:bg-marigold-hover"
              >
                {submitting ? (
                  <>
                    <LoaderCircle className="size-4 animate-spin" aria-hidden /> Saving…
                  </>
                ) : (
                  <>
                    Confirm Slot
                    <ArrowRight className="size-4" aria-hidden />
                  </>
                )}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </AdaptivePatientShell>
  );
}
