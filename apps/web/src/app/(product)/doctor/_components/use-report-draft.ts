"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { formatSealId } from "@/lib/pdf-report";
import { DEFAULT_DOSING, patientRouteText } from "@/lib/rx-dosing";
import { normalizeFrequency } from "./prescribed-medicines";
import type {
  Booking,
  BookingStatus,
  ClinicalReport,
  DiagnosticOrder,
  Report,
  RnOrder,
  SoapNotes,
} from "@/lib/types";

export interface RxRow {
  key: string;
  medicine: string;
  genericName: string;
  dosage: string;
  frequency: string;
  duration: string;
  route: string;
  timing: string;
  notes: string;
  rnAttested: boolean;
}

export interface Draft {
  diagnosis: string;
  summary: string;
  soap: Required<SoapNotes>;
  icd10Codes: string[];
  ecgRhythm: string;
  ecgInterpretation: string;
  ecgSignedOff: boolean;
  stethInterpretation: string;
  prescription: RxRow[];
  diagnosticOrders: DiagnosticOrder[];
  rnOrders: RnOrder[];
  advice: string[];
  followUp: string;
  followUpNeeded: boolean;
  emergencyReferral: boolean;
}

export type SaveState =
  | { kind: "idle" }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "saved"; at: number }
  | { kind: "error"; message: string };

const DRAFT_STATUSES: BookingStatus[] = ["testing", "consult", "reporting"];
const PUBLISH_STATUSES: BookingStatus[] = ["consult", "reporting"];
const AUTOSAVE_MS = 1200;

const storageKey = (bookingId: string) => `nivar:doctor-draft:${bookingId}`;

let rowSeq = 0;
export function newRow(partial: Partial<RxRow> = {}): RxRow {
  rowSeq += 1;
  return {
    key: `rx-${rowSeq}`,
    medicine: "",
    genericName: "",
    dosage: "",
    // Twice a day after food for 5 days; route is no longer asked for.
    frequency: DEFAULT_DOSING.frequency,
    duration: DEFAULT_DOSING.duration,
    route: "",
    timing: DEFAULT_DOSING.timing,
    notes: "",
    rnAttested: false,
    ...partial,
  };
}

function fromBooking(booking: Booking): Draft {
  const report: Report | null | undefined = booking.report;
  const soap = report?.soap ?? {};
  return {
    diagnosis: report?.diagnosis ?? "",
    summary: report?.summary ?? "",
    soap: {
      chiefComplaint: soap.chiefComplaint ?? "",
      hpi: soap.hpi ?? "",
      examFindings: soap.examFindings ?? "",
      assessment: soap.assessment ?? "",
      plan: soap.plan ?? "",
    },
    icd10Codes: report?.icd10Codes ?? [],
    ecgRhythm: report?.ecgRhythm ?? booking.ecg?.rhythm ?? "",
    ecgInterpretation: report?.ecgInterpretation ?? booking.ecg?.interpretation ?? "",
    ecgSignedOff: Boolean(report?.ecgSignedOff ?? booking.ecg?.doctorSignedOff ?? false),
    stethInterpretation: report?.stethInterpretation ?? "",
    prescription: (report?.prescription ?? []).map((p) =>
      newRow({
        medicine: p.medicine ?? "",
        genericName: p.genericName ?? "",
        dosage: p.dosage ?? "",
        // Older drafts may say OD / BD / "1-0-1": keep editing them in the 4-slot language.
        frequency: normalizeFrequency(p.frequency),
        duration: p.duration ?? "",
        // "PO" / oral says nothing to a patient; injection routes are kept (TPG RN checks read them).
        route: patientRouteText(p.route) ? (p.route ?? "") : "",
        timing: p.timing ?? "",
        notes: p.notes ?? "",
        rnAttested: Boolean(p.rnAttested),
      }),
    ),
    diagnosticOrders: report?.diagnosticOrders ?? [],
    rnOrders: report?.rnOrders ?? [],
    advice: report?.advice ?? [],
    followUp: report?.followUp ?? "",
    followUpNeeded: Boolean(report?.followUpNeeded ?? booking.followUpNeeded ?? false),
    emergencyReferral: Boolean(report?.emergencyReferral ?? false),
  };
}

