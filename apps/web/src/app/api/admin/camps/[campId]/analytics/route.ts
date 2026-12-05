import { NextResponse } from "next/server";
import { z } from "zod";
import type { CampAnalyticsSummaryDto } from "@/lib/camp-types";
import { withAuth } from "@/server/auth";
import { mapCampRpcError } from "@/server/camp-service";
import { badRequest, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseQuery } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const querySchema = z.object({
  format: z.enum(["json", "rwa_csv"]).optional().default("json"),
});

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Builds a strictly Zero-PHI, Zero-Internal-Ops Anonymized Society Health Impact CSV
 * suitable for sharing with the society RWA committee (with k-anonymity <3 suppression on towers).
 */
function buildAnonymizedRwaCsv(data: CampAnalyticsSummaryDto, generatedAt: string): string {
  const lines: string[] = [];
  const row = (cols: unknown[]) => lines.push(cols.map(csvCell).join(","));

  const pct = (num: number, denom: number) =>
    denom > 0 ? `${Math.round((num / denom) * 1000) / 10}%` : "0%";

  row(["Nivar Health — Anonymized Society Health Camp Impact Summary (Zero-PHI RWA Edition)"]);
  row([
    "Society",
    data.camp.societyName,
    "Camp",
    data.camp.title,
    "Camp Date",
    data.camp.campDate,
    "Generated At (UTC)",
    generatedAt,
  ]);
  row(["Privacy Note", "Strictly aggregated population summary. Zero resident names, phones, flat numbers, or individual values. Towers with <3 residents are suppressed."]);
  lines.push("");

  row(["PARTICIPATION SUMMARY"]);
  row(["Metric", "Count"]);
  row(["Total Residents Registered", data.funnel.totalRegistered]);
  row(["Pre-Registered Online", data.funnel.preRegistered]);
  row(["Canopy Walk-Ins", data.funnel.walkIns]);
  row(["Residents Checked In & Screened", data.funnel.checkedIn]);
  row(["Free Vitals Completed", data.funnel.vitalsDone]);
  row(["Vitals-Only Visitors (No Blood Draw)", data.healthVitals.vitalsOnlyCount ?? 0]);
  row(["Free Pre-Test Doctor Consultations Completed", data.funnel.doctorConsulted]);
  row(["Free CBC Spots Claimed", `${data.quotaBurn.claimed} / ${data.quotaBurn.quota}`]);
  row(["Blood Samples Collected (NABL-Accredited Partner Lab)", data.funnel.bloodDrawn]);
  row(["Digital Reports Delivered", data.funnel.reportReady]);
  lines.push("");

  const screened = data.healthVitals.screenedCount;
  row(["ANONYMIZED SOCIETY VITALS SCREENING SUMMARY"]);
  row(["Total Residents Screened for Vitals", screened]);
  row(["Critical Readings Detected & Triaged at Canopy", data.healthVitals.redFlagsTriaged]);
  row(["Community Mean BP (mmHg)", data.healthVitals.avgBpSystolic && data.healthVitals.avgBpDiastolic ? `${data.healthVitals.avgBpSystolic}/${data.healthVitals.avgBpDiastolic}` : "N/A"]);
  row(["Community Mean SpO2 (%)", data.healthVitals.avgSpo2 !== null ? `${data.healthVitals.avgSpo2}%` : "N/A"]);
  lines.push("");

  row(["BLOOD PRESSURE RISK DISTRIBUTION"]);
  row(["Category", "Residents", "% of Screened"]);
  const bp = data.healthVitals.bpBuckets;
  row(["Normal (<120/80 mmHg)", bp.normal, pct(bp.normal, screened)]);
  row(["Elevated (120-129 / <80 mmHg)", bp.elevated, pct(bp.elevated, screened)]);
  row(["Stage 1 Hypertension (130-139 / 80-89)", bp.stage1, pct(bp.stage1, screened)]);
  row(["Stage 2 Hypertension (140-179 / 90-119)", bp.stage2, pct(bp.stage2, screened)]);
  row(["Hypertensive Crisis (>=180/120 — Triaged)", bp.crisis, pct(bp.crisis, screened)]);
  lines.push("");

  row(["INSTANT BLOOD SUGAR RISK DISTRIBUTION (FASTING & RANDOM)"]);
  row(["Category", "Residents", "% of Screened"]);
  const sg = data.healthVitals.sugarBuckets;
  row(["Low / Hypoglycemia (<70 mg/dL)", sg.low, pct(sg.low, screened)]);
  row(["Normal", sg.normal, pct(sg.normal, screened)]);
  row(["Borderline / Pre-Diabetic", sg.prediabetic, pct(sg.prediabetic, screened)]);
  row(["Elevated (Random 140-199 mg/dL)", sg.elevated, pct(sg.elevated, screened)]);
  row(["Diabetic Range", sg.diabeticRange, pct(sg.diabeticRange, screened)]);
  row(["Critical (>350 or <60 — Triaged)", sg.critical, pct(sg.critical, screened)]);
  lines.push("");

  row(["OXYGEN SATURATION (SpO2) DISTRIBUTION"]);
  row(["Category", "Residents", "% of Screened"]);
  const sp = data.healthVitals.spo2Buckets;
  row(["Normal (>=95%)", sp.normal, pct(sp.normal, screened)]);
  row(["Borderline (92-94%)", sp.borderline, pct(sp.borderline, screened)]);
  row(["Low / Hypoxic (<92% — Triaged)", sp.hypoxic, pct(sp.hypoxic, screened)]);
  lines.push("");

  row(["BODY MASS INDEX (BMI) DISTRIBUTION — SOUTH ASIAN / ICMR CUTOFFS"]);
  row(["Category", "Residents", "% of BMI Screened"]);
  const bmi = data.healthVitals.bmiBuckets ?? { underweight: 0, normal: 0, overweight: 0, obese: 0 };
  const bmiScreened = bmi.underweight + bmi.normal + bmi.overweight + bmi.obese;
  row(["Underweight (<18.5 kg/m2)", bmi.underweight, pct(bmi.underweight, bmiScreened)]);
  row(["Normal (18.5-22.9 kg/m2)", bmi.normal, pct(bmi.normal, bmiScreened)]);
  row(["Overweight (23.0-24.9 kg/m2)", bmi.overweight, pct(bmi.overweight, bmiScreened)]);
  row(["Obese (>=25.0 kg/m2)", bmi.obese, pct(bmi.obese, bmiScreened)]);
  lines.push("");

  row(["TOWER / BLOCK PARTICIPATION (K-ANONYMITY <3 SUPPRESSED)"]);
  row(["Tower / Block", "Registrations", "Checked In", "Unique Flats"]);
  for (const t of data.towerPenetration.byTower) {
    const safe = t.rwaSafe && t.registrations >= 3;
    row([
      t.tower,
      safe ? t.registrations : "<3 (suppressed)",
      safe ? t.checkedIn : "<3 (suppressed)",
      safe ? t.uniqueFlats : "<3 (suppressed)",
    ]);
  }
  lines.push("");

  row(["RESIDENT INTEREST IN AT-HOME NURSING & PREVENTIVE CARE"]);
  row(["Residents Requesting Home-Visit Launch Notification", data.waitlistDemand.interestedCount]);
  row(["Share of Camp Participants", `${data.waitlistDemand.interestedPct}%`]);
  for (const item of data.waitlistDemand.byInterest) {
    row([`Interest · ${item.interest}`, item.count]);
  }

  return lines.join("\r\n");
}

