"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  HeartPulse,
  MapPin,
  ShieldCheck,
  Stethoscope,
  UserPlus,
  Utensils,
} from "lucide-react";
import { toast } from "sonner";
import { AdaptivePatientShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  trackCampAddonToggled,
  trackCampPageViewed,
  trackCampRegistrationConfirmed,
  trackCampSlotSelected,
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

const GENDER_OPTIONS: Array<{ value: Gender; label: string }> = [
  { value: "male", label: GENDER_LABEL.male },
  { value: "female", label: GENDER_LABEL.female },
  { value: "other", label: GENDER_LABEL.other },
];

const CHOICE_CARD =
  "rounded-2xl border bg-card text-left transition duration-150 outline-none focus-ring active:scale-[0.985] motion-reduce:transform-none";
const chosen = (on: boolean) => (on ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary/40");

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
 * Society health camp pre-registration: three steps on one mobile-first page —
 * what you want, when you'll come, who you are. Everything free is stated once,
 * and the only questions asked are the ones the camp desk cannot answer for you.
 */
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

  // Step 1: what the resident wants
  const [wantsFreeCbc, setWantsFreeCbc] = useState(true);
  const [wantsFreeEcg, setWantsFreeEcg] = useState(true);
  const [wantsConsult, setWantsConsult] = useState(true);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [testsOpen, setTestsOpen] = useState(false);
  const [fastingPlan, setFastingPlan] = useState<CampFastingPlan>("not_sure");

  // Step 2: when
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);

  // Step 3: who
  const [nameTyped, setNameTyped] = useState<string | null>(null);
  const [ageTyped, setAgeTyped] = useState<string | null>(null);
  const [genderChosen, setGenderChosen] = useState<Gender | null>(null);
  const [phoneTyped, setPhoneTyped] = useState<string | null>(null);
  const [emailTyped, setEmailTyped] = useState<string | null>(null);
  const [wantsHomeVisits, setWantsHomeVisits] = useState(true);

  const [familyMemberMode, setFamilyMemberMode] = useState(false);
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
        if (!controller.signal.aborted) setLoadError(errorMessage(err, "Couldn't load camp details right now."));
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
  const freeCbcAvailable = (camp?.freeCbcMode ?? "capped_fcfs") === "unlimited" || freeCbcRemaining > 0;

  const packages = useMemo(
    () => catalog.filter((i) => i.itemType === "subsidized_package" && i.isActive),
    [catalog],
  );
  const tests = useMemo(() => catalog.filter((i) => i.itemType === "subsidized_test" && i.isActive), [catalog]);
  const freeEcgItem = useMemo(() => catalog.find((i) => i.code === "FREE_ECG" && i.isActive) ?? null, [catalog]);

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

  const finalCatalogItemIds = useMemo(
    () => [...selectedItemIds, ...(wantsFreeEcg && freeEcgItem ? [freeEcgItem.id] : [])],
    [selectedItemIds, wantsFreeEcg, freeEcgItem],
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
    const groups: Array<{ label: string; items: CampSlotDto[] }> = [
      { label: "Morning", items: [] },
      { label: "Afternoon", items: [] },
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

  const toggleCatalogItem = (item: CampCatalogItemDto) => {
    if (item.itemType === "subsidized_test" && overlappingTestsByCode[item.code]) return;

    const already = selectedItemIds.includes(item.id);
    if (already) {
      setSelectedItemIds((cur) => cur.filter((id) => id !== item.id));
    } else {
      const nextIds = [...selectedItemIds, item.id];
      if (item.itemType === "subsidized_package") {
        // A package covers its own tests, so drop any individual test it already includes.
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

      if (isSignedInCustomer && !familyMemberMode) {
        router.replace(`/app/camp/${res.registration.id}`);
        return;
      }
      setConfirmedGuestPass(res.registration);
      refreshCamp(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      if (err instanceof ApiError) {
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

  // ---- Confirmed pass (guest or family member) -----------------------------
  if (confirmedGuestPass) {
    const pass = confirmedGuestPass;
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
              <p className="font-semibold text-success">You&apos;re registered</p>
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
                href={
                  isSignedInCustomer
                    ? `/app/camp/${pass.id}`
                    : `/login?phone=${encodeURIComponent(pass.phone)}&next=${encodeURIComponent(`/app/camp/${pass.id}`)}`
                }
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-marigold px-4 text-xs font-semibold text-ink hover:bg-marigold-hover focus-ring"
              >
                {isSignedInCustomer ? "Open live pass" : "Sign in to track reports"}
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          </section>

          <Surface className="flex flex-col items-start justify-between gap-3 p-4 sm:flex-row sm:items-center">
            <p className="text-small font-semibold text-foreground">Registering a parent or spouse?</p>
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

  return (
    <AdaptivePatientShell maxWidth="5xl">
      <div className="mx-auto max-w-3xl space-y-5 pb-28 sm:pb-6">
        {existing && !familyMemberMode && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-aqua/60 p-4">
            <p className="text-small text-foreground">
              You&apos;re already registered · <span className="font-mono font-semibold">{existing.bookingCode}</span>
            </p>
            <Link
              href={`/app/camp/${existing.id}`}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground focus-ring"
            >
              Open my pass
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>
        )}

        {/* Compact hero: what, where, when, and the one scarcity fact that matters. */}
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
              KSNC nurses
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-white ring-1 ring-white/15">
              Reports in 12–24 hrs
            </span>
          </div>
        </section>

        <form id="register" onSubmit={handleSubmit} className="scroll-mt-20 space-y-7">
          {/* ---- STEP 1: what you want ---- */}
          <section aria-labelledby={`${uid}-what`} className="space-y-3">
            <div id={`${uid}-what`}>
              <StepHead n={1} title="Pick what you need" hint="free items included" />
            </div>

            {/* Everything free, stated once, each line a real choice or a plain fact. */}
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
                    <span className="block text-small font-semibold text-foreground">12-lead Smart ECG</span>
                    <span className="block text-sm text-muted-foreground">On the spot · worth ₹399</span>
                  </span>
                  <Box checked={wantsFreeEcg} />
                </button>
              )}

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
                  <span className="block text-small font-semibold text-foreground">Doctor consultation</span>
                  <span className="block text-sm text-muted-foreground">Live video with a Nivar doctor · free</span>
                </span>
                <Box checked={wantsConsult} />
              </button>
            </Surface>

            {/* Subsidized packages — the card layout residents already know from /book. */}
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

            {/* Individual tests, collapsed by default so the page stays short. */}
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
                  <p className="mb-2 text-sm font-semibold text-muted-foreground">
                    {group.label} <span className="font-normal">· {group.window}</span>
                  </p>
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
            <p className="text-sm text-muted-foreground">
              Slots just keep the queue short. Arrive early and we&apos;ll take you if the desk is free.
            </p>
          </section>

          {/* ---- STEP 3: who ---- */}
          <section ref={detailsSectionRef} aria-labelledby={`${uid}-who`} className="space-y-3">
            <div id={`${uid}-who`}>
              <StepHead n={3} title="Your details" hint="takes 20 seconds" />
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
                    placeholder="42"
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
                <p className="mt-1 text-sm text-muted-foreground">Your report link comes here on WhatsApp.</p>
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
                href={`/login?phone=${encodeURIComponent(phone)}&next=${encodeURIComponent(`/app/camp/${duplicatePass.id}`)}`}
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
              slotLabel={selectedSlot ? `${formatClock(selectedSlot.startTime)} – ${formatClock(selectedSlot.endTime)}` : null}
              submitting={submitting}
              isWalkInMode={isWalkInMode}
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
          slotLabel={selectedSlot ? `${formatClock(selectedSlot.startTime)} – ${formatClock(selectedSlot.endTime)}` : null}
          submitting={submitting}
          isWalkInMode={isWalkInMode}
          compact
          onConfirm={handleSubmit}
        />
      </div>
    </AdaptivePatientShell>
  );
}

/** The total the resident pays at the desk, plus the confirm action. */
function SummaryAndConfirm({
  payableTotal,
  totalSavings,
  drawsBlood,
  slotLabel,
  submitting,
  isWalkInMode,
  compact,
  onConfirm,
}: {
  payableTotal: number;
  totalSavings: number;
  drawsBlood: boolean;
  slotLabel: string | null;
  submitting: boolean;
  isWalkInMode: boolean;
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
        disabled={submitting}
        className="h-12 shrink-0 rounded-full px-5 text-small font-semibold"
      >
        {submitting ? "Confirming…" : isWalkInMode ? "Register at desk" : "Confirm slot"}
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
