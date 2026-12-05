import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import {
  buildSanitizedReportFilename,
  downloadCampReportPdf,
  getLatestCampReportForRegistration,
  markCampReportViewed,
} from "@/server/camp-storage";
import { notFound } from "@/server/errors";
import { assertUserCanAccessCampRegistration, loadSinglePatientRegistration } from "../../../_lib";

/**
 * GET /api/camp/registrations/[id]/report
 * Authenticated private PDF stream for a resident's camp diagnostic report.
 * Always serves strictly sanitized filename `Nivar-Health-Report-<BOOKING_CODE>.pdf` with `private, no-store`.
 */
export const GET = withAuth<{ id: string }>(async (req, { user, params }) => {
  const { row } = await loadSinglePatientRegistration(params.id);
  assertUserCanAccessCampRegistration(user, row);

  const latest = await getLatestCampReportForRegistration(row.id);
  if (!latest) {
    throw notFound("Your diagnostic report has not been uploaded yet.");
  }

  const { report, bytes } = await downloadCampReportPdf(latest.id);
  const safeFilename = buildSanitizedReportFilename(row.booking_code);
  const isAttachment = req.nextUrl.searchParams.get("download") === "1";

  if (user.role === "customer") {
    void markCampReportViewed(report.id, row.id).catch((err) => {
      console.error("[api/camp/report] markCampReportViewed failed:", err);
    });
  }

  void writeAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: "CAMP_REPORT_DOWNLOADED",
    resourceType: "camp_report",
    resourceId: report.id,
    metadata: {
      campId: row.camp_id,
      registrationId: row.id,
      bookingCode: row.booking_code,
      version: report.version,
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
