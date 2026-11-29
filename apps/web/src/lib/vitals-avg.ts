// Multi-reading vitals auto-averaging (AHA/ACC & ESC/ESH clinical standards).
// Computes rounded clinical averages from 1-3 non-discarded readings and populates
// authoritative top-level scalar fields so NEWS2, alerts, reports, and PDFs work seamlessly.
import type { BpArm, BpPosture, BpReading, ScalarVitalReading, Vitals, VitalsReadings } from "@/lib/types";

export type { BpArm, BpPosture, BpReading, ScalarVitalReading, VitalsReadings };

export const MAX_VITAL_READINGS = 3;

export interface BpVarianceCheck {
  flagged: boolean;
  diffSystolic: number;
  diffDiastolic: number;
  message: string | null;
}

function validBpReadings(readings?: BpReading[] | null): BpReading[] {
  if (!Array.isArray(readings)) return [];
  return readings
    .slice(0, MAX_VITAL_READINGS)
    .filter(
      (r) =>
        !r.discarded &&
        typeof r.systolic === "number" &&
        Number.isFinite(r.systolic) &&
        typeof r.diastolic === "number" &&
        Number.isFinite(r.diastolic),
    );
}

function validScalarReadings(readings?: ScalarVitalReading[] | null): ScalarVitalReading[] {
  if (!Array.isArray(readings)) return [];
  return readings
    .slice(0, MAX_VITAL_READINGS)
    .filter((r) => !r.discarded && typeof r.value === "number" && Number.isFinite(r.value));
}

function meanInt(values: number[]): number {
  return Math.round(values.reduce((acc, n) => acc + n, 0) / values.length);
}

function meanOneDecimal(values: number[]): number {
  return Math.round((values.reduce((acc, n) => acc + n, 0) / values.length) * 10) / 10;
}

/**
 * Pure clinical averaging engine.
 * Given a `Vitals` object (with optional `readings` arrays), computes AHA/ESH-compliant rounded
 * clinical averages from non-discarded readings and populates the top-level scalar vitals fields.
 *
 * Rules:
 *  - BP, HR, SpO2, Sugar, RR: rounded to nearest integer.
 *  - Temperature (°F): rounded to 1 decimal place.
 *  - Discarded readings remain in `vitals.readings` for auditability but are excluded from averages.
 *  - If a reading array is present and ALL readings are discarded/empty, the corresponding top-level
 *    scalar is cleared (`undefined`) unless explicitly supplied with no readings array.
 */
export function computeVitalsAverages(input: Vitals): Vitals {
  const out: Vitals = { ...input };
  const readings = input.readings;
  if (!readings) {
    if (typeof out.bpSystolic === "number" && typeof out.bpDiastolic === "number" && !out.bpReadingCount) {
      out.bpReadingCount = 1;
    }
    return out;
  }

  const normalizedReadings: VitalsReadings = {};

  if (readings.bp !== undefined) {
    const capped = readings.bp.slice(0, MAX_VITAL_READINGS);
    normalizedReadings.bp = capped;
    const valid = validBpReadings(capped);
    if (valid.length > 0) {
      out.bpSystolic = meanInt(valid.map((r) => r.systolic));
      out.bpDiastolic = meanInt(valid.map((r) => r.diastolic));
      out.bpReadingCount = valid.length;
    } else {
      delete out.bpSystolic;
      delete out.bpDiastolic;
      out.bpReadingCount = 0;
    }
  }

  const scalarKeys: Array<{
    key: Exclude<keyof VitalsReadings, "bp">;
    decimals: 0 | 1;
  }> = [
    { key: "heartRate", decimals: 0 },
    { key: "spo2", decimals: 0 },
    { key: "sugar", decimals: 0 },
    { key: "temperatureF", decimals: 1 },
    { key: "respiratoryRate", decimals: 0 },
  ];

  for (const { key, decimals } of scalarKeys) {
    const arr = readings[key];
    if (arr === undefined) continue;
    const capped = arr.slice(0, MAX_VITAL_READINGS);
    normalizedReadings[key] = capped;
    const valid = validScalarReadings(capped);
    if (valid.length > 0) {
      const vals = valid.map((r) => r.value);
      out[key] = decimals === 1 ? meanOneDecimal(vals) : meanInt(vals);
    } else {
      delete out[key];
    }
  }

  out.readings = normalizedReadings;
  return out;
}

/**
 * AHA/ACC & ESH variance check: if 2 non-discarded BP readings differ by >=10 mmHg systolic
 * or >=5 mmHg diastolic, prompt the nurse to take a 3rd reading.
 */
export function checkBpVariance(readings?: BpReading[] | null): BpVarianceCheck {
  const valid = validBpReadings(readings);
  if (valid.length !== 2) {
    return { flagged: false, diffSystolic: 0, diffDiastolic: 0, message: null };
  }
  const diffSystolic = Math.abs(valid[0].systolic - valid[1].systolic);
  const diffDiastolic = Math.abs(valid[0].diastolic - valid[1].diastolic);
  const flagged = diffSystolic >= 10 || diffDiastolic >= 5;
  return {
    flagged,
    diffSystolic,
    diffDiastolic,
    message: flagged
      ? `Readings differ by ${diffSystolic}/${diffDiastolic} mmHg — take a 3rd reading for an AHA/ESH clinical average.`
      : null,
  };
}

/** Returns the count of valid (non-discarded) readings for a given vital parameter. */
export function getActiveReadingCount(vitals: Vitals | null | undefined, key: keyof VitalsReadings): number {
  if (!vitals?.readings) {
    if (key === "bp") return typeof vitals?.bpSystolic === "number" ? 1 : 0;
    return typeof vitals?.[key] === "number" ? 1 : 0;
  }
  if (key === "bp") return validBpReadings(vitals.readings.bp).length;
  return validScalarReadings(vitals.readings[key]).length;
}

/** Formats multi-reading BP provenance, e.g. "avg of 3: 138/88, 134/84, 132/82". Returns null when <=1 reading. */
export function formatBpReadingsBreakdown(vitals?: Vitals | null): string | null {
  const valid = validBpReadings(vitals?.readings?.bp);
  if (valid.length <= 1) return null;
  const list = valid.map((r) => `${Math.round(r.systolic)}/${Math.round(r.diastolic)}`).join(", ");
  return `avg of ${valid.length}: ${list}`;
}

/** Formats multi-reading scalar provenance, e.g. "avg of 2: 98, 97". Returns null when <=1 reading. */
export function formatScalarReadingsBreakdown(
  readings?: ScalarVitalReading[] | null,
  opts: { decimals?: 0 | 1 } = {},
): string | null {
  const valid = validScalarReadings(readings);
  if (valid.length <= 1) return null;
  const list = valid
    .map((r) => (opts.decimals === 1 ? r.value.toFixed(1) : String(Math.round(r.value))))
    .join(", ");
  return `avg of ${valid.length}: ${list}`;
}

/** Returns the highest systolic non-discarded BP reading so transient crisis spikes are never hidden by averaging. */
export function getPeakBpReading(vitals?: Vitals | null): BpReading | null {
  const valid = validBpReadings(vitals?.readings?.bp);
  if (valid.length <= 1) return null;
  return valid.reduce((peak, cur) =>
    cur.systolic > peak.systolic || (cur.systolic === peak.systolic && cur.diastolic > peak.diastolic) ? cur : peak,
  );
}
