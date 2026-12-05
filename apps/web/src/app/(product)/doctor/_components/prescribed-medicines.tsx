import {
  dosePattern,
  doseScheduleText,
  medicineInstruction,
  parseDoseSlots,
  patientRouteText,
  slotsToFrequency,
  isSos,
  SOS,
} from "@/lib/rx-dosing";
import { cn } from "@/lib/utils";

/** The fields every prescribed-medicine view reads. Route is only ever shown in plain words. */
export interface MedicineLike {
  medicine: string;
  genericName?: string | null;
  dosage?: string | null;
  frequency?: string | null;
  timing?: string | null;
  duration?: string | null;
  route?: string | null;
  notes?: string | null;
}

/**
 * Pattern plus plain words: "1-0-0-1 · 1 tab · Morning and night · After food · 5 days".
 * The pattern is left out when it would only repeat the words (e.g. a legacy "Once a week").
 */
export function medicineScheduleLine(item: MedicineLike): string {
  const pattern = dosePattern(item.frequency);
  const words = medicineInstruction(item);
  if (!pattern || pattern === "-" || pattern === doseScheduleText(item.frequency)) return words;
  return words ? `${pattern} · ${words}` : pattern;
}

/** One line for lists and confirmations: "Paracetamol 650 mg — 1-0-0-1 · Morning and night · After food · 5 days". */
export function medicineSummaryLine(item: MedicineLike): string {
  const name = item.medicine.trim() || "Medicine";
  const rest = medicineScheduleLine(item);
  return rest ? `${name} — ${rest}` : name;
}

/** "BD" -> "1-0-0-1", "1-0-1" -> "1-0-0-1", "PRN" -> "SOS"; non-daily text (STAT, weekly) is kept. */
export function normalizeFrequency(frequency: string | null | undefined): string {
  if (isSos(frequency)) return SOS;
  const slots = parseDoseSlots(frequency);
  return slots ? slotsToFrequency(slots) : (frequency ?? "");
}

/**
 * Rewrites an older row (OD / BD / TDS, three-slot "1-0-1", route "PO") into the current dosing
 * language before it is carried into a new prescription.
 */
export function normalizeDosing<T extends MedicineLike>(item: T): T {
  const frequency = normalizeFrequency(item.frequency);
  // Oral / PO carries no information for a patient; injections and the like keep their route.
  const route = patientRouteText(item.route) ? (item.route ?? undefined) : undefined;
  return { ...item, frequency, route };
}

/**
 * Read-only list of prescribed medicines for the doctor's history cards and previews.
 * Each row: name, the 0-1 pattern as a pill, then plain words for the patient and nurse.
 */
export function PrescribedMedicineList({
  items,
  className,
}: {
  items: MedicineLike[];
  className?: string;
}) {
  if (!items.length) {
    return <p className="text-sm text-muted-foreground md:text-xs">No medicines prescribed.</p>;
  }
  return (
    <ol className={cn("flex flex-col gap-2", className)}>
      {items.map((item, idx) => {
        const pattern = dosePattern(item.frequency);
        const showPattern = pattern && pattern !== "-" && pattern !== doseScheduleText(item.frequency);
        const words = medicineInstruction(item);
        const generic = (item.genericName ?? "").trim();
        return (
          <li
            key={`${item.medicine}-${idx}`}
            className="rounded-xl border border-border bg-white px-3 py-2.5 text-sm shadow-2xs md:text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold break-words text-foreground">
                  <span className="mr-1 font-mono text-muted-foreground">{idx + 1}.</span>
                  {item.medicine}
                </p>
                {generic && generic.toLowerCase() !== item.medicine.trim().toLowerCase() && (
                  <p className="mt-0.5 break-words text-muted-foreground">{generic}</p>
                )}
              </div>
              {showPattern && (
                <span
                  className="shrink-0 rounded-md border border-[#147A74]/35 bg-[#E6F4F3] px-2 py-0.5 font-mono text-sm font-bold tracking-wide text-[#014C5E] tabular-nums"
                  aria-label={`Pattern ${pattern}`}
                >
                  {pattern}
                </span>
              )}
            </div>
            {words && <p className="mt-1 break-words text-foreground/90">{words}</p>}
            {item.notes?.trim() && (
              <p className="mt-1 break-words text-muted-foreground">Note: {item.notes.trim()}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
