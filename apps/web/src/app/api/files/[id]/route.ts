import { NextResponse } from "next/server";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { canAccessBooking } from "@/server/booking-status";
import { loadBooking } from "@/server/bookings";
import { forbidden } from "@/server/errors";
import { storageAdapter } from "@/server/storage";

/**
 * GET /api/files/[id]
 * Strictly authenticated binary file download (prescriptions & signed clinical reports).
 * Authorized ONLY for:
 *  - admin
 *  - assigned doctor or nurse on `file.ownerBookingId`
 *  - owning customer on `file.ownerBookingId` or `file.uploadedBy`
 * Always writes a DPDP audit log entry (`VIEW_PRESCRIPTION` or `DOWNLOAD_REPORT`).
 */
export const GET = withAuth<{ id: string }>(async (_req, { user, params }) => {
  const file = await storageAdapter.getFile(params.id);

  let authorized = user.role === "admin";
  if (!authorized && file.ownerBookingId) {
    const booking = await loadBooking(file.ownerBookingId);
    authorized = canAccessBooking(user, booking);
  }
  if (!authorized && file.uploadedBy && file.uploadedBy === user.id) {
    authorized = true;
  }
  if (!authorized) {
    throw forbidden("You do not have permission to access this file", "file_access_denied");
  }

  const action = file.bucket === "reports" ? "DOWNLOAD_REPORT" : "VIEW_PRESCRIPTION";
  await writeAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action,
    resourceType: "file_object",
    resourceId: file.id,
    metadata: {
      bucket: file.bucket,
      filename: file.filename,
      ownerBookingId: file.ownerBookingId,
      ownerLeadId: file.ownerLeadId,
    },
  });

  return new NextResponse(new Uint8Array(file.bytes), {
    status: 200,
    headers: {
      "content-type": file.mimeType,
      "content-length": String(file.sizeBytes),
      "content-disposition": `inline; filename="${file.filename.replace(/"/g, "")}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
});
