import { z } from "zod";
import { sanitizeRoutePath } from "@/lib/phi-scrubber";
import { withAuth, withOptionalAuth } from "@/server/auth";
import { badRequest, forbidden, json, tooManyRequests } from "@/server/errors";
import { feedbackToApi, type FeedbackSubmissionRow } from "@/server/mappers";
import { notifyAdmins } from "@/server/realtime";
import { checkSlidingRateLimit, clientIpFromRequest } from "@/server/rx-security";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody, phoneSchema, uuidSchema } from "@/server/validate";

const SOURCES = [
  "post_visit",
  "patient_app",
  "nurse_portal",
  "doctor_portal",
  "admin_portal",
  "landing_footer",
] as const;

const CATEGORIES = [
  "visit_care",
  "app_ux",
  "bug_report",
  "doctor_consult",
  "nurse_care",
  "feature_request",
  "general",
] as const;

const subRatingsSchema = z
  .object({
    nurseCare: z.number().int().min(1).max(5).optional(),
    doctorClarity: z.number().int().min(1).max(5).optional(),
    smartDevice: z.number().int().min(1).max(5).optional(),
    bookingEase: z.number().int().min(1).max(5).optional(),
  })
  .optional()
  .default({});

const createSchema = z
  .object({
    source: z.enum(SOURCES).optional().default("patient_app"),
    category: z.enum(CATEGORIES).optional().default("general"),
    bookingId: uuidSchema.optional().nullable(),
    rating: z.number().int().min(1).max(5).optional().nullable(),
    npsScore: z.number().int().min(0).max(10).optional().nullable(),
    subRatings: subRatingsSchema,
    tags: z.array(z.string().trim().min(1).max(40)).max(8).optional().default([]),
    comment: z.string().trim().max(1500).optional().default(""),
    contactName: z.string().trim().max(80).optional(),
    contactPhone: phoneSchema.optional(),
    allowFollowup: z.boolean().optional().default(false),
    pagePath: z.string().trim().max(240).optional(),
    /** Hidden anti-bot honeypot field. */
    website: z.string().max(200).optional(),
  })
  .refine(
    (b) => Boolean(b.comment.trim()) || b.rating !== undefined && b.rating !== null || b.npsScore !== undefined && b.npsScore !== null,
    "Share a rating, NPS score, or feedback note",
  );

/** GET /api/feedback — returns the authenticated user's own feedback submissions. */
export const GET = withAuth(async (_req, { user }) => {
  const { data, error } = await supabaseAdmin()
    .from("feedback_submissions")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return json({
    submissions: ((data ?? []) as FeedbackSubmissionRow[]).map(feedbackToApi),
  });
});

/**
 * POST /api/feedback — supports BOTH signed-in users (all portals) and anonymous landing visitors.
 * Rate-limited (15 / 15 min per IP), honeypot-protected, strips UUIDs/query strings from pagePath,
 * and alerts Admin Ops immediately on low scores (<=3★ or NPS <=6) or bug reports.
 */
export const POST = withOptionalAuth(async (req, { user }) => {
  const ip = clientIpFromRequest(req);
  const rl = checkSlidingRateLimit(`feedback:${ip}`, { limit: 15, windowMs: 15 * 60_000 });
  if (!rl.allowed) {
    throw tooManyRequests("Too many feedback submissions. Please try again shortly.", "rate_limited");
  }

  const body = await parseBody(req, createSchema);
  if (body.website?.trim()) {
    throw badRequest("Could not submit feedback.", "validation_error");
  }

  const sb = supabaseAdmin();
  if (body.bookingId) {
    if (!user) throw forbidden("Sign in to link feedback to a booking", "auth_required");
    const { data: bookingRow } = await sb
      .from("bookings")
      .select("id, customer_id, nurse_id, doctor_id")
      .eq("id", body.bookingId)
      .maybeSingle();
    if (
      !bookingRow ||
      (user.role !== "admin" &&
        bookingRow.customer_id !== user.id &&
        bookingRow.nurse_id !== user.id &&
        bookingRow.doctor_id !== user.id)
    ) {
      throw forbidden("You cannot attach feedback to this booking", "not_assigned");
    }
  }

  const role = user?.role ?? "guest";
  const inferredSource =
    body.source ??
    (role === "nurse"
      ? "nurse_portal"
      : role === "doctor"
        ? "doctor_portal"
        : role === "admin"
          ? "admin_portal"
          : role === "customer"
            ? "patient_app"
            : "landing_footer");

  const { data, error } = await sb
    .from("feedback_submissions")
    .insert({
      user_id: user?.id ?? null,
      booking_id: body.bookingId ?? null,
      role,
      source: inferredSource,
      category: body.category,
      rating: body.rating ?? null,
      nps_score: body.npsScore ?? null,
      sub_ratings: body.subRatings ?? {},
      tags: body.tags ?? [],
      comment: body.comment,
      contact_name: body.contactName ?? (user?.name || null),
      contact_phone: body.contactPhone ?? (user?.phone || null),
      allow_followup: body.allowFollowup,
      page_path: body.pagePath ? sanitizeRoutePath(body.pagePath) : null,
    })
    .select("*")
    .single();
  if (error) throw error;

  const submission = feedbackToApi(data as FeedbackSubmissionRow);

  const isLowScore =
    (typeof submission.rating === "number" && submission.rating <= 3) ||
    (typeof submission.npsScore === "number" && submission.npsScore <= 6);
  const isBug = submission.category === "bug_report";

  if (isLowScore || isBug) {
    const scorePart =
      typeof submission.rating === "number"
        ? `${submission.rating}★`
        : typeof submission.npsScore === "number"
          ? `NPS ${submission.npsScore}/10`
          : "Bug report";
    await notifyAdmins({
      title: isLowScore ? `Low-score feedback (${scorePart})` : "New platform bug report",
      body: `${submission.role} · ${submission.category.replace("_", " ")} (${submission.source.replace("_", " ")}). Review in Analytics > Feedback.`,
      bookingId: submission.bookingId ?? undefined,
      priority: "action",
      category: "feedback",
      href: "/admin/analytics?tab=feedback",
      metadata: { feedbackId: submission.id, rating: submission.rating, npsScore: submission.npsScore },
    });
  }

  return json({ ok: true, submission }, 201);
});
