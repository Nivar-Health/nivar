-- Nivar Health Product Excellence V2 Migration
-- 100% additive, idempotent, zero destructive statements, zero mutable search_path,
-- and (select auth.uid()) initplan optimization in RLS policies.
--
-- Covers:
--   1. Persistent platform notifications (public.notifications)
--   2. Multi-touchpoint feedback & NPS (public.feedback_submissions)
--   3. Doctor <-> Nurse structured bedside action cues (booking_cues extensions)
--   4. Profiles consent, phone verification, notification preferences & last_seen_at
--   5. Leads email & waitlist notification tracking
--   6. Outbound zero-PHI notification logs & 2-way WhatsApp inbox tables
--   7. CRITICAL SECURITY HARDENING: handle_new_user() + handle_auth_user_updated()
--      (role exclusively from raw_app_meta_data, Google OAuth name/avatar, phone sync)
--   8. Updated admin_dashboard_stats() + new service-role admin_analytics_summary() RPC

-- ---------------------------------------------------------------------------
-- 0. Harden search_path on existing trigger functions (Supabase Advisor clean)
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end $$;

do $$
begin
  alter function public.guard_signed_clinical_report() set search_path = public;
exception when undefined_function then
  null;
end $$;

do $$
begin
  alter function public.prevent_audit_log_mutation() set search_path = public;
exception when undefined_function then
  null;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Persistent Platform Notifications (All 4 Portals)
-- ---------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'customer',
  priority text not null default 'info' check (priority in ('stat', 'action', 'info')),
  category text not null default 'booking',
  title text not null,
  body text not null default '',
  href text,
  booking_id uuid references public.bookings (id) on delete cascade,
  lead_id uuid references public.leads (id) on delete cascade,
  metadata jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_unread_created_idx
  on public.notifications (user_id, read_at, created_at desc);
create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;

-- SELECT-only RLS for authenticated users; mark-read mutations route strictly through
-- service-role Next.js API endpoints (/api/notifications/[id]/read & /read-all).
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'notifications' and policyname = 'notifications: own read'
  ) then
    create policy "notifications: own read" on public.notifications
      for select to authenticated
      using (user_id = (select auth.uid()));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Feedback Submissions (Post-Visit, Portals, Landing, Bug Reports & NPS)
-- ---------------------------------------------------------------------------
create table if not exists public.feedback_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  booking_id uuid references public.bookings (id) on delete set null,
  role text not null default 'customer'
    check (role in ('customer', 'nurse', 'doctor', 'admin', 'guest')),
  source text not null default 'patient_app'
    check (source in ('post_visit', 'patient_app', 'nurse_portal', 'doctor_portal', 'admin_portal', 'landing_footer')),
  category text not null default 'general'
    check (category in ('visit_care', 'app_ux', 'bug_report', 'doctor_consult', 'nurse_care', 'feature_request', 'general')),
  rating int check (rating is null or (rating between 1 and 5)),
  nps_score int check (nps_score is null or (nps_score between 0 and 10)),
  sub_ratings jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}',
  comment text not null default '',
  contact_name text,
  contact_phone text,
  allow_followup boolean not null default false,
  page_path text,
  status text not null default 'new' check (status in ('new', 'reviewed', 'resolved')),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  admin_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists feedback_submissions_created_idx
  on public.feedback_submissions (created_at desc);
create index if not exists feedback_submissions_status_created_idx
  on public.feedback_submissions (status, created_at desc);
create index if not exists feedback_submissions_booking_idx
  on public.feedback_submissions (booking_id) where booking_id is not null;
create unique index if not exists feedback_submissions_post_visit_uidx
  on public.feedback_submissions (booking_id)
  where source = 'post_visit' and booking_id is not null;

create or replace trigger feedback_submissions_updated_at before update on public.feedback_submissions
  for each row execute function public.set_updated_at();

alter table public.feedback_submissions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'feedback_submissions' and policyname = 'feedback_submissions: own or admin read'
  ) then
    create policy "feedback_submissions: own or admin read" on public.feedback_submissions
      for select to authenticated
      using (user_id = (select auth.uid()) or public.current_role() = 'admin');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Booking Cues Extensions (Structured Doctor <-> Nurse Bedside Actions)
-- ---------------------------------------------------------------------------
alter table public.booking_cues
  add column if not exists cue_type text not null default 'chat'
    check (cue_type in ('chat', 'bedside_action')),
  add column if not exists action_code text,
  add column if not exists action_status text
    check (action_status is null or action_status in ('pending', 'done', 'dismissed')),
  add column if not exists completed_at timestamptz,
  add column if not exists completed_by uuid references public.profiles (id) on delete set null;

create index if not exists booking_cues_action_idx
  on public.booking_cues (booking_id, cue_type, action_status);

-- ---------------------------------------------------------------------------
-- 4. Profiles Extensions (Phone Verification, DPDP Consent, Comms Preferences)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists phone_verified_at timestamptz,
  add column if not exists terms_accepted_at timestamptz,
  add column if not exists terms_version text,
  add column if not exists privacy_accepted_at timestamptz,
  add column if not exists privacy_version text,
  add column if not exists email_clinical_reminders boolean not null default true,
  add column if not exists marketing_opt_in boolean not null default false,
  add column if not exists marketing_opt_in_at timestamptz,
  add column if not exists whatsapp_opt_in boolean not null default true,
  add column if not exists whatsapp_opt_in_at timestamptz,
  add column if not exists last_seen_at timestamptz;

