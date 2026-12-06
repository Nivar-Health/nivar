import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { summarizeReportWhatsApp } from "@/lib/report-whatsapp";
import { emitCampUpdated, notifyCampEcgReady } from "@/server/camp-notifications";
import {
  toCampEcgUploadDto,
  type CampEcgUploadRow,
  type CampRegistrationRow,
  type CampRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import { uploadCampEcgFile } from "@/server/camp-storage";
import { badRequest, conflict, json, notFound } from "@/server/errors";
import { notifyUsers } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/camps/[campId]/registrations/[id]/ecg (ADMIN ONLY)
 * Uploads a separate 12-Lead Smart ECG file (PDF, PNG, JPG, or WebP) for ANY active
 * health camp resident — completely independent of blood lab reports — and sends it to the
 * resident's WhatsApp as a PDF (JPG/PNG are wrapped into a PDF; form field `sendWhatsAppPdf=false` skips it).
 */
export const POST = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) {
      throw notFound("Camp registration not found");
    }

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
      throw conflict("Cannot upload an ECG for a cancelled registration.", "invalid_state");
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      throw badRequest("Expected multipart/form-data containing an ECG file.", "invalid_form_data");
    }

    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      throw badRequest("Attach an ECG PDF or image in the `file` field.", "file_required");
    }

    const hrRaw = String(formData.get("heartRateBpm") || "").trim();
    let heartRateBpm: number | null = null;
    if (hrRaw) {
      const parsed = Number(hrRaw);
      if (!Number.isInteger(parsed) || parsed < 25 || parsed > 260) {
        throw badRequest("Heart rate must be a whole number between 25 and 260 bpm.", "invalid_heart_rate");
      }
      heartRateBpm = parsed;
    }

    const sendWhatsAppPdfRaw = String(formData.get("sendWhatsAppPdf") || "").trim().toLowerCase();
    const sendWhatsAppPdf = sendWhatsAppPdfRaw === "true" ? true : sendWhatsAppPdfRaw === "false" ? false : undefined;
    const rhythmNote = String(formData.get("rhythmNote") || "").trim().slice(0, 240);
    const adminNotes = String(formData.get("adminNotes") || "").trim().slice(0, 400);

    const bytes = Buffer.from(await fileEntry.arrayBuffer());
    const stored = await uploadCampEcgFile({
      campId: camp.id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      bytes,
      uploadedBy: user.id,
      heartRateBpm,
      rhythmNote,
      adminNotes,
    });

    const nowIso = new Date().toISOString();
    const timeline = [
      ...(Array.isArray(reg.timeline) ? reg.timeline : []),
      {
        status: reg.status,
        at: nowIso,
        by: "Nivar Care Team",
        note:
          stored.version > 1
            ? `Updated 12-Lead ECG report (v${stored.version}) uploaded to your Health Camp Pass.`
            : "Your 12-Lead ECG report is now available on your Health Camp Pass.",
      },
    ];

    const { error: regUpdErr } = await sb
      .from("camp_registrations")
      .update({
        timeline,
        version: (reg.version ?? 1) + 1,
      })
      .eq("id", reg.id);
    if (regUpdErr) throw regUpdErr;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_ECG_UPLOADED",
      resourceType: "camp_ecg_upload",
      resourceId: stored.id,
      metadata: {
        campId: camp.id,
        registrationId: reg.id,
        bookingCode: reg.booking_code,
        version: stored.version,
        displayFilename: stored.displayFilename,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        heartRateBpm: stored.heartRateBpm,
      },
    });

    if (reg.account_user_id) {
      void notifyUsers([reg.account_user_id], {
        title: "Your 12-Lead ECG is ready",
        body: `Your ECG report for ${reg.booking_code} has been uploaded. View it on your Health Camp Pass.`,
        category: "camp",
        href: `/app/camp/${reg.id}`,
        metadata: { campId: camp.id, registrationId: reg.id, ecgId: stored.id },
      }).catch(() => {});
    }

    if (reg.assigned_doctor_id) {
      void notifyUsers([reg.assigned_doctor_id], {
        title: "Camp patient ECG uploaded",
        body: `ECG report uploaded for ${reg.patient_name} (${reg.booking_code}) and is ready for clinical review.`,
        category: "camp",
        href: "/doctor/camp",
        metadata: { campId: camp.id, registrationId: reg.id, ecgId: stored.id },
      }).catch(() => {});
    }

    void emitCampUpdated({
      campId: camp.id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      status: reg.status,
      accountUserId: reg.account_user_id,
      reason: "ecg_uploaded",
    });

    const { data: societyData } = await sb.from("camp_societies").select("name").eq("id", camp.society_id).maybeSingle();
    const whatsapp = await notifyCampEcgReady({
      campId: camp.id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      customerCode: reg.customer_code,
      patientName: reg.patient_name,
      phone: reg.phone,
      email: reg.email,
      accountUserId: reg.account_user_id,
      societyName: (societyData as Pick<CampSocietyRow, "name"> | null)?.name ?? undefined,
      whatsappOptIn: reg.whatsapp_opt_in,
      ecgVersion: stored.version,
      fileBytes: bytes,
      mimeType: stored.mimeType,
      sendWhatsAppPdf,
      sentByAdminId: user.id,
    });

    const ecgRow: CampEcgUploadRow = {
      id: stored.id,
      camp_id: stored.campId,
      registration_id: stored.registrationId,
      version: stored.version,
      display_filename: stored.displayFilename,
      mime_type: stored.mimeType,
      size_bytes: stored.sizeBytes,
      heart_rate_bpm: stored.heartRateBpm,
      rhythm_note: stored.rhythmNote,
      admin_notes: stored.adminNotes,
      uploaded_at: stored.uploadedAt,
    };

    return json(
      {
        ecg: toCampEcgUploadDto(ecgRow),
        whatsappDelivery: summarizeReportWhatsApp(whatsapp.whatsapp, whatsapp.whatsappDocument),
      },
      201,
    );
  },
  { roles: ["admin"] },
);

