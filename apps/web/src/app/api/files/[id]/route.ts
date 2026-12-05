import { NextResponse } from "next/server";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { canAccessBooking } from "@/server/booking-status";
import { loadBooking } from "@/server/bookings";
import { buildSanitizedReportFilename } from "@/server/camp-storage";
import { forbidden } from "@/server/errors";
import { storageAdapter } from "@/server/storage";
import { supabaseAdmin } from "@/server/supabase";

/**
 * GET /api/files/[id]
 * Strictly authenticated binary file download (prescriptions, signed clinical reports, & camp PDF reports).
 * Authorized ONLY for:
 *  - admin
 *  - assigned doctor or nurse on `file.ownerBookingId`
 *  - owning customer on `file.ownerBookingId` or `file.uploadedBy`
 *  - camp registration owner (customer) or clinical staff (`admin`/`nurse`/`doctor`) on `owner_camp_registration_id`
 * Always writes a DPDP audit log entry (`VIEW_PRESCRIPTION`, `DOWNLOAD_REPORT`, or `DOWNLOAD_CAMP_REPORT`).
 */
export const GET = withAuth<{ id: string }>(async (_req, { user, params }) => {
  const file = await storageAdapter.getFile(params.id);

  const { data: campMeta } = await supabaseAdmin()
    .from("file_objects")
    .select("owner_camp_registration_id")
    .eq("id", file.id)
    .maybeSingle();
  const ownerCampRegistrationId =
    (campMeta as { owner_camp_registration_id?: string | null } | null)?.owner_camp_registration_id ?? null;

  let campBookingCode: string | null = null;
  let authorized = user.role === "admin";
  if (!authorized && file.ownerBookingId) {
    const booking = await loadBooking(file.ownerBookingId);
    authorized = canAccessBooking(user, booking);
  }
  if (!authorized && ownerCampRegistrationId) {
    if (user.role === "nurse" || user.role === "doctor") {
      authorized = true;
    } else {
      const { data: reg } = await supabaseAdmin()
        .from("camp_registrations")
        .select("account_user_id, phone, booking_code")
        .eq("id", ownerCampRegistrationId)
        .maybeSingle();
      const row = reg as { account_user_id?: string | null; phone?: string | null; booking_code?: string | null } | null;
      if (row) {
        campBookingCode = row.booking_code ?? null;
        if (row.account_user_id === user.id || (user.phone && row.phone === user.phone)) {
          authorized = true;
        }
      }
    }
  }
  if (!authorized && file.uploadedBy && file.uploadedBy === user.id) {
    authorized = true;
  }
  if (!authorized) {
    throw forbidden("You do not have permission to access this file", "file_access_denied");
  }

  const isCampReport = String(file.bucket) === "camp_reports" || Boolean(ownerCampRegistrationId);
  if (isCampReport && !campBookingCode && ownerCampRegistrationId) {
    const { data: reg } = await supabaseAdmin()
      .from("camp_registrations")
      .select("booking_code")
      .eq("id", ownerCampRegistrationId)
      .maybeSingle();
    campBookingCode = (reg as { booking_code?: string | null } | null)?.booking_code ?? null;
  }

  const safeFilename = isCampReport && campBookingCode
    ? buildSanitizedReportFilename(campBookingCode)
    : file.filename.replace(/"/g, "");

  const action = isCampReport
    ? "DOWNLOAD_CAMP_REPORT"
    : file.bucket === "reports"
      ? "DOWNLOAD_REPORT"
      : "VIEW_PRESCRIPTION";

  await writeAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action,
    resourceType: "file_object",
    resourceId: file.id,
    metadata: {
      bucket: file.bucket,
      filename: safeFilename,
      ownerBookingId: file.ownerBookingId,
      ownerLeadId: file.ownerLeadId,
      ownerCampRegistrationId,
    },
  });

  return new NextResponse(new Uint8Array(file.bytes), {
    status: 200,
    headers: {
      "content-type": file.mimeType,
      "content-length": String(file.sizeBytes),
      "content-disposition": `inline; filename="${safeFilename}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
});
