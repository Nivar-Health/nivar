import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { profileToUser, type ProfileRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const consentSchema = z.object({
  termsVersion: z.string().trim().min(1).max(40),
  privacyVersion: z.string().trim().min(1).max(40),
  marketingOptIn: z.boolean().optional(),
  whatsappOptIn: z.boolean().optional(),
  emailClinicalReminders: z.boolean().optional(),
});

/**
 * POST /api/auth/consent
 * Persists versioned Terms & Conditions and DPDP Privacy Policy acceptance + optional
 * communication preferences on `public.profiles`, and writes an immutable audit log entry.
 */
export const POST = withAuth(async (req, { user }) => {
  const body = await parseBody(req, consentSchema);
  const nowIso = new Date().toISOString();

  const patch: Record<string, unknown> = {
    terms_accepted_at: nowIso,
    terms_version: body.termsVersion,
    privacy_accepted_at: nowIso,
    privacy_version: body.privacyVersion,
    last_seen_at: nowIso,
  };
  if (body.marketingOptIn !== undefined) {
    patch.marketing_opt_in = body.marketingOptIn;
    patch.marketing_opt_in_at = body.marketingOptIn ? nowIso : null;
  }
  if (body.whatsappOptIn !== undefined) {
    patch.whatsapp_opt_in = body.whatsappOptIn;
    patch.whatsapp_opt_in_at = body.whatsappOptIn ? nowIso : null;
  }
  if (body.emailClinicalReminders !== undefined) {
    patch.email_clinical_reminders = body.emailClinicalReminders;
  }

  const { data, error } = await supabaseAdmin()
    .from("profiles")
    .update(patch)
    .eq("id", user.id)
    .select("*")
    .single();
  if (error) throw error;

  await writeAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: "TERMS_ACCEPTED",
    resourceType: "profile",
    resourceId: user.id,
    metadata: {
      termsVersion: body.termsVersion,
      privacyVersion: body.privacyVersion,
      marketingOptIn: body.marketingOptIn ?? user.marketingOptIn ?? false,
      whatsappOptIn: body.whatsappOptIn ?? user.whatsappOptIn ?? true,
      emailClinicalReminders: body.emailClinicalReminders ?? user.emailClinicalReminders ?? true,
    },
  });

  return json({ user: profileToUser(data as ProfileRow) });
});
