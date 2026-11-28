import { testName, vitalAssessment } from "@/lib/format";
import type { Booking, DiagnosticOrder, Patient, RnOrder, ServiceCode, SoapNotes } from "@/lib/types";

export const DIAGNOSIS_PICKS = [
  "Normal health check",
  "Acute viral fever / URI",
  "Stage 1 hypertension",
  "Stage 2 hypertension",
  "Hypertensive urgency",
  "Type 2 diabetes, uncontrolled",
  "Prediabetes",
  "Non-cardiac chest pain — rule out ACS",
  "Sinus tachycardia",
  "Sinus bradycardia",
  "Suspected arrhythmia, refer cardiology",
  "Post-operative wound follow-up",
] as const;

export interface Icd10Entry {
  code: string;
  label: string;
}

export const ICD10_CATALOG: Icd10Entry[] = [
  { code: "Z00.00", label: "General adult medical exam without abnormal findings" },
  { code: "J06.9", label: "Acute upper respiratory infection, unspecified" },
  { code: "R50.9", label: "Fever, unspecified" },
  { code: "I10", label: "Essential (primary) hypertension" },
  { code: "I16.0", label: "Hypertensive urgency" },
  { code: "E11.9", label: "Type 2 diabetes mellitus without complications" },
  { code: "E11.65", label: "Type 2 diabetes mellitus with hyperglycemia" },
  { code: "R73.03", label: "Prediabetes" },
  { code: "R07.9", label: "Chest pain, unspecified" },
  { code: "I25.10", label: "Atherosclerotic heart disease" },
  { code: "R00.0", label: "Tachycardia, unspecified" },
  { code: "R00.1", label: "Bradycardia, unspecified" },
  { code: "I48.91", label: "Unspecified atrial fibrillation" },
  { code: "T81.4", label: "Post-procedural wound care / infection follow-up" },
  { code: "J45.909", label: "Unspecified asthma, uncomplicated" },
  { code: "K21.9", label: "Gastro-esophageal reflux disease (GERD)" },
  { code: "N39.0", label: "Urinary tract infection, site not specified" },
  { code: "R51.9", label: "Headache, unspecified" },
  { code: "E78.5", label: "Hyperlipidemia, unspecified" },
  { code: "E86.0", label: "Dehydration" },
];

export const ECG_RHYTHM_PICKS = [
  "Normal Sinus Rhythm",
  "Sinus Tachycardia",
  "Sinus Bradycardia",
  "Atrial Fibrillation",
  "ST-T Changes — Urgent",
  "Artifact / Repeat Needed",
] as const;

export const DIAGNOSTIC_ORDER_CHIPS = [
  "CBC",
  "HbA1c",
  "Lipid Profile",
  "Troponin-I",
  "12-Lead Hospital ECG",
  "Renal Panel",
  "LFT",
  "Thyroid Profile (TSH)",
  "Urine Routine",
  "CRP / ESR",
] as const;

export const RN_ORDER_CHIPS: Array<{ label: string; order: RnOrder }> = [
  {
    label: "Administer ordered dose",
    order: { instruction: "Administer prescribed medication per TPG §4.3 protocol", route: "IM/IV", postDoseObsMin: 15, attested: true },
  },
  {
    label: "15-min post-dose vitals recheck",
    order: { instruction: "Recheck BP, HR, SpO2 and monitor for adverse reaction 15 minutes post-dose", postDoseObsMin: 15 },
  },
  {
    label: "Urgent ER 108 handover",
    order: { instruction: "Initiate 108 ambulance / nearest ER handover with printed vitals & ECG strip" },
  },
  {
    label: "Repeat BP after 10 min rest",
    order: { instruction: "Keep patient seated quietly for 10 min and repeat bilateral BP reading" },
  },
  {
    label: "Repeat 10s ECG lead check",
    order: { instruction: "Clean electrode contact, reposition leads, and capture repeat 10-second ECG strip" },
  },
  {
    label: "Sterile wound dressing",
    order: { instruction: "Perform aseptic wound cleaning and apply sterile dressing; inspect for erythema/discharge" },
  },
];

export interface SoapTemplate {
  id: string;
  label: string;
  diagnosis: string;
  icd10Codes: string[];
  soap: SoapNotes;
  advice: string[];
  followUp: string;
  followUpNeeded: boolean;
  emergencyReferral?: boolean;
  diagnosticOrders?: DiagnosticOrder[];
  rnOrders?: RnOrder[];
}