function loadLocalDraft(booking: Booking): { draft: Draft; restored: boolean } {
  const serverDraft = fromBooking(booking);
  if (typeof window === "undefined" || booking.status === "completed" || booking.status === "cancelled") {
    return { draft: serverDraft, restored: false };
  }
  try {
    const raw = window.localStorage.getItem(storageKey(booking.id));
    if (!raw) return { draft: serverDraft, restored: false };
    const parsed = JSON.parse(raw) as { savedAt?: number; draft?: Partial<Draft> };
    if (!parsed?.draft) return { draft: serverDraft, restored: false };
    const serverUpdated = Date.parse(booking.updatedAt) || 0;
    if (typeof parsed.savedAt === "number" && parsed.savedAt > serverUpdated) {
      const merged: Draft = {
        ...serverDraft,
        ...parsed.draft,
        soap: { ...serverDraft.soap, ...(parsed.draft.soap ?? {}) },
        prescription: Array.isArray(parsed.draft.prescription)
          ? parsed.draft.prescription.map((r) => newRow({ ...r, route: patientRouteText(r.route) ? r.route : "" }))
          : serverDraft.prescription,
      };
      return { draft: merged, restored: true };
    }
  } catch {
    // ignore storage errors
  }
  return { draft: serverDraft, restored: false };
}

function persistLocalDraft(bookingId: string, draft: Draft) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(bookingId), JSON.stringify({ savedAt: Date.now(), draft }));
  } catch {
    // ignore quota errors
  }
}

function clearLocalDraft(bookingId: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(storageKey(bookingId));
  } catch {
    // ignore
  }
}

function composeSummary(d: Draft): string {
  if (d.summary.trim()) return d.summary.trim();
  const parts: string[] = [];
  if (d.soap.chiefComplaint.trim()) parts.push(`Chief complaint: ${d.soap.chiefComplaint.trim()}`);
  if (d.soap.hpi.trim()) parts.push(`HPI: ${d.soap.hpi.trim()}`);
  if (d.soap.examFindings.trim()) parts.push(`Examination: ${d.soap.examFindings.trim()}`);
  if (d.soap.assessment.trim()) parts.push(`Assessment: ${d.soap.assessment.trim()}`);
  if (d.soap.plan.trim()) parts.push(`Plan: ${d.soap.plan.trim()}`);
  return parts.join("\n");
}

function toPayload(d: Draft) {
  return {
    diagnosis: d.diagnosis.trim(),
    summary: composeSummary(d),
    soap: {
      chiefComplaint: d.soap.chiefComplaint.trim(),
      hpi: d.soap.hpi.trim(),
      examFindings: d.soap.examFindings.trim(),
      assessment: d.soap.assessment.trim(),
      plan: d.soap.plan.trim(),
    },
    icd10Codes: d.icd10Codes.map((c) => c.trim()).filter(Boolean),
    ecgRhythm: d.ecgRhythm.trim() || undefined,
    ecgInterpretation: d.ecgInterpretation.trim() || undefined,
    ecgSignedOff: d.ecgSignedOff,
    stethInterpretation: d.stethInterpretation.trim() || undefined,
    prescription: d.prescription
      .filter((r) => r.medicine.trim())
      .map((r) => ({
        medicine: r.medicine.trim(),
        genericName: r.genericName.trim() || undefined,
        dosage: r.dosage.trim(),
        frequency: r.frequency.trim(),
        duration: r.duration.trim(),
        route: r.route.trim() || undefined,
        timing: r.timing.trim() || undefined,
        notes: r.notes.trim(),
        rnAttested: r.rnAttested || undefined,
      })),
    diagnosticOrders: d.diagnosticOrders.filter((o) => o.test.trim()),
    rnOrders: d.rnOrders.filter((o) => o.instruction.trim()),
    advice: d.advice.map((a) => a.trim()).filter(Boolean),
    followUp: d.followUp.trim(),
    followUpNeeded: d.followUpNeeded,
    emergencyReferral: d.emergencyReferral,
  };
}

export interface PublishResult {
  ok: boolean;
  pdfFileId?: string;
  contentSha256?: string;
  clinicalReport?: ClinicalReport;
  error?: string;
}

export interface ReportDraft {
  draft: Draft;
  setDraft: (update: (d: Draft) => Draft) => void;
  saveState: SaveState;
  restoredLocal: boolean;
  canDraft: boolean;
  canPublish: boolean;
  /** Save now if there are unsaved changes. Resolves false on failure. */
  flush: () => Promise<boolean>;
  publish: () => Promise<PublishResult>;
  startConsult: () => Promise<boolean>;
  endCall: () => Promise<boolean>;
  busy: "publishing" | "ending" | "starting" | null;
}

/**
 * Local + Server resilient report draft for a booking.
 * - Immediately backs up edits to `localStorage` so mid-consult refreshes never lose notes.
 * - Debounces `PUT /api/bookings/:id/report` (`publish: false`) while in `testing|consult|reporting`.
 * - Publishes via `PUT /api/bookings/:id/report` (`publish: true`) enforcing TPG 2020 & SHA-256 sealing.
 */
