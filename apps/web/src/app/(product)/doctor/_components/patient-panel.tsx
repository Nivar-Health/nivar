"use client";

import { useEffect, useState } from "react";
import {
  Download,
  Eye,
  FileText,
  Loader2,
  MapPin,
  NotebookPen,
  Phone,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { fetchAuthenticatedFile, openAuthenticatedFile } from "@/components/doctor/auth-file";
import { ClinicalVisitTracker } from "@/components/doctor/clinical-visit-tracker";
import { LongitudinalHistory, type PatientHistoryResponse } from "@/components/doctor/longitudinal-history";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { UserAvatar } from "@/components/user-menu";
import { formatPhone, scheduleLabel } from "@/lib/format";
import { populated, type Booking } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FOR_WHOM, genderLabel, serviceLabel } from "./clinical";

export function Panel({
  title,
  icon,
  action,
  children,
  className,
}: {
  title: string;
  icon: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-2xl border bg-card p-3.5 shadow-soft", className)}>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground [&_svg]:size-3.5">
          {icon}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function PatientCard({ booking }: { booking: Booking }) {
  const { patient, address } = booking;
  const customer = populated(booking.customer);
  const bookedBySomeoneElse = patient.relation !== "self" && customer && customer.name !== patient.name;

  return (
    <section className="overflow-hidden rounded-2xl border bg-card shadow-soft">
      <div className="flex items-center gap-3 p-3.5">
        <UserAvatar name={patient.name} size="lg" className="size-11 text-sm" />
        <div className="min-w-0">
          <p className="truncate font-display text-lg leading-tight">{patient.name}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {patient.age} yrs · {genderLabel(patient.gender)} · <span className="font-mono">{booking.code}</span>
          </p>
        </div>
      </div>

      <dl className="flex flex-col gap-2 border-t px-3.5 py-3 text-xs">
        {bookedBySomeoneElse && (
          <div className="flex items-start gap-2">
            <Users className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <dd>
              Booked by <span className="font-semibold">{customer.name}</span> {FOR_WHOM[patient.relation]}
            </dd>
          </div>
        )}
        {customer?.phone && (
          <div className="flex items-start gap-2">
            <Phone className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <dd>
              <a
                href={`tel:+91${customer.phone}`}
                className="font-semibold tabular-nums hover:text-primary hover:underline"
              >
                {formatPhone(customer.phone)}
              </a>
            </dd>
          </div>
        )}
        <div className="flex items-start gap-2">
          <MapPin className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          <dd className="min-w-0">
            <span className="font-semibold">{address.area}</span>
            <span className="block text-muted-foreground">
              {address.line1}, {address.city} {address.pincode}
            </span>
          </dd>
        </div>
      </dl>

      <div className="border-t px-3.5 py-3">
        <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
          {scheduleLabel(booking.scheduledDate, booking.slot)}
        </p>
        <ul className="flex flex-wrap gap-1">
          {booking.serviceCodes.map((code) => (
            <li
              key={code}
              className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground"
            >
              {serviceLabel(code)}
            </li>
          ))}
        </ul>
      </div>

      {booking.notes?.trim() && (
        <div className="border-t bg-muted/50 px-3.5 py-3">
          <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
            <NotebookPen className="size-3" /> Patient symptoms &amp; notes
          </p>
          <p className="text-xs leading-relaxed text-foreground">{booking.notes}</p>
        </div>
      )}
    </section>
  );
}

/** Authenticated Prescription Attachment Viewer (`GET /api/files/[id]`). */
function PrescriptionAttachmentCard({ fileId, code }: { fileId: string; code: string }) {
  const [busy, setBusy] = useState<"preview" | "download" | null>(null);
  const [preview, setPreview] = useState<{ url: string; mimeType: string; filename: string } | null>(null);

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  const handlePreview = async () => {
    setBusy("preview");
    try {
      const f = await fetchAuthenticatedFile(fileId, `${code}-prescription`);
      setPreview({ url: f.url, mimeType: f.mimeType, filename: f.filename });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't load prescription attachment.");
    } finally {
      setBusy(null);
    }
  };

  const handleDownload = async () => {
    setBusy("download");
    try {
      await openAuthenticatedFile(fileId, "download", `${code}-prescription`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't download prescription attachment.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Panel title="Uploaded Prescription / Order" icon={<FileText />}>
        <p className="text-xs text-muted-foreground">
          Patient uploaded a doctor&apos;s prescription or lab order for this visit (audited access).
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => void handlePreview()}
            className="h-8 flex-1 text-xs"
          >
            {busy === "preview" ? <Loader2 className="size-3.5 animate-spin" /> : <Eye className="size-3.5" />}
            Preview Rx
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => void handleDownload()}
            className="h-8 flex-1 text-xs"
          >
            {busy === "download" ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
            Download
          </Button>
        </div>
      </Panel>

      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open && preview) {
            URL.revokeObjectURL(preview.url);
            setPreview(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Uploaded Prescription — {preview?.filename}</DialogTitle>
            <DialogDescription>Authenticated clinical attachment (DPDP access logged).</DialogDescription>
          </DialogHeader>
          {preview && (
            <div className="max-h-[70vh] overflow-auto rounded-xl border bg-muted/30 p-2">
              {preview.mimeType.startsWith("image/") ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.url} alt={preview.filename} className="mx-auto max-h-[65vh] rounded-lg object-contain" />
              ) : (
                <iframe src={preview.url} title={preview.filename} className="h-[65vh] w-full rounded-lg bg-white" />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function CareTeam({ booking }: { booking: Booking }) {
  const nurse = populated(booking.nurse);
  const statusText: Record<string, string> = {
    assigned: "Assigned",
    en_route: "En route",
    arrived: "At bedside",
    testing: "Running tests",
    consult: "In consult",
    reporting: "Visit complete",
    completed: "Visit complete",
  };
  return (
    <Panel title="Bedside RN Care Team" icon={<Users />}>
      {nurse ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5">
            <UserAvatar name={nurse.name} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold">{nurse.name}</p>
              <p className="truncate text-[11px] text-muted-foreground">{nurse.qualifications ?? "Nivar RN"}</p>
            </div>
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-foreground">
              {statusText[booking.status] ?? "RN"}
            </span>
          </div>
          <ClinicalVisitTracker booking={booking} compact className="rounded-xl border border-border/70 bg-muted/35 p-2" />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No nurse assigned yet.</p>
      )}
      {nurse?.phone && (
        <a
          href={`tel:+91${nurse.phone}`}
          className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
        >
          <Phone className="size-3" /> Call {nurse.name.split(" ")[0]} ({formatPhone(nurse.phone)})
        </a>
      )}
    </Panel>
  );
}

export function PatientColumn({
  booking,
  history,
  historyLoading,
}: {
  booking: Booking;
  history: PatientHistoryResponse | null;
  historyLoading: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <PatientCard booking={booking} />
      {booking.prescriptionFileId && (
        <PrescriptionAttachmentCard fileId={booking.prescriptionFileId} code={booking.code} />
      )}
      <CareTeam booking={booking} />
      <LongitudinalHistory booking={booking} history={history} loading={historyLoading} />
    </div>
  );
}
