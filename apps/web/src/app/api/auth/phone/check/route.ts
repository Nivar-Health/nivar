import { z } from "zod";
import { withAuth } from "@/server/auth";
import { conflict, forbidden, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody, phoneSchema } from "@/server/validate";

const bodySchema = z.object({ phone: phoneSchema });

/**
 * POST /api/auth/phone/check { phone }
 * Checks whether a 10-digit Indian mobile number can be linked to the signed-in customer account.
 * Prevents split-EHR duplicate accounts and staff collisions without leaking any other user's PII.
 */
export const POST = withAuth(
  async (req, { user }) => {
    const { phone } = await parseBody(req, bodySchema);
    const { data: existing, error } = await supabaseAdmin()
      .from("profiles")
      .select("id, role")
      .eq("phone", phone)
      .maybeSingle();
    if (error) throw error;

    if (!existing) {
      return json({ available: true, phone });
    }
    if (existing.id === user.id) {
      return json({ available: true, ownedBySelf: true, phone });
    }
    if (existing.role !== "customer") {
      throw forbidden("This mobile number belongs to a Nivar staff account.", "staff_account");
    }
    throw conflict(
      "An existing Nivar account already uses this mobile number. Try a different number or contact our care desk to keep your medical records together.",
      "account_exists",
    );
  },
  { roles: ["customer"] },
);