-- ---------------------------------------------------------------------------
-- 5. Leads Extensions (Email & Waitlist Launch Notification Tracking)
-- ---------------------------------------------------------------------------
alter table public.leads
  add column if not exists email text,
  add column if not exists waitlist_notified_at timestamptz;

create index if not exists leads_waitlist_pincode_idx
  on public.leads (pincode)
  where lead_type = 'waitlist' and waitlist_notified_at is null;

-- ---------------------------------------------------------------------------
-- 6. Zero-PHI Outbound Notification Logs & 2-Way WhatsApp Coordinator Inbox
-- ---------------------------------------------------------------------------
create table if not exists public.notification_logs (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('email', 'whatsapp', 'sms')),
  template_key text not null,
  recipient_user_id uuid references public.profiles (id) on delete set null,
  recipient_contact_hash text not null,
  booking_id uuid references public.bookings (id) on delete set null,
  lead_id uuid references public.leads (id) on delete set null,
  provider text not null,
  provider_message_id text,
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'delivered', 'read', 'failed', 'skipped')),
  error_message text,
  idempotency_key text unique,
  created_at timestamptz not null default now()
);

create index if not exists notification_logs_created_idx
  on public.notification_logs (created_at desc);
create index if not exists notification_logs_booking_idx
  on public.notification_logs (booking_id) where booking_id is not null;
create index if not exists notification_logs_provider_msg_idx
  on public.notification_logs (provider_message_id) where provider_message_id is not null;

alter table public.notification_logs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'notification_logs' and policyname = 'notification_logs: admin read'
  ) then
    create policy "notification_logs: admin read" on public.notification_logs
      for select to authenticated
      using (public.current_role() = 'admin');
  end if;
end $$;

create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('inbound', 'outbound')),
  wa_message_id text unique,
  phone text not null,
  profile_id uuid references public.profiles (id) on delete set null,
  booking_id uuid references public.bookings (id) on delete set null,
  lead_id uuid references public.leads (id) on delete set null,
  template_name text,
  body_preview text not null default '',
  status text not null default 'received',
  created_at timestamptz not null default now()
);

create index if not exists whatsapp_messages_phone_created_idx
  on public.whatsapp_messages (phone, created_at desc);
create index if not exists whatsapp_messages_created_idx
  on public.whatsapp_messages (created_at desc);

alter table public.whatsapp_messages enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'whatsapp_messages' and policyname = 'whatsapp_messages: admin read'
  ) then
    create policy "whatsapp_messages: admin read" on public.whatsapp_messages
      for select to authenticated
      using (public.current_role() = 'admin');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. CRITICAL SECURITY HARDENING: Auth -> Profiles Sync Triggers
--    - Role is read EXCLUSIVELY from server-only `raw_app_meta_data ->> 'role'`
--      (NEVER trusting client-writable `raw_user_meta_data ->> 'role'`).
--    - Maps Google OAuth `full_name`/`name` and `avatar_url`/`picture`.
--    - Sets `phone_verified_at` when `phone_confirmed_at` is set.
--    - Syncs verified phone/email/avatar updates on `auth.users` UPDATE.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_phone text := nullif(regexp_replace(coalesce(new.phone, ''), '^\+?91', ''), '');
  v_email text := nullif(lower(trim(coalesce(new.email, ''))), '');
  v_name text := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    ''
  );
  v_avatar text := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'avatar_url'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'picture'), '')
  );
  v_app_role text := nullif(trim(coalesce(new.raw_app_meta_data ->> 'role', '')), '');
  v_role public.user_role := case
    when v_app_role in ('customer', 'nurse', 'doctor', 'admin') then v_app_role::public.user_role
    else 'customer'::public.user_role
  end;
  v_phone_verified_at timestamptz := case
    when new.phone_confirmed_at is not null then new.phone_confirmed_at
    else null
  end;
begin
  -- Guard against rare unique email/phone collision with another existing profile row
  if v_phone is not null and exists (select 1 from public.profiles p where p.phone = v_phone and p.id <> new.id) then
    v_phone := null;
    v_phone_verified_at := null;
  end if;
  if v_email is not null and exists (select 1 from public.profiles p where p.email = v_email and p.id <> new.id) then
    v_email := null;
  end if;

  insert into public.profiles (id, role, name, phone, email, avatar_url, phone_verified_at)
  values (new.id, v_role, v_name, v_phone, v_email, v_avatar, v_phone_verified_at)
  on conflict (id) do nothing;
  return new;
end $$;

create or replace function public.handle_auth_user_updated() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_raw_phone text := nullif(regexp_replace(coalesce(new.phone, ''), '^\+?91', ''), '');
  v_phone text := v_raw_phone;
  v_email text := nullif(lower(trim(coalesce(new.email, ''))), '');
  v_avatar text := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'avatar_url'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'picture'), '')
  );
  v_name text := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), '')
  );
  v_phone_verified_at timestamptz := new.phone_confirmed_at;
