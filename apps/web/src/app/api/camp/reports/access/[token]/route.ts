import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withOptionalAuth } from "@/server/auth";
import {
  buildSanitizedReportFilename,
  downloadCampReportPdf,
  markCampReportViewed,
  recordCampReportTokenAccess,
  resolveCampReportAccessToken,
  verifyCampReportTokenPhoneLast4,
} from "@/server/camp-storage";
import { badRequest, forbidden, json, tooManyRequests } from "@/server/errors";
import { checkSlidingRateLimit, clientIpFromRequest } from "@/server/storage";
import { canUserAccessCampRegistration, loadSinglePatientRegistration } from "../../../_lib";

const verifySchema = z.object({
  phoneLast4: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Enter the last 4 digits of your registered mobile number")
    .optional(),
  download: z.boolean().optional(),
});

function firstNameOnly(fullName: string): string {
  const clean = (fullName || "").trim();
  return clean ? clean.split(/\s+/)[0] : "Resident";
}

/**
 * GET /api/camp/reports/access/[token]
 * Returns safe non-PHI report unlock metadata for Email/WhatsApp secure report links.
 */
export const GET = withOptionalAuth<{ token: string }>(async (_req, { user, params }) => {
  const tokenRow = await resolveCampReportAccessToken(params.token);
  const { row, dto } = await loadSinglePatientRegistration(tokenRow.registration_id);
  const signedInOwner = Boolean(user && canUserAccessCampRegistration(user, row));

  return json({
    bookingCode: dto.bookingCode,
    societyName: dto.societyName,
    campTitle: dto.campTitle,
    campDate: dto.campDate,
    patientFirstName: firstNameOnly(dto.patientName),
    displayFilename: buildSanitizedReportFilename(dto.bookingCode),
    uploadedAt: dto.latestReport?.uploadedAt ?? dto.reportUploadedAt,
    expiresAt: tokenRow.expires_at,
    requiresPhoneVerification: !signedInOwner,
    registrationId: signedInOwner ? dto.id : null,
  });
});

/**
 * POST /api/camp/reports/access/[token]
 * Verifies signed-in owner/staff OR last-4 digits of registered phone, then streams the PDF report.
 */
export const POST = withOptionalAuth<{ token: string }>(async (req, { user, params }) => {
  const ip = clientIpFromRequest(req);
  const rl = checkSlidingRateLimit(`camp-rep-tok:${ip}:${params.token.slice(0, 12)}`, {
    limit: 12,
    windowMs: 15 * 60 * 1000,
  });
  if (!rl.allowed) {
    throw tooManyRequests("Too many verification attempts. Please wait a few minutes and try again.", "rate_limited");
  }

  const tokenRow = await resolveCampReportAccessToken(params.token);
  const { row } = await loadSinglePatientRegistration(tokenRow.registration_id);
  const signedInOwner = Boolean(user && canUserAccessCampRegistration(user, row));

  let parsedBody: z.infer<typeof verifySchema> = {};
  try {
    const raw = await req.json();
    const res = verifySchema.safeParse(raw);
    if (!res.success) {
      throw badRequest(res.error.issues[0]?.message || "Enter the last 4 digits of your mobile number.", "validation_error");
    }
    parsedBody = res.data;
  } catch (err) {
    if (!signedInOwner) {
      if (err instanceof Error && err.name === "HttpError") throw err;
      throw badRequest("Enter the last 4 digits of your registered mobile number.", "validation_error");
    }
  }

  if (!signedInOwner) {
    if (!parsedBody.phoneLast4) {
      throw badRequest("Enter the last 4 digits of your registered mobile number.", "phone_last4_required");
    }
    if (!verifyCampReportTokenPhoneLast4(tokenRow, parsedBody.phoneLast4)) {
      throw forbidden(
        "Those last 4 digits didn't match the mobile number used for this camp registration.",
        "phone_last4_mismatch",
      );
    }
  }

  const { report, bytes } = await downloadCampReportPdf(tokenRow.camp_report_id);
  const safeFilename = buildSanitizedReportFilename(row.booking_code);
  const isAttachment = Boolean(parsedBody.download);

  await Promise.allSettled([
    recordCampReportTokenAccess(tokenRow),
    markCampReportViewed(report.id, row.id),
    writeAuditLog({
      actorId: user?.id ?? null,
      actorRole: user?.role ?? "shared_link",
      action: "CAMP_REPORT_TOKEN_DOWNLOADED",
      resourceType: "camp_report",
      resourceId: report.id,
      metadata: {
        campId: row.camp_id,
        registrationId: row.id,
        bookingCode: row.booking_code,
        channel: tokenRow.channel,
        verifiedBy: signedInOwner ? "session" : "phone_last4",
      },
    }),
  ]);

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
