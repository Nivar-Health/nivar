"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  ChevronDown,
  ChevronUp,
  Droplets,
  HeartPulse,
  History,
  IdCard,
  Pill,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "@/lib/api";
import { formatDate, formatDateLong } from "@/lib/format";
import { populated, type Booking, type PatientProfile } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface VitalsTrendPoint {
  bookingId: string;
  code: string;
  date: string;
  recordedAt: string;
  bpSystolic: number | null;
  bpDiastolic: number | null;
  heartRate: number | null;
  spo2: number | null;
  sugar: number | null;
  sugarType: string | null;
  temperatureF: number | null;
  weightKg: number | null;
}

export interface PatientHistoryResponse {
  patient: PatientProfile | null;
  vitalsTrend: VitalsTrendPoint[];
  pastVisits: Booking[];
}

export function usePatientHistory(booking: Booking | null) {
  const lookupId = booking ? (booking.patientId || booking.id) : null;
  const [state, setState] = useState<{ lookupId: string | null; data: PatientHistoryResponse | null }>({
    lookupId: null,
    data: null,
  });

  useEffect(() => {
    if (!lookupId) return;
    let active = true;
    const controller = new AbortController();
    api
      .get<PatientHistoryResponse>(`/patients/${lookupId}/history`, { signal: controller.signal })
      .then((res) => {
        if (active) setState({ lookupId, data: res });
      })
      .catch(() => {
        if (active) setState({ lookupId, data: { patient: null, vitalsTrend: [], pastVisits: [] } });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [lookupId]);

  const matched = lookupId !== null && state.lookupId === lookupId;
  return {
    data: matched ? state.data : null,
    loading: Boolean(lookupId) && !matched,
  };
}

type TrendMetric = "bp" | "hr_spo2" | "sugar";

function VitalsTrendChart({ points }: { points: VitalsTrendPoint[] }) {
  const [metric, setMetric] = useState<TrendMetric>("bp");

  const chartData = useMemo(
    () =>
      points.map((p) => ({
        label: formatDate(p.date) || p.date,
        bpSystolic: p.bpSystolic,
        bpDiastolic: p.bpDiastolic,
        heartRate: p.heartRate,
        spo2: p.spo2,
        sugar: p.sugar,
      })),
    [points],
  );

  if (chartData.length < 2) return null;

  return (
    <div className="rounded-xl border border-border bg-background/60 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
          <TrendingUp className="size-3.5 text-primary" aria-hidden />
          Vitals trend ({chartData.length} visits)
        </span>
        <div className="flex items-center gap-1">
          {(
            [
              { id: "bp", label: "BP" },
              { id: "hr_spo2", label: "HR/SpO2" },
              { id: "sugar", label: "Sugar" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setMetric(t.id)}
              className={cn(
                "rounded-md px-2 py-0.5 text-[10px] font-semibold transition-colors",
                metric === t.id
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="h-[136px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData} margin={{ top: 6, right: 8, left: -24, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
            <YAxis tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
            <Tooltip
              contentStyle={{
                fontSize: 11,
                borderRadius: 10,
                borderColor: "var(--border)",
                background: "var(--card)",
              }}
            />
            {metric === "bp" && (
              <>
                <Line
                  type="monotone"
                  dataKey="bpSystolic"
                  name="Systolic (mmHg)"
                  stroke="#014c5e"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="bpDiastolic"
                  name="Diastolic (mmHg)"
                  stroke="#2f6db5"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
              </>
            )}
            {metric === "hr_spo2" && (
              <>
                <Line
                  type="monotone"
                  dataKey="heartRate"
                  name="Heart Rate (bpm)"
                  stroke="#a63228"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="spo2"
                  name="SpO2 (%)"
                  stroke="#14794f"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
              </>
            )}
            {metric === "sugar" && (
              <Line
                type="monotone"
                dataKey="sugar"
                name="Blood Sugar (mg/dL)"
                stroke="#a86a12"
                strokeWidth={2}
                dot={{ r: 3 }}
                connectNulls
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/**
 * Audited Cross-Doctor Longitudinal EHR Panel (`GET /api/patients/[id]/history`).
 * Surfaces Allergies, Chronic Conditions, Active Medications, ABHA chip,
 * Longitudinal Vitals Trend Chart (Recharts), and ALL prior completed Nivar visits across ALL doctors.
 */
export function LongitudinalHistory({
  booking,
  history,
  loading,
}: {
  booking: Booking;
  history: PatientHistoryResponse | null;
  loading: boolean;
}) {
  const [expandedVisitId, setExpandedVisitId] = useState<string | null>(null);
  const patient = history?.patient ?? null;
  const pastVisits = useMemo(
    () => (history?.pastVisits ?? []).filter((v) => v.id !== booking.id),
    [history?.pastVisits, booking.id],
  );

  // Append current visit's vitals as the latest trend point when recorded
  const trendPoints = useMemo(() => {
    const base = (history?.vitalsTrend ?? []).filter((p) => p.bookingId !== booking.id);
    if (booking.vitals && (booking.vitals.bpSystolic || booking.vitals.heartRate || booking.vitals.spo2 || booking.vitals.sugar)) {
      return [
        ...base,
        {
          bookingId: booking.id,
          code: booking.code,
          date: booking.scheduledDate,
          recordedAt: booking.vitals.recordedAt ?? booking.updatedAt,
          bpSystolic: booking.vitals.bpSystolic ?? null,
          bpDiastolic: booking.vitals.bpDiastolic ?? null,
          heartRate: booking.vitals.heartRate ?? null,
          spo2: booking.vitals.spo2 ?? null,
          sugar: booking.vitals.sugar ?? null,
          sugarType: booking.vitals.sugarType ?? null,
          temperatureF: booking.vitals.temperatureF ?? null,
          weightKg: booking.vitals.weightKg ?? null,
        },
      ];
    }
    return base;
  }, [history?.vitalsTrend, booking]);

  const allergies = patient?.allergies ?? [];
  const chronic = patient?.chronicConditions ?? [];
  const meds = patient?.currentMedications ?? [];

  return (
    <div className="flex flex-col gap-3">
      {/* Clinical Profile Spine: Allergies, Chronic Conditions, Active Meds, ABHA */}
      <section className="rounded-2xl border bg-card p-3.5 shadow-soft" aria-label="Clinical profile">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <HeartPulse className="size-3.5" aria-hidden />
            Longitudinal EHR Profile
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {patient?.bloodGroup && (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-semibold text-foreground">
                <Droplets className="size-3 text-[#DC2626]" aria-hidden />
                {patient.bloodGroup}
              </span>
            )}
            {(patient?.abhaAddress || patient?.abhaNumber) && (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-[#3B82F6]/35 bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-semibold text-[#1E40AF]"
                title="ABDM / ABHA Health ID"
              >
                <IdCard className="size-3" aria-hidden />
                ABHA: {patient.abhaAddress || patient.abhaNumber}
              </span>
            )}
          </div>
        </div>

        {/* Allergies Banner */}
        {allergies.length > 0 ? (
          <div className="mb-2.5 rounded-xl border-2 border-[#DC2626] bg-[#FDE8E8] px-3 py-2 text-[#9B1C1C]">
            <p className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide uppercase">
              <AlertOctagon className="size-3.5 shrink-0" aria-hidden />
              Allergies ({allergies.length})
            </p>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {allergies.map((a, idx) => (
                <li
                  key={`${a.substance}-${idx}`}
                  className="rounded-md bg-white/90 px-2 py-0.5 text-xs font-semibold text-[#9B1C1C] ring-1 ring-[#DC2626]/30"
                >
                  {a.substance}
                  {a.reaction ? ` (${a.reaction})` : ""}
                  {a.severity ? ` · ${a.severity}` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="mb-2.5 flex items-center gap-2 rounded-xl border border-[#16A34A]/25 bg-[#ECFDF5]/70 px-2.5 py-1.5 text-xs font-medium text-[#166534]">
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
            No known drug allergies on file — confirm verbally
          </div>
        )}

        {/* Chronic Conditions */}
        <div className="mb-2.5">
          <p className="mb-1 text-[11px] font-medium text-muted-foreground">Chronic conditions</p>
          {chronic.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {chronic.map((c) => (
                <span
                  key={c}
                  className="rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs font-medium text-foreground"
                >
                  {c}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">None recorded</p>
          )}
        </div>

        {/* Active Medications */}
        <div>
          <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Pill className="size-3" aria-hidden /> Active medications
          </p>
          {meds.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {meds.map((m, i) => (
                <li
                  key={`${m.medicine}-${i}`}
                  className="rounded-lg bg-muted/40 px-2 py-1 text-xs text-foreground"
                >
                  <span className="font-semibold">{m.medicine}</span>
                  {(m.dosage || m.frequency) && (
                    <span className="text-muted-foreground">
                      {" · "}
                      {[m.dosage, m.frequency].filter(Boolean).join(" ")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">None recorded</p>
          )}
        </div>
      </section>

      {/* Cross-Doctor Visits + Vitals Trend Chart */}
      <section className="rounded-2xl border bg-card p-3.5 shadow-soft" aria-label="Cross-doctor visit history">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <History className="size-3.5" aria-hidden />
            All Nivar Visits (Cross-Doctor)
          </h2>
          {pastVisits.length > 0 && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-foreground tabular-nums">
              {pastVisits.length} prior
            </span>
          )}
        </div>

        <VitalsTrendChart points={trendPoints} />

        {loading ? (
          <p className="mt-2 text-xs text-muted-foreground">Loading cross-doctor history...</p>
        ) : pastVisits.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">First completed visit on Nivar Health.</p>
        ) : (
          <ul className="mt-2.5 flex flex-col divide-y divide-border/70">
            {pastVisits.slice(0, 8).map((v) => {
              const doc = populated(v.doctor);
              const open = expandedVisitId === v.id;
              return (
                <li key={v.id} className="py-2 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setExpandedVisitId(open ? null : v.id)}
                    className="flex w-full items-start justify-between gap-2 rounded-lg p-1 text-left transition-colors outline-none hover:bg-muted/60 focus-ring"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-foreground">
                        {v.report?.diagnosis || "Health check"}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground tabular-nums">
                        {formatDateLong(v.scheduledDate)}
                        {doc ? ` · ${doc.name}` : ""}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground tabular-nums">
                        {[
                          v.vitals?.bpSystolic ? `BP ${v.vitals.bpSystolic}/${v.vitals.bpDiastolic}` : null,
                          v.vitals?.heartRate ? `HR ${v.vitals.heartRate}` : null,
                          v.vitals?.spo2 ? `SpO2 ${v.vitals.spo2}%` : null,
                          typeof v.vitals?.sugar === "number" ? `Sugar ${v.vitals.sugar}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || v.code}
                      </p>
                    </div>
                    {open ? (
                      <ChevronUp className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    )}
                  </button>
                  {open && (
                    <div className="mt-1.5 flex flex-col gap-1.5 rounded-lg bg-muted/40 p-2.5 text-xs">
                      {v.report?.summary && (
                        <p className="leading-relaxed text-foreground/90 whitespace-pre-line">{v.report.summary}</p>
                      )}
                      {v.report?.prescription && v.report.prescription.length > 0 && (
                        <div>
                          <p className="font-semibold text-muted-foreground">Prescribed:</p>
                          <ul className="mt-0.5 flex flex-col gap-0.5">
                            {v.report.prescription.map((rx, i) => (
                              <li key={i} className="text-foreground">
                                • {rx.medicine}
                                {[rx.dosage, rx.frequency, rx.duration].filter(Boolean).length
                                  ? ` (${[rx.dosage, rx.frequency, rx.duration].filter(Boolean).join(" · ")})`
                                  : ""}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {v.report?.followUp && (
                        <p className="text-[11px] text-muted-foreground">
                          <span className="font-semibold text-foreground">Follow-up:</span> {v.report.followUp}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