export const SOAP_TEMPLATES: SoapTemplate[] = [
  {
    id: "acute-fever-uri",
    label: "Acute Fever / URI",
    diagnosis: "Acute viral fever / upper respiratory tract infection",
    icd10Codes: ["J06.9", "R50.9"],
    soap: {
      chiefComplaint: "Fever with sore throat, body ache and nasal congestion.",
      hpi: "Acute onset over 1-2 days. No breathlessness, chest pain, altered sensorium, or persistent vomiting.",
      examFindings: "Alert and oriented. Bedside vitals reviewed. Chest auscultation clear bilaterally without wheeze or crepitations.",
      assessment: "Likely uncomplicated acute viral URI / febrile illness. No clinical red flags at present.",
      plan: "Symptomatic antipyretic therapy, oral hydration, rest, and temperature chart monitoring. Return / ER precautions explained.",
    },
    advice: [
      "Stay well hydrated with warm fluids and ORS",
      "Monitor temperature every 6 hours",
      "Seek urgent care if breathlessness, persistent high fever >3 days, or rash develops",
    ],
    followUp: "Review in 3 days if fever persists",
    followUpNeeded: true,
    diagnosticOrders: [{ test: "CBC", priority: "routine" }],
  },
  {
    id: "hypertensive-urgency",
    label: "Hypertensive Urgency",
    diagnosis: "Hypertensive urgency without acute end-organ damage",
    icd10Codes: ["I16.0", "I10"],
    soap: {
      chiefComplaint: "Markedly elevated blood pressure detected at home.",
      hpi: "Evaluated for chest pain, focal neurological deficit, severe headache, visual changes, or dyspnea.",
      examFindings: "Seated rest BP elevated bilaterally. Neurological screen intact on video. ECG and heart sounds reviewed.",
      assessment: "Hypertensive urgency — requires controlled BP lowering, repeat bedside check, and close physician follow-up.",
      plan: "Review medication adherence, adjust oral antihypertensive regimen, RN to repeat BP after 15 min rest. Urgent ER transfer if red-flag symptoms emerge.",
    },
    advice: [
      "Reduce salt intake to under 5 g a day",
      "Maintain twice-daily home BP log",
      "Go to nearest ER immediately if chest pain, breathlessness, weakness, or severe headache develops",
    ],
    followUp: "Review in 48 hours with home BP log",
    followUpNeeded: true,
    diagnosticOrders: [
      { test: "Renal Panel", priority: "urgent" },
      { test: "12-Lead Hospital ECG", priority: "routine" },
    ],
    rnOrders: [{ instruction: "Keep patient seated quietly and repeat BP after 15 minutes", postDoseObsMin: 15 }],
  },
  {
    id: "chest-pain-triage",
    label: "Chest Pain Triage",
    diagnosis: "Acute chest pain — urgent hospital evaluation / rule out ACS",
    icd10Codes: ["R07.9"],
    soap: {
      chiefComplaint: "Chest discomfort / tightness reported during home visit.",
      hpi: "Onset, character, radiation, exertion relation, diaphoresis, nausea, and cardiovascular risk factors evaluated via video.",
      examFindings: "Bedside vitals, SpO2, single-lead Smart ECG, and cardiac auscultation reviewed with RN present.",
      assessment: "Chest pain requiring definitive hospital 12-lead ECG and high-sensitivity Troponin-I to safely exclude acute coronary syndrome.",
      plan: "Prioritise immediate emergency/hospital cardiology evaluation; avoid driving self. Bedside RN to assist SBAR handover.",
    },
    advice: [
      "Proceed promptly for hospital 12-lead ECG and cardiac Troponin-I evaluation",
      "Do not drive yourself — call 108 ambulance or go accompanied",
    ],
    followUp: "Immediate hospital / ER cardiology review",
    followUpNeeded: true,
    emergencyReferral: true,
    diagnosticOrders: [
      { test: "12-Lead Hospital ECG", priority: "urgent" },
      { test: "Troponin-I", priority: "urgent" },
    ],
    rnOrders: [{ instruction: "Assist urgent ER / 108 handover with vitals and ECG printout" }],
  },
  {
    id: "routine-preventive",
    label: "Routine Preventive Check-up",
    diagnosis: "Normal health check",
    icd10Codes: ["Z00.00"],
    soap: {
      chiefComplaint: "Routine preventive home health assessment.",
      hpi: "No acute complaints. Lifestyle, diet, sleep, exercise, and family medical history reviewed.",
      examFindings: "Hemodynamically stable. Vitals within acceptable adult reference range. Heart and lung sounds normal.",
      assessment: "Clinically stable preventive evaluation.",
      plan: "Continue healthy lifestyle habits, balanced nutrition, regular physical activity, and periodic screening.",
    },
    advice: [
      "30 min brisk walk daily",
      "Sleep 7 to 8 hours a night",
      "Reduce salt intake to under 5 g a day",
    ],
    followUp: "Routine check-up in 6 months",
    followUpNeeded: false,
  },
  {
    id: "diabetes-followup",
    label: "Diabetes Follow-up",
    diagnosis: "Type 2 diabetes mellitus — glycemic review",
    icd10Codes: ["E11.9", "E11.65"],
    soap: {
      chiefComplaint: "Routine follow-up for Type 2 diabetes and home glucose check.",
      hpi: "Reviewed oral hypoglycemic adherence, meal timing, episodes of hypoglycemia, polyuria, and neuropathic symptoms.",
      examFindings: "Capillary blood glucose and vitals reviewed at home. Foot/skin hygiene and hydration status discussed.",
      assessment: "Type 2 diabetes mellitus under active home management; titrate therapy and confirm quarterly HbA1c.",
      plan: "Continue/adjust glucose-lowering regimen, dietary carbohydrate portioning, and home SMBG log.",
    },
    advice: [
      "Avoid sugary drinks and refined carbs",
      "Check fasting and post-meal sugar twice a week",
      "30 min brisk walk daily",
    ],
    followUp: "Review in 2 weeks with HbA1c and sugar log",
    followUpNeeded: true,
    diagnosticOrders: [
      { test: "HbA1c", priority: "routine" },
      { test: "Lipid Profile", priority: "routine" },
      { test: "Renal Panel", priority: "routine" },
    ],
  },
  {
    id: "post-op-wound",
    label: "Post-Op / Wound Care",
    diagnosis: "Post-operative recovery & wound dressing review",
    icd10Codes: ["T81.4"],
    soap: {
      chiefComplaint: "Scheduled home nursing wound inspection and dressing change.",
      hpi: "Pain level, fever, soakage, and mobility reviewed with patient and bedside RN.",
      examFindings: "Wound edges inspected on video with RN. Assessed for erythema, induration, warmth, or purulent discharge. Vitals stable.",
      assessment: "Post-operative wound healing satisfactorily / managed with aseptic home dressing.",
      plan: "Aseptic dressing completed by Nivar RN. Keep dressing clean and dry; watch for redness, fever, or foul discharge.",
    },
    advice: [
      "Keep wound dressing clean and dry until next review",
      "Watch for increasing redness, swelling, warmth, discharge, or fever",
    ],
    followUp: "Repeat RN wound check in 48-72 hours",
    followUpNeeded: true,
    rnOrders: [{ instruction: "Perform aseptic wound cleaning and apply sterile dressing" }],
  },
];

