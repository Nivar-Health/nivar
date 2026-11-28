-- Nivar Health Platform Upgrade Migration
-- Additive schema for:
--   1. Hyperlocal Bengaluru service zones (HSR Layout core + precision border zones + waitlist zones)
--   2. Normalized patients (longitudinal EHR + ABDM/ABHA readiness)
--   3. Staff duty status & RMP/HPR metadata (decoupled from account login is_active)
--   4. Extensible service catalog (nursing procedures & quote-on-Rx services)
--   5. Secure file_objects (Rx uploads & signed clinical PDFs)
--   6. Bookings extensions (payment_mode, payment_expires_at, zone_id, patient_id, alerts, SLA, consent)
--   7. Leads CRM workflow (status, lead_type, SLA, prescription link, booking conversion)
--   8. Immutable signed clinical_reports + addendum versioning + trigger guard
--   9. Clinical alerts (NEWS2 + critical vitals/ECG)
--  10. Append-only DPDP audit_logs
--  11. Expiring DPDP report_share_tokens & private RN-Doctor booking_cues
--  12. SQL aggregation RPCs eliminating PostgREST 1,000-row truncation

-- ---------------------------------------------------------------------------
-- 1. Service zones
-- ---------------------------------------------------------------------------
create table if not exists public.service_zones (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  city text not null default 'Bengaluru',
  pincodes text[] not null default '{}',
  match_mode text not null default 'pincode_instant'
    check (match_mode in ('pincode_instant', 'radius_or_locality')),
  approved_localities text[] not null default '{}',
  center_lat double precision not null,
  center_lng double precision not null,
  radius_km numeric(5, 2) not null default 3.5,
  is_active boolean not null default false,
  express_enabled boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists service_zones_active_idx on public.service_zones (is_active, sort_order);

drop trigger if exists service_zones_updated_at on public.service_zones;
create trigger service_zones_updated_at before update on public.service_zones
  for each row execute function public.set_updated_at();

alter table public.service_zones enable row level security;
drop policy if exists "service_zones: public read" on public.service_zones;
create policy "service_zones: public read" on public.service_zones
  for select to anon, authenticated using (true);

-- Seed canonical HSR core, precision border zones, and inactive Bengaluru waitlist zones.
insert into public.service_zones (
  slug, name, city, pincodes, match_mode, approved_localities,
  center_lat, center_lng, radius_km, is_active, express_enabled, sort_order
) values
  (
    'hsr-layout-core',
    'HSR Layout (Core)',
    'Bengaluru',
    array['560102'],
    'pincode_instant',
    array['HSR Layout', 'HSR Sector 1-7', 'Agara', 'Somasundarapalya'],
    12.9121, 77.6446, 3.50, true, true, 1
  ),
  (
    'koramangala-border',
    'Koramangala (HSR Border)',
    'Bengaluru',
    array['560034'],
    'radius_or_locality',
    array['Koramangala 1st Block', 'Koramangala 2nd Block', 'Koramangala 3rd Block', 'Koramangala 4th Block', 'Jakkasandra'],
    12.9121, 77.6446, 4.00, true, true, 2
  ),
  (
    'btm-2nd-stage',
    'BTM 2nd Stage (HSR Border)',
    'Bengaluru',
    array['560076'],
    'radius_or_locality',
    array['BTM 2nd Stage', 'BTM Layout 2nd Stage', 'Madiwala Border'],
    12.9121, 77.6446, 3.80, true, true, 3
  ),
  (
    'bellandur-border',
    'Bellandur (HSR / Iblur Border)',
    'Bengaluru',
    array['560103'],
    'radius_or_locality',
    array['Bellandur Gate', 'Iblur', 'Green Glen Layout', 'Bellandur Border (ORR)'],
    12.9121, 77.6446, 4.00, true, true, 4
  ),
  (
    'haralur-kudlu-border',
    'Haralur & Kudlu Gate (HSR Border)',
    'Bengaluru',
    array['560068'],
    'radius_or_locality',
    array['Haralur Road', 'Kudlu Gate', 'Somasundarapalya Border', 'HSR Extension'],
    12.9121, 77.6446, 4.00, true, true, 5
  ),
  (
    'indiranagar',
    'Indiranagar',
    'Bengaluru',
    array['560038'],
    'pincode_instant',
    array['Indiranagar', 'HAL 2nd Stage', 'Domlur'],
    12.9719, 77.6412, 4.00, false, false, 10
  ),
  (
    'whitefield',
    'Whitefield',
    'Bengaluru',
    array['560066'],
    'pincode_instant',
    array['Whitefield', 'Brookefield', 'ITPL'],
    12.9698, 77.7500, 5.00, false, false, 11
  ),
  (
    'jayanagar',
    'Jayanagar',
    'Bengaluru',
    array['560011', '560041'],
    'pincode_instant',
    array['Jayanagar 1st-9th Block'],
    12.9308, 77.5838, 4.00, false, false, 12
  ),
  (
    'jp-nagar',
    'JP Nagar',
    'Bengaluru',
    array['560078'],
    'pincode_instant',
    array['JP Nagar Phase 1-7'],
    12.9063, 77.5857, 4.00, false, false, 13
  ),
  (
    'malleshwaram',
    'Malleshwaram',
    'Bengaluru',
    array['560003'],
    'pincode_instant',
    array['Malleshwaram'],
    13.0035, 77.5710, 4.00, false, false, 14
  ),
  (
    'hebbal',
    'Hebbal',
    'Bengaluru',
    array['560024'],
    'pincode_instant',
    array['Hebbal', 'Sahakarnagar'],
    13.0358, 77.5970, 4.50, false, false, 15
  )
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Normalized patients (longitudinal EHR + ABDM readiness)
-- ---------------------------------------------------------------------------
create table if not exists public.patients (
  id uuid primary key default gen_random_uuid(),
  account_user_id uuid not null references public.profiles (id) on delete cascade,
  full_name text not null,
  dob date,
  age int check (age is null or (age >= 0 and age <= 120)),
  gender text check (gender in ('male', 'female', 'other')),
  relation text not null default 'self'
    check (relation in ('self', 'parent', 'spouse', 'child', 'other')),
  phone text,
  abha_number text,
  abha_address text,
  blood_group text,
  allergies jsonb not null default '[]'::jsonb,
  chronic_conditions text[] not null default '{}',
  current_medications jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists patients_account_idx on public.patients (account_user_id);
create unique index if not exists patients_account_identity_uidx
  on public.patients (account_user_id, lower(trim(full_name)), relation);

drop trigger if exists patients_updated_at on public.patients;
create trigger patients_updated_at before update on public.patients
  for each row execute function public.set_updated_at();

alter table public.patients enable row level security;
drop policy if exists "patients: owner or clinician read" on public.patients;
create policy "patients: owner or clinician read" on public.patients
  for select to authenticated
  using (
    account_user_id = auth.uid()
    or public.current_role() in ('admin', 'doctor')
  );

-- ---------------------------------------------------------------------------
-- 3. Profiles extensions (duty_status decoupled from is_active, RMP/HPR metadata)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists duty_status text not null default 'available'
    check (duty_status in ('available', 'on_visit', 'in_consult', 'on_break', 'off_duty')),
  add column if not exists council_name text,
  add column if not exists hpr_id text,
  add column if not exists zone_ids uuid[] not null default '{}';

create index if not exists profiles_duty_idx on public.profiles (role, is_active, duty_status);

-- ---------------------------------------------------------------------------
-- 4. Services extensions (categories, quote_required, requires_rx, is_active)
-- ---------------------------------------------------------------------------
alter table public.services
  add column if not exists category text not null default 'diagnostic'
    check (category in ('vital', 'diagnostic', 'nursing', 'lab', 'consult')),
  add column if not exists pricing_mode text not null default 'fixed'
    check (pricing_mode in ('fixed', 'quote_required')),
  add column if not exists requires_rx boolean not null default false,
  add column if not exists is_active boolean not null default true;

update public.services set category = 'vital' where code in ('BP', 'SUGAR', 'HR', 'SPO2');
update public.services set category = 'diagnostic' where code in ('ECG', 'STETH');
update public.services set category = 'consult' where code = 'CONSULT';

insert into public.services (
  code, name, short_name, description, price, duration_min, requires_device, icon,
  sort_order, category, pricing_mode, requires_rx, is_active
) values
  (
    'INJECTION',
    'Injection / Vaccine at Home',
    'Injection',
    'IM, IV, or subcutaneous injection or vaccine administered safely at home by a registered nurse against a valid prescription.',
    0, 15, null, 'syringe', 8, 'nursing', 'quote_required', true, true
  ),
  (
    'IV_DRIP',
    'IV Drip & Cannulation',
    'IV Drip',
    'IV cannulation, hydration, or prescribed IV infusion supervised at home by a full-time registered nurse.',
    0, 45, null, 'droplets', 9, 'nursing', 'quote_required', true, true
  ),
  (
    'WOUND_CARE',
    'Wound Dressing & Suture Care',
    'Wound Care',
    'Sterile post-op dressing, suture/staple removal, and wound healing review at home using sealed single-use kits.',
    0, 30, null, 'bandage', 10, 'nursing', 'quote_required', true, true
  ),
  (
    'BLOOD_TEST',
    'Blood Sample Collection',
    'Blood Test',
    'At-home blood draw by a registered nurse with NABL-accredited lab processing and digital report.',
    0, 15, null, 'test-tube', 11, 'lab', 'quote_required', true, true
  )
on conflict (code) do update set
  category = excluded.category,
  pricing_mode = excluded.pricing_mode,
  requires_rx = excluded.requires_rx,
  is_active = excluded.is_active;

drop policy if exists "catalogue: public read" on public.services;
create policy "catalogue: public read" on public.services
  for select to anon, authenticated using (is_active);

-- ---------------------------------------------------------------------------
-- 5. File objects (Rx uploads & signed clinical PDFs; strictly private)
-- ---------------------------------------------------------------------------
create table if not exists public.file_objects (
  id uuid primary key default gen_random_uuid(),
  bucket text not null check (bucket in ('prescriptions', 'reports', 'attachments')),
  filename text not null,
  mime_type text not null,
  size_bytes int not null check (size_bytes >= 0),
  sha256 text not null,
  content_base64 text not null,
  uploaded_by uuid references public.profiles (id) on delete set null,
  owner_booking_id uuid references public.bookings (id) on delete set null,
  owner_lead_id uuid references public.leads (id) on delete set null,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists file_objects_booking_idx on public.file_objects (owner_booking_id);
create index if not exists file_objects_lead_idx on public.file_objects (owner_lead_id);
create index if not exists file_objects_expires_idx on public.file_objects (expires_at) where expires_at is not null;

alter table public.file_objects enable row level security;
-- No anon/authenticated policies: every file read goes through authenticated Next.js routes with audit logging.

-- ---------------------------------------------------------------------------
-- 6. Bookings extensions
-- ---------------------------------------------------------------------------
alter table public.bookings
  add column if not exists patient_id uuid references public.patients (id) on delete set null,
  add column if not exists zone_id uuid references public.service_zones (id) on delete set null,
  add column if not exists payment_mode text not null default 'prepaid'
    check (payment_mode in ('prepaid', 'pay_at_visit')),
  add column if not exists payment_expires_at timestamptz,
  add column if not exists prescription_file_id uuid references public.file_objects (id) on delete set null,
  add column if not exists follow_up_needed boolean not null default false,
  add column if not exists highest_alert_severity text not null default 'none'
    check (highest_alert_severity in ('none', 'warning', 'critical')),
  add column if not exists news2_score int,
  add column if not exists telemed_consent jsonb,
  add column if not exists version int not null default 1,
  add column if not exists sla_assign_due_at timestamptz,
  add column if not exists sla_arrival_due_at timestamptz,
  add column if not exists sla_report_due_at timestamptz,
  add column if not exists rescheduled_count int not null default 0;

create index if not exists bookings_patient_idx on public.bookings (patient_id);
create index if not exists bookings_zone_idx on public.bookings (zone_id);
create index if not exists bookings_alert_idx on public.bookings (highest_alert_severity)
  where highest_alert_severity <> 'none';
create index if not exists bookings_pay_exp_idx on public.bookings (payment_expires_at)
  where status = 'pending_payment';

-- ---------------------------------------------------------------------------
-- 7. Leads extensions (CRM status, Rx upload, SLA, conversion)
-- ---------------------------------------------------------------------------
alter table public.leads
  add column if not exists status text not null default 'new'
    check (status in ('new', 'contacted', 'follow_up', 'converted', 'outside_area', 'closed')),
  add column if not exists lead_type text not null default 'callback'
    check (lead_type in ('callback', 'rx_quote', 'waitlist', 'nri')),
  add column if not exists assigned_to uuid references public.profiles (id) on delete set null,
  add column if not exists service_category text,
  add column if not exists who_for text,
  add column if not exists preferred_language text,
  add column if not exists area text,
  add column if not exists pincode text,
  add column if not exists prescription_file_id uuid references public.file_objects (id) on delete set null,
  add column if not exists internal_notes text not null default '',
  add column if not exists first_called_at timestamptz,
  add column if not exists sla_due_at timestamptz,
  add column if not exists converted_booking_id uuid references public.bookings (id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

create index if not exists leads_status_created_idx on public.leads (status, created_at desc);
create index if not exists leads_phone_idx on public.leads (phone);

drop trigger if exists leads_updated_at on public.leads;
create trigger leads_updated_at before update on public.leads
  for each row execute function public.set_updated_at();

-- Close direct anon INSERT bypass on leads; all public lead submissions route through POST /api/leads.
drop policy if exists "leads: anyone may submit" on public.leads;

-- ---------------------------------------------------------------------------
-- 8. Clinical reports (immutable once signed; addendum versioning)
-- ---------------------------------------------------------------------------
create table if not exists public.clinical_reports (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  version int not null default 1,
  parent_report_id uuid references public.clinical_reports (id) on delete restrict,
  addendum_reason text,
  status text not null default 'draft' check (status in ('draft', 'signed')),
  soap jsonb not null default '{}'::jsonb,
  diagnosis_text text not null default '',
  icd10_codes text[] not null default '{}',
  ecg_interpretation text,
  ecg_rhythm text,
  ecg_signed_off boolean not null default false,
  steth_interpretation text,
  prescription jsonb not null default '[]'::jsonb,
  diagnostic_orders jsonb not null default '[]'::jsonb,
  rn_orders jsonb not null default '[]'::jsonb,
  advice text[] not null default '{}',
  follow_up_text text,
  follow_up_needed boolean not null default false,
  emergency_referral boolean not null default false,
  doctor_id uuid references public.profiles (id) on delete set null,
  doctor_reg_no_snapshot text,
  doctor_qualification_snapshot text,
  doctor_council_snapshot text,
  content_sha256 text,
  pdf_file_id uuid references public.file_objects (id) on delete set null,
  signed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists clinical_reports_booking_idx on public.clinical_reports (booking_id, version desc);

drop trigger if exists clinical_reports_updated_at on public.clinical_reports;
create trigger clinical_reports_updated_at before update on public.clinical_reports
  for each row execute function public.set_updated_at();

create or replace function public.guard_signed_clinical_report() returns trigger
language plpgsql as $$
begin
  if old.status = 'signed' then
    if tg_op = 'DELETE' and current_setting('nivar.allow_cleanup', true) = 'on' then
      return old;
    end if;
    raise exception 'Signed clinical reports are immutable; create an addendum instead'
      using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

drop trigger if exists clinical_reports_immutable on public.clinical_reports;
create trigger clinical_reports_immutable
  before update or delete on public.clinical_reports
  for each row execute function public.guard_signed_clinical_report();

alter table public.clinical_reports enable row level security;
drop policy if exists "clinical_reports: booking access read" on public.clinical_reports;
create policy "clinical_reports: booking access read" on public.clinical_reports
  for select to authenticated
  using (public.booking_access(booking_id));

-- ---------------------------------------------------------------------------
-- 9. Clinical alerts (NEWS2 & critical red-flag vitals/ECG)
-- ---------------------------------------------------------------------------
create table if not exists public.clinical_alerts (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  patient_id uuid references public.patients (id) on delete set null,
  source text not null check (source in ('vitals', 'ecg', 'nurse_flag', 'sla_breach')),
  severity text not null check (severity in ('warning', 'critical')),
  code text not null,
  news2_score int,
  message text not null,
  reading_snapshot jsonb not null default '{}'::jsonb,
  acknowledged_by uuid references public.profiles (id) on delete set null,
  acknowledged_at timestamptz,
  resolution_note text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists clinical_alerts_booking_idx on public.clinical_alerts (booking_id, created_at desc);
create index if not exists clinical_alerts_open_idx on public.clinical_alerts (severity, created_at desc)
  where resolved_at is null;

alter table public.clinical_alerts enable row level security;
drop policy if exists "clinical_alerts: booking access read" on public.clinical_alerts;
create policy "clinical_alerts: booking access read" on public.clinical_alerts
  for select to authenticated
  using (public.booking_access(booking_id));

-- ---------------------------------------------------------------------------
-- 10. Append-only audit logs (DPDP Rules 2025 Rule 6)
-- ---------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete set null,
  actor_role text not null,
  action text not null,
  resource_type text not null,
  resource_id text not null,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_resource_idx on public.audit_logs (resource_type, resource_id, created_at desc);
create index if not exists audit_logs_actor_idx on public.audit_logs (actor_id, created_at desc);
create index if not exists audit_logs_created_idx on public.audit_logs (created_at desc);

create or replace function public.prevent_audit_log_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_logs is append-only and cannot be modified or deleted'
    using errcode = '55000';
end $$;

drop trigger if exists audit_logs_append_only on public.audit_logs;
create trigger audit_logs_append_only
  before update or delete on public.audit_logs
  for each row execute function public.prevent_audit_log_mutation();

alter table public.audit_logs enable row level security;
drop policy if exists "audit_logs: admin read" on public.audit_logs;
create policy "audit_logs: admin read" on public.audit_logs
  for select to authenticated
  using (public.current_role() = 'admin');

-- ---------------------------------------------------------------------------
-- 11. Expiring report share tokens (DPDP-safe WhatsApp / portal delivery)
-- ---------------------------------------------------------------------------
create table if not exists public.report_share_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  report_id uuid references public.clinical_reports (id) on delete cascade,
  booking_id uuid not null references public.bookings (id) on delete cascade,
  patient_birth_year int,
  expires_at timestamptz not null,
  accessed_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists report_share_tokens_booking_idx on public.report_share_tokens (booking_id);
alter table public.report_share_tokens enable row level security;

-- ---------------------------------------------------------------------------
-- 12. Private RN <-> Doctor booking cues
-- ---------------------------------------------------------------------------
create table if not exists public.booking_cues (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  sender_role text not null,
  sender_name text not null,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists booking_cues_booking_idx on public.booking_cues (booking_id, created_at asc);

alter table public.booking_cues enable row level security;
drop policy if exists "booking_cues: clinical staff read" on public.booking_cues;
create policy "booking_cues: clinical staff read" on public.booking_cues
  for select to authenticated
  using (
    public.current_role() in ('nurse', 'doctor', 'admin')
    and public.booking_access(booking_id)
  );

-- ---------------------------------------------------------------------------
-- 13. Service-role SQL RPCs (eliminating PostgREST 1,000-row cap + safe cleanup)
-- ---------------------------------------------------------------------------

-- Admin dashboard stats computed in Postgres (no 1,000-row truncation).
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
begin
  select
    count(*) filter (where status <> 'cancelled' and scheduled_date = p_today),
    count(*) filter (where status = 'completed' and scheduled_date = p_today),
    count(*) filter (where status in ('en_route', 'arrived', 'testing', 'consult', 'reporting') and scheduled_date = p_today),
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
    v_today_bookings, v_today_completed, v_today_in_progress,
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

  return jsonb_build_object(
    'today', jsonb_build_object(
      'bookings', v_today_bookings,
      'completed', v_today_completed,
      'inProgress', v_today_in_progress
    ),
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
    )
  );
end $$;

revoke execute on function public.admin_dashboard_stats(date, date, date, date) from public, anon, authenticated;

-- Staff active booking counts in SQL (no 1,000-row scan in Node).
create or replace function public.staff_active_booking_counts()
returns table(staff_id uuid, active_bookings int)
language sql stable security definer set search_path = public as $$
  with assigned_staff as (
    select nurse_id as sid from public.bookings
     where nurse_id is not null and status in ('assigned', 'en_route', 'arrived', 'testing', 'consult', 'reporting')
    union all
    select doctor_id as sid from public.bookings
     where doctor_id is not null and status in ('assigned', 'en_route', 'arrived', 'testing', 'consult', 'reporting')
  )
  select sid as staff_id, count(*)::int as active_bookings
  from assigned_staff
  group by sid;
$$;

revoke execute on function public.staff_active_booking_counts() from public, anon, authenticated;

-- Customer summary aggregation in SQL (eliminates client downloading all bookings to compute LTV).
create or replace function public.customer_booking_summaries(p_customer_ids uuid[])
returns table(customer_id uuid, booking_count int, lifetime_spend bigint, last_booking_at timestamptz)
language sql stable security definer set search_path = public as $$
  select
    b.customer_id,
    count(*)::int as booking_count,
    coalesce(sum(b.amount) filter (where b.status <> 'cancelled' and b.payment ->> 'status' = 'paid'), 0)::bigint as lifetime_spend,
    max(b.created_at) as last_booking_at
  from public.bookings b
  where b.customer_id = any (p_customer_ids)
  group by b.customer_id;
$$;

revoke execute on function public.customer_booking_summaries(uuid[]) from public, anon, authenticated;

-- Service-role-only cleanup helpers for `pnpm seed` and automated test teardown so signed
-- clinical_reports remain strictly immutable to all regular queries/updates/deletes.
create or replace function public.purge_bookings_for_cleanup(p_ids uuid[] default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('nivar.allow_cleanup', 'on', true);
  if p_ids is null then
    delete from public.bookings;
  else
    delete from public.bookings where id = any (p_ids);
  end if;
end $$;

revoke execute on function public.purge_bookings_for_cleanup(uuid[]) from public, anon, authenticated;