export function useReportDraft(booking: Booking, setBooking: (b: Booking) => void): ReportDraft {
  const [init] = useState(() => loadLocalDraft(booking));
  const [draft, setDraftState] = useState<Draft>(init.draft);
  const [restoredLocal] = useState(init.restored);
  const [saveState, setSaveState] = useState<SaveState>(init.restored ? { kind: "dirty" } : { kind: "idle" });
  const [busy, setBusy] = useState<ReportDraft["busy"]>(null);
  const version = useRef(init.restored ? 1 : 0);
  const savedVersion = useRef(0);
  const inflight = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRef = useRef(draft);
  const statusRef = useRef(booking.status);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  useEffect(() => {
    statusRef.current = booking.status;
  }, [booking.status]);

  const canDraft = DRAFT_STATUSES.includes(booking.status);
  const canPublish = PUBLISH_STATUSES.includes(booking.status);

  const save = useCallback(async (): Promise<boolean> => {
    if (inflight.current) await inflight.current;
    if (version.current === savedVersion.current) return true;
    if (!DRAFT_STATUSES.includes(statusRef.current)) return false;
    const target = version.current;
    setSaveState({ kind: "saving" });
    const run = api
      .put<{ booking: Booking }>(`/bookings/${booking.id}/report`, toPayload(draftRef.current))
      .then(({ booking: next }) => {
        savedVersion.current = Math.max(savedVersion.current, target);
        setBooking(next);
        setSaveState(version.current === savedVersion.current ? { kind: "saved", at: Date.now() } : { kind: "dirty" });
        return true;
      })
      .catch((err) => {
        setSaveState({ kind: "error", message: errorMessage(err, "Couldn't save the draft.") });
        return false;
      })
      .finally(() => {
        inflight.current = null;
      });
    inflight.current = run;
    return run;
  }, [booking.id, setBooking]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void save();
    }, AUTOSAVE_MS);
  }, [save]);

  const setDraft = useCallback(
    (update: (d: Draft) => Draft) => {
      setDraftState((prev) => {
        const next = update(prev);
        persistLocalDraft(booking.id, next);
        return next;
      });
      version.current += 1;
      setSaveState({ kind: "dirty" });
      if (DRAFT_STATUSES.includes(statusRef.current)) schedule();
    },
    [booking.id, schedule],
  );

  // A booking that becomes draftable (e.g. testing starts) saves pending edits.
  useEffect(() => {
    if (canDraft && version.current !== savedVersion.current && !timer.current) schedule();
  }, [canDraft, schedule]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const ok = await save();
    if (ok) toast.success("Clinical draft saved");
    return ok;
  }, [save]);

  const publish = useCallback(async (): Promise<PublishResult> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (inflight.current) await inflight.current;
    setBusy("publishing");
    try {
      const res = await api.put<{
        booking: Booking;
        clinicalReport?: ClinicalReport;
        pdfFileId?: string;
        contentSha256?: string;
      }>(`/bookings/${booking.id}/report`, {
        ...toPayload(draftRef.current),
        publish: true,
      });
      savedVersion.current = version.current;
      clearLocalDraft(booking.id);
      setSaveState({ kind: "saved", at: Date.now() });
      setBooking(res.booking);
      toast.success("Official clinical report signed & published", {
        description: res.contentSha256 ? `Verified Seal ID: ${formatSealId(res.contentSha256)}` : undefined,
      });
      return {
        ok: true,
        pdfFileId: res.pdfFileId,
        contentSha256: res.contentSha256,
        clinicalReport: res.clinicalReport,
      };
    } catch (err) {
      const msg = errorMessage(err, "Couldn't publish the report.");
      setSaveState({ kind: "error", message: msg });
      toast.error(msg);
      return { ok: false, error: msg };
    } finally {
      setBusy(null);
    }
  }, [booking.id, setBooking]);

  const startConsult = useCallback(async () => {
    setBusy("starting");
    try {
      const { booking: next } = await api.post<{ booking: Booking }>(`/bookings/${booking.id}/status`, {
        status: "consult",
      });
      setBooking(next);
      toast.success("Video consult started — RN and patient notified");
      return true;
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't start video consult."));
      return false;
    } finally {
      setBusy(null);
    }
  }, [booking.id, setBooking]);

  const endCall = useCallback(async () => {
    setBusy("ending");
    try {
      if (version.current !== savedVersion.current) await save();
      const { booking: next } = await api.post<{ booking: Booking }>(`/bookings/${booking.id}/status`, {
        status: "reporting",
      });
      setBooking(next);
      return true;
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't end the consult."));
      return false;
    } finally {
      setBusy(null);
    }
  }, [booking.id, save, setBooking]);

  return {
    draft,
    setDraft,
    saveState,
    restoredLocal,
    canDraft,
    canPublish,
    flush,
    publish,
    startConsult,
    endCall,
    busy,
  };
}
