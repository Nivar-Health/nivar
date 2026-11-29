// Pure NEWS2 scoring & critical red-flag clinical alert engine.
// Used server-side on vitals/ECG capture AND client-side in Doctor/Nurse/Admin UI.
import type { AlertSeverity, Booking, ClinicalAlert, Ecg, Vitals } from "@/lib/types";
import { getPeakBpReading } from "@/lib/vitals-avg";

export interface EvaluatedAlert {
  source: "vitals" | "ecg";
  severity: "warning" | "critical";
  code: string;
  message: string;
  readingSnapshot: Record<string, unknown>;
}

export interface ClinicalAlertEvaluation {
  news2Score: number;
  hasSingleParameter3: boolean;
  highestSeverity: AlertSeverity;
  alerts: EvaluatedAlert[];
}

const fToC = (f: number) => Math.round((((f - 32) * 5) / 9) * 10) / 10;

/**
 * Compute Royal College of Physicians NEWS2 score (Scale 1 — standard adult)
 * from whichever vitals are present. Missing fields score 0.
 */
export function computeNews2(vitals: Vitals | null | undefined, ecgHr?: number | null): {
  score: number;
  hasSingleParameter3: boolean;
  breakdown: Record<string, number>;
} {
  if (!vitals && !ecgHr) return { score: 0, hasSingleParameter3: false, breakdown: {} };
  const breakdown: Record<string, number> = {};
  let hasSingleParameter3 = false;

  const add = (key: string, pts: number) => {
    breakdown[key] = pts;
    if (pts >= 3) hasSingleParameter3 = true;
  };

  // 1. Respiration rate (/min)
  const rr = vitals?.respiratoryRate;
  if (typeof rr === "number" && Number.isFinite(rr)) {
    if (rr <= 8 || rr >= 25) add("respiratoryRate", 3);
    else if (rr >= 21) add("respiratoryRate", 2);
    else if (rr <= 11) add("respiratoryRate", 1);
    else add("respiratoryRate", 0);
  }

  // 2. SpO2 (%) — Scale 1
  const spo2 = vitals?.spo2;
  if (typeof spo2 === "number" && Number.isFinite(spo2)) {
    if (spo2 <= 91) add("spo2", 3);
    else if (spo2 <= 93) add("spo2", 2);
    else if (spo2 <= 95) add("spo2", 1);
    else add("spo2", 0);
  }

  // 3. Systolic BP (mmHg)
  const sbp = vitals?.bpSystolic;
  if (typeof sbp === "number" && Number.isFinite(sbp)) {
    if (sbp <= 90 || sbp >= 220) add("bpSystolic", 3);
    else if (sbp <= 100) add("bpSystolic", 2);
    else if (sbp <= 110) add("bpSystolic", 1);
    else add("bpSystolic", 0);
  }

  // 4. Heart Rate / Pulse (bpm)
  const hr = typeof vitals?.heartRate === "number" && Number.isFinite(vitals.heartRate) ? vitals.heartRate : ecgHr ?? undefined;
  if (typeof hr === "number" && Number.isFinite(hr)) {
    if (hr <= 40 || hr >= 131) add("heartRate", 3);
    else if (hr >= 111) add("heartRate", 2);
    else if (hr <= 50 || hr >= 91) add("heartRate", 1);
    else add("heartRate", 0);
  }

  // 5. Temperature (°F -> °C)
  const tempF = vitals?.temperatureF;
  if (typeof tempF === "number" && Number.isFinite(tempF)) {
    const tempC = fToC(tempF);
    if (tempC <= 35.0) add("temperature", 3);
    else if (tempC >= 39.1) add("temperature", 2);
    else if (tempC <= 36.0 || tempC >= 38.1) add("temperature", 1);
    else add("temperature", 0);
  }

  // 6. Consciousness (ACVPU)
  if (vitals?.consciousness && vitals.consciousness !== "alert") {
    add("consciousness", 3);
  }

  const score = Object.values(breakdown).reduce((sum, n) => sum + n, 0);
  return { score, hasSingleParameter3, breakdown };
}

