"use client";

import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  CircleAlert,
  Droplet,
  Eye,
  EyeOff,
  Gauge,
  HeartPulse,
  LoaderCircle,
  Plus,
  RotateCw,
  Scale,
  Thermometer,
  Timer,
  Trash2,
  Wind,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/api";
import { evaluateClinicalAlerts } from "@/lib/clinical-alerts";
import {
  SUGAR_TYPE_LABEL,
  VITAL_INFO,
  formatTime,
  sugarNormalRange,
  vitalAssessment,
  vitalToneClass,
  type VitalAssessment,
} from "@/lib/format";
import { useOnReconnect } from "@/lib/socket";
import type {
  Booking,
  BpArm,
  BpPosture,
  BpReading,
  ScalarVitalReading,
  ServiceCode,
  SugarType,
  Vitals,
  VitalsReadings,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { MAX_VITAL_READINGS, checkBpVariance, computeVitalsAverages } from "@/lib/vitals-avg";

/** The same sign the doctor's views use for "not recorded", so an empty field never looks like a reading. */
const EMPTY = "--";

type NumKey = Exclude<keyof Vitals, "sugarType" | "recordedAt" | "consciousness" | "readings" | "bpReadingCount">;
type ScalarReadingsKey = Exclude<keyof VitalsReadings, "bp">;

interface FieldDef {
  key: NumKey;
  label: string;
  min: number;
  max: number;
  decimals?: boolean;
  /** Shown with the range when a value is out of it. */
  example?: string;
}

type CardId = "bp" | "sugar" | "heartRate" | "spo2" | "temperature" | "respiratoryRate" | "weight";

interface CardDef {
  id: CardId;
  title: string;
  unit: string;
  icon: LucideIcon;
  code?: ServiceCode;
  readingsKey?: keyof VitalsReadings;
  fields: FieldDef[];
  normal?: (sugarType: SugarType) => string;
  assess?: (v: Partial<Record<NumKey, number>>, sugarType: SugarType) => VitalAssessment | null;
}

const BP_SYS_FIELD: FieldDef = { key: "bpSystolic", label: "Systolic", min: 50, max: 260 };
const BP_DIA_FIELD: FieldDef = { key: "bpDiastolic", label: "Diastolic", min: 30, max: 180 };

const CARDS: CardDef[] = [
  {
    id: "bp",
    title: "Blood pressure",
    unit: "mmHg",
    icon: Gauge,
    code: "BP",
    readingsKey: "bp",
    fields: [BP_SYS_FIELD, BP_DIA_FIELD],
    normal: () => VITAL_INFO.bp.normalRange,
    assess: (v) =>
      v.bpSystolic != null && v.bpDiastolic != null
        ? vitalAssessment("bp", {
            systolic: v.bpSystolic,
            diastolic: v.bpDiastolic,
          })
        : null,
  },
  {
    id: "sugar",
    title: "Blood sugar",
    unit: "mg/dL",
    icon: Droplet,
    code: "SUGAR",
    readingsKey: "sugar",
    fields: [{ key: "sugar", label: "Glucose", min: 20, max: 700 }],
    normal: (t) => sugarNormalRange(t),
    assess: (v, t) => (v.sugar != null ? vitalAssessment("sugar", v.sugar, { sugarType: t }) : null),
  },
  {
    id: "heartRate",
    title: "Heart rate",
    unit: "bpm",
    icon: HeartPulse,
    code: "HR",
    readingsKey: "heartRate",
    fields: [
      {
        key: "heartRate",
        label: "Heart rate",
        min: 20,
        max: 250,
      },
    ],
    normal: () => VITAL_INFO.heartRate.normalRange,
    assess: (v) => (v.heartRate != null ? vitalAssessment("heartRate", v.heartRate) : null),
  },
  {
    id: "spo2",
    title: "SpO2",
    unit: "%",
    icon: Wind,
    code: "SPO2",
    readingsKey: "spo2",
    fields: [{ key: "spo2", label: "SpO2", min: 50, max: 100 }],
    normal: () => VITAL_INFO.spo2.normalRange,
    assess: (v) => (v.spo2 != null ? vitalAssessment("spo2", v.spo2) : null),
  },
  {
    id: "temperature",
    title: "Temperature",
    unit: "°F",
    icon: Thermometer,
    readingsKey: "temperatureF",
    fields: [
      {
        key: "temperatureF",
        label: "Temperature",
        min: 90,
        max: 110,
        decimals: true,
        example: "98.6",
      },
    ],
    normal: () => VITAL_INFO.temperature.normalRange,
    assess: (v) => (v.temperatureF != null ? vitalAssessment("temperature", v.temperatureF) : null),
  },
  {
    id: "respiratoryRate",
    title: "Respiratory rate",
    unit: "/min",
    icon: Activity,
    readingsKey: "respiratoryRate",
    fields: [
      {
        key: "respiratoryRate",
        label: "Resp. rate",
        min: 6,
        max: 50,
        example: "16",
      },
    ],
    normal: () => "12-20",
    assess: (v) =>
      v.respiratoryRate != null
        ? v.respiratoryRate <= 11
          ? { level: "low", label: "Low" }
          : v.respiratoryRate >= 21
            ? { level: "high", label: "High" }
            : { level: "normal", label: "Normal" }
        : null,
  },
  {
    id: "weight",
    title: "Weight",
    unit: "kg",
    icon: Scale,
    fields: [
      {
        key: "weightKg",
        label: "Weight",
        min: 1,
        max: 300,
        decimals: true,
      },
    ],
  },
];

const SUGAR_TYPES: SugarType[] = ["fasting", "random", "pp"];
const BP_ARMS: { value: BpArm; label: string }[] = [
  { value: "left", label: "Left arm" },
  { value: "right", label: "Right arm" },
];
const BP_POSTURES: { value: BpPosture; label: string }[] = [
  { value: "seated", label: "Seated" },
  { value: "standing", label: "Standing" },
];
const AUTOSAVE_MS = 900;
const REST_TIMER_SECONDS = 60;
/** After a failed save: try again after 5 s, 15 s, then every 30 s (and at once when the network returns). */
const RETRY_MS = [5000, 15000, 30000];

type SaveState = "idle" | "pending" | "saving" | "saved" | "error";

function toDraft(n: number | undefined | null): string {
  return n == null ? "" : String(n);
}

function rangeError(f: FieldDef, unit: string): string {
  const range = unit === "%" ? `${f.min} and ${f.max}%` : `${f.min} and ${f.max} ${unit}`;
  return `Should be between ${range}${f.example ? ` (for example ${f.example})` : ""}`;
}

function parseField(raw: string, f: FieldDef, unit: string): { value: number | null; error: string | null } {
  const t = raw.trim();
  if (!t) return { value: null, error: null };
  const n = Number(t);
  if (!Number.isFinite(n)) return { value: null, error: "Enter a number" };
  if (n < f.min || n > f.max) return { value: null, error: rangeError(f, unit) };
  return {
    value: f.decimals ? Math.round(n * 10) / 10 : Math.round(n),
    error: null,
  };
}

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state === "saving" || state === "pending")
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
        Saving
      </span>
    );
  if (state === "saved")
    return (
      <span className="flex items-center gap-1 text-xs font-medium text-success">
        <span className="flex size-4 items-center justify-center rounded-full bg-success text-white">
          <Check className="size-2.5" strokeWidth={3.5} aria-hidden />
        </span>
        Saved
      </span>
    );
  if (state === "error")
    return (
      <span className="flex items-center gap-1 text-xs font-medium text-danger">
        <CircleAlert className="size-3.5" aria-hidden />
        Not saved
      </span>
    );
  return null;
}