/** Common Indian generics with familiar brands, covering List O, List A, List B, and RN-present injectables. */
export const MEDICINES = [
  "Paracetamol 650 mg (Dolo 650)",
  "Pantoprazole 40 mg (Pan 40)",
  "Cetirizine 10 mg (Okacet)",
  "ORS Powder (Electral)",
  "Vitamin D3 60,000 IU (Uprise-D3)",
  "Methylcobalamin 1500 mcg (Nurokind)",
  "Iron + Folic acid (Livogen)",
  "Amlodipine 5 mg (Amlong)",
  "Telmisartan 40 mg (Telma)",
  "Telmisartan 40 mg + Amlodipine 5 mg (Telma-AM)",
  "Losartan 50 mg (Losar)",
  "Metoprolol succinate 25 mg (Met XL)",
  "Metformin 500 mg (Glycomet)",
  "Metformin SR 1000 mg (Glycomet SR)",
  "Glimepiride 1 mg (Amaryl)",
  "Sitagliptin 100 mg (Januvia)",
  "Atorvastatin 10 mg (Atorva)",
  "Rosuvastatin 10 mg (Rosuvas)",
  "Aspirin 75 mg (Ecosprin)",
  "Clopidogrel 75 mg (Clopilet)",
  "Amoxicillin + Clavulanate 625 mg (Augmentin)",
  "Azithromycin 500 mg (Azee)",
  "Ondansetron 4 mg (Emeset)",
  "Aceclofenac 100 mg + Paracetamol 325 mg (Zerodol-P)",
  "Inj. Ondansetron 4 mg IV (Emeset)",
  "Inj. Pantoprazole 40 mg IV (Pan IV)",
  "Inj. Diclofenac 75 mg IM (Dynapar AQ)",
] as const;

export const ROUTES = ["PO", "IV", "IM", "SC", "SL", "Topical", "Inhaled"] as const;

