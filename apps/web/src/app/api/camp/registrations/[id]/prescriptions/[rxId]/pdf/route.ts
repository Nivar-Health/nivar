import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import {
  buildSanitizedPrescriptionFilename,
  downloadCampPrescriptionPdf,
} from "@/server/camp-storage";
import { notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { assertUserCanAccessCampRegistration, loadSinglePatientRegistration } from "@/app/api/camp/_lib";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/camp/registrations/[id]/prescriptions/[rxId]/pdf
 * Authenticated private PDF stream for a resident's signed Health Camp prescription.
 * Always serves `Nivar-Prescription-<BOOKING_CODE>-Rx<VERSION>.pdf` with `private, no-store`.
 */
export const GET = withAuth<{ id: string; rxId: string }>(async (req, { user, params }) => {
  if (!UUID_RE.test(params.rxId)) throw notFound("Prescription not found");

  const { row } = await loadSinglePatientRegistration(params.id);
  assertUserCanAccessCampRegistration(user, row);

  const { data: rxData, error } = await supabaseAdmin()
    .from("camp_prescriptions")
    .select("id, version, status, pdf_file_id")
    .eq("id", params.rxId)
    .eq("registration_id", row.id)
    .maybeSingle();
  if (error) throw error;

  const rx = rxData as {
    id: string;
    version: number;
    status: string;
    pdf_file_id: string | null;
  } | null;

  if (!rx || !rx.pdf_file_id) {
    throw notFound("Prescription PDF not found");
  }
  if (user.role === "customer" && rx.status !== "signed") {
    throw notFound("Prescription is not yet signed");
  }

  const { bytes } = await downloadCampPrescriptionPdf(rx.pdf_file_id);
  const safeFilename = buildSanitizedPrescriptionFilename(row.booking_code, rx.version);
  const isAttachment = req.nextUrl.searchParams.get("download") === "1";

  void writeAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: "CAMP_PRESCRIPTION_PDF_DOWNLOADED",
    resourceType: "camp_prescription",
    resourceId: rx.id,
    metadata: {
      campId: row.camp_id,
      registrationId: row.id,
      bookingCode: row.booking_code,
      version: rx.version,
      disposition: isAttachment ? "attachment" : "inline",
    },
  });

  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${isAttachment ? "attachment" : "inline"}; filename="${safeFilename}"`,
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
});
