import { z } from "zod";
import { DEMO_OTP, isDemoPhone } from "@/server/demo";
import { badRequest, errorResponse, forbidden, json, tooManyRequests } from "@/server/errors";
import { checkSlidingRateLimit, clientIpFromRequest } from "@/server/rx-security";
import { supabaseAdmin, supabaseAnon } from "@/server/supabase";
import { parseBody, phoneSchema, toE164 } from "@/server/validate";

const bodySchema = z.object({ phone: phoneSchema });

function isUnconfiguredSmsProviderError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("unsupported phone provider") ||
    m.includes("phone provider") ||
    m.includes("sms provider") ||
    m.includes("authenticate") ||
    m.includes("20003") ||
    m.includes("twilio") ||
    m.includes("not configured")
  );
}

/**
 * POST /api/auth/otp/request { phone } -> { ok, isNewUser, demoOtp? }
 * Sliding-window rate-limited (5 req / 15 min per phone & 12 / 15 min per IP).
 * Sends the OTP through Supabase Auth; the browser then calls `auth.verifyOtp`.
 */
export async function POST(req: Request) {
  try {
    const ip = clientIpFromRequest(req);
    const ipRl = checkSlidingRateLimit(`otp:ip:${ip}`, { limit: 12, windowMs: 15 * 60_000 });
    if (!ipRl.allowed) {
      throw tooManyRequests("Too many OTP requests from this network. Please wait a few minutes.", "rate_limited");
    }

    const { phone } = await parseBody(req, bodySchema);

    const phoneRl = checkSlidingRateLimit(`otp:phone:${phone}`, { limit: 5, windowMs: 15 * 60_000 });
    if (!phoneRl.allowed) {
      throw tooManyRequests("Too many OTP requests for this number. Please wait 15 minutes and try again.", "rate_limited");
    }

    const { data: profile, error } = await supabaseAdmin()
      .from("profiles")
      .select("id, role, name")
      .eq("phone", phone)
      .maybeSingle();
    if (error) throw error;
    if (profile && profile.role !== "customer") {
      throw forbidden("Staff accounts sign in with email and password", "staff_account");
    }

    const mobileOtpOn = process.env.NEXT_PUBLIC_MOBILE_OTP_ENABLED === "true";
    if (!mobileOtpOn && !isDemoPhone(phone)) {
      throw badRequest(
        "Mobile OTP sign-in is temporarily disabled while SMS verification is being set up. Please sign in with Google.",
        "mobile_otp_disabled",
      );
    }

    const { error: otpError } = await supabaseAnon().auth.signInWithOtp({
      phone: toE164(phone),
      options: { shouldCreateUser: true },
    });
    if (otpError) {
      // Log exact provider diagnostics server-side only; return clean actionable guidance to UI.
      console.error("OTP request failed:", otpError.message);
      if (!isDemoPhone(phone) && isUnconfiguredSmsProviderError(otpError.message || "")) {
        throw badRequest(
          "Live SMS OTP is not yet active on this environment. Please use Continue with Google or a demo patient number.",
          "sms_provider_unconfigured",
        );
      }
      throw badRequest("We couldn't send the OTP just now. Try again in a minute.", "otp_failed");
    }

    return json({
      ok: true,
      ...(isDemoPhone(phone) ? { demoOtp: DEMO_OTP } : {}),
      isNewUser: !profile || !profile.name,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