export const TIMINGS = [
  "After food",
  "Before food",
  "Empty stomach",
  "With food",
  "At bedtime",
  "Any time",
] as const;

/**
 * The stored value stays the short code doctors write (the patient's report spells it out); the
 * picker shows the words first so nobody has to decode it.
 */
export const FREQUENCIES = [
  { value: "OD", label: "Once a day (OD)" },
  { value: "BD", label: "Twice a day (BD)" },
  { value: "TDS", label: "Three times a day (TDS)" },
  { value: "HS", label: "At bedtime (HS)" },
  { value: "SOS", label: "When needed (SOS)" },
  { value: "STAT", label: "Single dose now (STAT)" },
  { value: "Once a week", label: "Once a week" },
] as const;

/** "Once a day (OD)" for a stored "OD"; anything else as written. */
export function frequencyLabel(value: string): string {
  return FREQUENCIES.find((f) => f.value === value)?.label ?? value;
}

export const ADVICE_TEMPLATES = [
  "Reduce salt intake to under 5 g a day",
  "30 min brisk walk daily",
  "Recheck BP in 2 weeks",
  "Avoid sugary drinks and refined carbs",
  "Check fasting sugar twice a week",
  "Sleep 7 to 8 hours a night",
  "Avoid smoking and limit alcohol",
  "Stay well hydrated",
  "Go to nearest ER or call 108 if chest pain, severe breathlessness, or dizziness occurs",
] as const;

export const FOLLOW_UP_PICKS = [
  "Review in 48 hours",
  "Review in 1 week",
  "Review in 2 weeks",
  "Review in 1 month",
  "Review in 3 months",
  "Routine check-up in 6 months",
] as const;

export const SERVICE_LABEL: Record<ServiceCode, string> = {
  BP: "Blood pressure",
  ECG: "ECG",
  SUGAR: "Blood sugar",
  HR: "Heart rate",
  SPO2: "SpO2",
  STETH: "Stethoscope",
  CONSULT: "Doctor consult",
  INJECTION: "Injection / vaccine",
  IV_DRIP: "IV drip",
  WOUND_CARE: "Wound care",
  BLOOD_TEST: "Blood sample",
};

export function serviceLabel(code: string): string {
  return Object.hasOwn(SERVICE_LABEL, code) ? SERVICE_LABEL[code as ServiceCode] : testName(code);
}

/** Completes "Booked by Rohan Gupta …" when someone else booked for the patient. */
export const FOR_WHOM: Record<Patient["relation"], string> = {
  self: "",
  parent: "for a parent",
  spouse: "for a spouse",
  child: "for a child",
  other: "for someone else",
};

export const GENDER_SHORT: Record<Patient["gender"], string> = {
  male: "M",
  female: "F",
  other: "O",
};

export function genderLabel(g: Patient["gender"]): string {
  return g === "male" ? "Male" : g === "female" ? "Female" : "Other";
}

/** Diagnoses the vitals point to, so the matching quick-pick can be flagged. */
export function suggestedDiagnoses(booking: Booking): Set<string> {
  const out = new Set<string>();
  const v = booking.vitals;
  const hr = booking.ecg?.heartRate ?? v?.heartRate;
  if (v?.bpSystolic && v?.bpDiastolic) {
    if (v.bpSystolic >= 180 || v.bpDiastolic >= 120) out.add("Hypertensive urgency");
    else if (v.bpSystolic >= 140 || v.bpDiastolic >= 90) out.add("Stage 2 hypertension");
    else if (v.bpSystolic >= 130 || v.bpDiastolic >= 80) out.add("Stage 1 hypertension");
  }
  if (typeof v?.sugar === "number") {
    const a = vitalAssessment("sugar", v.sugar, { sugarType: v.sugarType });
    if (a.level === "high") {
      const severe = v.sugarType === "fasting" ? v.sugar >= 126 : v.sugar >= 200;
      out.add(severe ? "Type 2 diabetes, uncontrolled" : "Prediabetes");
    }
  }
  if (typeof hr === "number") {
    if (hr > 100) out.add("Sinus tachycardia");
    else if (hr < 60) out.add("Sinus bradycardia");
  }
  if (typeof v?.temperatureF === "number" && v.temperatureF >= 100.4) {
    out.add("Acute viral fever / URI");
  }
  const rhythm = booking.ecg?.rhythm?.toLowerCase() ?? "";
  if (rhythm && !rhythm.includes("sinus")) out.add("Suspected arrhythmia, refer cardiology");
  if (out.size === 0 && v && (v.bpSystolic || v.heartRate || v.sugar)) out.add("Normal health check");
  return out;
}
