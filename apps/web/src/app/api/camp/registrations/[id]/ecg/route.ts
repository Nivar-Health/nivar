import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import {
  downloadCampEcgFile,
  getLatestCampEcgForRegistration,
} from "@/server/camp-storage";
import { notFound } from "@/server/errors";
import { assertUserCanAccessCampRegistration, loadSinglePatientRegistration } from "../../../_lib";

/**
 * GET /api/camp/registrations/[id]/ecg
 * Authenticated private stream for a resident's uploaded 12-Lead Smart ECG file
 * (PDF, PNG, JPEG, or WebP) with sanitized filename and `private, no-store` headers.
 */
export const GET = withAuth<{ id: string }>(async (req, { user, params }) => {
  const { row } = await loadSinglePatientRegistration(params.id);
  assertUserCanAccessCampRegistration(user, row);

  const latest = await getLatestCampEcgForRegistration(row.id);
  if (!latest) {
    throw notFound("No ECG report has been uploaded yet.");
  }

  const { ecg, bytes } = await downloadCampEcgFile(latest.id);
  const isAttachment = req.nextUrl.searchParams.get("download") === "1";

  void writeAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: "CAMP_ECG_DOWNLOADED",
    resourceType: "camp_ecg_upload",
    resourceId: ecg.id,
    metadata: {
      campId: row.camp_id,
      registrationId: row.id,
      bookingCode: row.booking_code,
      version: ecg.version,
      mimeType: ecg.mimeType,
      disposition: isAttachment ? "attachment" : "inline",
    },
  });

  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": ecg.mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${isAttachment ? "attachment" : "inline"}; filename="${ecg.displayFilename}"`,
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
});