/**
 * DELETE /api/admin/camps/[campId]/registrations/[id]/ecg (ADMIN ONLY)
 * Removes the latest active ECG upload (e.g. if uploaded to the wrong resident).
 */
export const DELETE = withAuth<{ campId: string; id: string }>(
  async (_req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) {
      throw notFound("Camp registration not found");
    }

    const sb = supabaseAdmin();
    const { data: regData } = await sb
      .from("camp_registrations")
      .select("id, camp_id, booking_code, status, account_user_id")
      .eq("id", params.id)
      .eq("camp_id", params.campId)
      .maybeSingle();
    if (!regData) throw notFound("Camp registration not found");

    const reg = regData as {
      id: string;
      camp_id: string;
      booking_code: string;
      status: CampRegistrationRow["status"];
      account_user_id: string | null;
    };

    const { data: latestRow } = await sb
      .from("camp_ecg_uploads")
      .select("id, version, display_filename")
      .eq("registration_id", reg.id)
      .eq("is_latest", true)
      .maybeSingle();
    if (!latestRow) throw notFound("No uploaded ECG found for this resident.");

    const latest = latestRow as { id: string; version: number; display_filename: string };

    const { error: delErr } = await sb.from("camp_ecg_uploads").delete().eq("id", latest.id);
    if (delErr) throw delErr;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_ECG_DELETED",
      resourceType: "camp_ecg_upload",
      resourceId: latest.id,
      metadata: {
        campId: reg.camp_id,
        registrationId: reg.id,
        bookingCode: reg.booking_code,
        version: latest.version,
        displayFilename: latest.display_filename,
      },
    });

    void emitCampUpdated({
      campId: reg.camp_id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      status: reg.status,
      accountUserId: reg.account_user_id,
      reason: "ecg_deleted",
    });

    return json({ deleted: true, ecgId: latest.id });
  },
  { roles: ["admin"] },
);
