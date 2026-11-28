import crypto from "node:crypto";
import { populated } from "@/lib/types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { assertAssigned, loadForUser } from "@/server/bookings";
import { conflict, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";

const SHARE_TTL_MS = 30 * 60 * 1000; // 30 minutes

/**
 * POST /api/bookings/[id]/report/share
 * Creates a 30-minute DPDP-safe expiring report share token.
 * WhatsApp message contains ZERO PHI (no diagnosis, vitals, or medicines) and gracefully
 * degrades to a copyable link when `NEXT_PUBLIC_WHATSAPP_NUMBER` is unset (Tweak #5).
 */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const booking = await loadForUser(user, params.id);
    if (user.role === "doctor") assertAssigned(booking, user, "doctor");
    if (booking.status !== "completed") {
      throw conflict("Reports can only be shared once published", "invalid_state");
    }

    const sb = supabaseAdmin();
    const { data: latestReport } = await sb
      .from("clinical_reports")
      .select("id")
      .eq("booking_id", booking.id)
      .eq("status", "signed")
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();

    // Compute patient's 4-digit birth year for secondary DPDP verification
    let birthYear = new Date().getUTCFullYear() - (booking.patient.age ?? 0);
    if (booking.patientId) {
      const { data: pRow } = await sb.from("patients").select("dob").eq("id", booking.patientId).maybeSingle();
      if (pRow?.dob) {
        const y = Number(String(pRow.dob).slice(0, 4));
        if (Number.isFinite(y) && y > 1900) birthYear = y;
      }
    }

    const rawToken = crypto.randomBytes(24).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + SHARE_TTL_MS).toISOString();

    const { error } = await sb.from("report_share_tokens").insert({
      token_hash: tokenHash,
      report_id: latestReport?.id ?? null,
      booking_id: booking.id,
      patient_birth_year: birthYear,
      expires_at: expiresAt,
      created_by: user.id,
    });
    if (error) throw error;

    const origin = (process.env.NEXT_PUBLIC_SITE_URL || new URL(req.url).origin).replace(/\/$/, "");
    const sharePath = `/reports/shared/${rawToken}`;
    const shareUrl = `${origin}${sharePath}`;

    // Strictly non-PHI message per DPDP Act 2023 §8(5)
    const copyMessage = `Your Nivar Health visit summary (${booking.code}) is ready. Open securely within 30 minutes (enter patient birth year): ${shareUrl}`;
    const customer = populated(booking.customer);
    const whatsappEnabled = Boolean(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, ""));
    const targetPhone = customer?.phone ? `91${customer.phone}` : "";
    const whatsappUrl =
      whatsappEnabled && targetPhone
        ? `https://wa.me/${targetPhone}?text=${encodeURIComponent(copyMessage)}`
        : null;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "REPORT_SHARED",
      resourceType: "booking",
      resourceId: booking.id,
      metadata: { code: booking.code, reportId: latestReport?.id ?? null, expiresAt, viaWhatsappAvailable: Boolean(whatsappUrl) },
    });

    return json(
      {
        token: rawToken,
        sharePath,
        shareUrl,
        whatsappUrl,
        copyMessage,
        expiresAt,
        verificationHint: "4-digit patient birth year",
      },
      201,
    );
  },
  { roles: ["doctor", "admin", "customer"] },
);
