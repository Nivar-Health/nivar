import { v4 as uuidv4, validate as isUuid } from "uuid";
import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { conflict, forbidden, json } from "@/server/errors";
import { profileToUser, type ProfileRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { istParts } from "@/server/time";
import { addressInputSchema, genderSchema, parseBody, phoneSchema } from "@/server/validate";

const patchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  email: z.string().trim().email("Enter a valid email address").max(160).nullable().optional(),
  phone: phoneSchema.optional(),
  gender: genderSchema.optional(),
  dob: z.union([z.iso.date(), z.iso.datetime(), z.null()]).optional(),
  addresses: z.array(addressInputSchema).max(10).optional(),
  termsAcceptedAt: z.iso.datetime().optional(),
  termsVersion: z.string().trim().min(1).max(40).optional(),
  privacyAcceptedAt: z.iso.datetime().optional(),
  privacyVersion: z.string().trim().min(1).max(40).optional(),
  emailClinicalReminders: z.boolean().optional(),
  marketingOptIn: z.boolean().optional(),
  whatsappOptIn: z.boolean().optional(),
  lastSeenAt: z.iso.datetime().optional(),
});

/** A YYYY-MM-DD for the `date` column; a full timestamp is read as an IST calendar day. */
const toDateOnly = (dob: string): string => (dob.length === 10 ? dob : istParts(new Date(dob)).date);

/** PATCH /api/me -> { user } */
export const PATCH = withAuth(async (req, { user }) => {
  const body = await parseBody(req, patchSchema);
  const sb = supabaseAdmin();
  const nowIso = new Date().toISOString();

  const patch: Record<string, unknown> = {};
  if (body.name !== undefined) patch.name = body.name;
  if (body.gender !== undefined) patch.gender = body.gender;
  if (body.dob !== undefined) patch.dob = body.dob ? toDateOnly(body.dob) : null;
  if (body.addresses !== undefined) {
    patch.addresses = body.addresses.map(({ id, ...a }) => ({ ...a, id: id && isUuid(id) ? id : uuidv4() }));
  }

  if (body.email !== undefined) {
    const normalizedEmail = body.email ? body.email.toLowerCase() : null;
    if (normalizedEmail && normalizedEmail !== user.email?.toLowerCase()) {
      const { data: emailOwner } = await sb
        .from("profiles")
        .select("id")
        .eq("email", normalizedEmail)
        .neq("id", user.id)
        .maybeSingle();
      if (emailOwner) {
        throw conflict("That email address is already linked to another account.", "email_in_use");
      }
    }
    patch.email = normalizedEmail;
  }

  if (body.phone !== undefined && body.phone !== user.phone) {
    const { data: phoneOwner } = await sb
      .from("profiles")
      .select("id, role")
      .eq("phone", body.phone)
      .neq("id", user.id)
      .maybeSingle();
    if (phoneOwner) {
      if (phoneOwner.role !== "customer") {
        throw forbidden("This mobile number belongs to a Nivar staff account.", "staff_account");
      }
      throw conflict(
        "An existing Nivar account already uses this mobile number. Sign in with Mobile OTP to keep your records together.",
        "account_exists",
      );
    }
    patch.phone = body.phone;
  }

  if (body.termsAcceptedAt !== undefined) patch.terms_accepted_at = body.termsAcceptedAt;
  if (body.termsVersion !== undefined) {
    patch.terms_version = body.termsVersion;
    if (body.termsAcceptedAt === undefined) patch.terms_accepted_at = nowIso;
  }
  if (body.privacyAcceptedAt !== undefined) patch.privacy_accepted_at = body.privacyAcceptedAt;
  if (body.privacyVersion !== undefined) {
    patch.privacy_version = body.privacyVersion;
    if (body.privacyAcceptedAt === undefined) patch.privacy_accepted_at = nowIso;
  }

  let preferencesChanged = false;
  if (body.emailClinicalReminders !== undefined) {
    patch.email_clinical_reminders = body.emailClinicalReminders;
    preferencesChanged = true;
  }
  if (body.marketingOptIn !== undefined) {
    patch.marketing_opt_in = body.marketingOptIn;
    patch.marketing_opt_in_at = body.marketingOptIn ? nowIso : null;
    preferencesChanged = true;
  }
  if (body.whatsappOptIn !== undefined) {
    patch.whatsapp_opt_in = body.whatsappOptIn;
    patch.whatsapp_opt_in_at = body.whatsappOptIn ? nowIso : null;
    preferencesChanged = true;
  }
  if (body.lastSeenAt !== undefined) patch.last_seen_at = body.lastSeenAt;

  if (Object.keys(patch).length === 0) return json({ user });

  const { data, error } = await sb.from("profiles").update(patch).eq("id", user.id).select("*").single();
  if (error) throw error;

  if (preferencesChanged || body.termsVersion || body.privacyVersion) {
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: body.termsVersion ? "TERMS_ACCEPTED" : "CONSENT_PREFERENCES_UPDATED",
      resourceType: "profile",
      resourceId: user.id,
      metadata: {
        termsVersion: body.termsVersion ?? null,
        privacyVersion: body.privacyVersion ?? null,
        emailClinicalReminders: body.emailClinicalReminders,
        marketingOptIn: body.marketingOptIn,
        whatsappOptIn: body.whatsappOptIn,
      },
    });
  }

  return json({ user: profileToUser(data as ProfileRow) });
});
