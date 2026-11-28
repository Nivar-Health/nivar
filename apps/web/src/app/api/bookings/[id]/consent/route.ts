import { z } from "zod";
import type { TelemedConsent } from "@/lib/types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { loadForUser, publishBooking } from "@/server/bookings";
import { json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const schema = z.object({
  granted: z.literal(true, { message: "Explicit telemedicine consent must be granted" }),
  consentedBy: z.enum(["patient", "guardian_proxy"]).optional().default("patient"),
  language: z.string().trim().max(40).optional().default("English"),
  method: z.enum(["in_app", "rn_assisted_verbal", "doctor_verbal"]).optional(),
  notes: z.string().trim().max(400).optional(),
});

/**
 * POST /api/bookings/[id]/consent
 * Records explicit informed telemedicine consent per India TPG 2020 §4.3.
 * Callable by the owning customer, assigned nurse, or assigned doctor.
 */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const body = await parseBody(req, schema);
    const booking = await loadForUser(user, params.id);

    const method =
      body.method ??
      (user.role === "customer" ? "in_app" : user.role === "nurse" ? "rn_assisted_verbal" : "doctor_verbal");

    const telemedConsent: TelemedConsent = {
      granted: true,
      consentedBy: body.consentedBy,
      language: body.language,
      method,
      capturedById: user.id,
      capturedByRole: user.role,
      capturedByName: user.name,
      capturedAt: new Date().toISOString(),
      ...(body.notes ? { notes: body.notes } : {}),
    };

    const { error } = await supabaseAdmin()
      .from("bookings")
      .update({ telemed_consent: telemedConsent, version: (booking.version ?? 1) + 1 })
      .eq("id", booking.id);
    if (error) throw error;

    const payload = await publishBooking(booking.id);
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "TELEMED_CONSENT_RECORDED",
      resourceType: "booking",
      resourceId: booking.id,
      metadata: { code: booking.code, consentedBy: body.consentedBy, language: body.language, method },
    });

    return json({ booking: payload, telemedConsent });
  },
  { roles: ["customer", "nurse", "doctor"] },
);