/**
 * GET /api/admin/camps/[campId]/analytics?format=json|rwa_csv
 * Calls service-role SQL RPC `public.camp_analytics_summary(p_camp_id)` (11 zero-PHI sections).
 */
export const GET = withAuth<{ campId: string }>(
  async (req, { params }) => {
    if (!UUID_RE.test(params.campId)) {
      throw badRequest("Invalid camp ID.", "invalid_id");
    }
    const { format } = parseQuery(req, querySchema);

    const { data, error } = await supabaseAdmin().rpc("camp_analytics_summary", {
      p_camp_id: params.campId,
    });
    if (error) {
      const mapped = mapCampRpcError(error);
      if (mapped) throw mapped;
      throw error;
    }

    const summary = data as CampAnalyticsSummaryDto;
    const generatedAt = new Date().toISOString();

    if (format === "rwa_csv") {
      const csv = buildAnonymizedRwaCsv(summary, generatedAt);
      const safeSlug = (summary.camp.slug || "society-camp").replace(/[^a-z0-9-]+/gi, "-").toLowerCase();
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="nivar-${safeSlug}-rwa-health-impact.csv"`,
          "cache-control": "private, no-store",
        },
      });
    }

    return json({
      ...summary,
      generatedAt,
    });
  },
  { roles: ["admin"] },
);
