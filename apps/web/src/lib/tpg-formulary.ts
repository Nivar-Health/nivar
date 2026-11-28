// Indian Telemedicine Practice Guidelines (TPG) 2020 drug list classifier & guardrails.
// Classifies medicines into:
//   - prohibited: Schedule X / NDPS narcotics & psychotropics, restricted abortifacients, anti-cancer cytotoxics (HARD BLOCKED)
//   - injectable: IV/IM/SC drugs (allowed under TPG 2020 §4.3 ONLY when a qualified RN is physically present)
//   - list_a: First video consult permitted acute/safe drugs
//   - list_b: Add-on / chronic follow-up medications
//   - list_o: Over-the-counter / safe common medicines
import type { PrescriptionItem, TpgDrugSchedule } from "@/lib/types";

export interface DrugClassification {
  schedule: TpgDrugSchedule;
  blocked: boolean;
  requiresRnAttestation: boolean;
  reason: string;
}

const PROHIBITED_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(morphine|fentanyl|pethidine|oxycodone|hydromorphone|methadone|buprenorphine|tramadol|tapentadol|codeine|pentazocine)\b/i, label: "Opioid / NDPS controlled substance" },
  { re: /\b(alprazolam|alprax|clonazepam|clonotril|lorazepam|ativan|diazepam|valium|midazolam|zolpidem|zolfresh|zopiclone|nitrazepam|etizolam|chlordiazepoxide|phenobarbital|secobarbital|ketamine)\b/i, label: "Schedule X / Psychotropic benzodiazepine or sedative" },
  { re: /\b(amphetamine|methylphenidate|ritalin|modafinil|dexamphetamine)\b/i, label: "Schedule X stimulant" },
  { re: /\b(mifepristone|misoprostol|mtp\s*kit)\b/i, label: "Restricted abortifacient" },
  { re: /\b(methotrexate|cyclophosphamide|cisplatin|doxorubicin|paclitaxel|fluorouracil|vincristine)\b/i, label: "Anti-cancer cytotoxic agent" },
];

const INJECTABLE_ROUTE_RE = /\b(iv|i\.v\.|im|i\.m\.|sc|s\.c\.|subcut|intravenous|intramuscular|injection|inj\.?|infusion|drip|ampoule|vial)\b/i;

const LIST_O_RE = /\b(paracetamol|dolo|crocin|ors|electral|vitamin\s*d|uprise|vitamin\s*c|zinc|pantoprazole|pan\s*40|omeprazole|domperidone|cetirizine|levocetirizine|antacid|gelusil|digene|calcium|folic\s*acid|iron|multivitamin|b-?complex|saline|nasal\s*drops)\b/i;

const LIST_B_RE = /\b(telmisartan|telma|amlodipine|amlong|losartan|olmesartan|ramipril|metoprolol|atenolol|bisoprolol|nebivolol|chlorthalidone|hydrochlorothiazide|furosemide|torsemide|atorvastatin|atorva|rosuvastatin|rosuvas|metformin|glycomet|glimepiride|amaryl|sitagliptin|vildagliptin|empagliflozin|dapagliflozin|thyroxine|eltroxin|thyronorm|aspirin|ecosprin|clopidogrel|clopilet|montelukast|budesonide|formoterol|tiotropium|salbutamol)\b/i;

const LIST_A_RE = /\b(amoxicillin|augmentin|azithromycin|azee|cefixime|ciprofloxacin|ofloxacin|doxycycline|metronidazole|ondansetron|emeset|diclofenac|aceclofenac|ibuprofen|naproxen|mefenamic|drotaverine|drotin|mupirocin|clotrimazole|fluconazole|albendazole|ivermectin|betahistine|vertin|prednisolone|deflazacort)\b/i;

export function classifyPrescriptionItem(item: Pick<PrescriptionItem, "medicine" | "genericName" | "route" | "dosage" | "notes">): DrugClassification {
  const text = `${item.medicine} ${item.genericName ?? ""} ${item.dosage ?? ""} ${item.route ?? ""}`.trim();

  for (const p of PROHIBITED_PATTERNS) {
    if (p.re.test(text)) {
      return {
        schedule: "prohibited",
        blocked: true,
        requiresRnAttestation: false,
        reason: `${p.label} is prohibited for telemedicine prescribing under TPG 2020 (Schedule X / NDPS).`,
      };
    }
  }

  const isInsulin = /\binsulin\b/i.test(text);
  const isInjectable = INJECTABLE_ROUTE_RE.test(`${item.route ?? ""} ${item.medicine} ${item.dosage ?? ""}`);
  if (isInjectable && !isInsulin) {
    return {
      schedule: "injectable",
      blocked: false,
      requiresRnAttestation: true,
      reason: "Injectable permitted under TPG 2020 §4.3 only with a Nivar Registered Nurse physically present at bedside.",
    };
  }

  if (LIST_O_RE.test(text)) {
    return {
      schedule: "list_o",
      blocked: false,
      requiresRnAttestation: false,
      reason: "TPG List O (safe over-the-counter / supportive medication).",
    };
  }

  if (LIST_B_RE.test(text)) {
    return {
      schedule: "list_b",
      blocked: false,
      requiresRnAttestation: false,
      reason: "TPG List B (chronic / add-on therapy — verify prior history or video exam).",
    };
  }

  if (LIST_A_RE.test(text)) {
    return {
      schedule: "list_a",
      blocked: false,
      requiresRnAttestation: false,
      reason: "TPG List A (permitted on synchronous video consultation).",
    };
  }

  return {
    schedule: "list_a",
    blocked: false,
    requiresRnAttestation: false,
    reason: "Standard telemedicine prescription item — ensure generic name and video evaluation per TPG 2020.",
  };
}

export interface PrescriptionValidationResult {
  valid: boolean;
  blockedItems: Array<{ index: number; medicine: string; reason: string }>;
  warnings: Array<{ index: number; medicine: string; schedule: TpgDrugSchedule; reason: string }>;
  annotated: PrescriptionItem[];
}

export function validatePrescriptionList(items: PrescriptionItem[]): PrescriptionValidationResult {
  const blockedItems: PrescriptionValidationResult["blockedItems"] = [];
  const warnings: PrescriptionValidationResult["warnings"] = [];
  const annotated: PrescriptionItem[] = [];

  items.forEach((item, index) => {
    const cls = classifyPrescriptionItem(item);
    annotated.push({ ...item, schedule: cls.schedule });
    if (cls.blocked) {
      blockedItems.push({ index, medicine: item.medicine, reason: cls.reason });
    } else if (cls.requiresRnAttestation || cls.schedule === "list_b") {
      warnings.push({ index, medicine: item.medicine, schedule: cls.schedule, reason: cls.reason });
    }
  });

  return {
    valid: blockedItems.length === 0,
    blockedItems,
    warnings,
    annotated,
  };
}