function SaveErrorBanner({ saveError, onRetry }: { saveError: string | null; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-danger/5 px-3 py-2.5 ring-1 ring-danger/25 ring-inset">
      <CircleAlert className="mt-0.5 size-4 shrink-0 self-start text-danger" aria-hidden />
      <div className="min-w-0 flex-1 basis-40 text-sm">
        <p>
          <span className="font-semibold text-danger">Not saved.</span> {saveError}
        </p>
        <p className="text-muted-foreground">We keep trying while this page is open.</p>
      </div>
      <Button
        variant="outline"
        className="ml-auto h-11 shrink-0 rounded-xl px-4 text-sm font-semibold"
        onClick={onRetry}
      >
        <RotateCw /> Try again
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Blood Pressure Multi-Reading Card (1-3 readings + AHA/ESH helper)         */
/* ------------------------------------------------------------------------- */

interface BpRowDraft {
  id: string;
  systolic: string;
  diastolic: string;
  arm?: BpArm;
  posture?: BpPosture;
  recordedAt: string;
  discarded: boolean;
}

function initBpRows(vitals: Vitals | null | undefined): BpRowDraft[] {
  const existing = vitals?.readings?.bp;
  if (Array.isArray(existing) && existing.length > 0) {
    return existing.slice(0, MAX_VITAL_READINGS).map((r, i) => ({
      id: `bp-init-${i}`,
      systolic: toDraft(r.systolic),
      diastolic: toDraft(r.diastolic),
      arm: r.arm,
      posture: r.posture,
      recordedAt: r.recordedAt || vitals?.recordedAt || new Date().toISOString(),
      discarded: Boolean(r.discarded),
    }));
  }
  if (vitals?.bpSystolic != null || vitals?.bpDiastolic != null) {
    return [
      {
        id: "bp-init-0",
        systolic: toDraft(vitals.bpSystolic),
        diastolic: toDraft(vitals.bpDiastolic),
        recordedAt: vitals.recordedAt || new Date().toISOString(),
        discarded: false,
      },
    ];
  }
  return [
    {
      id: "bp-init-0",
      systolic: "",
      diastolic: "",
      recordedAt: "",
      discarded: false,
    },
  ];
}

function bpPayloadSignature(readings: BpReading[]): string {
  return JSON.stringify(
    readings.map((r) => ({
      s: r.systolic,
      d: r.diastolic,
      a: r.arm ?? null,
      p: r.posture ?? null,
      x: Boolean(r.discarded),
    })),
  );
}

function extractInitialBpReadings(vitals: Vitals | null | undefined): BpReading[] {
  if (Array.isArray(vitals?.readings?.bp) && vitals.readings.bp.length > 0) {
    return vitals.readings.bp.slice(0, MAX_VITAL_READINGS);
  }
  if (vitals?.bpSystolic != null && vitals?.bpDiastolic != null) {
    return [
      {
        systolic: vitals.bpSystolic,
        diastolic: vitals.bpDiastolic,
        recordedAt: vitals.recordedAt || "",
      },
    ];
  }
  return [];
}

function parseBpRows(rows: BpRowDraft[], unit: string, fallbackIso = "") {
  const parsed = rows.map((row) => {
    const sys = parseField(row.systolic, BP_SYS_FIELD, unit);
    const dia = parseField(row.diastolic, BP_DIA_FIELD, unit);
    const complete = sys.value != null && dia.value != null && !sys.error && !dia.error;
    const partial = (row.systolic.trim() !== "") !== (row.diastolic.trim() !== "");
    return { row, sys, dia, complete, partial };
  });

  const validReadings: BpReading[] = parsed
    .filter((p) => p.complete)
    .map((p) => ({
      systolic: p.sys.value!,
      diastolic: p.dia.value!,
      ...(p.row.arm ? { arm: p.row.arm } : {}),
      ...(p.row.posture ? { posture: p.row.posture } : {}),
      recordedAt: p.row.recordedAt || fallbackIso,
      ...(p.row.discarded ? { discarded: true } : {}),
    }));

  const hasRangeError = parsed.some((p) => Boolean(p.sys.error || p.dia.error));
  const hasPartial = parsed.some((p) => p.partial);
  return { parsed, validReadings, hasRangeError, hasPartial };
}

function BpVitalCard({
  def,
  booked,
  booking,
  onSaved,
  onFailedChange,
}: {
  def: CardDef;
  booked: boolean;
  booking: Booking;
  onSaved: (b: Booking) => void;
  onFailedChange?: (title: string, failed: boolean) => void;
}) {
  const uid = useId();
  const Icon = def.icon;
  const [rows, setRows] = useState<BpRowDraft[]>(() => initBpRows(booking.vitals));
  const [state, setState] = useState<SaveState>(() =>
    extractInitialBpReadings(booking.vitals).length > 0 ? "saved" : "idle",
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [restSeconds, setRestSeconds] = useState(0);
  const [restComplete, setRestComplete] = useState(false);

  const rowSeqRef = useRef(10);
  const savedSigRef = useRef<string>(bpPayloadSignature(extractInitialBpReadings(booking.vitals)));
  const timer = useRef<number | null>(null);
  const latestRowsRef = useRef(rows);
  useEffect(() => {
    latestRowsRef.current = rows;
  });

  // Non-blocking 60-second AHA/ESH rest countdown between BP readings
  useEffect(() => {
    if (restSeconds <= 0) return;
    const id = window.setTimeout(() => {
      if (restSeconds === 1) {
        setRestSeconds(0);
        setRestComplete(true);
      } else {
        setRestSeconds((s) => Math.max(0, s - 1));
      }
    }, 1000);
    return () => window.clearTimeout(id);
  }, [restSeconds]);

  const { parsed, validReadings, hasRangeError } = parseBpRows(rows, def.unit);
  const averaged = computeVitalsAverages({ readings: { bp: validReadings } });
  const activeCount = averaged.bpReadingCount ?? 0;
  const discardedCount = validReadings.filter((r) => r.discarded).length;
  const avgValues: Partial<Record<NumKey, number>> = {
    ...(averaged.bpSystolic != null ? { bpSystolic: averaged.bpSystolic } : {}),
    ...(averaged.bpDiastolic != null ? { bpDiastolic: averaged.bpDiastolic } : {}),
  };
  const assessment = def.assess?.(avgValues, "random") ?? null;
  const liveEval = evaluateClinicalAlerts(averaged);
  const isCriticalCard = liveEval.highestSeverity === "critical";
  const variance = checkBpVariance(validReadings);

  const save = useCallback(async () => {
    timer.current = null;
    const current = latestRowsRef.current;
    const evaluated = parseBpRows(current, def.unit, new Date().toISOString());
    if (evaluated.hasRangeError) {
      const nextChecked: Record<string, boolean> = {};
      for (const p of evaluated.parsed) {
        if (p.sys.error) nextChecked[`${p.row.id}-sys`] = true;
        if (p.dia.error) nextChecked[`${p.row.id}-dia`] = true;
      }
      setChecked((prev) => ({ ...prev, ...nextChecked }));
      setState("idle");
      return;
    }
    if (evaluated.hasPartial) {
      // Wait for both systolic & diastolic on an in-progress row before writing.
      setState("idle");
      return;
    }

    const sig = bpPayloadSignature(evaluated.validReadings);
    if (sig === savedSigRef.current) {
      setState(evaluated.validReadings.length > 0 ? "saved" : "idle");
      return;
    }

    setState("saving");
    try {
      const res = await api.put<{ booking: Booking }>(`/bookings/${booking.id}/vitals`, {
        readings: { bp: evaluated.validReadings },
      });
      savedSigRef.current = sig;
      setSaveError(null);
      if (!timer.current) setState(evaluated.validReadings.length > 0 ? "saved" : "idle");
      onSaved(res.booking);
    } catch (err) {
      setSaveError(errorMessage(err, "Couldn't save."));
      setState("error");
    }
  }, [booking.id, def.unit, onSaved]);

  const schedule = (delay = AUTOSAVE_MS) => {
    if (timer.current) window.clearTimeout(timer.current);
    setState("pending");
    timer.current = window.setTimeout(() => void save(), delay);
  };

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const attempts = useRef(0);
  useEffect(() => {
    if (state !== "error") {
      if (state === "saved") attempts.current = 0;
      return;
    }
    const delay = RETRY_MS[Math.min(attempts.current, RETRY_MS.length - 1)];
    const t = window.setTimeout(() => {
      attempts.current += 1;
      void save();
    }, delay);
    const onOnline = () => void save();
    window.addEventListener("online", onOnline);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("online", onOnline);
    };
  }, [state, save]);
  useOnReconnect(() => {
    if (state === "error") void save();
  });

  const reportFailed = useEffectEvent((failed: boolean) => onFailedChange?.(def.title, failed));
  const failed = state === "error";
  useEffect(() => {
    reportFailed(failed);
  }, [failed]);
  useEffect(() => () => reportFailed(false), []);

  const showState: SaveState = hasRangeError ? "idle" : state;

  const updateRow = (id: string, updater: (r: BpRowDraft) => BpRowDraft, delay = AUTOSAVE_MS) => {
    setRows((prev) => {
      const next = prev.map((r) => (r.id === id ? updater(r) : r));
      latestRowsRef.current = next;
      return next;
    });
    schedule(delay);
  };

  const addReadingRow = () => {
    if (rows.length >= MAX_VITAL_READINGS) return;
    rowSeqRef.current += 1;
    const prev = rows[rows.length - 1];
    const nextRow: BpRowDraft = {
      id: `bp-${rowSeqRef.current}`,
      systolic: "",
      diastolic: "",
      arm: prev?.arm,
      posture: prev?.posture ?? "seated",
      recordedAt: "",
      discarded: false,
    };
    setRestComplete(false);
    setRows((cur) => {
      const next = [...cur, nextRow];
      latestRowsRef.current = next;
      return next;
    });
  };

  const removeReadingRow = (id: string) => {
    if (rows.length <= 1) return;
    setRows((prev) => {
      const next = prev.filter((r) => r.id !== id);
      latestRowsRef.current = next;
      return next;
    });
    schedule(200);
  };

  const toggleRestTimer = () => {
    if (restSeconds > 0) {
      setRestSeconds(0);
      setRestComplete(false);
    } else {
      setRestComplete(false);
      setRestSeconds(REST_TIMER_SECONDS);
    }
  };

  const multiMode = rows.length > 1 || rows.some((r) => r.discarded);
  const nextReadingOrdinal = rows.length === 1 ? "2nd" : "3rd";

  return (
    <section
      id="vital-card-bp"
      className={cn(
        "flex scroll-mt-24 flex-col gap-3 rounded-2xl border bg-card p-4 shadow-soft",
        !booked && "min-[480px]:col-span-2",
        isCriticalCard ? "border-2 border-[#DC2626] bg-[#FDE8E8]/35" : "border-border",
      )}
      aria-labelledby={`${uid}-t`}
    >
      {/* Card Header */}
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground">
          <Icon className="size-[18px]" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h3 id={`${uid}-t`} className="truncate font-semibold">
            {def.title}
          </h3>
          {!booked && (
            <span className="rounded-full bg-muted px-1.5 py-px text-[10px] font-medium text-muted-foreground">
              Optional
            </span>
          )}
        </div>
        <span role="status">
          <SaveIndicator state={showState} />
        </span>
      </div>

      {/* Live Averaged BP Readout (prominent when 2+ active readings or any outlier excluded) */}
      {(activeCount >= 2 || (discardedCount > 0 && validReadings.length > 0)) && (
        <div
          aria-live="polite"
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5",
            isCriticalCard
              ? "border-[#DC2626]/40 bg-[#FDE8E8]/80 text-[#9B1C1C]"
              : "border-primary/25 bg-[#E6F4F3]/75 text-foreground",
          )}
        >
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-wide text-primary uppercase">
              {activeCount > 0 ? "Live averaged BP" : "No active readings"}
            </p>
            {activeCount > 0 && averaged.bpSystolic != null && averaged.bpDiastolic != null ? (
              <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 tabular-nums">
                <span className="text-lg font-bold tracking-tight">
                  {averaged.bpSystolic}/{averaged.bpDiastolic}
                </span>
                <span className="text-xs font-medium text-muted-foreground">mmHg</span>
                <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-semibold text-primary ring-1 ring-primary/20">
                  Avg of {activeCount}
                  {discardedCount > 0 ? ` · ${discardedCount} excluded` : ""}
                </span>
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-muted-foreground">
                All readings are excluded — include at least one reading to compute an average.
              </p>
            )}
          </div>
          {activeCount > 0 && assessment && !isCriticalCard && (
            <span
              className={cn(
                "inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold ring-1 ring-inset",
                vitalToneClass(assessment),
              )}
            >
              {assessment.label}
            </span>
          )}
        </div>
      )}

      {/* Readings rows (1..3) */}
      <div className="flex flex-col gap-3">
        {parsed.map(({ row, sys, dia }, idx) => {
          const sysErr = sys.error && checked[`${row.id}-sys`] ? sys.error : null;
          const diaErr = dia.error && checked[`${row.id}-dia`] ? dia.error : null;
          return (
            <div
              key={row.id}
              className={cn(
                "flex flex-col gap-2.5",
                multiMode && "rounded-xl border border-border/80 bg-muted/25 p-3",
                row.discarded && "border-dashed bg-muted/40 opacity-75",
              )}
            >
              {/* Row meta bar (shown when multi-reading or discarded, or clean metadata pills on single reading) */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {multiMode && (
                    <span className="text-xs font-semibold text-foreground">
                      Reading {idx + 1}
                    </span>
                  )}
                  {row.discarded && (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                      Excluded outlier
                    </span>
                  )}
                  {multiMode && row.recordedAt && !row.discarded && (
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {formatTime(row.recordedAt)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {(multiMode || (sys.value != null && dia.value != null)) && (
                    <button
                      type="button"
                      onClick={() =>
                        updateRow(row.id, (r) => ({ ...r, discarded: !r.discarded }), 200)
                      }
                      aria-pressed={row.discarded}
                      className={cn(
                        "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors outline-none focus-ring",
                        row.discarded
                          ? "bg-primary/10 text-primary hover:bg-primary/15"
                          : "bg-muted text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {row.discarded ? (
                        <>
                          <Eye className="size-3" aria-hidden /> Include
                        </>
                      ) : (
                        <>
                          <EyeOff className="size-3" aria-hidden /> Exclude outlier
                        </>
                      )}
                    </button>
                  )}
                  {rows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeReadingRow(row.id)}
                      aria-label={`Remove BP reading ${idx + 1}`}
                      className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-danger/10 hover:text-danger focus-ring"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  )}
                </div>
              </div>

              {/* Systolic / Diastolic inputs */}
              <div className="flex items-start gap-2">
                <label className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">Systolic</span>
                  <span className="relative block">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      enterKeyHint="next"
                      aria-label={`Blood pressure reading ${idx + 1} systolic`}
                      aria-invalid={sysErr ? true : undefined}
                      aria-describedby={sysErr ? `${uid}-${row.id}-sys-e` : undefined}
                      placeholder={EMPTY}
                      value={row.systolic}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, "");
                        if (!parseField(v, BP_SYS_FIELD, def.unit).error) {
                          setChecked((prev) => ({ ...prev, [`${row.id}-sys`]: false }));
                        }
                        setRestComplete(false);
                        const nowIso = new Date().toISOString();
                        updateRow(row.id, (r) => ({
                          ...r,
                          systolic: v,
                          recordedAt: r.recordedAt || nowIso,
                        }));
                      }}
                      onBlur={() => {
                        if (row.systolic) setChecked((prev) => ({ ...prev, [`${row.id}-sys`]: true }));
                        if (timer.current) schedule(0);
                      }}
                      className={cn(
                        "w-full min-w-0 scroll-mb-40 rounded-xl border bg-background pr-14 pl-3.5 font-semibold tabular-nums transition-colors outline-none placeholder:font-normal placeholder:text-muted-foreground/60 focus-visible:border-ring focus-ring",
                        multiMode ? "h-12 text-xl" : "h-14 text-2xl",
                        row.discarded && "line-through decoration-muted-foreground/60",
                        sysErr ? "border-danger ring-3 ring-danger/15" : "border-input",
                      )}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">
                      {def.unit}
                    </span>
                  </span>
                  {sysErr && (
                    <span id={`${uid}-${row.id}-sys-e`} className="text-[13px] leading-snug font-medium text-danger">
                      {sysErr}
                    </span>
                  )}
                </label>

                <span className={cn("text-2xl font-light text-muted-foreground", multiMode ? "pt-7" : "pt-8")}>
                  /
                </span>

                <label className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">Diastolic</span>
                  <span className="relative block">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      enterKeyHint="done"
                      aria-label={`Blood pressure reading ${idx + 1} diastolic`}
                      aria-invalid={diaErr ? true : undefined}
                      aria-describedby={diaErr ? `${uid}-${row.id}-dia-e` : undefined}
                      placeholder={EMPTY}
                      value={row.diastolic}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, "");
                        if (!parseField(v, BP_DIA_FIELD, def.unit).error) {
                          setChecked((prev) => ({ ...prev, [`${row.id}-dia`]: false }));
                        }
                        setRestComplete(false);
                        const nowIso = new Date().toISOString();
                        updateRow(row.id, (r) => ({
                          ...r,
                          diastolic: v,
                          recordedAt: r.recordedAt || nowIso,
                        }));
                      }}
                      onBlur={() => {
                        if (row.diastolic) setChecked((prev) => ({ ...prev, [`${row.id}-dia`]: true }));
                        if (timer.current) schedule(0);
                      }}
                      className={cn(
                        "w-full min-w-0 scroll-mb-40 rounded-xl border bg-background pr-14 pl-3.5 font-semibold tabular-nums transition-colors outline-none placeholder:font-normal placeholder:text-muted-foreground/60 focus-visible:border-ring focus-ring",
                        multiMode ? "h-12 text-xl" : "h-14 text-2xl",
                        row.discarded && "line-through decoration-muted-foreground/60",
                        diaErr ? "border-danger ring-3 ring-danger/15" : "border-input",
                      )}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">
                      {def.unit}
                    </span>
                  </span>
                  {diaErr && (
                    <span id={`${uid}-${row.id}-dia-e`} className="text-[13px] leading-snug font-medium text-danger">
                      {diaErr}
                    </span>
                  )}
                </label>
              </div>

              {/* Optional Arm & Posture clinical metadata pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex items-center gap-1 rounded-lg bg-muted/70 p-0.5" role="group" aria-label={`Reading ${idx + 1} arm`}>
                  {BP_ARMS.map((a) => {
                    const active = row.arm === a.value;
                    return (
                      <button
                        key={a.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          updateRow(
                            row.id,
                            (r) => ({ ...r, arm: r.arm === a.value ? undefined : a.value }),
                            300,
                          )
                        }
                        className={cn(
                          "h-7 rounded-md px-2 text-[11px] font-medium transition-colors outline-none focus-ring",
                          active
                            ? "bg-card text-foreground shadow-soft"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {a.label}
                      </button>
                    );
                  })}
                </div>

                <div className="inline-flex items-center gap-1 rounded-lg bg-muted/70 p-0.5" role="group" aria-label={`Reading ${idx + 1} posture`}>
                  {BP_POSTURES.map((p) => {
                    const active = row.posture === p.value;
                    return (
                      <button
                        key={p.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          updateRow(
                            row.id,
                            (r) => ({ ...r, posture: r.posture === p.value ? undefined : p.value }),
                            300,
                          )
                        }
                        className={cn(
                          "h-7 rounded-md px-2 text-[11px] font-medium transition-colors outline-none focus-ring",
                          active
                            ? "bg-card text-foreground shadow-soft"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* AHA/ESH >= 10/5 mmHg variance prompt */}
      {variance.flagged && rows.length < MAX_VITAL_READINGS && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D97706]/45 bg-[#FEF3C7]/65 px-3 py-2 text-xs text-[#92400E]"
        >
          <span className="min-w-0 flex-1 leading-snug font-medium">
            Difference {variance.diffSystolic}/{variance.diffDiastolic} mmHg (≥ 10/5 mmHg) — a 3rd seated reading is
            recommended.
          </span>
          <button
            type="button"
            onClick={addReadingRow}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#92400E] px-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 outline-none focus-ring"
          >
            <Plus className="size-3.5" aria-hidden /> Add 3rd reading
          </button>
        </div>
      )}

      {/* Add 2nd / 3rd reading + 60s AHA/ESH Rest Timer bar */}
      {rows.length < MAX_VITAL_READINGS && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addReadingRow}
            className="h-10 rounded-xl border-dashed px-3 text-xs font-semibold"
          >
            <Plus className="size-3.5" aria-hidden />
            Add {nextReadingOrdinal} reading ({rows.length}/{MAX_VITAL_READINGS})
          </Button>

          <button
            type="button"
            onClick={toggleRestTimer}
            className={cn(
              "inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold tabular-nums transition-colors outline-none focus-ring",
              restSeconds > 0
                ? "border-primary/40 bg-[#E6F4F3] text-primary"
                : restComplete
                  ? "border-success/40 bg-success-bg text-success"
                  : "border-border bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            <Timer className={cn("size-3.5", restSeconds > 0 && "animate-pulse")} aria-hidden />
            {restSeconds > 0
              ? `Rest ${formatCountdown(restSeconds)} · Stop`
              : restComplete
                ? "60s rest done · Restart"
                : "60s rest timer"}
          </button>
        </div>
      )}

      {showState === "error" && <SaveErrorBanner saveError={saveError} onRetry={() => void save()} />}

      {isCriticalCard && (
        <div
          role="alert"
          aria-live="assertive"
          className="flex items-start gap-2 rounded-xl border-2 border-[#DC2626] bg-[#FDE8E8] px-3 py-2 text-xs font-semibold text-[#9B1C1C]"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            CRITICAL RED FLAG — {liveEval.alerts[0]?.message} Duty doctor &amp; Nivar Ops are alerted when saved.
          </span>
        </div>
      )}

      {def.normal && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            Normal: {def.normal("random").replace(/^Below/, "below")} {def.unit}
          </span>
          {isCriticalCard ? (
            <span className="inline-flex h-6 items-center gap-1 rounded-full border-2 border-[#DC2626] bg-[#FDE8E8] px-2.5 text-[11px] font-bold text-[#9B1C1C] uppercase">
              <AlertTriangle className="size-3" aria-hidden /> CRITICAL
            </span>
          ) : assessment ? (
            <span
              className={cn(
                "inline-flex h-6 items-center rounded-full px-2.5 font-semibold ring-1 ring-inset",
                vitalToneClass(assessment),
              )}
            >
              {assessment.label}
            </span>
          ) : null}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------------- */
/* Scalar Vital Card (Single fast input + optional up to 3 repeat readings)  */
/* ------------------------------------------------------------------------- */

interface ScalarRowDraft {
  id: string;
  value: string;
  recordedAt: string;
  discarded: boolean;
}

function initScalarRows(
  vitals: Vitals | null | undefined,
  fieldKey: NumKey,
  readingsKey?: ScalarReadingsKey,
): ScalarRowDraft[] {
  const existing = readingsKey ? vitals?.readings?.[readingsKey] : undefined;
  if (Array.isArray(existing) && existing.length > 0) {
    return existing.slice(0, MAX_VITAL_READINGS).map((r, i) => ({
      id: `${fieldKey}-init-${i}`,
      value: toDraft(r.value),
      recordedAt: r.recordedAt || vitals?.recordedAt || new Date().toISOString(),
      discarded: Boolean(r.discarded),
    }));
  }
  const flat = vitals?.[fieldKey];
  if (typeof flat === "number") {
    return [
      {
        id: `${fieldKey}-init-0`,
        value: toDraft(flat),
        recordedAt: vitals?.recordedAt || new Date().toISOString(),
        discarded: false,
      },
    ];
  }
  return [{ id: `${fieldKey}-init-0`, value: "", recordedAt: "", discarded: false }];
}

function extractInitialScalarReadings(
  vitals: Vitals | null | undefined,
  fieldKey: NumKey,
  readingsKey?: ScalarReadingsKey,
): ScalarVitalReading[] {
  const existing = readingsKey ? vitals?.readings?.[readingsKey] : undefined;
  if (Array.isArray(existing) && existing.length > 0) {
    return existing.slice(0, MAX_VITAL_READINGS);
  }
  const flat = vitals?.[fieldKey];
  if (typeof flat === "number") {
    return [{ value: flat, recordedAt: vitals?.recordedAt || "" }];
  }
  return [];
}

function scalarPayloadSignature(readings: ScalarVitalReading[], sugarType?: SugarType | null): string {
  return JSON.stringify({
    r: readings.map((x) => ({ v: x.value, d: Boolean(x.discarded) })),
    st: sugarType ?? null,
  });
}

function parseScalarRows(rows: ScalarRowDraft[], field: FieldDef, unit: string, fallbackIso = "") {
  const parsed = rows.map((row) => ({
    row,
    ...parseField(row.value, field, unit),
  }));
  const validReadings: ScalarVitalReading[] = parsed
    .filter((p) => p.value != null && !p.error)
    .map((p) => ({
      value: p.value!,
      recordedAt: p.row.recordedAt || fallbackIso,
      ...(p.row.discarded ? { discarded: true } : {}),
    }));
  const hasRangeError = parsed.some((p) => Boolean(p.error));
  return { parsed, validReadings, hasRangeError };
}

function ScalarVitalCard({
  def,
  booked,
  booking,
  onSaved,
  onFailedChange,
}: {
  def: CardDef;
  booked: boolean;
  booking: Booking;
  onSaved: (b: Booking) => void;
  onFailedChange?: (title: string, failed: boolean) => void;
}) {
  const uid = useId();
  const Icon = def.icon;
  const field = def.fields[0];
  const readingsKey = def.readingsKey as ScalarReadingsKey | undefined;
  const initialVitals = booking.vitals ?? {};

  const [rows, setRows] = useState<ScalarRowDraft[]>(() =>
    initScalarRows(initialVitals, field.key, readingsKey),
  );
  const [sugarType, setSugarType] = useState<SugarType>(initialVitals.sugarType ?? "random");
  const [state, setState] = useState<SaveState>(() =>
    extractInitialScalarReadings(initialVitals, field.key, readingsKey).length > 0 ? "saved" : "idle",
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const rowSeqRef = useRef(10);
  const savedSigRef = useRef<string>(
    scalarPayloadSignature(
      extractInitialScalarReadings(initialVitals, field.key, readingsKey),
      def.id === "sugar" ? (initialVitals.sugarType ?? null) : null,
    ),
  );
  const timer = useRef<number | null>(null);
  const latestRef = useRef({ rows, sugarType });
  useEffect(() => {
    latestRef.current = { rows, sugarType };
  });

  const { parsed, validReadings, hasRangeError } = parseScalarRows(rows, field, def.unit);

  // Compute live clinical average from non-discarded readings
  const averaged: Vitals = readingsKey
    ? computeVitalsAverages({ readings: { [readingsKey]: validReadings } })
    : { ...(validReadings[0] && !validReadings[0].discarded ? { [field.key]: validReadings[0].value } : {}) };

  const avgValue = averaged[field.key];
  const activeCount = validReadings.filter((r) => !r.discarded).length;
  const discardedCount = validReadings.filter((r) => r.discarded).length;
  const values: Partial<Record<NumKey, number>> = avgValue != null ? { [field.key]: avgValue } : {};
  const assessment = def.assess?.(values, sugarType) ?? null;
  const liveEval = evaluateClinicalAlerts({
    ...values,
    ...(def.id === "sugar" ? { sugarType } : {}),
  });
  const isCriticalCard = liveEval.highestSeverity === "critical";

  const save = useCallback(async () => {
    timer.current = null;
    const { rows: curRows, sugarType: curSugarType } = latestRef.current;
    const evaluated = parseScalarRows(curRows, field, def.unit, new Date().toISOString());
    if (evaluated.hasRangeError) {
      const nextChecked: Record<string, boolean> = {};
      for (const p of evaluated.parsed) {
        if (p.error) nextChecked[p.row.id] = true;
      }
      setChecked((prev) => ({ ...prev, ...nextChecked }));
      setState("idle");
      return;
    }

    const activeValid = evaluated.validReadings.filter((r) => !r.discarded);
    const effectiveSugarType = def.id === "sugar" && activeValid.length > 0 ? curSugarType : null;
    const sig = scalarPayloadSignature(evaluated.validReadings, effectiveSugarType);
    if (sig === savedSigRef.current) {
      setState(evaluated.validReadings.length > 0 ? "saved" : "idle");
      return;
    }

    const patch: Record<string, unknown> = readingsKey
      ? { readings: { [readingsKey]: evaluated.validReadings } }
      : { [field.key]: activeValid[0]?.value ?? null };
    if (def.id === "sugar" && activeValid.length > 0) {
      patch.sugarType = curSugarType;
    }

    setState("saving");
    try {
      const res = await api.put<{ booking: Booking }>(`/bookings/${booking.id}/vitals`, patch);
      savedSigRef.current = sig;
      setSaveError(null);
      if (!timer.current) setState(evaluated.validReadings.length > 0 ? "saved" : "idle");
      onSaved(res.booking);
    } catch (err) {
      setSaveError(errorMessage(err, "Couldn't save."));
      setState("error");
    }
  }, [booking.id, def.id, def.unit, field, onSaved, readingsKey]);

  const schedule = (delay = AUTOSAVE_MS) => {
    if (timer.current) window.clearTimeout(timer.current);
    setState("pending");
    timer.current = window.setTimeout(() => void save(), delay);
  };

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const attempts = useRef(0);
  useEffect(() => {
    if (state !== "error") {
      if (state === "saved") attempts.current = 0;
      return;
    }
    const delay = RETRY_MS[Math.min(attempts.current, RETRY_MS.length - 1)];
    const t = window.setTimeout(() => {
      attempts.current += 1;
      void save();
    }, delay);
    const onOnline = () => void save();
    window.addEventListener("online", onOnline);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("online", onOnline);
    };
  }, [state, save]);
  useOnReconnect(() => {
    if (state === "error") void save();
  });

  const reportFailed = useEffectEvent((failed: boolean) => onFailedChange?.(def.title, failed));
  const failed = state === "error";
  useEffect(() => {
    reportFailed(failed);
  }, [failed]);
  useEffect(() => () => reportFailed(false), []);

  const showState: SaveState = hasRangeError ? "idle" : state;

  const updateRow = (id: string, updater: (r: ScalarRowDraft) => ScalarRowDraft, delay = AUTOSAVE_MS) => {
    setRows((prev) => {
      const next = prev.map((r) => (r.id === id ? updater(r) : r));
      latestRef.current = { rows: next, sugarType: latestRef.current.sugarType };
      return next;
    });
    schedule(delay);
  };

  const addRepeatRow = () => {
    if (!readingsKey || rows.length >= MAX_VITAL_READINGS) return;
    rowSeqRef.current += 1;
    setRows((prev) => {
      const next = [
        ...prev,
        { id: `${field.key}-${rowSeqRef.current}`, value: "", recordedAt: "", discarded: false },
      ];
      latestRef.current = { rows: next, sugarType: latestRef.current.sugarType };
      return next;
    });
  };

  const removeRepeatRow = (id: string) => {
    if (rows.length <= 1) return;
    setRows((prev) => {
      const next = prev.filter((r) => r.id !== id);
      latestRef.current = { rows: next, sugarType: latestRef.current.sugarType };
      return next;
    });
    schedule(200);
  };

  const pickSugarType = (t: SugarType) => {
    setSugarType(t);
    latestRef.current = { rows: latestRef.current.rows, sugarType: t };
    schedule(300);
  };

  const onSugarKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + SUGAR_TYPES.length) % SUGAR_TYPES.length;
    pickSugarType(SUGAR_TYPES[next]);
    (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };

  const multiMode = rows.length > 1 || rows.some((r) => r.discarded);
  const formattedAvg =
    avgValue != null ? (field.decimals ? avgValue.toFixed(1) : String(Math.round(avgValue))) : null;

  return (
    <section
      id={`vital-card-${def.id}`}
      className={cn(
        "flex scroll-mt-24 flex-col gap-3 rounded-2xl border bg-card p-4 shadow-soft",
        isCriticalCard ? "border-2 border-[#DC2626] bg-[#FDE8E8]/35" : "border-border",
      )}
      aria-labelledby={`${uid}-t`}
    >
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground">
          <Icon className="size-[18px]" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h3 id={`${uid}-t`} className="truncate font-semibold">
            {def.title}
          </h3>
          {!booked && (
            <span className="rounded-full bg-muted px-1.5 py-px text-[10px] font-medium text-muted-foreground">
              Optional
            </span>
          )}
        </div>
        <span role="status">
          <SaveIndicator state={showState} />
        </span>
      </div>

      {/* Live average badge when 2+ repeat readings exist */}
      {readingsKey && (activeCount >= 2 || (discardedCount > 0 && validReadings.length > 0)) && (
        <div
          aria-live="polite"
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs",
            isCriticalCard
              ? "border-[#DC2626]/40 bg-[#FDE8E8]/80 text-[#9B1C1C]"
              : "border-primary/25 bg-[#E6F4F3]/75 text-foreground",
          )}
        >
          {formattedAvg != null ? (
            <span className="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
              <span className="font-semibold text-primary">Avg of {activeCount}:</span>
              <span className="text-base font-bold">
                {formattedAvg}
                {def.unit === "%" ? "%" : ` ${def.unit}`}
              </span>
              {discardedCount > 0 && (
                <span className="text-[11px] text-muted-foreground">({discardedCount} excluded)</span>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">All readings excluded — include one to save.</span>
          )}
        </div>
      )}

      {/* Reading input(s) */}
      <div className="flex flex-col gap-2">
        {parsed.map(({ row, error }, idx) => {
          const shownError = error && checked[row.id] ? error : null;
          return (
            <div key={row.id} className="flex flex-col gap-1">
              {multiMode && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    Reading {idx + 1}
                    {row.discarded ? " · Excluded" : ""}
                  </span>
                  <div className="flex items-center gap-1">
                    {readingsKey && (
                      <button
                        type="button"
                        onClick={() => updateRow(row.id, (r) => ({ ...r, discarded: !r.discarded }), 200)}
                        aria-pressed={row.discarded}
                        className={cn(
                          "inline-flex h-6 items-center gap-1 rounded-full px-2 text-[10px] font-medium transition-colors outline-none focus-ring",
                          row.discarded
                            ? "bg-primary/10 text-primary"
                            : "bg-muted text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {row.discarded ? "Include" : "Exclude"}
                      </button>
                    )}
                    {rows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeRepeatRow(row.id)}
                        aria-label={`Remove ${def.title} reading ${idx + 1}`}
                        className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-danger/10 hover:text-danger focus-ring"
                      >
                        <Trash2 className="size-3" aria-hidden />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <label className="relative block">
                <input
                  type="text"
                  inputMode={field.decimals ? "decimal" : "numeric"}
                  autoComplete="off"
                  enterKeyHint="done"
                  aria-label={multiMode ? `${def.title} reading ${idx + 1}` : def.title}
                  aria-invalid={shownError ? true : undefined}
                  aria-describedby={shownError ? `${uid}-${row.id}-e` : undefined}
                  placeholder={EMPTY}
                  value={row.value}
                  onChange={(e) => {
                    const v = e.target.value.replace(field.decimals ? /[^\d.]/g : /\D/g, "");
                    if (!parseField(v, field, def.unit).error) {
                      setChecked((prev) => ({ ...prev, [row.id]: false }));
                    }
                    const nowIso = new Date().toISOString();
                    updateRow(row.id, (r) => ({
                      ...r,
                      value: v,
                      recordedAt: r.recordedAt || nowIso,
                    }));
                  }}
                  onBlur={() => {
                    if (row.value) setChecked((prev) => ({ ...prev, [row.id]: true }));
                    if (timer.current) schedule(0);
                  }}
                  className={cn(
                    "w-full min-w-0 scroll-mb-40 rounded-xl border bg-background pr-14 pl-3.5 font-semibold tabular-nums transition-colors outline-none placeholder:font-normal placeholder:text-muted-foreground/60 focus-visible:border-ring focus-ring",
                    multiMode ? "h-12 text-xl" : "h-14 text-2xl",
                    row.discarded && "opacity-65 line-through decoration-muted-foreground/60",
                    shownError ? "border-danger ring-3 ring-danger/15" : "border-input",
                  )}
                />
                <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-sm text-muted-foreground">
                  {def.unit}
                </span>
              </label>
              {shownError && (
                <span id={`${uid}-${row.id}-e`} className="text-[13px] leading-snug font-medium text-danger">
                  {shownError}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* Compact repeat reading button (0 extra friction on single reading) */}
      {readingsKey && rows.length < MAX_VITAL_READINGS && (rows.length > 1 || validReadings.length > 0) && (
        <button
          type="button"
          onClick={addRepeatRow}
          className="inline-flex h-8 w-fit items-center gap-1 rounded-lg border border-dashed border-input px-2.5 text-xs font-medium text-muted-foreground transition-colors outline-none hover:border-primary/40 hover:text-foreground focus-ring"
        >
          <Plus className="size-3.5" aria-hidden />
          {rows.length === 1 ? "Add repeat reading" : `Add 3rd reading (${rows.length}/${MAX_VITAL_READINGS})`}
        </button>
      )}

      {showState === "error" && <SaveErrorBanner saveError={saveError} onRetry={() => void save()} />}

      {def.id === "sugar" && (
        <div role="radiogroup" aria-label="Sugar test type" className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
          {SUGAR_TYPES.map((t, i) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={sugarType === t}
              tabIndex={sugarType === t ? 0 : -1}
              onClick={() => pickSugarType(t)}
              onKeyDown={(e) => onSugarKey(e, i)}
              className={cn(
                "h-11 rounded-lg text-sm font-medium transition-colors outline-none focus-ring",
                sugarType === t ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {SUGAR_TYPE_LABEL[t]}
            </button>
          ))}
        </div>
      )}

      {isCriticalCard && (
        <div
          role="alert"
          aria-live="assertive"
          className="flex items-start gap-2 rounded-xl border-2 border-[#DC2626] bg-[#FDE8E8] px-3 py-2 text-xs font-semibold text-[#9B1C1C]"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            CRITICAL RED FLAG — {liveEval.alerts[0]?.message} Duty doctor &amp; Nivar Ops are alerted when saved.
          </span>
        </div>
      )}

      {def.normal && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            Normal: {def.normal(sugarType).replace(/^Below/, "below")}
            {def.unit === "%" ? "%" : ` ${def.unit}`}
          </span>
          {isCriticalCard ? (
            <span className="inline-flex h-6 items-center gap-1 rounded-full border-2 border-[#DC2626] bg-[#FDE8E8] px-2.5 text-[11px] font-bold text-[#9B1C1C] uppercase">
              <AlertTriangle className="size-3" aria-hidden /> CRITICAL
            </span>
          ) : assessment ? (
            <span
              className={cn(
                "inline-flex h-6 items-center rounded-full px-2.5 font-semibold ring-1 ring-inset",
                vitalToneClass(assessment),
              )}
            >
              {assessment.label}
            </span>
          ) : null}
        </div>
      )}
    </section>
  );
}

function isBooked(c: CardDef, booking: Booking): boolean {
  return Boolean(c.code && booking.serviceCodes.includes(c.code));
}

/** Titles of the vitals that were not booked, for the "Add another reading" row. */
export function optionalVitalNames(booking: Booking): string[] {
  return CARDS.filter((c) => !isBooked(c, booking)).map((c) => c.title);
}

/** Whether any vital that was not booked already has a value (so its cards start open). */
export function hasOptionalVitals(booking: Booking): boolean {
  const v = booking.vitals ?? {};
  return CARDS.some(
    (c) =>
      !isBooked(c, booking) &&
      (c.fields.some((f) => v[f.key] != null) ||
        Boolean(c.readingsKey && (v.readings?.[c.readingsKey]?.length ?? 0) > 0)),
  );
}

/**
 * Vitals capture: multi-reading (1-3) auto-averaged cards, autosaved to PUT /vitals.
 * `group` picks the booked vitals or the optional ones, so the screen can put booked devices between them.
 */
export function VitalsPanel({
  booking,
  onSaved,
  group,
  onFailedChange,
}: {
  booking: Booking;
  onSaved: (b: Booking) => void;
  group: "booked" | "optional";
  /** Told when a card's save fails or recovers, by card title. */
  onFailedChange?: (title: string, failed: boolean) => void;
}) {
  const booked = group === "booked";
  const cards = CARDS.filter((c) => isBooked(c, booking) === booked);
  if (cards.length === 0) return null;
  return (
    <div className={cn("grid grid-cols-1 gap-3", !booked && "min-[480px]:grid-cols-2")}>
      {cards.map((c) =>
        c.id === "bp" ? (
          <BpVitalCard
            key={c.id}
            def={c}
            booked={booked}
            booking={booking}
            onSaved={onSaved}
            onFailedChange={onFailedChange}
          />
        ) : (
          <ScalarVitalCard
            key={c.id}
            def={c}
            booked={booked}
            booking={booking}
            onSaved={onSaved}
            onFailedChange={onFailedChange}
          />
        ),
      )}
    </div>
  );
}
