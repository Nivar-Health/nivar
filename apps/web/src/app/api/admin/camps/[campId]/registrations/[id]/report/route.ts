import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { notifyCampReportReady } from "@/server/camp-notifications";
import {
  mapCampRpcError,
  toCampReportPublicDto,
  type CampRegistrationRow,
  type CampReportRow,
  type CampRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import {
  createCampReportAccessToken,
  uploadCampReportPdf,
} from "@/server/camp-storage";
import { summarizeReportWhatsApp } from "@/lib/report-whatsapp";
import { badRequest, conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/camps/[campId]/registrations/[id]/report (ADMIN ONLY)
 * Uploads a PDF lab report downloaded from the partner portal into private storage,
 * strictly sanitizes filename to `Nivar-Health-Report-<BOOKING_CODE>.pdf` (ZERO QXL!),
 * issues expiring link tokens, flips status -> `report_ready`, and dispatches:
 *   - Email: LINK ONLY (zero PDF attachment, zero PHI, zero QXL)
 *   - WhatsApp: the report PDF itself to the registered number (secure-link template if it can't be sent)
 *   - In-App: clickable report notification + Realtime `camp:updated`
 */
export const POST = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) throw notFound("Camp registration not found");

    const sb = supabaseAdmin();
    const [{ data: campData }, { data: regData }] = await Promise.all([
      sb.from("camps").select("*").eq("id", params.campId).maybeSingle(),
      sb
        .from("camp_registrations")
        .select("*")
        .eq("id", params.id)
        .eq("camp_id", params.campId)
        .maybeSingle(),
    ]);
    if (!campData || !regData) throw notFound("Camp registration not found");

    const camp = campData as CampRow;
    const reg = regData as CampRegistrationRow;
    if (reg.status === "cancelled") {
      throw conflict("Cannot upload a report for a cancelled registration.", "invalid_state");
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      throw badRequest("Expected multipart/form-data containing a PDF file.", "invalid_form_data");
    }

    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      throw badRequest("Attach a PDF report in the `file` field.", "file_required");
    }

    const bytes = Buffer.from(await fileEntry.arrayBuffer());
    const reviewStatusRaw = String(formData.get("doctorReviewStatus") || "pending").trim();
    const doctorReviewStatus: "pending" | "reviewed" | "follow_up_needed" =
      reviewStatusRaw === "reviewed" || reviewStatusRaw === "follow_up_needed" ? reviewStatusRaw : "pending";
    const doctorReviewNote = String(formData.get("doctorReviewNote") || "").trim() || null;
    // "false" = link only, "true" = send the PDF even if WHATSAPP_SEND_REPORT_PDF=false, absent = default (PDF on).
    const sendWhatsAppPdfRaw = String(formData.get("sendWhatsAppPdf") || "").trim().toLowerCase();
    const sendWhatsAppPdf = sendWhatsAppPdfRaw === "true" ? true : sendWhatsAppPdfRaw === "false" ? false : undefined;

    const stored = await uploadCampReportPdf({
      campId: camp.id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      bytes,
      mimeType: fileEntry.type || "application/pdf",
      uploadedBy: user.id,
      doctorReviewStatus,
      doctorReviewNote,
    });

    const nowIso = new Date().toISOString();

    // Update internal lab sample status to report_uploaded
    const { error: sampleUpdErr } = await sb
      .from("camp_lab_samples")
      .update({ sample_status: "report_uploaded", report_uploaded_at: nowIso })
      .eq("registration_id", reg.id);
    if (sampleUpdErr) throw sampleUpdErr;

    // Advance camp registration to `report_ready` (or keep `completed` if already completed & uploading revised v2)
    const revivingFromNoShow = reg.status === "no_show";
    const nextStatus = reg.status === "completed" ? "completed" : "report_ready";
    const timeline = [
      ...(Array.isArray(reg.timeline) ? reg.timeline : []),
      {
        status: "report_ready",
        at: nowIso,
        by: "Nivar Care Team",
        note:
          stored.version > 1
            ? `Updated digital report (v${stored.version}) is now ready to view securely.`
            : "Your diagnostic report is ready to view and download securely.",
      },
    ];

    const { error: regUpdErr } = await sb
      .from("camp_registrations")
      .update({
        status: nextStatus,
        ...(revivingFromNoShow ? { free_cbc_granted: false } : {}),
        report_uploaded_at: nowIso,
        timeline,
        version: (reg.version ?? 1) + 1,
      })
      .eq("id", reg.id);
    if (regUpdErr) {
      const mapped = mapCampRpcError(regUpdErr);
      if (mapped) throw mapped;
      if (regUpdErr.code === "23505") {
        throw conflict("This mobile number already has another active registration for this camp.", "duplicate_registration");
      }
      throw regUpdErr;
    }

    // Mint secure expiring link-only token for Email & WhatsApp
    const emailToken = await createCampReportAccessToken({
      campReportId: stored.id,
      registrationId: reg.id,
      phone10: reg.phone,
      channel: "email",
      createdBy: user.id,
    });

    const origin = (process.env.NEXT_PUBLIC_SITE_URL || new URL(req.url).origin).replace(/\/+$/, "");
    const secureReportUrl = `${origin}/camp/report/${emailToken.rawToken}`;

    const { data: societyData } = await sb.from("camp_societies").select("*").eq("id", camp.society_id).single();
    const society = societyData as CampSocietyRow;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_REPORT_UPLOADED",
      resourceType: "camp_report",
      resourceId: stored.id,
      metadata: {
        campId: camp.id,
        registrationId: reg.id,
        bookingCode: reg.booking_code,
        version: stored.version,
        displayFilename: stored.displayFilename,
        storageProvider: stored.storageProvider,
        sizeBytes: stored.sizeBytes,
      },
    });

    const notifications = await notifyCampReportReady({
      campId: camp.id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      customerCode: reg.customer_code,
      patientName: reg.patient_name,
      phone: reg.phone,
      email: reg.email,
      accountUserId: reg.account_user_id,
      societyName: society.name,
      campTitle: camp.title,
      venue: camp.venue,
      campSlug: camp.slug,
      whatsappOptIn: reg.whatsapp_opt_in,
      reportUrl: secureReportUrl,
      version: stored.version,
      pdfBytes: bytes,
      mediaFileId: stored.fileObjectId,
      mediaStoragePath: stored.storagePath,
      sendWhatsAppPdf,
      sentByAdminId: user.id,
    });

    const reportRow: CampReportRow = {
      id: stored.id,
      registration_id: stored.registrationId,
      version: stored.version,
      display_filename: stored.displayFilename,
      mime_type: stored.mimeType,
      size_bytes: stored.sizeBytes,
      doctor_review_status: stored.doctorReviewStatus,
      doctor_review_note: stored.doctorReviewNote,
      uploaded_at: stored.uploadedAt,
      first_viewed_at: stored.firstViewedAt,
      view_count: stored.viewCount,
    };

    return json(
      {
        report: toCampReportPublicDto(reportRow),
        secureReportUrl,
        tokenExpiresAt: emailToken.expiresAt,
        status: nextStatus,
        notifications,
        whatsappDelivery: summarizeReportWhatsApp(notifications.whatsapp, notifications.whatsappDocument),
      },
      201,
    );
  },
  { roles: ["admin"] },
);