/**
 * Evaluate critical red-flag & warning clinical alerts from vitals and/or captured ECG.
 * Hard critical thresholds:
 *   - BP >= 180/120 mmHg (hypertensive crisis) or SBP <= 90 mmHg (hypotension/shock)
 *   - SpO2 < 92% (hypoxia)
 *   - Blood Sugar < 60 mg/dL (severe hypoglycemia) or > 350 mg/dL (severe hyperglycemia)
 *   - Heart Rate > 130 bpm (severe tachycardia) or < 45 bpm (severe bradycardia)
 *   - Temperature >= 39.1°C (102.4°F) or <= 35.0°C (95.0°F)
 *   - Respiratory Rate <= 8 or >= 25 /min
 *   - Altered consciousness (non-alert)
 *   - Aggregate NEWS2 >= 7
 */
export function evaluateClinicalAlerts(
  vitals: Vitals | null | undefined,
  ecg?: Pick<Ecg, "heartRate" | "rhythm" | "interpretation"> | null,
): ClinicalAlertEvaluation {
  const alerts: EvaluatedAlert[] = [];
  const { score: news2Score, hasSingleParameter3 } = computeNews2(vitals, ecg?.heartRate);

  if (vitals) {
    const { bpSystolic: sbp, bpDiastolic: dbp, spo2, sugar, sugarType, heartRate: hr, temperatureF: tempF, respiratoryRate: rr, consciousness } = vitals;

    // Blood pressure
    if ((typeof sbp === "number" && sbp >= 180) || (typeof dbp === "number" && dbp >= 120)) {
      alerts.push({
        source: "vitals",
        severity: "critical",
        code: "BP_HYPERTENSIVE_CRISIS",
        message: `Critical hypertensive crisis: BP ${sbp ?? "?"}/${dbp ?? "?"} mmHg. Immediate physician review required.`,
        readingSnapshot: { bpSystolic: sbp, bpDiastolic: dbp },
      });
    } else if (typeof sbp === "number" && sbp <= 90) {
      alerts.push({
        source: "vitals",
        severity: "critical",
        code: "BP_HYPOTENSION",
        message: `Critical hypotension: SBP ${sbp} mmHg${dbp ? ` (${sbp}/${dbp})` : ""}. Assess perfusion and consider ER escalation.`,
        readingSnapshot: { bpSystolic: sbp, bpDiastolic: dbp },
      });
    } else if ((typeof sbp === "number" && sbp >= 160) || (typeof dbp === "number" && dbp >= 100)) {
      const peak = getPeakBpReading(vitals);
      const peakNote =
        peak && (peak.systolic >= 180 || peak.diastolic >= 120)
          ? ` (Peak individual reading: ${Math.round(peak.systolic)}/${Math.round(peak.diastolic)} mmHg)`
          : "";
      alerts.push({
        source: "vitals",
        severity: "warning",
        code: "BP_STAGE2_ELEVATED",
        message: `Stage 2 elevated blood pressure: ${sbp ?? "?"}/${dbp ?? "?"} mmHg.${peakNote}`,
        readingSnapshot: { bpSystolic: sbp, bpDiastolic: dbp, ...(peak ? { peakBp: `${peak.systolic}/${peak.diastolic}` } : {}) },
      });
    }

    // SpO2
    if (typeof spo2 === "number") {
      if (spo2 < 92) {
        alerts.push({
          source: "vitals",
          severity: "critical",
          code: "SPO2_CRITICAL_HYPOXIA",
          message: `Critical hypoxia: SpO2 ${spo2}%. Immediate clinical review & oxygen/ER assessment required.`,
          readingSnapshot: { spo2 },
        });
      } else if (spo2 <= 94) {
        alerts.push({
          source: "vitals",
          severity: "warning",
          code: "SPO2_LOW",
          message: `Borderline low oxygen saturation: SpO2 ${spo2}%.`,
          readingSnapshot: { spo2 },
        });
      }
    }

    // Blood sugar
    if (typeof sugar === "number") {
      if (sugar < 60) {
        alerts.push({
          source: "vitals",
          severity: "critical",
          code: "SUGAR_CRITICAL_HYPOGLYCEMIA",
          message: `Critical hypoglycemia: blood sugar ${sugar} mg/dL (${sugarType ?? "measured"}). Immediate glucose protocol required.`,
          readingSnapshot: { sugar, sugarType },
        });
      } else if (sugar > 350) {
        alerts.push({
          source: "vitals",
          severity: "critical",
          code: "SUGAR_CRITICAL_HYPERGLYCEMIA",
          message: `Critical hyperglycemia: blood sugar ${sugar} mg/dL (${sugarType ?? "measured"}). Assess for DKA/HHS.`,
          readingSnapshot: { sugar, sugarType },
        });
      } else if (sugar < 70 || sugar >= 250) {
        alerts.push({
          source: "vitals",
          severity: "warning",
          code: sugar < 70 ? "SUGAR_LOW" : "SUGAR_HIGH",
          message: `Abnormal blood sugar: ${sugar} mg/dL (${sugarType ?? "measured"}).`,
          readingSnapshot: { sugar, sugarType },
        });
      }
    }

    // Heart rate
    if (typeof hr === "number") {
      if (hr > 130) {
        alerts.push({
          source: "vitals",
          severity: "critical",
          code: "HR_SEVERE_TACHYCARDIA",
          message: `Critical tachycardia: heart rate ${Math.round(hr)} bpm. Urgent ECG & doctor review required.`,
          readingSnapshot: { heartRate: hr },
        });
      } else if (hr < 45) {
        alerts.push({
          source: "vitals",
          severity: "critical",
          code: "HR_SEVERE_BRADYCARDIA",
          message: `Critical bradycardia: heart rate ${Math.round(hr)} bpm. Urgent ECG & hemodynamic assessment required.`,
          readingSnapshot: { heartRate: hr },
        });
      } else if (hr >= 111 || hr <= 50) {
        alerts.push({
          source: "vitals",
          severity: "warning",
          code: hr >= 111 ? "HR_TACHYCARDIA" : "HR_BRADYCARDIA",
          message: `Abnormal heart rate: ${Math.round(hr)} bpm.`,
          readingSnapshot: { heartRate: hr },
        });
      }
    }

    // Temperature (°C >= 39.1 is ~102.38°F; <= 35.0°C is 95.0°F)
    if (typeof tempF === "number") {
      const tempC = fToC(tempF);
      if (tempC >= 39.1) {
        alerts.push({
          source: "vitals",
          severity: "critical",
          code: "TEMP_HIGH_PYREXIA",
          message: `Critical high fever: ${tempF.toFixed(1)}°F (${tempC.toFixed(1)}°C).`,
          readingSnapshot: { temperatureF: tempF, temperatureC: tempC },
        });
      } else if (tempC <= 35.0) {
        alerts.push({
          source: "vitals",
          severity: "critical",
          code: "TEMP_HYPOTHERMIA",
          message: `Critical hypothermia: ${tempF.toFixed(1)}°F (${tempC.toFixed(1)}°C).`,
          readingSnapshot: { temperatureF: tempF, temperatureC: tempC },
        });
      } else if (tempC >= 38.1) {
        alerts.push({
          source: "vitals",
          severity: "warning",
          code: "TEMP_FEVER",
          message: `Fever recorded: ${tempF.toFixed(1)}°F (${tempC.toFixed(1)}°C).`,
          readingSnapshot: { temperatureF: tempF, temperatureC: tempC },
        });
      }
    }

    // Respiratory rate
    if (typeof rr === "number") {
      if (rr <= 8 || rr >= 25) {
        alerts.push({
          source: "vitals",
          severity: "critical",
          code: rr <= 8 ? "RR_CRITICAL_LOW" : "RR_CRITICAL_HIGH",
          message: `Critical respiratory rate: ${rr} breaths/min.`,
          readingSnapshot: { respiratoryRate: rr },
        });
      } else if (rr >= 21 || rr <= 11) {
        alerts.push({
          source: "vitals",
          severity: "warning",
          code: "RR_ABNORMAL",
          message: `Abnormal respiratory rate: ${rr} breaths/min.`,
          readingSnapshot: { respiratoryRate: rr },
        });
      }
    }

    // Consciousness
    if (consciousness && consciousness !== "alert") {
      alerts.push({
        source: "vitals",
        severity: "critical",
        code: "ALTERED_CONSCIOUSNESS",
        message: `Altered consciousness recorded (${consciousness}). Immediate emergency evaluation required.`,
        readingSnapshot: { consciousness },
      });
    }
  }

  // ECG rate check (when vitals HR wasn't already flagged critically)
  if (ecg && typeof ecg.heartRate === "number" && ecg.heartRate > 0) {
    const alreadyHrCritical = alerts.some((a) => a.code === "HR_SEVERE_TACHYCARDIA" || a.code === "HR_SEVERE_BRADYCARDIA");
    if (!alreadyHrCritical) {
      if (ecg.heartRate > 130) {
        alerts.push({
          source: "ecg",
          severity: "critical",
          code: "ECG_SEVERE_TACHYCARDIA",
          message: `ECG heart rate ${Math.round(ecg.heartRate)} bpm — severe tachycardia awaiting urgent doctor review.`,
          readingSnapshot: { heartRate: ecg.heartRate },
        });
      } else if (ecg.heartRate < 45) {
        alerts.push({
          source: "ecg",
          severity: "critical",
          code: "ECG_SEVERE_BRADYCARDIA",
          message: `ECG heart rate ${Math.round(ecg.heartRate)} bpm — severe bradycardia awaiting urgent doctor review.`,
          readingSnapshot: { heartRate: ecg.heartRate },
        });
      }
    }
  }

  // Aggregate NEWS2 high clinical risk (>= 7)
  if (news2Score >= 7 && !alerts.some((a) => a.code === "NEWS2_HIGH_RISK")) {
    alerts.push({
      source: "vitals",
      severity: "critical",
      code: "NEWS2_HIGH_RISK",
      message: `High clinical deterioration risk: aggregate NEWS2 score ${news2Score}. Immediate doctor/ER assessment required.`,
      readingSnapshot: { news2Score },
    });
  } else if (news2Score >= 5 && !alerts.some((a) => a.severity === "critical")) {
    alerts.push({
      source: "vitals",
      severity: "warning",
      code: "NEWS2_MEDIUM_RISK",
      message: `Elevated NEWS2 score (${news2Score}). Urgent clinical review recommended.`,
      readingSnapshot: { news2Score },
    });
  }

  let highestSeverity: AlertSeverity = "none";
  if (alerts.some((a) => a.severity === "critical")) highestSeverity = "critical";
  else if (alerts.some((a) => a.severity === "warning") || hasSingleParameter3) highestSeverity = "warning";

  return { news2Score, hasSingleParameter3, highestSeverity, alerts };
}

