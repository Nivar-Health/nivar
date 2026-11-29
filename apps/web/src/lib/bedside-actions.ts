// Structured Doctor -> Nurse in-call bedside action suggestion presets (#3, #7).
// Backed by `public.booking_cues` (`cue_type = 'bedside_action'`, `action_code`, `action_status`).

export type BedsideActionCategory = "vitals" | "diagnostics" | "exam" | "safety";
export type BedsideActionUrgency = "routine" | "priority" | "stat";
export type BedsideActionTargetSection = "vitals" | "ecg" | "stethoscope" | "video" | "safety";

export type BedsideActionCode =
  | "REPEAT_BP_5M"
  | "POSTURAL_BP"
  | "RECHECK_SPO2"
  | "CHECK_GRBS"
  | "REPEAT_ECG"
  | "LUNG_AUSCULTATION"
  | "PEDAL_EDEMA_JVP"
  | "NEURO_PUPIL_CHECK"
  | "VERIFY_MED_STRIPS"
  | "TEMP_RECHECK"
  | "HYDRATION_ORAL"
  | "ER_108_HANDOVER";

export interface BedsideActionPreset {
  code: BedsideActionCode;
  category: BedsideActionCategory;
  title: string;
  shortLabel: string;
  rnInstruction: string;
  urgency: BedsideActionUrgency;
  targetSection: BedsideActionTargetSection;
}

export const BEDSIDE_ACTION_PRESETS = [
  {
    code: "REPEAT_BP_5M",
    category: "vitals",
    title: "Repeat BP (seated, 5 min rest)",
    shortLabel: "Repeat BP",
    rnInstruction: "Seat patient calmly for 5 minutes with back supported and arm at heart level, then capture a repeat BP reading.",
    urgency: "priority",
    targetSection: "vitals",
  },
  {
    code: "POSTURAL_BP",
    category: "vitals",
    title: "Check standing / postural BP",
    shortLabel: "Postural BP",
    rnInstruction: "Measure BP seated, then assist patient to stand safely and re-measure BP after 1–3 minutes to check for orthostatic drop.",
    urgency: "priority",
    targetSection: "vitals",
  },
  {
    code: "RECHECK_SPO2",
    category: "vitals",
    title: "Recheck SpO2 (warm finger)",
    shortLabel: "Recheck SpO2",
    rnInstruction: "Warm patient's hand, remove nail polish if present, ensure snug pulse-ox placement for 30s and record updated SpO2.",
    urgency: "priority",
    targetSection: "vitals",
  },
  {
    code: "CHECK_GRBS",
    category: "vitals",
    title: "Check Blood Sugar (GRBS)",
    shortLabel: "Check GRBS",
    rnInstruction: "Perform capillary finger-stick glucometer check (note fasting/random/PP) and save the reading.",
    urgency: "priority",
    targetSection: "vitals",
  },
  {
    code: "REPEAT_ECG",
    category: "diagnostics",
    title: "Repeat 10s Lead-II ECG",
    shortLabel: "Repeat ECG",
    rnInstruction: "Re-prep electrode skin sites, verify lead contact with patient lying still, and stream a clean 10-second Lead-II ECG strip.",
    urgency: "priority",
    targetSection: "ecg",
  },
  {
    code: "LUNG_AUSCULTATION",
    category: "diagnostics",
    title: "Auscultate bilateral lung bases",
    shortLabel: "Lung bases",
    rnInstruction: "Place digital stethoscope on bilateral posterior lung bases (ask patient to take slow deep breaths) to check for crackles or wheeze.",
    urgency: "routine",
    targetSection: "stethoscope",
  },
  {
    code: "PEDAL_EDEMA_JVP",
    category: "exam",
    title: "Check pedal edema & hydration",
    shortLabel: "Pedal edema",
    rnInstruction: "Press gently over bilateral medial malleoli/shins for 5 seconds to check pitting pedal edema and inspect oral mucosa hydration.",
    urgency: "routine",
    targetSection: "video",
  },
  {
    code: "NEURO_PUPIL_CHECK",
    category: "exam",
    title: "Focused neuro / FAST & pupil check",
    shortLabel: "Neuro / FAST",
    rnInstruction: "Check facial symmetry, arm drift, speech clarity, grip strength, and pupillary response on camera.",
    urgency: "stat",
    targetSection: "video",
  },
  {
    code: "VERIFY_MED_STRIPS",
    category: "safety",
    title: "Show medicine strips on camera",
    shortLabel: "Med strips",
    rnInstruction: "Hold patient's current medication strips/prescriptions close to the rear camera so the doctor can verify doses and drug names.",
    urgency: "routine",
    targetSection: "video",
  },
  {
    code: "TEMP_RECHECK",
    category: "vitals",
    title: "Recheck Temp & Resp. Rate",
    shortLabel: "Temp & RR",
    rnInstruction: "Recheck temperature (°F) and count full 60-second respiratory rate at rest, then save both values.",
    urgency: "routine",
    targetSection: "vitals",
  },
  {
    code: "HYDRATION_ORAL",
    category: "safety",
    title: "Assist oral hydration / ORS",
    shortLabel: "Oral hydration",
    rnInstruction: "If patient is alert and swallowing safely, offer small sips of water or ORS and monitor symptom comfort.",
    urgency: "routine",
    targetSection: "safety",
  },
  {
    code: "ER_108_HANDOVER",
    category: "safety",
    title: "Prepare 108 / ER SBAR handover",
    shortLabel: "ER 108 SBAR",
    rnInstruction: "Keep patient supine/comfortable, stay at bedside, initiate 108/112 ambulance coordination with family, and keep vitals summary ready for ER handover.",
    urgency: "stat",
    targetSection: "safety",
  },
] as const satisfies readonly BedsideActionPreset[];

export const BEDSIDE_ACTION_BY_CODE: Readonly<Record<string, BedsideActionPreset>> = Object.fromEntries(
  BEDSIDE_ACTION_PRESETS.map((p) => [p.code, p]),
);

export function getBedsideAction(code: string | null | undefined): BedsideActionPreset | null {
  if (!code) return null;
  return BEDSIDE_ACTION_BY_CODE[code] ?? null;
}

export const BEDSIDE_ACTION_CATEGORIES: ReadonlyArray<{
  id: BedsideActionCategory;
  label: string;
}> = [
  { id: "vitals", label: "Vitals" },
  { id: "diagnostics", label: "ECG & Steth" },
  { id: "exam", label: "Bedside Exam" },
  { id: "safety", label: "Meds & Safety" },
];
