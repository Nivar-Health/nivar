import { z } from "zod";
import type { Rating } from "@/lib/types";
import { withAuth } from "@/server/auth";
import { idOf } from "@/server/booking-status";
import { guardedSet, loadForUser } from "@/server/bookings";
import { conflict, json } from "@/server/errors";
import { notifyAdmins, notifyUsers } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const subRatingsSchema = z
  .object({
    nurseCare: z.number().int().min(1).max(5).optional(),
    doctorClarity: z.number().int().min(1).max(5).optional(),
    smartDevice: z.number().int().min(1).max(5).optional(),
    bookingEase: z.number().int().min(1).max(5).optional(),
  })
  .optional();

const schema = z.object({
  score: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional().default(""),
  npsScore: z.number().int().min(0).max(10).optional(),
  subRatings: subRatingsSchema,
  tags: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
});

export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const { score, comment, npsScore, subRatings, tags } = await parseBody(req, schema);
    const booking = await loadForUser(user, params.id);
    if (booking.status !== "completed") throw conflict("You can rate a visit once it is completed", "invalid_state");
    const nowIso = new Date().toISOString();
    const rating: Rating = {
      score,
      comment,
      ...(npsScore !== undefined ? { npsScore } : {}),
      ...(subRatings ? { subRatings } : {}),
      ...(tags?.length ? { tags } : {}),
      ratedAt: nowIso,
    };
    const payload = await guardedSet(booking, ["completed"], { rating }, "Rating");

    // Mirror structured post-visit rating into `public.feedback_submissions` for Analytics & CSAT triage
    try {
      const sb = supabaseAdmin();
      const { data: existing } = await sb
        .from("feedback_submissions")
        .select("id")
        .eq("booking_id", payload.id)
        .eq("source", "post_visit")
        .maybeSingle();

      const fbRow = {
        user_id: user.id,
        booking_id: payload.id,
        role: "customer" as const,
        source: "post_visit" as const,
        category: "visit_care" as const,
        rating: score,
        nps_score: npsScore ?? null,
        sub_ratings: subRatings ?? {},
        tags: tags ?? [],
        comment,
        contact_name: user.name || payload.patient.name,
        contact_phone: user.phone ?? null,
        page_path: "/app/bookings/:id",
      };
      if (existing?.id) {
        await sb.from("feedback_submissions").update(fbRow).eq("id", existing.id);
      } else {
        await sb.from("feedback_submissions").insert(fbRow);
      }
    } catch (err) {
      console.error("[rate] Failed to mirror rating into feedback_submissions:", err);
    }

    const staff = [idOf(payload.nurse), idOf(payload.doctor)].filter((id): id is string => Boolean(id));
    const isLowScore = score <= 3 || (typeof npsScore === "number" && npsScore <= 6);
    const jobs: Promise<unknown>[] = [];

    if (staff.length) {
      jobs.push(
        notifyUsers(staff, {
          title: `New ${score}★ rating`,
          body: `${payload.patient.name} rated visit ${payload.code}${comment ? `: "${comment}"` : ""}`,
          bookingId: payload.id,
          priority: "info",
          category: "feedback",
        }),
      );
    }
    if (isLowScore) {
      jobs.push(
        notifyAdmins({
          title: `Low visit rating (${score}★) · ${payload.code}`,
          body: `Post-visit rating requires ops follow-up.${typeof npsScore === "number" ? ` NPS: ${npsScore}/10.` : ""}`,
          bookingId: payload.id,
          priority: "action",
          category: "feedback",
          href: "/admin/analytics?tab=feedback",
          metadata: { score, npsScore: npsScore ?? null },
        }),
      );
    }
    await Promise.all(jobs);

    return json({ booking: payload });
  },
  { roles: ["customer"] },
);