export type RedFlagBannerState =
  | { kind: "none" }
  | { kind: "resolved"; lastResolved: ClinicalAlert; resolvedCount: number; liveEval: ClinicalAlertEvaluation }
  | { kind: "warning" | "critical"; openServerAlerts: ClinicalAlert[]; liveEval: ClinicalAlertEvaluation };

/**
 * Resolves whether `RedFlagBanner` should show an active critical/warning alert, a compact
 * acknowledged/resolved badge (after all server alerts have been acknowledged), or nothing.
 */
export function resolveRedFlagBannerState(
  booking: Pick<Booking, "vitals" | "ecg" | "alerts" | "highestAlertSeverity" | "news2Score">,
): RedFlagBannerState {
  const liveEval = evaluateClinicalAlerts(booking.vitals, booking.ecg);
  const serverAlerts = booking.alerts ?? [];
  const openServerAlerts = serverAlerts.filter((a) => !a.resolvedAt);

  // Finding #5 fix: once all server alerts on this booking are resolved and highestAlertSeverity is "none",
  // show a resolved/acknowledged state rather than falling back to unchanged vitals and locking the STAT banner.
  if (serverAlerts.length > 0 && openServerAlerts.length === 0 && (booking.highestAlertSeverity ?? "none") === "none") {
    const resolved = [...serverAlerts]
      .filter((a) => Boolean(a.resolvedAt))
      .sort((a, b) => (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? ""));
    return {
      kind: "resolved",
      lastResolved: resolved[0] ?? serverAlerts[0],
      resolvedCount: resolved.length || serverAlerts.length,
      liveEval,
    };
  }

  const hasCriticalServer = openServerAlerts.some((a) => a.severity === "critical");
  const isCritical =
    hasCriticalServer ||
    booking.highestAlertSeverity === "critical" ||
    (serverAlerts.length === 0 && (liveEval.highestSeverity === "critical" || liveEval.news2Score >= 7));

  if (isCritical) {
    return { kind: "critical", openServerAlerts, liveEval };
  }

  const isWarning =
    openServerAlerts.length > 0 ||
    booking.highestAlertSeverity === "warning" ||
    (serverAlerts.length === 0 && (liveEval.highestSeverity === "warning" || liveEval.news2Score >= 5));

  if (isWarning) {
    return { kind: "warning", openServerAlerts, liveEval };
  }

  return { kind: "none" };
}