begin
  if v_phone is not null and exists (select 1 from public.profiles p where p.phone = v_phone and p.id <> new.id) then
    v_phone := null;
    v_phone_verified_at := null;
  end if;
  if v_email is not null and exists (select 1 from public.profiles p where p.email = v_email and p.id <> new.id) then
    v_email := null;
  end if;

  update public.profiles
  set
    phone = coalesce(v_phone, phone),
    email = coalesce(v_email, email),
    phone_verified_at = coalesce(v_phone_verified_at, phone_verified_at),
    avatar_url = coalesce(avatar_url, v_avatar),
    name = case when coalesce(trim(name), '') = '' and v_name is not null then v_name else name end
  where id = new.id;

  return new;
end $$;

create or replace trigger on_auth_user_updated
  after update of phone, email, phone_confirmed_at, raw_user_meta_data on auth.users
  for each row execute function public.handle_auth_user_updated();

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_auth_user_updated() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Upgrade admin_dashboard_stats() with liveNow + feedback summary
--    (100% backwards-compatible JSON contract)
-- ---------------------------------------------------------------------------
create or replace function public.admin_dashboard_stats(
  p_today date,
  p_month_start date,
  p_prev_month_start date,
  p_prev_month_end date
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today_bookings int;
  v_today_completed int;
  v_today_in_progress int;
  v_live_now int;
  v_rev_today bigint;
  v_rev_month bigint;
  v_rev_prev_mtd bigint;
  v_rev_total bigint;
  v_customers int;
  v_nurses int;
  v_doctors int;
  v_nurses_on_duty int;
  v_doctors_on_duty int;
  v_status_breakdown jsonb;
  v_last7 jsonb;
  v_red_flags int;
  v_leads_total int;
  v_leads_new int;
  v_leads_converted int;
  v_leads_breached int;
  v_sla_assign int;
  v_sla_arrival int;
  v_sla_report int;
  v_avg_rating numeric;
  v_nps_score numeric;
  v_low_score_new int;
begin
  select
    count(*) filter (where status <> 'cancelled' and scheduled_date = p_today),
    count(*) filter (where status = 'completed' and scheduled_date = p_today),
    count(*) filter (where status in ('en_route', 'arrived', 'testing', 'consult', 'reporting') and scheduled_date = p_today),
    count(*) filter (where status in ('en_route', 'arrived', 'testing', 'consult', 'reporting')),
    coalesce(sum(amount) filter (
      where status <> 'cancelled'
        and payment ->> 'status' = 'paid'
        and (payment ->> 'paidAt') is not null
        and (timezone('Asia/Kolkata', (payment ->> 'paidAt')::timestamptz))::date = p_today
    ), 0),
    coalesce(sum(amount) filter (
      where status <> 'cancelled'
        and payment ->> 'status' = 'paid'
        and (payment ->> 'paidAt') is not null
        and (timezone('Asia/Kolkata', (payment ->> 'paidAt')::timestamptz))::date >= p_month_start
        and (timezone('Asia/Kolkata', (payment ->> 'paidAt')::timestamptz))::date <= p_today
    ), 0),
    coalesce(sum(amount) filter (
      where status <> 'cancelled'
        and payment ->> 'status' = 'paid'
        and (payment ->> 'paidAt') is not null
        and (timezone('Asia/Kolkata', (payment ->> 'paidAt')::timestamptz))::date >= p_prev_month_start
        and (timezone('Asia/Kolkata', (payment ->> 'paidAt')::timestamptz))::date <= p_prev_month_end
    ), 0),
    coalesce(sum(amount) filter (where status <> 'cancelled' and payment ->> 'status' = 'paid'), 0),
    count(*) filter (where status = 'confirmed' and sla_assign_due_at is not null and sla_assign_due_at < now()),
    count(*) filter (where status in ('assigned', 'en_route') and sla_arrival_due_at is not null and sla_arrival_due_at < now()),
    count(*) filter (where status = 'reporting' and sla_report_due_at is not null and sla_report_due_at < now())
  into
    v_today_bookings, v_today_completed, v_today_in_progress, v_live_now,
    v_rev_today, v_rev_month, v_rev_prev_mtd, v_rev_total,
    v_sla_assign, v_sla_arrival, v_sla_report
  from public.bookings;

  select
    count(*) filter (where role = 'customer'),
    count(*) filter (where role = 'nurse' and is_active),
    count(*) filter (where role = 'doctor' and is_active),
    count(*) filter (where role = 'nurse' and is_active and duty_status <> 'off_duty'),
    count(*) filter (where role = 'doctor' and is_active and duty_status <> 'off_duty')
  into v_customers, v_nurses, v_doctors, v_nurses_on_duty, v_doctors_on_duty
  from public.profiles;

  with all_statuses as (
    select unnest(enum_range(null::public.booking_status)) as s
  ), counts as (
    select status as s, count(*)::int as c from public.bookings group by status
  )
  select jsonb_object_agg(a.s::text, coalesce(c.c, 0))
  into v_status_breakdown
  from all_statuses a
  left join counts c on c.s = a.s;

  with days as (
    select generate_series(p_today - 6, p_today, interval '1 day')::date as d
  ), created_agg as (
    select (timezone('Asia/Kolkata', created_at))::date as d, count(*)::int as cnt
    from public.bookings
    where status <> 'cancelled'
      and (timezone('Asia/Kolkata', created_at))::date between p_today - 6 and p_today
    group by 1
  ), paid_agg as (
    select (timezone('Asia/Kolkata', (payment ->> 'paidAt')::timestamptz))::date as d, coalesce(sum(amount), 0)::bigint as rev
    from public.bookings
    where status <> 'cancelled'
      and payment ->> 'status' = 'paid'
      and (payment ->> 'paidAt') is not null
      and (timezone('Asia/Kolkata', (payment ->> 'paidAt')::timestamptz))::date between p_today - 6 and p_today
    group by 1
  )
  select jsonb_agg(
    jsonb_build_object(
      'date', to_char(days.d, 'YYYY-MM-DD'),
      'bookings', coalesce(created_agg.cnt, 0),
      'revenue', coalesce(paid_agg.rev, 0)
    )
    order by days.d asc
  )
  into v_last7
  from days
  left join created_agg on created_agg.d = days.d
  left join paid_agg on paid_agg.d = days.d;

  select count(*)::int
  into v_red_flags
  from public.clinical_alerts a
  join public.bookings b on b.id = a.booking_id
  where a.severity = 'critical'
    and a.resolved_at is null
    and b.status not in ('completed', 'cancelled');

  select
    count(*)::int,
    count(*) filter (where status = 'new')::int,
    count(*) filter (where status = 'converted')::int,
    count(*) filter (where status = 'new' and sla_due_at is not null and sla_due_at < now())::int
  into v_leads_total, v_leads_new, v_leads_converted, v_leads_breached
  from public.leads;

  select
    round(avg(r.score)::numeric, 2)
  into v_avg_rating
  from (
    select rating::numeric as score from public.feedback_submissions where rating is not null
    union all
    select (b.rating ->> 'score')::numeric as score
    from public.bookings b
    where b.rating is not null
      and (b.rating ->> 'score') ~ '^[1-5]$'
      and not exists (
        select 1 from public.feedback_submissions fs
        where fs.booking_id = b.id and fs.source = 'post_visit'
      )
  ) r;

  select
    case
      when count(*) filter (where nps_score is not null) > 0 then
        round(
          (
            (count(*) filter (where nps_score >= 9)::numeric - count(*) filter (where nps_score <= 6)::numeric)
            / count(*) filter (where nps_score is not null)::numeric
          ) * 100
        )
      else null
    end,
    count(*) filter (where status = 'new' and ((rating is not null and rating <= 3) or (nps_score is not null and nps_score <= 6)))::int
  into v_nps_score, v_low_score_new
  from public.feedback_submissions;

  return jsonb_build_object(
    'today', jsonb_build_object(
      'bookings', v_today_bookings,
      'completed', v_today_completed,
      'inProgress', v_today_in_progress
    ),
    'liveNow', v_live_now,
    'revenue', jsonb_build_object(
      'today', v_rev_today,
      'month', v_rev_month,
      'prevMonthMtd', v_rev_prev_mtd,
      'total', v_rev_total
    ),
    'counts', jsonb_build_object(
      'customers', v_customers,
      'nurses', v_nurses,
      'doctors', v_doctors,
      'nursesOnDuty', v_nurses_on_duty,
      'doctorsOnDuty', v_doctors_on_duty
    ),
    'statusBreakdown', coalesce(v_status_breakdown, '{}'::jsonb),
    'last7Days', coalesce(v_last7, '[]'::jsonb),
    'activeRedFlags', v_red_flags,
    'callbacks', jsonb_build_object(
      'total', v_leads_total,
      'newCount', v_leads_new,
      'convertedCount', v_leads_converted,
      'breachedCount', v_leads_breached,
      'conversionRate', case when v_leads_total > 0 then round((v_leads_converted::numeric / v_leads_total) * 100, 1) else 0 end
    ),
    'slaBreaches', jsonb_build_object(
      'assignBreached', v_sla_assign,
      'arrivalBreached', v_sla_arrival,
      'reportBreached', v_sla_report,
      'total', v_sla_assign + v_sla_arrival + v_sla_report
    ),
    'feedback', jsonb_build_object(
      'avgRating', v_avg_rating,
      'npsScore', v_nps_score,
      'lowScoreNewCount', coalesce(v_low_score_new, 0)
    )
  );
end $$;

revoke execute on function public.admin_dashboard_stats(date, date, date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. Service-role SQL RPC: public.admin_analytics_summary(p_days int, p_today date)
--    Single-query Postgres analytics payload for /admin/analytics (zero 1,000-row cap)
-- ---------------------------------------------------------------------------
create or replace function public.admin_analytics_summary(
  p_days int default 30,
  p_today date default current_date
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 365));
  v_from date := p_today - (v_days - 1);
  v_prev_from date := v_from - v_days;
  v_prev_to date := v_from - 1;

  v_total_bookings int := 0;
  v_completed_bookings int := 0;
  v_cancelled_bookings int := 0;
  v_paid_bookings int := 0;
  v_gross_revenue bigint := 0;
  v_prev_revenue bigint := 0;
  v_open_red_flags int := 0;

  v_leads_total int := 0;
  v_leads_contacted int := 0;
  v_leads_converted int := 0;
  v_funnel_confirmed int := 0;
  v_funnel_rated int := 0;

  v_daily_series jsonb := '[]'::jsonb;
  v_zone_breakdown jsonb := '[]'::jsonb;
  v_package_breakdown jsonb := '[]'::jsonb;
  v_service_breakdown jsonb := '[]'::jsonb;
  v_sla_adherence jsonb := '{}'::jsonb;
  v_staff_performance jsonb := '[]'::jsonb;
  v_feedback_breakdown jsonb := '{}'::jsonb;

  v_avg_rating numeric := null;
  v_nps_score numeric := null;
  v_total_feedback int := 0;
  v_low_score_open int := 0;
begin
  -- Core booking metrics in window (based on IST created_at / paidAt)
  select
    count(*)::int,
    count(*) filter (where status = 'completed')::int,
    count(*) filter (where status = 'cancelled')::int,
    count(*) filter (where status <> 'cancelled' and payment ->> 'status' = 'paid')::int,
    coalesce(sum(amount) filter (where status <> 'cancelled' and payment ->> 'status' = 'paid'), 0)::bigint,
    count(*) filter (where status in ('confirmed', 'assigned', 'en_route', 'arrived', 'testing', 'consult', 'reporting', 'completed'))::int,
    count(*) filter (where rating is not null and (rating ->> 'score') is not null)::int
  into
    v_total_bookings,
    v_completed_bookings,
    v_cancelled_bookings,
    v_paid_bookings,
    v_gross_revenue,
    v_funnel_confirmed,
    v_funnel_rated
  from public.bookings
  where (timezone('Asia/Kolkata', created_at))::date between v_from and p_today;

  -- Previous period gross revenue for trend comparison
  select
    coalesce(sum(amount) filter (where status <> 'cancelled' and payment ->> 'status' = 'paid'), 0)::bigint
  into v_prev_revenue
  from public.bookings
  where (timezone('Asia/Kolkata', created_at))::date between v_prev_from and v_prev_to;

  -- Active open red flags (current operational state)
  select count(*)::int
  into v_open_red_flags
  from public.clinical_alerts a
  join public.bookings b on b.id = a.booking_id
  where a.severity = 'critical'
    and a.resolved_at is null
    and b.status not in ('completed', 'cancelled');

  -- Leads in window
  select
    count(*)::int,
    count(*) filter (where status in ('contacted', 'follow_up', 'converted'))::int,
    count(*) filter (where status = 'converted')::int
  into v_leads_total, v_leads_contacted, v_leads_converted
  from public.leads
  where (timezone('Asia/Kolkata', created_at))::date between v_from and p_today;

  -- Daily series (zero-filled for every day in window)
  with days as (
    select generate_series(v_from, p_today, interval '1 day')::date as d
  ), b_agg as (
    select
      (timezone('Asia/Kolkata', created_at))::date as d,
      count(*) filter (where status <> 'cancelled')::int as bookings,
      count(*) filter (where status = 'completed')::int as completed,
      count(*) filter (where status = 'cancelled')::int as cancelled,
      coalesce(sum(amount) filter (where status <> 'cancelled' and payment ->> 'status' = 'paid'), 0)::bigint as revenue
    from public.bookings
    where (timezone('Asia/Kolkata', created_at))::date between v_from and p_today
    group by 1
  ), l_agg as (
    select
      (timezone('Asia/Kolkata', created_at))::date as d,
      count(*)::int as leads
    from public.leads
    where (timezone('Asia/Kolkata', created_at))::date between v_from and p_today
    group by 1
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'date', to_char(days.d, 'YYYY-MM-DD'),
      'bookings', coalesce(b_agg.bookings, 0),
      'completed', coalesce(b_agg.completed, 0),
      'cancelled', coalesce(b_agg.cancelled, 0),
      'revenue', coalesce(b_agg.revenue, 0),
      'leads', coalesce(l_agg.leads, 0)
    )
    order by days.d asc
  ), '[]'::jsonb)
  into v_daily_series
  from days
  left join b_agg on b_agg.d = days.d
  left join l_agg on l_agg.d = days.d;

  -- Zone breakdown (bookings + revenue + waitlist leads per service zone)
  with zone_bookings as (
    select
      zone_id,
      count(*) filter (where status <> 'cancelled')::int as bookings,
      count(*) filter (where status = 'completed')::int as completed,
      coalesce(sum(amount) filter (where status <> 'cancelled' and payment ->> 'status' = 'paid'), 0)::bigint as revenue
    from public.bookings
    where (timezone('Asia/Kolkata', created_at))::date between v_from and p_today
      and zone_id is not null
    group by zone_id
  ), zone_waitlist as (
    select
      z.id as zone_id,
      count(l.id)::int as waitlist_leads
    from public.service_zones z
    join public.leads l
      on l.lead_type = 'waitlist'
     and l.pincode = any(z.pincodes)
     and (timezone('Asia/Kolkata', l.created_at))::date between v_from and p_today
    group by z.id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'zoneId', z.id,
      'zoneName', z.name,
      'slug', z.slug,
      'isActive', z.is_active,
      'bookings', coalesce(zb.bookings, 0),
      'completed', coalesce(zb.completed, 0),
      'revenue', coalesce(zb.revenue, 0),
      'waitlistLeads', coalesce(zw.waitlist_leads, 0)
    )
    order by coalesce(zb.bookings, 0) desc, coalesce(zw.waitlist_leads, 0) desc, z.sort_order asc
  ), '[]'::jsonb)
  into v_zone_breakdown
  from public.service_zones z
  left join zone_bookings zb on zb.zone_id = z.id
  left join zone_waitlist zw on zw.zone_id = z.id;

  -- Package breakdown
  with pkg_agg as (
    select
      b.package_id,
      coalesce(p.name, 'Custom Tests') as name,
      count(*)::int as cnt,
      coalesce(sum(b.amount) filter (where b.payment ->> 'status' = 'paid'), 0)::bigint as rev
    from public.bookings b
    left join public.packages p on p.id = b.package_id
    where b.status <> 'cancelled'
      and (timezone('Asia/Kolkata', b.created_at))::date between v_from and p_today
    group by b.package_id, coalesce(p.name, 'Custom Tests')
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'packageId', package_id,
      'name', name,
      'count', cnt,
      'revenue', rev
    )
    order by cnt desc, rev desc
  ), '[]'::jsonb)
  into v_package_breakdown
  from pkg_agg;

  -- Service breakdown (unnested service_codes)
  with svc_agg as (
    select
      sc.code,
      coalesce(s.name, sc.code) as name,
      coalesce(s.category, 'diagnostic') as category,
      count(*)::int as cnt,
      coalesce(sum(coalesce(s.price, 0)), 0)::bigint as est_rev
    from public.bookings b
    cross join lateral unnest(b.service_codes) as sc(code)
    left join public.services s on s.code = sc.code
    where b.status <> 'cancelled'
      and (timezone('Asia/Kolkata', b.created_at))::date between v_from and p_today
    group by sc.code, coalesce(s.name, sc.code), coalesce(s.category, 'diagnostic')
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'code', code,
      'name', name,
      'category', category,
      'count', cnt,
      'revenue', est_rev
    )
    order by cnt desc
  ), '[]'::jsonb)
  into v_service_breakdown
  from svc_agg;

  -- SLA adherence from timeline timestamps & lead callback timestamps
  with timeline_events as (
    select
      b.id,
      b.sla_assign_due_at,
      b.sla_arrival_due_at,
      b.sla_report_due_at,
      min((elem ->> 'at')::timestamptz) filter (where elem ->> 'status' = 'confirmed' and (elem ->> 'at') is not null) as confirmed_at,
      min((elem ->> 'at')::timestamptz) filter (where elem ->> 'status' = 'assigned' and (elem ->> 'at') is not null) as assigned_at,
      min((elem ->> 'at')::timestamptz) filter (where elem ->> 'status' = 'en_route' and (elem ->> 'at') is not null) as en_route_at,
      min((elem ->> 'at')::timestamptz) filter (where elem ->> 'status' = 'arrived' and (elem ->> 'at') is not null) as arrived_at,
      min((elem ->> 'at')::timestamptz) filter (where elem ->> 'status' = 'reporting' and (elem ->> 'at') is not null) as reporting_at,
      min((elem ->> 'at')::timestamptz) filter (where elem ->> 'status' = 'completed' and (elem ->> 'at') is not null) as completed_at
    from public.bookings b
    left join lateral jsonb_array_elements(coalesce(b.timeline, '[]'::jsonb)) as elem on true
    where (timezone('Asia/Kolkata', b.created_at))::date between v_from and p_today
    group by b.id, b.sla_assign_due_at, b.sla_arrival_due_at, b.sla_report_due_at
  ), b_sla as (
    select
      count(*) filter (where confirmed_at is not null and assigned_at is not null)::int as assign_n,
      count(*) filter (
        where confirmed_at is not null and assigned_at is not null
          and extract(epoch from (assigned_at - confirmed_at)) / 60.0 <= 15
      )::int as assign_ok,
      round(avg(extract(epoch from (assigned_at - confirmed_at)) / 60.0) filter (where confirmed_at is not null and assigned_at is not null)::numeric, 1) as avg_assign_min,
      count(*) filter (where arrived_at is not null and (sla_arrival_due_at is not null or en_route_at is not null))::int as arrival_n,
      count(*) filter (
        where arrived_at is not null and (
          (sla_arrival_due_at is not null and arrived_at <= sla_arrival_due_at)
          or (sla_arrival_due_at is null and en_route_at is not null and extract(epoch from (arrived_at - en_route_at)) / 60.0 <= 45)
        )
      )::int as arrival_ok,
      count(*) filter (where reporting_at is not null and completed_at is not null)::int as report_n,
      count(*) filter (
        where reporting_at is not null and completed_at is not null
          and extract(epoch from (completed_at - reporting_at)) / 60.0 <= 30
      )::int as report_ok,
      round(avg(extract(epoch from (completed_at - reporting_at)) / 60.0) filter (where reporting_at is not null and completed_at is not null)::numeric, 1) as avg_report_min
    from timeline_events
  ), l_sla as (
    select
      count(*) filter (where first_called_at is not null and sla_due_at is not null)::int as cb_n,
      count(*) filter (where first_called_at is not null and sla_due_at is not null and first_called_at <= sla_due_at)::int as cb_ok,
      round(avg(extract(epoch from (first_called_at - created_at)) / 60.0) filter (where first_called_at is not null)::numeric, 1) as avg_cb_min
    from public.leads
    where (timezone('Asia/Kolkata', created_at))::date between v_from and p_today
  )
  select jsonb_build_object(
    'assignOnTimePct', case when b_sla.assign_n > 0 then round((b_sla.assign_ok::numeric / b_sla.assign_n) * 100, 1) else null end,
    'assignSample', b_sla.assign_n,
    'arrivalOnTimePct', case when b_sla.arrival_n > 0 then round((b_sla.arrival_ok::numeric / b_sla.arrival_n) * 100, 1) else null end,
    'arrivalSample', b_sla.arrival_n,
    'reportOnTimePct', case when b_sla.report_n > 0 then round((b_sla.report_ok::numeric / b_sla.report_n) * 100, 1) else null end,
    'reportSample', b_sla.report_n,
    'callbackOnTimePct', case when l_sla.cb_n > 0 then round((l_sla.cb_ok::numeric / l_sla.cb_n) * 100, 1) else null end,
    'callbackSample', l_sla.cb_n,
    'avgAssignMin', b_sla.avg_assign_min,
    'avgReportMin', b_sla.avg_report_min,
    'avgCallbackMin', l_sla.avg_cb_min
  )
  into v_sla_adherence
  from b_sla, l_sla;

  -- Staff performance (nurses & doctors)
  with staff_visits as (
    select
      nurse_id as staff_id,
      count(*) filter (where status = 'completed' and (timezone('Asia/Kolkata', created_at))::date between v_from and p_today)::int as completed_visits,
      count(*) filter (where status in ('assigned', 'en_route', 'arrived', 'testing', 'consult', 'reporting'))::int as active_now,
      round(avg((rating ->> 'score')::numeric) filter (where rating is not null and (rating ->> 'score') ~ '^[1-5]$' and (timezone('Asia/Kolkata', created_at))::date between v_from and p_today), 2) as avg_rating,
      count(*) filter (where rating is not null and (rating ->> 'score') ~ '^[1-5]$' and (timezone('Asia/Kolkata', created_at))::date between v_from and p_today)::int as rating_count
    from public.bookings
    where nurse_id is not null
    group by nurse_id
    union all
    select
      doctor_id as staff_id,
      count(*) filter (where status = 'completed' and (timezone('Asia/Kolkata', created_at))::date between v_from and p_today)::int as completed_visits,
      count(*) filter (where status in ('assigned', 'en_route', 'arrived', 'testing', 'consult', 'reporting'))::int as active_now,
      round(avg((rating ->> 'score')::numeric) filter (where rating is not null and (rating ->> 'score') ~ '^[1-5]$' and (timezone('Asia/Kolkata', created_at))::date between v_from and p_today), 2) as avg_rating,
      count(*) filter (where rating is not null and (rating ->> 'score') ~ '^[1-5]$' and (timezone('Asia/Kolkata', created_at))::date between v_from and p_today)::int as rating_count
    from public.bookings
    where doctor_id is not null
    group by doctor_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'name', p.name,
      'role', p.role::text,
      'completedVisits', coalesce(sv.completed_visits, 0),
      'activeNow', coalesce(sv.active_now, 0),
      'avgRating', sv.avg_rating,
      'ratingCount', coalesce(sv.rating_count, 0),
      'dutyStatus', coalesce(p.duty_status, 'available'),
      'isActive', p.is_active
    )
    order by coalesce(sv.completed_visits, 0) desc, p.name asc
  ), '[]'::jsonb)
  into v_staff_performance
  from public.profiles p
  left join staff_visits sv on sv.staff_id = p.id
  where p.role in ('nurse', 'doctor');

  -- Feedback & NPS breakdown (combines feedback_submissions + legacy bookings.rating in window)
  with fb_window as (
    select *
    from public.feedback_submissions
    where (timezone('Asia/Kolkata', created_at))::date between v_from and p_today
  ), legacy_ratings as (
    select
      (b.rating ->> 'score')::int as rating
    from public.bookings b
    where b.rating is not null
      and (b.rating ->> 'score') ~ '^[1-5]$'
      and (timezone('Asia/Kolkata', b.created_at))::date between v_from and p_today
      and not exists (
        select 1 from public.feedback_submissions fs
        where fs.booking_id = b.id and fs.source = 'post_visit'
      )
  ), all_scores as (
    select rating::numeric as score from fb_window where rating is not null
    union all
    select rating::numeric as score from legacy_ratings where rating is not null
  ), cat_agg as (
    select
      category,
      count(*)::int as cnt,
      round(avg(rating)::numeric, 2) as avg_r
    from fb_window
    group by category
  ), nps_agg as (
    select
      count(*) filter (where nps_score is not null)::int as nps_n,
      count(*) filter (where nps_score >= 9)::int as promoters,
      count(*) filter (where nps_score between 7 and 8)::int as passives,
      count(*) filter (where nps_score <= 6)::int as detractors,
      count(*) filter (where status = 'new' and ((rating is not null and rating <= 3) or (nps_score is not null and nps_score <= 6)))::int as low_open,
      round(avg((sub_ratings ->> 'nurseCare')::numeric) filter (where (sub_ratings ->> 'nurseCare') ~ '^[0-9]+(\.[0-9]+)?$'), 2) as dim_nurse,
      round(avg((sub_ratings ->> 'doctorClarity')::numeric) filter (where (sub_ratings ->> 'doctorClarity') ~ '^[0-9]+(\.[0-9]+)?$'), 2) as dim_doctor,
      round(avg((sub_ratings ->> 'smartDevice')::numeric) filter (where (sub_ratings ->> 'smartDevice') ~ '^[0-9]+(\.[0-9]+)?$'), 2) as dim_device,
      round(avg((sub_ratings ->> 'bookingEase')::numeric) filter (where (sub_ratings ->> 'bookingEase') ~ '^[0-9]+(\.[0-9]+)?$'), 2) as dim_booking
    from fb_window
  )
  select
    (select round(avg(score), 2) from all_scores),
    case when nps_agg.nps_n > 0 then round(((nps_agg.promoters - nps_agg.detractors)::numeric / nps_agg.nps_n) * 100) else null end,
    (select count(*)::int from fb_window) + (select count(*)::int from legacy_ratings),
    nps_agg.low_open,
    jsonb_build_object(
      'total', (select count(*)::int from fb_window) + (select count(*)::int from legacy_ratings),
      'avgRating', (select round(avg(score), 2) from all_scores),
      'nps', case when nps_agg.nps_n > 0 then round(((nps_agg.promoters - nps_agg.detractors)::numeric / nps_agg.nps_n) * 100) else null end,
      'promoters', nps_agg.promoters,
      'passives', nps_agg.passives,
      'detractors', nps_agg.detractors,
      'lowScoreOpen', nps_agg.low_open,
      'dimensions', jsonb_build_object(
        'nurseCare', nps_agg.dim_nurse,
        'doctorClarity', nps_agg.dim_doctor,
        'smartDevice', nps_agg.dim_device,
        'bookingEase', nps_agg.dim_booking
      ),
      'byCategory', coalesce((
        select jsonb_agg(jsonb_build_object('category', category, 'count', cnt, 'avgRating', avg_r) order by cnt desc)
        from cat_agg
      ), '[]'::jsonb)
    )
  into v_avg_rating, v_nps_score, v_total_feedback, v_low_score_open, v_feedback_breakdown
  from nps_agg;

  return jsonb_build_object(
    'rangeDays', v_days,
    'fromDate', to_char(v_from, 'YYYY-MM-DD'),
    'toDate', to_char(p_today, 'YYYY-MM-DD'),
    'summary', jsonb_build_object(
      'totalBookings', v_total_bookings,
      'completedBookings', v_completed_bookings,
      'cancelledBookings', v_cancelled_bookings,
      'paidBookings', v_paid_bookings,
      'grossRevenue', v_gross_revenue,
      'prevPeriodRevenue', v_prev_revenue,
      'avgOrderValue', case when v_paid_bookings > 0 then round(v_gross_revenue::numeric / v_paid_bookings) else 0 end,
      'completionRate', case when (v_completed_bookings + v_cancelled_bookings) > 0
        then round((v_completed_bookings::numeric / (v_completed_bookings + v_cancelled_bookings)) * 100, 1)
        else 0 end,
      'cancellationRate', case when (v_completed_bookings + v_cancelled_bookings) > 0
        then round((v_cancelled_bookings::numeric / (v_completed_bookings + v_cancelled_bookings)) * 100, 1)
        else 0 end,
      'avgRating', v_avg_rating,
      'npsScore', v_nps_score,
      'totalFeedback', v_total_feedback,
      'openRedFlags', v_open_red_flags,
      'lowScoreOpen', v_low_score_open
    ),
    'dailySeries', v_daily_series,
    'funnel', jsonb_build_object(
      'leads', v_leads_total,
      'leadsContacted', v_leads_contacted,
      'leadsConverted', v_leads_converted,
      'bookingsCreated', v_total_bookings,
      'confirmed', v_funnel_confirmed,
      'completed', v_completed_bookings,
      'rated', v_funnel_rated
    ),
    'zoneBreakdown', v_zone_breakdown,
    'packageBreakdown', v_package_breakdown,
    'serviceBreakdown', v_service_breakdown,
    'slaAdherence', v_sla_adherence,
    'staffPerformance', v_staff_performance,
    'feedbackBreakdown', v_feedback_breakdown
  );
end $$;

revoke execute on function public.admin_analytics_summary(int, date) from public, anon, authenticated;
