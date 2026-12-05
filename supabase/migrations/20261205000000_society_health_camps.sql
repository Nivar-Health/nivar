-- Nivar Health — Society Health Camp Launch Migration (Salarpuria Sanctity Pilot & Multi-Society Platform)
-- 100% additive, idempotent, zero destructive statements, zero mutable search_path,
-- (select auth.uid()) / (select public.current_role()) InitPlan-optimized RLS,
-- structural zero-QXL patient isolation, and PostgREST safeupdate compatibility.

-- ---------------------------------------------------------------------------
-- 1. Human-Readable Customer ID on public.profiles (NV-C-1001, NV-C-1002, ...)
-- ---------------------------------------------------------------------------
create sequence if not exists public.customer_code_seq start 1001;

alter table public.profiles
  add column if not exists customer_code text;

create unique index if not exists profiles_customer_code_uidx
  on public.profiles (customer_code)
  where customer_code is not null;

create or replace function public.assign_profile_customer_code() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.role = 'customer'::public.user_role
     and (new.customer_code is null or btrim(new.customer_code) = '') then
    new.customer_code := 'NV-C-' || nextval('public.customer_code_seq');
  end if;
  return new;
end $$;

create or replace trigger profiles_assign_customer_code
  before insert or update on public.profiles
  for each row execute function public.assign_profile_customer_code();

-- Idempotent backfill for existing customer accounts
update public.profiles p
set customer_code = 'NV-C-' || nextval('public.customer_code_seq')
from (
  select id
  from public.profiles
  where role = 'customer'::public.user_role
    and customer_code is null
  order by created_at asc, id asc
) todo
where p.id = todo.id;

-- ---------------------------------------------------------------------------
-- 2. Camp Societies (Public Directory) & Internal RWA Contact Info (Admin-Only)
-- ---------------------------------------------------------------------------
create table if not exists public.camp_societies (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  code text not null unique check (code ~ '^[A-Z0-9]{2,4}$'),
  name text not null,
  locality text not null default '',
  city text not null default 'Bengaluru',
  pincode text not null default '',
  zone_id uuid references public.service_zones (id) on delete set null,
  address_line text not null default '',
  towers text[] not null default '{}',
  total_units int check (total_units is null or total_units > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists camp_societies_zone_idx on public.camp_societies (zone_id) where zone_id is not null;
create index if not exists camp_societies_active_idx on public.camp_societies (is_active, name);

create or replace trigger camp_societies_updated_at
  before update on public.camp_societies
  for each row execute function public.set_updated_at();

alter table public.camp_societies enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_societies' and policyname = 'camp_societies: public read'
  ) then
    create policy "camp_societies: public read" on public.camp_societies
      for select to anon, authenticated
      using (is_active = true or (select public.current_role()) in ('admin', 'nurse', 'doctor'));
  end if;
end $$;

create table if not exists public.camp_society_internal (
  society_id uuid primary key references public.camp_societies (id) on delete cascade,
  rwa_contact_name text,
  rwa_contact_phone text,
  rwa_contact_email text,
  internal_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace trigger camp_society_internal_updated_at
  before update on public.camp_society_internal
  for each row execute function public.set_updated_at();

alter table public.camp_society_internal enable row level security;
revoke all on public.camp_society_internal from anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_society_internal' and policyname = 'camp_society_internal: admin read'
  ) then
    create policy "camp_society_internal: admin read" on public.camp_society_internal
      for select to authenticated
      using ((select public.current_role()) = 'admin');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Camps (Society Health Camp Events, FCFS Quotas & Booking Sequence)
-- ---------------------------------------------------------------------------
create table if not exists public.camps (
  id uuid primary key default gen_random_uuid(),
  society_id uuid not null references public.camp_societies (id) on delete restrict,
  slug text not null unique,
  booking_code_prefix text not null check (booking_code_prefix ~ '^[A-Z0-9-]{2,12}$'),
  title text not null,
  subtitle text not null default 'Free Vitals, Free CBC & Subsidized Preventive Diagnostics',
  mission_statement text not null default '',
  venue text not null default '',
  camp_date date not null,
  date_tbd boolean not null default false,
  start_time time not null default '07:00',
  end_time time not null default '17:00',
  slot_interval_minutes int not null default 30 check (slot_interval_minutes in (15, 30, 60)),
  default_slot_capacity int not null default 5 check (default_slot_capacity between 1 and 50),
  free_cbc_quota int not null default 100 check (free_cbc_quota >= 0),
  free_cbc_claimed_count int not null default 0 check (free_cbc_claimed_count >= 0),
  free_cbc_mode text not null default 'capped_fcfs'
    check (free_cbc_mode in ('capped_fcfs', 'unlimited')),
  one_free_cbc_per_phone boolean not null default true,
  allow_multi_family_members boolean not null default false,
  pre_test_consult_enabled boolean not null default true,
  pre_test_consult_label text not null default 'Free Pre-Test Doctor Consultation',
  pricing_status text not null default 'provisional'
    check (pricing_status in ('provisional', 'finalized', 'coming_soon')),
  pricing_banner_note text not null default 'Indicative society camp rates — final prices confirmed at camp desk (pay via UPI/Cash on camp day).',
  status text not null default 'open'
    check (status in ('draft', 'open', 'live', 'paused', 'completed', 'cancelled')),
  is_featured_pilot boolean not null default false,
  registration_opens_at timestamptz,
  registration_closes_at timestamptz,
  last_booking_seq int not null default 0 check (last_booking_seq >= 0),
  public_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint camps_free_cbc_claimed_lte_quota check (free_cbc_mode = 'unlimited' or free_cbc_claimed_count <= free_cbc_quota),
  constraint camps_end_after_start check (end_time > start_time)
);

create index if not exists camps_society_idx on public.camps (society_id);
create index if not exists camps_status_date_idx on public.camps (status, camp_date desc);
create index if not exists camps_featured_idx
  on public.camps (is_featured_pilot, camp_date)
  where is_featured_pilot = true;

create or replace trigger camps_updated_at
  before update on public.camps
  for each row execute function public.set_updated_at();

alter table public.camps enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camps' and policyname = 'camps: public read'
  ) then
    create policy "camps: public read" on public.camps
      for select to anon, authenticated
      using (
        status in ('open', 'live', 'completed')
        or (select public.current_role()) in ('admin', 'nurse', 'doctor')
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Camp Catalog Items (Public, DB-Driven & Admin-Editable — ZERO QXL Fields)
--    + Internal QXL Lab Mappings (Admin-Only Table)
-- ---------------------------------------------------------------------------
create table if not exists public.camp_catalog_items (
  id uuid primary key default gen_random_uuid(),
  camp_id uuid not null references public.camps (id) on delete cascade,
  code text not null,
  item_type text not null
    check (item_type in ('free_vital', 'free_lab', 'subsidized_test', 'subsidized_package')),
  name text not null,
  subtitle text not null default '',
  description text not null default '',
  included_tests text[] not null default '{}',
  requires_fasting boolean not null default false,
  fasting_hours int check (fasting_hours is null or fasting_hours between 1 and 24),
  camp_price int not null default 0 check (camp_price >= 0),
  mrp_price int not null default 0 check (mrp_price >= 0),
  is_free boolean not null default false,
  is_featured boolean not null default false,
  badge_text text,
  icon text,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint camp_catalog_items_camp_code_uidx unique (camp_id, code),
  constraint camp_catalog_items_free_price_check check (not is_free or camp_price = 0)
);

create index if not exists camp_catalog_items_camp_sort_idx
  on public.camp_catalog_items (camp_id, is_active, item_type, sort_order);

create or replace trigger camp_catalog_items_updated_at
  before update on public.camp_catalog_items
  for each row execute function public.set_updated_at();

alter table public.camp_catalog_items enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_catalog_items' and policyname = 'camp_catalog_items: public read'
  ) then
    create policy "camp_catalog_items: public read" on public.camp_catalog_items
      for select to anon, authenticated
      using (is_active = true or (select public.current_role()) in ('admin', 'nurse', 'doctor'));
  end if;
end $$;

create table if not exists public.camp_catalog_lab_mappings (
  catalog_item_id uuid primary key references public.camp_catalog_items (id) on delete cascade,
  lab_partner text not null default 'QXL',
  qxl_test_code text not null default '',
  qxl_test_name text not null default '',
  sample_tube_types text[] not null default '{}',
  partner_cost_price int not null default 0 check (partner_cost_price >= 0),
  internal_notes text not null default '',
  updated_at timestamptz not null default now()
);

create or replace trigger camp_catalog_lab_mappings_updated_at
  before update on public.camp_catalog_lab_mappings
  for each row execute function public.set_updated_at();

alter table public.camp_catalog_lab_mappings enable row level security;
revoke all on public.camp_catalog_lab_mappings from anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_catalog_lab_mappings' and policyname = 'camp_catalog_lab_mappings: admin read'
  ) then
    create policy "camp_catalog_lab_mappings: admin read" on public.camp_catalog_lab_mappings
      for select to authenticated
      using ((select public.current_role()) = 'admin');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Camp Slots (30-Min Queue Intervals, Atomic booked_count <= capacity)
-- ---------------------------------------------------------------------------
create table if not exists public.camp_slots (
  id uuid primary key default gen_random_uuid(),
  camp_id uuid not null references public.camps (id) on delete cascade,
  slot_date date not null,
  start_time time not null,
  end_time time not null,
  label text not null,
  capacity int not null default 5 check (capacity >= 0),
  booked_count int not null default 0 check (booked_count >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint camp_slots_unique_window unique (camp_id, slot_date, start_time),
  constraint camp_slots_end_after_start check (end_time > start_time),
  constraint camp_slots_booked_lte_capacity check (booked_count <= capacity)
);

create index if not exists camp_slots_camp_date_time_idx
  on public.camp_slots (camp_id, slot_date, start_time);

create or replace trigger camp_slots_updated_at
  before update on public.camp_slots
  for each row execute function public.set_updated_at();

alter table public.camp_slots enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_slots' and policyname = 'camp_slots: public read'
  ) then
    create policy "camp_slots: public read" on public.camp_slots
      for select to anon, authenticated
      using (is_active = true or (select public.current_role()) in ('admin', 'nurse', 'doctor'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Camp Registrations & Selected Line Items
-- ---------------------------------------------------------------------------
create table if not exists public.camp_registrations (
  id uuid primary key default gen_random_uuid(),
  camp_id uuid not null references public.camps (id) on delete restrict,
  booked_slot_id uuid references public.camp_slots (id) on delete restrict,
  booking_code text not null unique,
  customer_code text not null,
  verification_token_hash text not null unique,
  pass_code_short text not null,

  -- Account & post-pilot multi-family EHR extensibility
  account_user_id uuid references public.profiles (id) on delete set null,
  patient_id uuid references public.patients (id) on delete set null,
  family_member_relation text not null default 'self'
    check (family_member_relation in ('self', 'parent', 'spouse', 'child', 'other')),
  booked_by_user_id uuid references public.profiles (id) on delete set null,

  -- Resident identity & residence
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  patient_name text not null,
  patient_age int not null check (patient_age between 1 and 120),
  patient_gender text not null check (patient_gender in ('male', 'female', 'other')),
  email text,
  tower_block text not null default '',
  flat_number text not null default '',

  -- Camp preferences, quota & acquisition attribution
  is_walk_in boolean not null default false,
  includes_free_vitals boolean not null default true,
  includes_free_cbc boolean not null default true,
  free_cbc_granted boolean not null default false,
  free_cbc_queue_number int check (free_cbc_queue_number is null or free_cbc_queue_number >= 1),
  wants_pre_test_doctor_consult boolean not null default false,
  fasting_plan text not null default 'not_sure'
    check (fasting_plan in ('fasting', 'after_breakfast', 'not_sure')),
  source text not null default 'pre_reg_link',
  utm_source text,
  utm_medium text,
  utm_campaign text,
  wants_home_visit_launch_notify boolean not null default false,
  home_visit_interests text[] not null default '{}',
  whatsapp_opt_in boolean not null default true,
  email_opt_in boolean not null default true,
  consent_accepted_at timestamptz,

  -- Pricing & desk payment tracking (with admin per-user custom price override audit)
  initial_amount int not null default 0 check (initial_amount >= 0),
  addon_amount int not null default 0 check (addon_amount >= 0),
  original_total_amount int not null default 0 check (original_total_amount >= 0),
  price_override_amount int check (price_override_amount is null or price_override_amount >= 0),
  price_override_reason text not null default '',
  price_overridden_by uuid references public.profiles (id) on delete set null,
  price_overridden_at timestamptz,
  total_amount int not null default 0 check (total_amount >= 0),
  paid_amount int not null default 0 check (paid_amount >= 0),
  payment_status text not null default 'not_required'
    check (payment_status in ('not_required', 'pending', 'paid', 'partial', 'refunded', 'waived')),
  payment_method text
    check (payment_method is null or payment_method in ('upi', 'bank_transfer', 'cash', 'card', 'netbanking')),
  payment_reference text,
  bank_received_verified boolean not null default false,
  bank_verified_at timestamptz,
  bank_verified_by uuid references public.profiles (id) on delete set null,
  bank_reference_utr text,
  payment_payer_name text,
  payment_notes text not null default '',
  paid_at timestamptz,
  payment_collected_by uuid references public.profiles (id) on delete set null,

  -- Canonical status state machine & operational timestamps (ZERO QXL text in timeline!)
  status text not null default 'confirmed'
    check (status in (
      'confirmed', 'checked_in', 'vitals_done', 'doctor_consulted',
      'blood_drawn', 'samples_in_lab', 'report_ready', 'completed',
      'no_show', 'cancelled'
    )),
  booked_slot_start_at timestamptz,
  actual_checkin_at timestamptz,
  checked_in_by uuid references public.profiles (id) on delete set null,
  early_arrival_override boolean not null default false,
  arrival_variance_min int,
  vitals_recorded_at timestamptz,
  consult_completed_at timestamptz,
  blood_drawn_at timestamptz,
  blood_drawn_by uuid references public.profiles (id) on delete set null,
  lab_dispatched_at timestamptz,
  report_uploaded_at timestamptz,
  report_viewed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  timeline jsonb not null default '[]'::jsonb,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint camp_registrations_slot_required_online check (is_walk_in or booked_slot_id is not null)
);

-- HARD INVARIANT: 1 Free CBC per normalized 10-digit mobile number per camp (active registrations)
create unique index if not exists camp_registrations_one_free_cbc_per_phone_uidx
  on public.camp_registrations (camp_id, phone)
  where free_cbc_granted = true and status not in ('cancelled', 'no_show');

create index if not exists camp_registrations_camp_status_idx
  on public.camp_registrations (camp_id, status, created_at desc);
create index if not exists camp_registrations_slot_idx
  on public.camp_registrations (booked_slot_id) where booked_slot_id is not null;
create index if not exists camp_registrations_account_user_idx
  on public.camp_registrations (account_user_id, created_at desc) where account_user_id is not null;
create index if not exists camp_registrations_patient_idx
  on public.camp_registrations (patient_id) where patient_id is not null;
create index if not exists camp_registrations_phone_idx
  on public.camp_registrations (phone, created_at desc);
create index if not exists camp_registrations_customer_code_idx
  on public.camp_registrations (customer_code);
create index if not exists camp_registrations_tower_idx
  on public.camp_registrations (camp_id, tower_block) where status <> 'cancelled';
create index if not exists camp_registrations_pending_pickup_idx
  on public.camp_registrations (camp_id, blood_drawn_at asc) where status = 'blood_drawn';

create or replace trigger camp_registrations_updated_at
  before update on public.camp_registrations
  for each row execute function public.set_updated_at();

alter table public.camp_registrations enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_registrations' and policyname = 'camp_registrations: owner or staff read'
  ) then
    create policy "camp_registrations: owner or staff read" on public.camp_registrations
      for select to authenticated
      using (
        account_user_id = (select auth.uid())
        or (select public.current_role()) in ('admin', 'nurse', 'doctor')
      );
  end if;
end $$;

create table if not exists public.camp_registration_items (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.camp_registrations (id) on delete cascade,
  camp_id uuid not null references public.camps (id) on delete cascade,
  catalog_item_id uuid not null references public.camp_catalog_items (id) on delete restrict,
  item_code_snapshot text not null,
  item_name_snapshot text not null,
  item_type_snapshot text not null
    check (item_type_snapshot in ('free_vital', 'free_lab', 'subsidized_test', 'subsidized_package')),
  unit_price_snapshot int not null default 0 check (unit_price_snapshot >= 0),
  custom_unit_price int check (custom_unit_price is null or custom_unit_price >= 0),
  mrp_snapshot int not null default 0 check (mrp_snapshot >= 0),
  added_via text not null default 'pre_reg'
    check (added_via in ('pre_reg', 'walk_in_desk', 'doctor_consult', 'desk_upsell')),
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint camp_reg_items_unique_item unique (registration_id, catalog_item_id)
);

create index if not exists camp_reg_items_registration_idx on public.camp_registration_items (registration_id);
create index if not exists camp_reg_items_camp_catalog_idx on public.camp_registration_items (camp_id, catalog_item_id);
create index if not exists camp_reg_items_camp_added_via_idx on public.camp_registration_items (camp_id, added_via);

alter table public.camp_registration_items enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_registration_items' and policyname = 'camp_registration_items: owner or staff read'
  ) then
    create policy "camp_registration_items: owner or staff read" on public.camp_registration_items
      for select to authenticated
      using (
        exists (
          select 1 from public.camp_registrations r
          where r.id = registration_id
            and (
              r.account_user_id = (select auth.uid())
              or (select public.current_role()) in ('admin', 'nurse', 'doctor')
            )
        )
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Camp Vitals (Free Desk Screening + Auto-Bucketed Anonymized Risk Metrics)
--    & Pre-Test / Post-Test Doctor Consultations
-- ---------------------------------------------------------------------------
create table if not exists public.camp_vitals (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null unique references public.camp_registrations (id) on delete cascade,
  camp_id uuid not null references public.camps (id) on delete cascade,
  patient_id uuid references public.patients (id) on delete set null,
  spo2 int check (spo2 is null or spo2 between 50 and 100),
  weight_kg numeric(5, 2) check (weight_kg is null or weight_kg between 2 and 300),
  height_cm numeric(5, 1) check (height_cm is null or height_cm between 40 and 250),
  bp_systolic int check (bp_systolic is null or bp_systolic between 50 and 280),
  bp_diastolic int check (bp_diastolic is null or bp_diastolic between 30 and 180),
  heart_rate_bpm int check (heart_rate_bpm is null or heart_rate_bpm between 25 and 240),
  temperature_f numeric(4, 1) check (temperature_f is null or temperature_f between 90.0 and 110.0),
  sugar_mg_dl int check (sugar_mg_dl is null or sugar_mg_dl between 20 and 700),
  sugar_type text check (sugar_type is null or sugar_type in ('fasting', 'random', 'pp')),
  has_red_flag boolean not null default false,
  red_flag_codes text[] not null default '{}',
  nurse_notes text not null default '',
  recorded_by uuid references public.profiles (id) on delete set null,
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  bp_risk_bucket text generated always as (
    case
      when bp_systolic is null or bp_diastolic is null then null
      when bp_systolic >= 180 or bp_diastolic >= 120 then 'crisis'
      when bp_systolic >= 140 or bp_diastolic >= 90 then 'stage2'
      when bp_systolic >= 130 or bp_diastolic >= 80 then 'stage1'
      when bp_systolic >= 120 and bp_diastolic < 80 then 'elevated'
      else 'normal'
    end
  ) stored,

  sugar_risk_bucket text generated always as (
    case
      when sugar_mg_dl is null then null
      when sugar_mg_dl < 70 then 'low'
      when sugar_mg_dl > 350 then 'critical'
      when coalesce(sugar_type, 'random') = 'fasting' and sugar_mg_dl >= 126 then 'diabetic_range'
      when coalesce(sugar_type, 'random') = 'fasting' and sugar_mg_dl >= 100 then 'prediabetic'
      when coalesce(sugar_type, 'random') <> 'fasting' and sugar_mg_dl >= 200 then 'diabetic_range'
      when coalesce(sugar_type, 'random') <> 'fasting' and sugar_mg_dl >= 140 then 'elevated'
      else 'normal'
    end
  ) stored,

  spo2_risk_bucket text generated always as (
    case
      when spo2 is null then null
      when spo2 < 92 then 'hypoxic'
      when spo2 <= 94 then 'borderline'
      else 'normal'
    end
  ) stored,

  bmi numeric(4, 1) generated always as (
    case
      when weight_kg is null or height_cm is null or height_cm <= 0 then null
      else least(round((weight_kg / ((height_cm / 100.0) * (height_cm / 100.0)))::numeric, 1), 999.9)
    end
  ) stored,

  -- South Asian / ICMR clinical BMI cutoffs (<18.5 Underweight, 18.5-22.9 Normal, 23.0-24.9 Overweight, >=25.0 Obese)
  bmi_risk_bucket text generated always as (
    case
      when weight_kg is null or height_cm is null or height_cm <= 0 then null
      when round((weight_kg / ((height_cm / 100.0) * (height_cm / 100.0)))::numeric, 1) < 18.5 then 'underweight'
      when round((weight_kg / ((height_cm / 100.0) * (height_cm / 100.0)))::numeric, 1) < 23.0 then 'normal'
      when round((weight_kg / ((height_cm / 100.0) * (height_cm / 100.0)))::numeric, 1) < 25.0 then 'overweight'
      else 'obese'
    end
  ) stored
);

create index if not exists camp_vitals_camp_idx on public.camp_vitals (camp_id);
create index if not exists camp_vitals_patient_idx on public.camp_vitals (patient_id) where patient_id is not null;

create or replace trigger camp_vitals_updated_at
  before update on public.camp_vitals
  for each row execute function public.set_updated_at();

alter table public.camp_vitals enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_vitals' and policyname = 'camp_vitals: owner or staff read'
  ) then
    create policy "camp_vitals: owner or staff read" on public.camp_vitals
      for select to authenticated
      using (
        exists (
          select 1 from public.camp_registrations r
          where r.id = registration_id
            and (
              r.account_user_id = (select auth.uid())
              or (select public.current_role()) in ('admin', 'nurse', 'doctor')
            )
        )
      );
  end if;
end $$;

create table if not exists public.camp_consultations (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null unique references public.camp_registrations (id) on delete cascade,
  camp_id uuid not null references public.camps (id) on delete cascade,
  doctor_id uuid references public.profiles (id) on delete set null,
  doctor_name_snapshot text not null default '',
  consult_timing text not null default 'pre_test'
    check (consult_timing in ('pre_test', 'post_test', 'both')),
  chief_complaints text not null default '',
  clinical_summary text not null default '',
  fasting_guidance_note text not null default '',
  recommended_catalog_item_ids uuid[] not null default '{}',
  follow_up_recommended boolean not null default false,
  follow_up_note text,
  consulted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists camp_consultations_camp_idx on public.camp_consultations (camp_id);
create index if not exists camp_consultations_doctor_idx
  on public.camp_consultations (doctor_id) where doctor_id is not null;

create or replace trigger camp_consultations_updated_at
  before update on public.camp_consultations
  for each row execute function public.set_updated_at();

alter table public.camp_consultations enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_consultations' and policyname = 'camp_consultations: owner or staff read'
  ) then
    create policy "camp_consultations: owner or staff read" on public.camp_consultations
      for select to authenticated
      using (
        exists (
          select 1 from public.camp_registrations r
          where r.id = registration_id
            and (
              r.account_user_id = (select auth.uid())
              or (select public.current_role()) in ('admin', 'nurse', 'doctor')
            )
        )
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Internal Lab Batches & Samples (STRICTLY ADMIN-ONLY — ZERO Patient Access)
-- ---------------------------------------------------------------------------
create table if not exists public.camp_lab_batches (
  id uuid primary key default gen_random_uuid(),
  camp_id uuid not null references public.camps (id) on delete cascade,
  batch_code text not null unique,
  batch_number int not null check (batch_number >= 1),
  lab_partner text not null default 'QXL',
  pickup_window_label text not null default '',
  scheduled_pickup_at timestamptz,
  dispatched_at timestamptz,
  received_at_lab_at timestamptz,
  courier_name text,
  courier_phone text,
  partner_manifest_ref text,
  sample_count int not null default 0 check (sample_count >= 0),
  status text not null default 'open'
    check (status in ('open', 'dispatched', 'received_at_lab', 'reports_complete')),
  dispatched_by uuid references public.profiles (id) on delete set null,
  internal_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint camp_lab_batches_camp_num_uidx unique (camp_id, batch_number)
);

create index if not exists camp_lab_batches_camp_status_idx
  on public.camp_lab_batches (camp_id, status, created_at desc);

create or replace trigger camp_lab_batches_updated_at
  before update on public.camp_lab_batches
  for each row execute function public.set_updated_at();

alter table public.camp_lab_batches enable row level security;
revoke all on public.camp_lab_batches from anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_lab_batches' and policyname = 'camp_lab_batches: admin read'
  ) then
    create policy "camp_lab_batches: admin read" on public.camp_lab_batches
      for select to authenticated
      using ((select public.current_role()) = 'admin');
  end if;
end $$;

create table if not exists public.camp_lab_samples (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null unique references public.camp_registrations (id) on delete cascade,
  camp_id uuid not null references public.camps (id) on delete cascade,
  batch_id uuid references public.camp_lab_batches (id) on delete set null,
  tube_id text not null,
  tube_types text[] not null default array['EDTA'],
  qxl_order_ref text,
  qxl_test_codes text[] not null default '{}',
  lab_partner text not null default 'QXL',
  sample_status text not null default 'drawn'
    check (sample_status in ('drawn', 'batched', 'dispatched', 'received_at_lab', 'report_uploaded', 'rejected_redraw')),
  drawn_at timestamptz not null default now(),
  drawn_by uuid references public.profiles (id) on delete set null,
  dispatched_at timestamptz,
  report_uploaded_at timestamptz,
  internal_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint camp_lab_samples_camp_tube_uidx unique (camp_id, tube_id)
);

create index if not exists camp_lab_samples_batch_idx
  on public.camp_lab_samples (batch_id) where batch_id is not null;
create index if not exists camp_lab_samples_camp_status_idx
  on public.camp_lab_samples (camp_id, sample_status, drawn_at asc);
create index if not exists camp_lab_samples_unbatched_idx
  on public.camp_lab_samples (camp_id, drawn_at asc)
  where batch_id is null and sample_status = 'drawn';

create or replace trigger camp_lab_samples_updated_at
  before update on public.camp_lab_samples
  for each row execute function public.set_updated_at();

alter table public.camp_lab_samples enable row level security;
revoke all on public.camp_lab_samples from anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_lab_samples' and policyname = 'camp_lab_samples: admin read'
  ) then
    create policy "camp_lab_samples: admin read" on public.camp_lab_samples
      for select to authenticated
      using ((select public.current_role()) = 'admin');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Camp PDF Reports, Expiring Link-Only Tokens & Guarded Private Storage Bucket
-- ---------------------------------------------------------------------------
create table if not exists public.camp_reports (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.camp_registrations (id) on delete cascade,
  camp_id uuid not null references public.camps (id) on delete cascade,
  version int not null default 1 check (version >= 1),
  is_latest boolean not null default true,
  storage_provider text not null default 'file_objects'
    check (storage_provider in ('supabase_storage', 'file_objects')),
  storage_bucket text not null default 'camp-reports',
  storage_path text,
  file_object_id uuid references public.file_objects (id) on delete set null,
  display_filename text not null,
  mime_type text not null default 'application/pdf',
  size_bytes int not null check (size_bytes > 0),
  sha256 text not null,
  doctor_review_status text not null default 'pending'
    check (doctor_review_status in ('pending', 'reviewed', 'follow_up_needed')),
  doctor_review_note text,
  uploaded_by uuid references public.profiles (id) on delete set null,
  uploaded_at timestamptz not null default now(),
  first_viewed_at timestamptz,
  last_viewed_at timestamptz,
  view_count int not null default 0 check (view_count >= 0),
  created_at timestamptz not null default now(),
  constraint camp_reports_reg_version_uidx unique (registration_id, version),
  constraint camp_reports_storage_pointer_check check (
    (storage_provider = 'supabase_storage' and storage_path is not null)
    or (storage_provider = 'file_objects' and file_object_id is not null)
  )
);

create unique index if not exists camp_reports_latest_uidx
  on public.camp_reports (registration_id) where is_latest = true;
create index if not exists camp_reports_camp_idx
  on public.camp_reports (camp_id, uploaded_at desc);
create index if not exists camp_reports_file_object_idx
  on public.camp_reports (file_object_id) where file_object_id is not null;

alter table public.camp_reports enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'camp_reports' and policyname = 'camp_reports: owner or staff read'
  ) then
    create policy "camp_reports: owner or staff read" on public.camp_reports
      for select to authenticated
      using (
        exists (
          select 1 from public.camp_registrations r
          where r.id = registration_id
            and (
              r.account_user_id = (select auth.uid())
              or (select public.current_role()) in ('admin', 'nurse', 'doctor')
            )
        )
      );
  end if;
end $$;

create table if not exists public.camp_report_access_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  camp_report_id uuid not null references public.camp_reports (id) on delete cascade,
  registration_id uuid not null references public.camp_registrations (id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp', 'portal_share')),
  verification_phone_last4 text not null check (verification_phone_last4 ~ '^[0-9]{4}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  first_accessed_at timestamptz,
  last_accessed_at timestamptz,
  access_count int not null default 0 check (access_count >= 0),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists camp_report_tokens_reg_idx on public.camp_report_access_tokens (registration_id);
create index if not exists camp_report_tokens_report_idx on public.camp_report_access_tokens (camp_report_id);

alter table public.camp_report_access_tokens enable row level security;
-- Zero anon/authenticated policies: strictly service-role token verification routes only.

-- Guarded Private Supabase Storage Bucket (runs on hosted Supabase; safely skipped on local Docker without storage-api)
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('camp-reports', 'camp-reports', false, 15728640, array['application/pdf'])
    on conflict (id) do update set
      public = false,
      file_size_limit = 15728640,
      allowed_mime_types = array['application/pdf'];
  end if;

  if to_regclass('storage.objects') is not null then
    if not exists (
      select 1 from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and policyname = 'camp_reports_bucket: admin select'
    ) then
      create policy "camp_reports_bucket: admin select" on storage.objects
        for select to authenticated
        using (bucket_id = 'camp-reports' and (select public.current_role()) = 'admin');
    end if;

    if not exists (
      select 1 from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and policyname = 'camp_reports_bucket: admin insert'
    ) then
      create policy "camp_reports_bucket: admin insert" on storage.objects
        for insert to authenticated
        with check (bucket_id = 'camp-reports' and (select public.current_role()) = 'admin');
    end if;

    if not exists (
      select 1 from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and policyname = 'camp_reports_bucket: admin update'
    ) then
      create policy "camp_reports_bucket: admin update" on storage.objects
        for update to authenticated
        using (bucket_id = 'camp-reports' and (select public.current_role()) = 'admin')
        with check (bucket_id = 'camp-reports' and (select public.current_role()) = 'admin');
    end if;

    if not exists (
      select 1 from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and policyname = 'camp_reports_bucket: admin delete'
    ) then
      create policy "camp_reports_bucket: admin delete" on storage.objects
        for delete to authenticated
        using (bucket_id = 'camp-reports' and (select public.current_role()) = 'admin');
    end if;
  end if;
exception when insufficient_privilege then
  null;
end $$;

-- ---------------------------------------------------------------------------
-- 10. Additive Extensions to Existing Platform Tables
-- ---------------------------------------------------------------------------

-- 10a. file_objects: allow 'camp_reports' bucket & owner_camp_registration_id
do $$
declare
  v_conname text;
begin
  for v_conname in
    select conname
    from pg_constraint
    where conrelid = 'public.file_objects'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%bucket%'
  loop
    execute format('alter table public.file_objects drop constraint %I', v_conname);
  end loop;

  alter table public.file_objects
    add constraint file_objects_bucket_check
    check (bucket in ('prescriptions', 'reports', 'attachments', 'camp_reports'));
end $$;

alter table public.file_objects
  add column if not exists owner_camp_registration_id uuid references public.camp_registrations (id) on delete set null;

create index if not exists file_objects_camp_reg_idx
  on public.file_objects (owner_camp_registration_id)
  where owner_camp_registration_id is not null;

-- 10b. notifications: camp_registration_id link
alter table public.notifications
  add column if not exists camp_registration_id uuid references public.camp_registrations (id) on delete cascade;

create index if not exists notifications_camp_reg_idx
  on public.notifications (camp_registration_id)
  where camp_registration_id is not null;

-- 10c. notification_logs: camp_id & camp_registration_id links
alter table public.notification_logs
  add column if not exists camp_id uuid references public.camps (id) on delete set null,
  add column if not exists camp_registration_id uuid references public.camp_registrations (id) on delete set null;

create index if not exists notification_logs_camp_idx
  on public.notification_logs (camp_id, created_at desc) where camp_id is not null;
create index if not exists notification_logs_camp_reg_idx
  on public.notification_logs (camp_registration_id, created_at desc) where camp_registration_id is not null;

-- 10d. whatsapp_messages: camp linkage, 2-way inbox body/media/unread tracking
alter table public.whatsapp_messages
  add column if not exists camp_id uuid references public.camps (id) on delete set null,
  add column if not exists camp_registration_id uuid references public.camp_registrations (id) on delete set null,
  add column if not exists message_type text not null default 'text',
  add column if not exists body_text text,
  add column if not exists provider text not null default 'meta_cloud',
  add column if not exists media_file_id uuid references public.file_objects (id) on delete set null,
  add column if not exists media_storage_path text,
  add column if not exists media_filename text,
  add column if not exists media_mime_type text,
  add column if not exists sent_by_admin_id uuid references public.profiles (id) on delete set null,
  add column if not exists read_by_admin_at timestamptz,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

do $$
begin
  alter table public.whatsapp_messages
    drop constraint if exists whatsapp_messages_message_type_check;
  alter table public.whatsapp_messages
    add constraint whatsapp_messages_message_type_check
    check (message_type in ('text', 'template', 'document', 'image', 'audio', 'video', 'location', 'interactive', 'button', 'system', 'unknown'));
end $$;

create index if not exists whatsapp_messages_unread_inbound_idx
  on public.whatsapp_messages (phone, created_at desc)
  where direction = 'inbound' and read_by_admin_at is null;
create index if not exists whatsapp_messages_camp_reg_idx
  on public.whatsapp_messages (camp_registration_id, created_at desc)
  where camp_registration_id is not null;
create index if not exists whatsapp_messages_camp_idx
  on public.whatsapp_messages (camp_id, created_at desc)
  where camp_id is not null;

-- 10e. leads: source camp attribution for post-camp home-visit waitlist
alter table public.leads
  add column if not exists source_camp_id uuid references public.camps (id) on delete set null,
  add column if not exists source_camp_registration_id uuid references public.camp_registrations (id) on delete set null;

create index if not exists leads_source_camp_idx
  on public.leads (source_camp_id) where source_camp_id is not null;

-- ---------------------------------------------------------------------------
-- 11. Public-Safe View & Atomic Service-Role SQL RPCs
-- ---------------------------------------------------------------------------

-- 11a. Public summary view (Postgres 15+ security_invoker = true, ZERO RWA/QXL fields)
create or replace view public.v_camp_public_summary
with (security_invoker = true) as
select
  c.id,
  c.slug,
  c.booking_code_prefix,
  c.title,
  c.subtitle,
  c.mission_statement,
  c.venue,
  c.camp_date,
  c.date_tbd,
  c.start_time,
  c.end_time,
  c.slot_interval_minutes,
  c.default_slot_capacity,
  c.free_cbc_quota,
  c.free_cbc_claimed_count,
  greatest(c.free_cbc_quota - c.free_cbc_claimed_count, 0) as free_cbc_remaining,
  c.free_cbc_mode,
  c.one_free_cbc_per_phone,
  c.allow_multi_family_members,
  c.pre_test_consult_enabled,
  c.pre_test_consult_label,
  c.pricing_status,
  c.pricing_banner_note,
  c.status,
  c.is_featured_pilot,
  c.public_metadata,
  s.id as society_id,
  s.slug as society_slug,
  s.code as society_code,
  s.name as society_name,
  s.locality as society_locality,
  s.city as society_city,
  s.pincode as society_pincode,
  s.towers as society_towers,
  coalesce(sl.total_slots, 0)::int as total_slots,
  coalesce(sl.available_slots, 0)::int as available_slots,
  coalesce(sl.total_slot_capacity, 0)::int as total_slot_capacity,
  coalesce(sl.total_slot_booked, 0)::int as total_slot_booked
from public.camps c
join public.camp_societies s on s.id = c.society_id
left join lateral (
  select
    count(*) filter (where cs.is_active) as total_slots,
    count(*) filter (where cs.is_active and cs.booked_count < cs.capacity) as available_slots,
    coalesce(sum(cs.capacity) filter (where cs.is_active), 0) as total_slot_capacity,
    coalesce(sum(cs.booked_count) filter (where cs.is_active), 0) as total_slot_booked
  from public.camp_slots cs
  where cs.camp_id = c.id
) sl on true;

-- 11b. Idempotent 30-min slot generator
create or replace function public.generate_camp_slots(
  p_camp_id uuid,
  p_slot_date date,
  p_start_time time,
  p_end_time time,
  p_interval_min int default 30,
  p_capacity int default 5
) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_cur time := p_start_time;
  v_next time;
  v_inserted int := 0;
  v_label text;
begin
  if p_interval_min not in (15, 30, 60) then
    raise exception 'INVALID_INTERVAL' using errcode = 'P0001';
  end if;
  if p_end_time <= p_start_time then
    raise exception 'INVALID_TIME_RANGE' using errcode = 'P0001';
  end if;

  while v_cur < p_end_time loop
    v_next := v_cur + make_interval(mins => p_interval_min);
    exit when v_next > p_end_time or v_next <= v_cur;

    v_label := to_char(p_slot_date + v_cur, 'HH12:MI AM')
      || ' – '
      || to_char(p_slot_date + v_next, 'HH12:MI AM');

    insert into public.camp_slots (camp_id, slot_date, start_time, end_time, label, capacity)
    values (p_camp_id, p_slot_date, v_cur, v_next, v_label, greatest(p_capacity, 0))
    on conflict (camp_id, slot_date, start_time) do nothing;

    if found then
      v_inserted := v_inserted + 1;
    end if;

    v_cur := v_next;
  end loop;

  return v_inserted;
end $$;

revoke execute on function public.generate_camp_slots(uuid, date, time, time, int, int) from public, anon, authenticated;

-- 11c. Atomic camp registration RPC (FCFS 100-cap / unlimited + 5-slot-cap + 1 free CBC/phone + gap-free NV-SS-XXXX)
create or replace function public.create_camp_registration(
  p_camp_id uuid,
  p_slot_id uuid default null,
  p_phone text default null,
  p_patient_name text default null,
  p_patient_age int default null,
  p_patient_gender text default null,
  p_email text default null,
  p_tower_block text default '',
  p_flat_number text default '',
  p_account_user_id uuid default null,
  p_patient_id uuid default null,
  p_booked_by_user_id uuid default null,
  p_family_member_relation text default 'self',
  p_is_walk_in boolean default false,
  p_request_free_cbc boolean default true,
  p_allow_paid_fallback boolean default false,
  p_wants_pre_test_doctor_consult boolean default false,
  p_fasting_plan text default 'not_sure',
  p_source text default 'pre_reg_link',
  p_utm_source text default null,
  p_utm_medium text default null,
  p_utm_campaign text default null,
  p_wants_home_visit_launch_notify boolean default false,
  p_home_visit_interests text[] default '{}',
  p_whatsapp_opt_in boolean default true,
  p_email_opt_in boolean default true,
  p_catalog_item_ids uuid[] default '{}',
  p_pass_code_short text default null,
  p_verification_token_hash text default null,
  p_allow_slot_overflow boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_camp public.camps%rowtype;
  v_slot public.camp_slots%rowtype;
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_free_cbc_granted boolean := false;
  v_free_cbc_queue_no int := null;
  v_existing_reg_id uuid := null;
  v_existing_booking_code text := null;
  v_next_seq int;
  v_booking_code text;
  v_customer_code text;
  v_account_user_id uuid := p_account_user_id;
  v_pass_code text;
  v_token_hash text;
  v_slot_start_ts timestamptz := null;
  v_initial_amount int := 0;
  v_payment_status text := 'not_required';
  v_reg_id uuid;
  v_added_via text := case when p_is_walk_in then 'walk_in_desk' else 'pre_reg' end;
  v_item record;
  v_timeline jsonb;
  v_has_blood_test boolean := false;
  v_effective_slot_cap int := 0;
begin
  -- Normalize 10-digit Indian mobile
  if length(v_phone) = 12 and left(v_phone, 2) = '91' then
    v_phone := substr(v_phone, 3);
  elsif length(v_phone) = 11 and left(v_phone, 1) = '0' then
    v_phone := substr(v_phone, 2);
  end if;
  if v_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'INVALID_PHONE' using errcode = 'P0001';
  end if;

  if coalesce(btrim(p_patient_name), '') = '' then
    raise exception 'INVALID_PATIENT_NAME' using errcode = 'P0001';
  end if;

  -- Deadlock-free consistent lock ordering: ALWAYS lock parent camp first, then child slot.
  select * into v_camp
  from public.camps
  where id = p_camp_id
  for update;

  if not found then
    raise exception 'CAMP_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_camp.status not in ('open', 'live') then
    raise exception 'CAMP_CLOSED' using errcode = 'P0001';
  end if;

  if not p_is_walk_in and p_slot_id is null then
    raise exception 'SLOT_REQUIRED' using errcode = 'P0001';
  end if;

  if p_slot_id is not null then
    select * into v_slot
    from public.camp_slots
    where id = p_slot_id and camp_id = p_camp_id
    for update;

    if not found or not v_slot.is_active then
      raise exception 'SLOT_NOT_FOUND' using errcode = 'P0001';
    end if;

    if v_slot.booked_count >= v_slot.capacity and not coalesce(p_allow_slot_overflow, false) then
      raise exception 'SLOT_FULL' using errcode = 'P0001';
    end if;

    v_effective_slot_cap := greatest(v_slot.capacity, v_slot.booked_count + 1);
    v_slot_start_ts := (v_slot.slot_date + v_slot.start_time) at time zone 'Asia/Kolkata';
  end if;

  -- Check 1 free CBC per mobile number + FCFS cap (or unlimited mode) atomically.
  -- Pure Vitals-Only registrations pass p_request_free_cbc = false and NEVER consume a CBC slot.
  if coalesce(p_request_free_cbc, true) then
    if v_camp.one_free_cbc_per_phone then
      select id, booking_code into v_existing_reg_id, v_existing_booking_code
      from public.camp_registrations
      where camp_id = p_camp_id
        and phone = v_phone
        and free_cbc_granted = true
        and status not in ('cancelled', 'no_show')
      limit 1;

      if v_existing_reg_id is not null then
        if not coalesce(p_allow_paid_fallback, false) then
          raise exception 'FREE_CBC_ALREADY_CLAIMED_FOR_PHONE:%', v_existing_booking_code using errcode = 'P0001';
        end if;
        v_free_cbc_granted := false;
      end if;
    end if;

    if v_existing_reg_id is null then
      if v_camp.free_cbc_mode = 'unlimited' or v_camp.free_cbc_claimed_count < v_camp.free_cbc_quota then
        v_free_cbc_granted := true;
        v_free_cbc_queue_no := v_camp.free_cbc_claimed_count + 1;
      else
        if not coalesce(p_allow_paid_fallback, false) then
          raise exception 'FREE_CBC_QUOTA_EXHAUSTED' using errcode = 'P0001';
        end if;
        v_free_cbc_granted := false;
      end if;
    end if;
  end if;

  -- Resolve account_user_id & human-readable customer_code (NV-C-XXXX)
  if v_account_user_id is not null then
    select customer_code into v_customer_code
    from public.profiles
    where id = v_account_user_id;
  else
    select id, customer_code into v_account_user_id, v_customer_code
    from public.profiles
    where phone = v_phone and role = 'customer'::public.user_role
    limit 1;
  end if;

  if v_customer_code is null or btrim(v_customer_code) = '' then
    v_customer_code := 'NV-C-' || nextval('public.customer_code_seq');
    if v_account_user_id is not null then
      update public.profiles
      set customer_code = v_customer_code
      where id = v_account_user_id and customer_code is null;
    end if;
  end if;

  -- Generate gap-free Booking ID (NV-SS-0001) and pass verification credentials
  v_next_seq := v_camp.last_booking_seq + 1;
  v_booking_code := v_camp.booking_code_prefix || '-' || lpad(v_next_seq::text, 4, '0');
  v_pass_code := coalesce(
    nullif(upper(btrim(coalesce(p_pass_code_short, ''))), ''),
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))
  );
  v_token_hash := coalesce(
    nullif(btrim(coalesce(p_verification_token_hash, '')), ''),
    md5(v_booking_code || ':' || v_pass_code || ':' || gen_random_uuid()::text)
  );

  -- Compute server-authoritative total from active camp_catalog_items
  select coalesce(sum(camp_price), 0)::int into v_initial_amount
  from public.camp_catalog_items
  where camp_id = p_camp_id
    and is_active = true
    and (code <> 'FREE_CBC' or v_free_cbc_granted)
    and id = any (coalesce(p_catalog_item_ids, '{}'::uuid[]));

  if v_initial_amount > 0 then
    v_payment_status := 'pending';
  end if;

  v_timeline := jsonb_build_array(
    jsonb_build_object(
      'status', 'confirmed',
      'at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'by', case when p_is_walk_in then 'Camp Desk' else btrim(p_patient_name) end,
      'note', case
        when p_is_walk_in then 'Registered at camp desk'
        else 'Pre-registration confirmed'
      end
    )
  );

  -- Update camp counters & slot counter atomically (overflow bumps slot capacity cleanly so check constraint holds)
  update public.camps
  set
    last_booking_seq = v_next_seq,
    free_cbc_claimed_count = free_cbc_claimed_count + case when v_free_cbc_granted then 1 else 0 end
  where id = p_camp_id;

  if p_slot_id is not null then
    update public.camp_slots
    set
      capacity = case when coalesce(p_allow_slot_overflow, false) then greatest(capacity, booked_count + 1) else capacity end,
      booked_count = booked_count + 1
    where id = p_slot_id;
  end if;

  -- Insert registration
  insert into public.camp_registrations (
    camp_id, booked_slot_id, booking_code, customer_code,
    verification_token_hash, pass_code_short,
    account_user_id, patient_id, family_member_relation, booked_by_user_id,
    phone, patient_name, patient_age, patient_gender, email,
    tower_block, flat_number,
    is_walk_in, includes_free_vitals, includes_free_cbc,
    free_cbc_granted, free_cbc_queue_number,
    wants_pre_test_doctor_consult, fasting_plan,
    source, utm_source, utm_medium, utm_campaign,
    wants_home_visit_launch_notify, home_visit_interests,
    whatsapp_opt_in, email_opt_in, consent_accepted_at,
    initial_amount, addon_amount, original_total_amount, total_amount, payment_status,
    status, booked_slot_start_at, timeline
  ) values (
    p_camp_id, p_slot_id, v_booking_code, v_customer_code,
    v_token_hash, v_pass_code,
    v_account_user_id, p_patient_id, coalesce(p_family_member_relation, 'self'), p_booked_by_user_id,
    v_phone, btrim(p_patient_name), p_patient_age, p_patient_gender, nullif(lower(btrim(coalesce(p_email, ''))), ''),
    btrim(coalesce(p_tower_block, '')), btrim(coalesce(p_flat_number, '')),
    coalesce(p_is_walk_in, false), true, coalesce(p_request_free_cbc, true),
    v_free_cbc_granted, v_free_cbc_queue_no,
    coalesce(p_wants_pre_test_doctor_consult, false), coalesce(p_fasting_plan, 'not_sure'),
    coalesce(nullif(btrim(coalesce(p_source, '')), ''), 'pre_reg_link'),
    nullif(btrim(coalesce(p_utm_source, '')), ''),
    nullif(btrim(coalesce(p_utm_medium, '')), ''),
    nullif(btrim(coalesce(p_utm_campaign, '')), ''),
    coalesce(p_wants_home_visit_launch_notify, false),
    coalesce(p_home_visit_interests, '{}'::text[]),
    coalesce(p_whatsapp_opt_in, true),
    coalesce(p_email_opt_in, true),
    now(),
    v_initial_amount, 0, v_initial_amount, v_initial_amount, v_payment_status,
    'confirmed', v_slot_start_ts, v_timeline
  )
  returning id into v_reg_id;

  -- Insert selected line items (plus auto-include FREE_VITALS & FREE_CBC ONLY when granted)
  for v_item in
    select id, code, name, item_type, camp_price, mrp_price
    from public.camp_catalog_items
    where camp_id = p_camp_id
      and is_active = true
      and (
        (id = any (coalesce(p_catalog_item_ids, '{}'::uuid[])) and (code <> 'FREE_CBC' or v_free_cbc_granted))
        or code = 'FREE_VITALS'
        or (v_free_cbc_granted and code = 'FREE_CBC')
      )
  loop
    if v_item.item_type in ('free_lab', 'subsidized_test', 'subsidized_package') then
      v_has_blood_test := true;
    end if;
    insert into public.camp_registration_items (
      registration_id, camp_id, catalog_item_id,
      item_code_snapshot, item_name_snapshot, item_type_snapshot,
      unit_price_snapshot, mrp_snapshot, added_via, added_by
    ) values (
      v_reg_id, p_camp_id, v_item.id,
      v_item.code, v_item.name, v_item.item_type,
      v_item.camp_price, v_item.mrp_price, v_added_via, p_booked_by_user_id
    )
    on conflict (registration_id, catalog_item_id) do nothing;
  end loop;

  return jsonb_build_object(
    'id', v_reg_id,
    'bookingCode', v_booking_code,
    'customerCode', v_customer_code,
    'passCodeShort', v_pass_code,
    'freeCbcGranted', v_free_cbc_granted,
    'freeCbcQueueNumber', v_free_cbc_queue_no,
    'freeCbcRemaining', greatest(v_camp.free_cbc_quota - (v_camp.free_cbc_claimed_count + case when v_free_cbc_granted then 1 else 0 end), 0),
    'isVitalsOnly', (not v_free_cbc_granted and not v_has_blood_test),
    'initialAmount', v_initial_amount,
    'originalTotalAmount', v_initial_amount,
    'totalAmount', v_initial_amount,
    'paymentStatus', v_payment_status,
    'slotLabel', case when p_slot_id is not null then v_slot.label else null end,
    'slotRemaining', case when p_slot_id is not null then greatest(v_effective_slot_cap - (v_slot.booked_count + 1), 0) else null end
  );
exception when unique_violation then
  if sqlerrm ilike '%camp_registrations_one_free_cbc_per_phone_uidx%' then
    raise exception 'FREE_CBC_ALREADY_CLAIMED_FOR_PHONE' using errcode = 'P0001';
  end if;
  raise;
end $$;

revoke execute on function public.create_camp_registration(
  uuid, uuid, text, text, int, text, text, text, text, uuid, uuid, uuid, text,
  boolean, boolean, boolean, boolean, text, text, text, text, text, boolean, text[],
  boolean, boolean, uuid[], text, text, boolean
) from public, anon, authenticated;

-- 11d. Atomic cancellation / no-show RPC (releases slot & 100-cap FCFS quota safely)
create or replace function public.cancel_camp_registration(
  p_registration_id uuid,
  p_actor_id uuid default null,
  p_actor_name text default 'System',
  p_reason text default null,
  p_target_status text default 'cancelled'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reg public.camp_registrations%rowtype;
  v_camp_id uuid;
  v_slot_id uuid;
  v_entry jsonb;
begin
  if p_target_status not in ('cancelled', 'no_show') then
    raise exception 'INVALID_TARGET_STATUS' using errcode = 'P0001';
  end if;

  -- Lookup camp_id & booked_slot_id first, then lock in canonical order: camps -> camp_slots -> camp_registrations
  select camp_id, booked_slot_id into v_camp_id, v_slot_id
  from public.camp_registrations
  where id = p_registration_id;

  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0001';
  end if;

  perform 1 from public.camps where id = v_camp_id for update;
  if v_slot_id is not null then
    perform 1 from public.camp_slots where id = v_slot_id for update;
  end if;

  select * into v_reg
  from public.camp_registrations
  where id = p_registration_id
  for update;

  if v_reg.status in ('cancelled', 'no_show') then
    return jsonb_build_object('id', v_reg.id, 'status', v_reg.status, 'alreadyFinal', true);
  end if;

  if v_reg.status in ('blood_drawn', 'samples_in_lab', 'report_ready', 'completed') then
    raise exception 'CANNOT_CANCEL_AFTER_BLOOD_DRAW' using errcode = 'P0001';
  end if;

  if v_reg.free_cbc_granted then
    update public.camps
    set free_cbc_claimed_count = greatest(free_cbc_claimed_count - 1, 0)
    where id = v_camp_id;
  end if;

  if v_slot_id is not null then
    update public.camp_slots
    set booked_count = greatest(booked_count - 1, 0)
    where id = v_slot_id;
  end if;

  v_entry := jsonb_build_object(
    'status', p_target_status,
    'at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'by', coalesce(nullif(btrim(coalesce(p_actor_name, '')), ''), 'System'),
    'note', coalesce(
      nullif(btrim(coalesce(p_reason, '')), ''),
      case when p_target_status = 'no_show' then 'Marked as no-show' else 'Registration cancelled' end
    )
  );

  update public.camp_registrations
  set
    status = p_target_status,
    cancelled_at = now(),
    cancel_reason = nullif(btrim(coalesce(p_reason, '')), ''),
    timeline = coalesce(timeline, '[]'::jsonb) || v_entry,
    version = version + 1
  where id = p_registration_id;

  return jsonb_build_object(
    'id', v_reg.id,
    'bookingCode', v_reg.booking_code,
    'status', p_target_status,
    'releasedFreeCbc', v_reg.free_cbc_granted,
    'releasedSlotId', v_slot_id
  );
end $$;

revoke execute on function public.cancel_camp_registration(uuid, uuid, text, text, text) from public, anon, authenticated;

-- 11e. Deadlock-free slot reschedule RPC (locks slots ordered by id ASC)
create or replace function public.reschedule_camp_registration_slot(
  p_registration_id uuid,
  p_new_slot_id uuid,
  p_actor_name text default 'System'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reg public.camp_registrations%rowtype;
  v_new_slot public.camp_slots%rowtype;
  v_old_slot_id uuid;
  v_new_start_ts timestamptz;
  v_entry jsonb;
begin
  select * into v_reg from public.camp_registrations where id = p_registration_id;
  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_reg.status not in ('confirmed', 'checked_in') then
    raise exception 'CANNOT_RESCHEDULE_IN_CURRENT_STATUS' using errcode = 'P0001';
  end if;

  v_old_slot_id := v_reg.booked_slot_id;
  if v_old_slot_id = p_new_slot_id then
    return jsonb_build_object('id', v_reg.id, 'slotId', p_new_slot_id, 'unchanged', true);
  end if;

  -- Lock old & new slots in deterministic ID order to prevent deadlocks
  perform 1
  from public.camp_slots
  where id in (v_old_slot_id, p_new_slot_id)
  order by id asc
  for update;

  select * into v_new_slot
  from public.camp_slots
  where id = p_new_slot_id and camp_id = v_reg.camp_id;

  if not found or not v_new_slot.is_active then
    raise exception 'SLOT_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_new_slot.booked_count >= v_new_slot.capacity then
    raise exception 'SLOT_FULL' using errcode = 'P0001';
  end if;

  if v_old_slot_id is not null then
    update public.camp_slots set booked_count = greatest(booked_count - 1, 0) where id = v_old_slot_id;
  end if;

  update public.camp_slots set booked_count = booked_count + 1 where id = p_new_slot_id;

  v_new_start_ts := (v_new_slot.slot_date + v_new_slot.start_time) at time zone 'Asia/Kolkata';
  v_entry := jsonb_build_object(
    'status', v_reg.status,
    'at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'by', coalesce(nullif(btrim(coalesce(p_actor_name, '')), ''), 'System'),
    'note', 'Slot moved to ' || v_new_slot.label
  );

  update public.camp_registrations
  set
    booked_slot_id = p_new_slot_id,
    booked_slot_start_at = v_new_start_ts,
    timeline = coalesce(timeline, '[]'::jsonb) || v_entry,
    version = version + 1
  where id = p_registration_id;

  return jsonb_build_object(
    'id', v_reg.id,
    'bookingCode', v_reg.booking_code,
    'slotId', p_new_slot_id,
    'slotLabel', v_new_slot.label,
    'bookedSlotStartAt', v_new_start_ts
  );
end $$;

revoke execute on function public.reschedule_camp_registration_slot(uuid, uuid, text) from public, anon, authenticated;

-- 11f. Atomic post-consult / desk / self-service add-on tests RPC (tracks consult upsell lift)
create or replace function public.add_camp_registration_items(
  p_registration_id uuid,
  p_catalog_item_ids uuid[],
  p_added_via text default 'doctor_consult',
  p_actor_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reg public.camp_registrations%rowtype;
  v_item record;
  v_added_count int := 0;
  v_added_amount int := 0;
  v_initial int;
  v_addon int;
  v_original_total int;
  v_effective_items_total int;
  v_total int;
  v_next_override int;
  v_pay_status text;
begin
  if p_added_via not in ('pre_reg', 'walk_in_desk', 'doctor_consult', 'desk_upsell') then
    raise exception 'INVALID_ADDED_VIA' using errcode = 'P0001';
  end if;

  select * into v_reg
  from public.camp_registrations
  where id = p_registration_id
  for update;

  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_reg.status in ('blood_drawn', 'samples_in_lab', 'report_ready', 'completed', 'cancelled', 'no_show') then
    raise exception 'CANNOT_MODIFY_ITEMS_IN_STATUS' using errcode = 'P0001';
  end if;

  for v_item in
    select id, code, name, item_type, camp_price, mrp_price
    from public.camp_catalog_items
    where camp_id = v_reg.camp_id
      and is_active = true
      and (code <> 'FREE_CBC' or v_reg.free_cbc_granted)
      and id = any (coalesce(p_catalog_item_ids, '{}'::uuid[]))
  loop
    insert into public.camp_registration_items (
      registration_id, camp_id, catalog_item_id,
      item_code_snapshot, item_name_snapshot, item_type_snapshot,
      unit_price_snapshot, mrp_snapshot, added_via, added_by
    ) values (
      v_reg.id, v_reg.camp_id, v_item.id,
      v_item.code, v_item.name, v_item.item_type,
      v_item.camp_price, v_item.mrp_price, p_added_via, p_actor_id
    )
    on conflict (registration_id, catalog_item_id) do nothing;

    if found then
      v_added_count := v_added_count + 1;
      v_added_amount := v_added_amount + v_item.camp_price;
    end if;
  end loop;

  select
    coalesce(sum(unit_price_snapshot) filter (where added_via in ('pre_reg', 'walk_in_desk')), 0)::int,
    coalesce(sum(unit_price_snapshot) filter (where added_via in ('doctor_consult', 'desk_upsell')), 0)::int,
    coalesce(sum(coalesce(custom_unit_price, unit_price_snapshot)), 0)::int
  into v_initial, v_addon, v_effective_items_total
  from public.camp_registration_items
  where registration_id = v_reg.id;

  v_original_total := v_initial + v_addon;
  if v_reg.price_override_amount is not null then
    v_next_override := greatest(v_reg.price_override_amount + v_added_amount, 0);
    v_total := v_next_override;
  else
    v_next_override := null;
    v_total := v_effective_items_total;
  end if;

  v_pay_status := case
    when v_reg.payment_status = 'waived' and v_added_amount = 0 then 'waived'
    when v_total = 0 then 'not_required'
    when v_reg.paid_amount >= v_total then 'paid'
    when v_reg.paid_amount > 0 then 'partial'
    else 'pending'
  end;

  update public.camp_registrations
  set
    initial_amount = v_initial,
    addon_amount = v_addon,
    original_total_amount = v_original_total,
    price_override_amount = v_next_override,
    total_amount = v_total,
    payment_status = v_pay_status,
    version = version + 1
  where id = v_reg.id;

  return jsonb_build_object(
    'registrationId', v_reg.id,
    'addedCount', v_added_count,
    'initialAmount', v_initial,
    'addonAmount', v_addon,
    'originalTotalAmount', v_original_total,
    'priceOverrideAmount', v_next_override,
    'totalAmount', v_total,
    'paidAmount', v_reg.paid_amount,
    'balanceDue', case when v_pay_status in ('waived', 'refunded') then 0 else greatest(v_total - v_reg.paid_amount, 0) end,
    'paymentStatus', v_pay_status
  );
end $$;

revoke execute on function public.add_camp_registration_items(uuid, uuid[], text, uuid) from public, anon, authenticated;

-- 11f-2. Atomic remove line item before blood draw
create or replace function public.remove_camp_registration_item(
  p_registration_id uuid,
  p_catalog_item_id uuid,
  p_actor_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reg public.camp_registrations%rowtype;
  v_item public.camp_registration_items%rowtype;
  v_removed_effective int := 0;
  v_initial int;
  v_addon int;
  v_original_total int;
  v_effective_items_total int;
  v_next_override int;
  v_total int;
  v_pay_status text;
begin
  select * into v_reg
  from public.camp_registrations
  where id = p_registration_id
  for update;

  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_reg.status in ('blood_drawn', 'samples_in_lab', 'report_ready', 'completed', 'cancelled', 'no_show') then
    raise exception 'CANNOT_MODIFY_ITEMS_IN_STATUS' using errcode = 'P0001';
  end if;

  select * into v_item
  from public.camp_registration_items
  where registration_id = v_reg.id
    and catalog_item_id = p_catalog_item_id
  for update;

  if not found then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_item.item_code_snapshot in ('FREE_VITALS', 'FREE_CBC') then
    raise exception 'CANNOT_REMOVE_FREE_CBC' using errcode = 'P0001';
  end if;

  v_removed_effective := coalesce(v_item.custom_unit_price, v_item.unit_price_snapshot);

  delete from public.camp_registration_items where id = v_item.id;

  select
    coalesce(sum(unit_price_snapshot) filter (where added_via in ('pre_reg', 'walk_in_desk')), 0)::int,
    coalesce(sum(unit_price_snapshot) filter (where added_via in ('doctor_consult', 'desk_upsell')), 0)::int,
    coalesce(sum(coalesce(custom_unit_price, unit_price_snapshot)), 0)::int
  into v_initial, v_addon, v_effective_items_total
  from public.camp_registration_items
  where registration_id = v_reg.id;

  v_original_total := v_initial + v_addon;
  if v_original_total = 0 then
    v_next_override := null;
    v_total := 0;
  elsif v_reg.price_override_amount is not null then
    v_next_override := greatest(v_reg.price_override_amount - v_removed_effective, 0);
    v_total := v_next_override;
  else
    v_next_override := null;
    v_total := v_effective_items_total;
  end if;

  v_pay_status := case
    when v_reg.payment_status = 'waived' and v_total > 0 then 'waived'
    when v_total = 0 then 'not_required'
    when v_reg.paid_amount >= v_total then 'paid'
    when v_reg.paid_amount > 0 then 'partial'
    else 'pending'
  end;

  update public.camp_registrations
  set
    initial_amount = v_initial,
    addon_amount = v_addon,
    original_total_amount = v_original_total,
    price_override_amount = v_next_override,
    price_override_reason = case when v_next_override is null then '' else price_override_reason end,
    total_amount = v_total,
    payment_status = v_pay_status,
    version = version + 1
  where id = v_reg.id;

  return jsonb_build_object(
    'registrationId', v_reg.id,
    'removedCatalogItemId', p_catalog_item_id,
    'removedItemCode', v_item.item_code_snapshot,
    'initialAmount', v_initial,
    'addonAmount', v_addon,
    'originalTotalAmount', v_original_total,
    'priceOverrideAmount', v_next_override,
    'totalAmount', v_total,
    'paidAmount', v_reg.paid_amount,
    'balanceDue', case when v_pay_status in ('waived', 'refunded') then 0 else greatest(v_total - v_reg.paid_amount, 0) end,
    'paymentStatus', v_pay_status
  );
end $$;

revoke execute on function public.remove_camp_registration_item(uuid, uuid, uuid) from public, anon, authenticated;

-- 11f-3. Atomic post-booking Free CBC claim for an existing vitals-only / non-CBC registration
create or replace function public.claim_free_cbc_for_existing_registration(
  p_registration_id uuid,
  p_actor_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_camp_id uuid;
  v_camp public.camps%rowtype;
  v_reg public.camp_registrations%rowtype;
  v_existing_reg_id uuid := null;
  v_existing_booking_code text := null;
  v_queue_no int;
  v_free_cbc_item record;
  v_entry jsonb;
begin
  select camp_id into v_camp_id
  from public.camp_registrations
  where id = p_registration_id;

  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- Canonical lock order: camps -> camp_registrations
  select * into v_camp
  from public.camps
  where id = v_camp_id
  for update;

  select * into v_reg
  from public.camp_registrations
  where id = p_registration_id
  for update;

  if v_reg.status in ('blood_drawn', 'samples_in_lab', 'report_ready', 'completed', 'cancelled', 'no_show') then
    raise exception 'CANNOT_MODIFY_ITEMS_IN_STATUS' using errcode = 'P0001';
  end if;

  if v_reg.free_cbc_granted then
    raise exception 'FREE_CBC_ALREADY_GRANTED' using errcode = 'P0001';
  end if;

  if v_camp.one_free_cbc_per_phone then
    select id, booking_code into v_existing_reg_id, v_existing_booking_code
    from public.camp_registrations
    where camp_id = v_camp.id
      and phone = v_reg.phone
      and free_cbc_granted = true
      and status not in ('cancelled', 'no_show')
      and id <> v_reg.id
    limit 1;

    if v_existing_reg_id is not null then
      raise exception 'FREE_CBC_ALREADY_CLAIMED_FOR_PHONE:%', v_existing_booking_code using errcode = 'P0001';
    end if;
  end if;

  if v_camp.free_cbc_mode <> 'unlimited' and v_camp.free_cbc_claimed_count >= v_camp.free_cbc_quota then
    raise exception 'FREE_CBC_QUOTA_EXHAUSTED' using errcode = 'P0001';
  end if;

  v_queue_no := v_camp.free_cbc_claimed_count + 1;

  update public.camps
  set free_cbc_claimed_count = free_cbc_claimed_count + 1
  where id = v_camp.id;

  v_entry := jsonb_build_object(
    'status', v_reg.status,
    'at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'by', case when p_actor_id is not null then 'Camp Care Team' else v_reg.patient_name end,
    'note', 'Complimentary CBC blood test added to your camp pass'
  );

  update public.camp_registrations
  set
    includes_free_cbc = true,
    free_cbc_granted = true,
    free_cbc_queue_number = v_queue_no,
    timeline = coalesce(timeline, '[]'::jsonb) || v_entry,
    version = version + 1
  where id = v_reg.id;

  select id, code, name, item_type, camp_price, mrp_price
  into v_free_cbc_item
  from public.camp_catalog_items
  where camp_id = v_camp.id
    and code = 'FREE_CBC'
    and is_active = true
  limit 1;

  if found then
    insert into public.camp_registration_items (
      registration_id, camp_id, catalog_item_id,
      item_code_snapshot, item_name_snapshot, item_type_snapshot,
      unit_price_snapshot, mrp_snapshot, added_via, added_by
    ) values (
      v_reg.id, v_camp.id, v_free_cbc_item.id,
      v_free_cbc_item.code, v_free_cbc_item.name, v_free_cbc_item.item_type,
      0, v_free_cbc_item.mrp_price, 'desk_upsell', p_actor_id
    )
    on conflict (registration_id, catalog_item_id) do nothing;
  end if;

  return jsonb_build_object(
    'registrationId', v_reg.id,
    'freeCbcGranted', true,
    'freeCbcQueueNumber', v_queue_no,
    'freeCbcRemaining', greatest(v_camp.free_cbc_quota - v_queue_no, 0)
  );
exception when unique_violation then
  if sqlerrm ilike '%camp_registrations_one_free_cbc_per_phone_uidx%' then
    raise exception 'FREE_CBC_ALREADY_CLAIMED_FOR_PHONE' using errcode = 'P0001';
  end if;
  raise;
end $$;

revoke execute on function public.claim_free_cbc_for_existing_registration(uuid, uuid) from public, anon, authenticated;

-- 11f-4. Admin-only atomic per-user total or per-item price override (post-booking safe)
create or replace function public.override_camp_registration_price(
  p_registration_id uuid,
  p_override_total_amount int default null,
  p_item_overrides jsonb default null,
  p_reason text default '',
  p_actor_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reg public.camp_registrations%rowtype;
  v_elem jsonb;
  v_item_id uuid;
  v_catalog_id uuid;
  v_custom_price int;
  v_has_item_overrides boolean := false;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_original_total int;
  v_items_effective_total int;
  v_new_total int;
  v_override_amt int;
  v_pay_status text;
begin
  select * into v_reg
  from public.camp_registrations
  where id = p_registration_id
  for update;

  if not found then
    raise exception 'REGISTRATION_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_reg.status in ('cancelled', 'no_show') then
    raise exception 'CANNOT_MODIFY_PRICE_IN_STATUS' using errcode = 'P0001';
  end if;

  v_has_item_overrides := (
    p_item_overrides is not null
    and jsonb_typeof(p_item_overrides) = 'array'
    and jsonb_array_length(p_item_overrides) > 0
  );

  -- Reset / clear override when both total override & item overrides are omitted/empty
  if p_override_total_amount is null and not v_has_item_overrides then
    update public.camp_registration_items
    set custom_unit_price = null
    where registration_id = v_reg.id;

    select coalesce(sum(unit_price_snapshot), 0)::int
    into v_original_total
    from public.camp_registration_items
    where registration_id = v_reg.id;

    v_new_total := v_original_total;
    v_pay_status := case
      when v_new_total = 0 then 'not_required'
      when v_reg.paid_amount >= v_new_total then 'paid'
      when v_reg.paid_amount > 0 then 'partial'
      else 'pending'
    end;

    update public.camp_registrations
    set
      original_total_amount = v_original_total,
      price_override_amount = null,
      price_override_reason = '',
      price_overridden_by = null,
      price_overridden_at = null,
      total_amount = v_new_total,
      payment_status = v_pay_status,
      version = version + 1
    where id = v_reg.id;

    return jsonb_build_object(
      'registrationId', v_reg.id,
      'originalTotalAmount', v_original_total,
      'priceOverrideAmount', null,
      'priceOverrideReason', '',
      'totalAmount', v_new_total,
      'paidAmount', v_reg.paid_amount,
      'balanceDue', greatest(v_new_total - v_reg.paid_amount, 0),
      'paymentStatus', v_pay_status,
      'cleared', true
    );
  end if;

  if v_reason = '' then
    raise exception 'PRICE_OVERRIDE_REASON_REQUIRED' using errcode = 'P0001';
  end if;

  if p_override_total_amount is not null and p_override_total_amount < 0 then
    raise exception 'INVALID_PRICE_OVERRIDE' using errcode = 'P0001';
  end if;

  if v_has_item_overrides then
    for v_elem in select * from jsonb_array_elements(p_item_overrides)
    loop
      v_item_id := nullif(v_elem ->> 'itemId', '')::uuid;
      v_catalog_id := nullif(v_elem ->> 'catalogItemId', '')::uuid;
      if v_elem -> 'customUnitPrice' is null or v_elem ->> 'customUnitPrice' is null then
        v_custom_price := null;
      else
        v_custom_price := (v_elem ->> 'customUnitPrice')::int;
        if v_custom_price < 0 then
          raise exception 'INVALID_PRICE_OVERRIDE' using errcode = 'P0001';
        end if;
      end if;

      update public.camp_registration_items
      set custom_unit_price = v_custom_price
      where registration_id = v_reg.id
        and (
          (v_item_id is not null and id = v_item_id)
          or (v_catalog_id is not null and catalog_item_id = v_catalog_id)
        );
    end loop;
  end if;

  select
    coalesce(sum(unit_price_snapshot), 0)::int,
    coalesce(sum(coalesce(custom_unit_price, unit_price_snapshot)), 0)::int
  into v_original_total, v_items_effective_total
  from public.camp_registration_items
  where registration_id = v_reg.id;

  if p_override_total_amount is not null then
    v_new_total := p_override_total_amount;
    v_override_amt := p_override_total_amount;
  else
    v_new_total := v_items_effective_total;
    v_override_amt := case when v_items_effective_total <> v_original_total then v_items_effective_total else null end;
  end if;

  v_pay_status := case
    when v_new_total = 0 and v_original_total > 0 then 'waived'
    when v_new_total = 0 then 'not_required'
    when v_reg.paid_amount >= v_new_total then 'paid'
    when v_reg.paid_amount > 0 then 'partial'
    else 'pending'
  end;

  update public.camp_registrations
  set
    original_total_amount = v_original_total,
    price_override_amount = v_override_amt,
    price_override_reason = case when v_override_amt is not null or v_has_item_overrides then v_reason else '' end,
    price_overridden_by = p_actor_id,
    price_overridden_at = now(),
    total_amount = v_new_total,
    payment_status = v_pay_status,
    version = version + 1
  where id = v_reg.id;

  return jsonb_build_object(
    'registrationId', v_reg.id,
    'originalTotalAmount', v_original_total,
    'priceOverrideAmount', v_override_amt,
    'priceOverrideReason', v_reason,
    'totalAmount', v_new_total,
    'paidAmount', v_reg.paid_amount,
    'balanceDue', case when v_pay_status in ('waived', 'refunded') then 0 else greatest(v_new_total - v_reg.paid_amount, 0) end,
    'paymentStatus', v_pay_status,
    'cleared', false
  );
end $$;

revoke execute on function public.override_camp_registration_price(uuid, int, jsonb, text, uuid) from public, anon, authenticated;

-- 11g. Atomic 2-Hour Internal Lab Pickup Batch Dispatch (ZERO QXL text on patient timeline!)
create or replace function public.dispatch_camp_lab_batch(
  p_camp_id uuid,
  p_sample_ids uuid[],
  p_pickup_window_label text default '',
  p_courier_name text default null,
  p_courier_phone text default null,
  p_partner_manifest_ref text default null,
  p_actor_id uuid default null,
  p_actor_name text default 'Camp Admin'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_camp_code text;
  v_next_batch_no int;
  v_batch_code text;
  v_batch_id uuid;
  v_dispatched_at timestamptz := now();
  v_sample_count int := 0;
  v_reg_ids uuid[];
  v_entry jsonb;
begin
  if coalesce(array_length(p_sample_ids, 1), 0) = 0 then
    raise exception 'NO_SAMPLES_SELECTED' using errcode = 'P0001';
  end if;

  select s.code into v_camp_code
  from public.camps c
  join public.camp_societies s on s.id = c.society_id
  where c.id = p_camp_id
  for update of c;

  if not found then
    raise exception 'CAMP_NOT_FOUND' using errcode = 'P0001';
  end if;

  select coalesce(max(batch_number), 0) + 1 into v_next_batch_no
  from public.camp_lab_batches
  where camp_id = p_camp_id;

  v_batch_code := 'QXL-' || v_camp_code || '-B' || lpad(v_next_batch_no::text, 2, '0');

  -- Lock eligible unbatched/drawn samples in deterministic ID order first (deadlock-free)
  perform 1
  from public.camp_lab_samples
  where camp_id = p_camp_id
    and id = any (p_sample_ids)
    and sample_status in ('drawn', 'batched')
  order by id asc
  for update;

  select array_agg(registration_id), count(*)::int
  into v_reg_ids, v_sample_count
  from public.camp_lab_samples
  where camp_id = p_camp_id
    and id = any (p_sample_ids)
    and sample_status in ('drawn', 'batched');

  if coalesce(v_sample_count, 0) = 0 then
    raise exception 'NO_ELIGIBLE_SAMPLES' using errcode = 'P0001';
  end if;

  insert into public.camp_lab_batches (
    camp_id, batch_code, batch_number, lab_partner,
    pickup_window_label, dispatched_at, courier_name, courier_phone,
    partner_manifest_ref, sample_count, status, dispatched_by
  ) values (
    p_camp_id, v_batch_code, v_next_batch_no, 'QXL',
    coalesce(nullif(btrim(coalesce(p_pickup_window_label, '')), ''), 'Batch #' || v_next_batch_no),
    v_dispatched_at,
    nullif(btrim(coalesce(p_courier_name, '')), ''),
    nullif(btrim(coalesce(p_courier_phone, '')), ''),
    nullif(btrim(coalesce(p_partner_manifest_ref, '')), ''),
    v_sample_count, 'dispatched', p_actor_id
  )
  returning id into v_batch_id;

  update public.camp_lab_samples
  set
    batch_id = v_batch_id,
    sample_status = 'dispatched',
    dispatched_at = v_dispatched_at
  where camp_id = p_camp_id
    and id = any (p_sample_ids)
    and sample_status in ('drawn', 'batched');

  -- Strictly patient-safe timeline message (ZERO QXL branding!)
  v_entry := jsonb_build_object(
    'status', 'samples_in_lab',
    'at', to_char(v_dispatched_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'by', coalesce(nullif(btrim(coalesce(p_actor_name, '')), ''), 'Nivar Care Team'),
    'note', 'Your samples have been taken to our NABL-accredited partner lab for processing.'
  );

  update public.camp_registrations
  set
    status = 'samples_in_lab',
    lab_dispatched_at = v_dispatched_at,
    timeline = coalesce(timeline, '[]'::jsonb) || v_entry,
    version = version + 1
  where id = any (v_reg_ids)
    and status = 'blood_drawn';

  return jsonb_build_object(
    'batchId', v_batch_id,
    'batchCode', v_batch_code,
    'batchNumber', v_next_batch_no,
    'sampleCount', v_sample_count,
    'dispatchedAt', v_dispatched_at,
    'registrationIds', coalesce(to_jsonb(v_reg_ids), '[]'::jsonb)
  );
end $$;

revoke execute on function public.dispatch_camp_lab_batch(uuid, uuid[], text, text, text, text, uuid, text) from public, anon, authenticated;

-- 11h. Claim guest/walk-in camp registrations when user signs in with verified mobile
create or replace function public.claim_camp_registrations_for_user(p_user_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_phone text;
  v_customer_code text;
  v_updated int := 0;
begin
  select phone, customer_code into v_phone, v_customer_code
  from public.profiles
  where id = p_user_id and role = 'customer'::public.user_role;

  if v_phone is null or v_phone !~ '^[6-9][0-9]{9}$' then
    return 0;
  end if;

  update public.camp_registrations
  set
    account_user_id = p_user_id,
    customer_code = coalesce(v_customer_code, customer_code)
  where phone = v_phone
    and account_user_id is null;

  get diagnostics v_updated = row_count;
  return v_updated;
end $$;

revoke execute on function public.claim_camp_registrations_for_user(uuid) from public, anon, authenticated;

-- 11i. Comprehensive Zero-PHI Camp Analytics RPC (11 sections, zero 1,000-row PostgREST truncation)
create or replace function public.camp_analytics_summary(p_camp_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_camp record;
  v_quota_burn jsonb;
  v_funnel jsonb;
  v_slots jsonb;
  v_arrival_variance jsonb;
  v_consult_lift jsonb;
  v_package_mix jsonb;
  v_tower_penetration jsonb;
  v_source_attribution jsonb;
  v_lab_tat jsonb;
  v_health_vitals jsonb;
  v_comms jsonb;
  v_waitlist jsonb;
begin
  select c.*, s.name as society_name, s.total_units
  into v_camp
  from public.camps c
  join public.camp_societies s on s.id = c.society_id
  where c.id = p_camp_id;

  if not found then
    raise exception 'CAMP_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- 1. Free CBC quota burn + hourly cumulative
  with hourly as (
    select
      date_trunc('hour', timezone('Asia/Kolkata', created_at)) as hr_ist,
      count(*) filter (where free_cbc_granted and status not in ('cancelled', 'no_show'))::int as claimed_in_hr,
      count(*) filter (where status <> 'cancelled')::int as reg_in_hr
    from public.camp_registrations
    where camp_id = p_camp_id
    group by 1
  ), running as (
    select
      to_char(hr_ist, 'YYYY-MM-DD HH24:00') as hour,
      claimed_in_hr,
      reg_in_hr,
      sum(claimed_in_hr) over (order by hr_ist asc)::int as cumulative_claimed
    from hourly
  )
  select jsonb_build_object(
    'quota', v_camp.free_cbc_quota,
    'claimed', v_camp.free_cbc_claimed_count,
    'remaining', greatest(v_camp.free_cbc_quota - v_camp.free_cbc_claimed_count, 0),
    'pctUsed', case when v_camp.free_cbc_quota > 0 then round((v_camp.free_cbc_claimed_count::numeric / v_camp.free_cbc_quota) * 100, 1) else 0 end,
    'hourlySeries', coalesce((select jsonb_agg(jsonb_build_object('hour', hour, 'claimed', claimed_in_hr, 'registrations', reg_in_hr, 'cumulativeClaimed', cumulative_claimed) order by hour) from running), '[]'::jsonb)
  ) into v_quota_burn;

  -- 2. End-to-end funnel
  select jsonb_build_object(
    'totalRegistered', count(*) filter (where status <> 'cancelled')::int,
    'preRegistered', count(*) filter (where status <> 'cancelled' and not is_walk_in)::int,
    'walkIns', count(*) filter (where status <> 'cancelled' and is_walk_in)::int,
    'checkedIn', count(*) filter (where actual_checkin_at is not null or status in ('checked_in','vitals_done','doctor_consulted','blood_drawn','samples_in_lab','report_ready','completed'))::int,
    'vitalsDone', count(*) filter (where vitals_recorded_at is not null or status in ('vitals_done','doctor_consulted','blood_drawn','samples_in_lab','report_ready','completed'))::int,
    'doctorConsultRequested', count(*) filter (where status <> 'cancelled' and wants_pre_test_doctor_consult)::int,
    'doctorConsulted', count(*) filter (where consult_completed_at is not null or status = 'doctor_consulted')::int,
    'bloodDrawn', count(*) filter (where blood_drawn_at is not null or status in ('blood_drawn','samples_in_lab','report_ready','completed'))::int,
    'samplesInLab', count(*) filter (where lab_dispatched_at is not null or status in ('samples_in_lab','report_ready','completed'))::int,
    'reportReady', count(*) filter (where report_uploaded_at is not null or status in ('report_ready','completed'))::int,
    'reportViewed', count(*) filter (where report_viewed_at is not null)::int,
    'completed', count(*) filter (where status = 'completed')::int,
    'noShow', count(*) filter (where status = 'no_show')::int,
    'cancelled', count(*) filter (where status = 'cancelled')::int
  ) into v_funnel
  from public.camp_registrations
  where camp_id = p_camp_id;

  -- 3. Slot utilization & arrival variance
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'slotId', cs.id,
      'slotDate', to_char(cs.slot_date, 'YYYY-MM-DD'),
      'label', cs.label,
      'capacity', cs.capacity,
      'booked', cs.booked_count,
      'checkedIn', coalesce(r_agg.checked_in, 0),
      'noShow', coalesce(r_agg.no_show, 0),
      'utilizationPct', case when cs.capacity > 0 then round((cs.booked_count::numeric / cs.capacity) * 100, 1) else 0 end
    )
    order by cs.slot_date asc, cs.start_time asc
  ), '[]'::jsonb)
  into v_slots
  from public.camp_slots cs
  left join lateral (
    select
      count(*) filter (where r.actual_checkin_at is not null)::int as checked_in,
      count(*) filter (where r.status = 'no_show')::int as no_show
    from public.camp_registrations r
    where r.booked_slot_id = cs.id
  ) r_agg on true
  where cs.camp_id = p_camp_id;

  select jsonb_build_object(
    'sampleCount', count(*) filter (where arrival_variance_min is not null)::int,
    'earlyGt15Min', count(*) filter (where arrival_variance_min is not null and arrival_variance_min < -15)::int,
    'onTimeWithin15Min', count(*) filter (where arrival_variance_min is not null and arrival_variance_min between -15 and 15)::int,
    'lateGt15Min', count(*) filter (where arrival_variance_min is not null and arrival_variance_min > 15)::int,
    'earlyOverrideCount', count(*) filter (where early_arrival_override)::int,
    'avgVarianceMin', round(avg(arrival_variance_min) filter (where arrival_variance_min is not null)::numeric, 1)
  ) into v_arrival_variance
  from public.camp_registrations
  where camp_id = p_camp_id and status <> 'cancelled';

  -- 4. Pre-test doctor consult opt-in & upsell AOV lift
  with base as (
    select
      wants_pre_test_doctor_consult as opted_in,
      (consult_completed_at is not null) as consulted,
      total_amount,
      addon_amount,
      paid_amount
    from public.camp_registrations
    where camp_id = p_camp_id and status not in ('cancelled', 'no_show')
  ), agg as (
    select
      count(*)::int as total_active,
      count(*) filter (where opted_in)::int as opt_in_count,
      count(*) filter (where consulted)::int as consulted_count,
      count(*) filter (where consulted and total_amount > 0)::int as with_consult_paid_n,
      coalesce(sum(total_amount) filter (where consulted), 0)::bigint as with_consult_rev,
      coalesce(sum(addon_amount) filter (where consulted), 0)::bigint as with_consult_addon_rev,
      count(*) filter (where consulted and addon_amount > 0)::int as with_consult_addon_n,
      count(*) filter (where not consulted)::int as without_consult_n,
      count(*) filter (where not consulted and total_amount > 0)::int as without_consult_paid_n,
      coalesce(sum(total_amount) filter (where not consulted), 0)::bigint as without_consult_rev,
      count(*) filter (where not consulted and addon_amount > 0)::int as without_consult_addon_n
    from base
  )
  select jsonb_build_object(
    'optInCount', opt_in_count,
    'optInRatePct', case when total_active > 0 then round((opt_in_count::numeric / total_active) * 100, 1) else 0 end,
    'consultedCount', consulted_count,
    'withConsult', jsonb_build_object(
      'count', consulted_count,
      'paidCount', with_consult_paid_n,
      'totalRevenue', with_consult_rev,
      'addonRevenue', with_consult_addon_rev,
      'addonConversionPct', case when consulted_count > 0 then round((with_consult_addon_n::numeric / consulted_count) * 100, 1) else 0 end,
      'avgOrderValue', case when consulted_count > 0 then round(with_consult_rev::numeric / consulted_count) else 0 end
    ),
    'withoutConsult', jsonb_build_object(
      'count', without_consult_n,
      'paidCount', without_consult_paid_n,
      'totalRevenue', without_consult_rev,
      'addonConversionPct', case when without_consult_n > 0 then round((without_consult_addon_n::numeric / without_consult_n) * 100, 1) else 0 end,
      'avgOrderValue', case when without_consult_n > 0 then round(without_consult_rev::numeric / without_consult_n) else 0 end
    ),
    'aovLiftAmount',
      (case when consulted_count > 0 then round(with_consult_rev::numeric / consulted_count) else 0 end)
      - (case when without_consult_n > 0 then round(without_consult_rev::numeric / without_consult_n) else 0 end)
  ) into v_consult_lift
  from agg;

  -- 5. Subsidized package/test mix, revenue & internal margin
  with item_agg as (
    select
      i.catalog_item_id,
      i.item_code_snapshot as code,
      i.item_name_snapshot as name,
      i.item_type_snapshot as item_type,
      count(*)::int as units,
      count(*) filter (where i.added_via = 'pre_reg')::int as pre_reg_units,
      count(*) filter (where i.added_via = 'doctor_consult')::int as consult_addon_units,
      count(*) filter (where i.added_via in ('walk_in_desk', 'desk_upsell'))::int as desk_units,
      coalesce(sum(coalesce(i.custom_unit_price, i.unit_price_snapshot)), 0)::bigint as gross_rev,
      coalesce(sum(coalesce(m.partner_cost_price, 0)), 0)::bigint as partner_cogs
    from public.camp_registration_items i
    join public.camp_registrations r on r.id = i.registration_id
    left join public.camp_catalog_lab_mappings m on m.catalog_item_id = i.catalog_item_id
    where i.camp_id = p_camp_id
      and r.status not in ('cancelled', 'no_show')
    group by i.catalog_item_id, i.item_code_snapshot, i.item_name_snapshot, i.item_type_snapshot
  ), rev_totals as (
    select
      coalesce(sum(total_amount), 0)::bigint as total_booked_rev,
      coalesce(sum(paid_amount), 0)::bigint as total_collected_rev,
      count(*) filter (where total_amount > 0)::int as paid_orders,
      count(*) filter (where payment_method = 'upi')::int as upi_count,
      count(*) filter (where payment_method = 'cash')::int as cash_count,
      count(*) filter (where price_override_amount is not null)::int as price_overrides_count,
      coalesce(sum(greatest(greatest(original_total_amount, initial_amount + addon_amount) - total_amount, 0)), 0)::bigint as total_discount_granted
    from public.camp_registrations
    where camp_id = p_camp_id and status not in ('cancelled', 'no_show')
  )
  select jsonb_build_object(
    'totalGrossRevenue', rt.total_booked_rev,
    'totalCollectedRevenue', rt.total_collected_rev,
    'pendingCollection', greatest(rt.total_booked_rev - rt.total_collected_rev, 0),
    'paidOrderCount', rt.paid_orders,
    'avgPaidTicket', case when rt.paid_orders > 0 then round(rt.total_booked_rev::numeric / rt.paid_orders) else 0 end,
    'upiCount', rt.upi_count,
    'cashCount', rt.cash_count,
    'priceOverridesCount', rt.price_overrides_count,
    'totalDiscountGranted', rt.total_discount_granted,
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'catalogItemId', catalog_item_id,
          'code', code,
          'name', name,
          'itemType', item_type,
          'units', units,
          'preRegUnits', pre_reg_units,
          'consultAddonUnits', consult_addon_units,
          'deskUnits', desk_units,
          'grossRevenue', gross_rev,
          'partnerCogs', partner_cogs,
          'netMargin', gross_rev - partner_cogs
        )
        order by gross_rev desc, units desc
      )
      from item_agg
    ), '[]'::jsonb)
  ) into v_package_mix
  from rev_totals rt;

  -- 6. Tower / Block / Flat Penetration (with k-anonymity flag for RWA exports)
  with tower_agg as (
    select
      coalesce(nullif(btrim(tower_block), ''), 'Unspecified') as tower,
      count(*)::int as registrations,
      count(distinct nullif(lower(btrim(flat_number)), ''))::int as unique_flats,
      count(*) filter (where actual_checkin_at is not null)::int as checked_in,
      coalesce(sum(total_amount), 0)::bigint as revenue
    from public.camp_registrations
    where camp_id = p_camp_id and status <> 'cancelled'
    group by 1
  ), total_flats as (
    select count(distinct lower(btrim(tower_block)) || '|' || lower(btrim(flat_number)))::int as unique_units
    from public.camp_registrations
    where camp_id = p_camp_id
      and status <> 'cancelled'
      and nullif(btrim(flat_number), '') is not null
  )
  select jsonb_build_object(
    'totalUnits', v_camp.total_units,
    'uniqueFlatsRegistered', tf.unique_units,
    'penetrationPct', case when v_camp.total_units is not null and v_camp.total_units > 0 then round((tf.unique_units::numeric / v_camp.total_units) * 100, 1) else null end,
    'byTower', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'tower', tower,
          'registrations', registrations,
          'uniqueFlats', unique_flats,
          'checkedIn', checked_in,
          'revenue', revenue,
          'rwaSafe', registrations >= 3
        )
        order by registrations desc, tower asc
      )
      from tower_agg
    ), '[]'::jsonb)
  ) into v_tower_penetration
  from total_flats tf;

  -- 7. Acquisition Source / UTM Attribution
  with src_agg as (
    select
      coalesce(nullif(btrim(utm_source), ''), nullif(btrim(source), ''), 'direct') as channel,
      count(*)::int as registrations,
      count(*) filter (where actual_checkin_at is not null)::int as checked_in,
      coalesce(sum(total_amount), 0)::bigint as revenue
    from public.camp_registrations
    where camp_id = p_camp_id and status <> 'cancelled'
    group by 1
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'channel', channel,
      'registrations', registrations,
      'checkedIn', checked_in,
      'showUpRatePct', case when registrations > 0 then round((checked_in::numeric / registrations) * 100, 1) else 0 end,
      'revenue', revenue,
      'avgOrderValue', case when registrations > 0 then round(revenue::numeric / registrations) else 0 end
    )
    order by registrations desc
  ), '[]'::jsonb)
  into v_source_attribution
  from src_agg;

  -- 8. Internal Lab TAT (Draw -> Dispatch -> Report Upload)
  with tat as (
    select
      extract(epoch from (dispatched_at - drawn_at)) / 60.0 as draw_to_dispatch_min,
      extract(epoch from (report_uploaded_at - dispatched_at)) / 3600.0 as dispatch_to_report_hr,
      extract(epoch from (report_uploaded_at - drawn_at)) / 3600.0 as draw_to_report_hr,
      sample_status,
      drawn_at
    from public.camp_lab_samples
    where camp_id = p_camp_id
  )
  select jsonb_build_object(
    'batchCount', (select count(*)::int from public.camp_lab_batches where camp_id = p_camp_id),
    'pendingPickupCount', count(*) filter (where sample_status in ('drawn', 'batched'))::int,
    'awaitingReportCount', count(*) filter (where sample_status in ('dispatched', 'received_at_lab'))::int,
    'medianDrawToDispatchMin', round((percentile_cont(0.5) within group (order by draw_to_dispatch_min))::numeric, 1),
    'p90DrawToDispatchMin', round((percentile_cont(0.9) within group (order by draw_to_dispatch_min))::numeric, 1),
    'medianDispatchToReportHours', round((percentile_cont(0.5) within group (order by dispatch_to_report_hr))::numeric, 1),
    'medianDrawToReportHours', round((percentile_cont(0.5) within group (order by draw_to_report_hr))::numeric, 1),
    'p90DrawToReportHours', round((percentile_cont(0.9) within group (order by draw_to_report_hr))::numeric, 1),
    'sla24hBreachCount', count(*) filter (
      where (draw_to_report_hr is not null and draw_to_report_hr > 24)
         or (sample_status in ('drawn','batched','dispatched','received_at_lab') and drawn_at < now() - interval '24 hours')
    )::int
  ) into v_lab_tat
  from tat;

  -- 9. Anonymized Society Health Vitals Summary (RWA-safe, zero PII)
  select jsonb_build_object(
    'screenedCount', count(*)::int,
    'vitalsOnlyCount', (
      select count(*)::int
      from public.camp_registrations r
      where r.camp_id = p_camp_id
        and r.status not in ('cancelled', 'no_show')
        and r.free_cbc_granted = false
        and not exists (
          select 1 from public.camp_registration_items ri
          where ri.registration_id = r.id
            and ri.item_type_snapshot in ('free_lab', 'subsidized_test', 'subsidized_package')
        )
    ),
    'redFlagsTriaged', count(*) filter (where has_red_flag)::int,
    'avgBpSystolic', round(avg(bp_systolic) filter (where bp_systolic is not null)::numeric, 1),
    'avgBpDiastolic', round(avg(bp_diastolic) filter (where bp_diastolic is not null)::numeric, 1),
    'avgSpo2', round(avg(spo2) filter (where spo2 is not null)::numeric, 1),
    'bpBuckets', jsonb_build_object(
      'normal', count(*) filter (where bp_risk_bucket = 'normal')::int,
      'elevated', count(*) filter (where bp_risk_bucket = 'elevated')::int,
      'stage1', count(*) filter (where bp_risk_bucket = 'stage1')::int,
      'stage2', count(*) filter (where bp_risk_bucket = 'stage2')::int,
      'crisis', count(*) filter (where bp_risk_bucket = 'crisis')::int
    ),
    'sugarBuckets', jsonb_build_object(
      'low', count(*) filter (where sugar_risk_bucket = 'low')::int,
      'normal', count(*) filter (where sugar_risk_bucket = 'normal')::int,
      'prediabetic', count(*) filter (where sugar_risk_bucket = 'prediabetic')::int,
      'elevated', count(*) filter (where sugar_risk_bucket = 'elevated')::int,
      'diabeticRange', count(*) filter (where sugar_risk_bucket = 'diabetic_range')::int,
      'critical', count(*) filter (where sugar_risk_bucket = 'critical')::int
    ),
    'spo2Buckets', jsonb_build_object(
      'normal', count(*) filter (where spo2_risk_bucket = 'normal')::int,
      'borderline', count(*) filter (where spo2_risk_bucket = 'borderline')::int,
      'hypoxic', count(*) filter (where spo2_risk_bucket = 'hypoxic')::int
    ),
    'bmiBuckets', jsonb_build_object(
      'underweight', count(*) filter (where bmi_risk_bucket = 'underweight')::int,
      'normal', count(*) filter (where bmi_risk_bucket = 'normal')::int,
      'overweight', count(*) filter (where bmi_risk_bucket = 'overweight')::int,
      'obese', count(*) filter (where bmi_risk_bucket = 'obese')::int
    )
  ) into v_health_vitals
  from public.camp_vitals
  where camp_id = p_camp_id;

  -- 10. Comms delivery & WhatsApp engagement
  with logs as (
    select
      count(*) filter (where channel = 'email' and status = 'sent')::int as email_sent,
      count(*) filter (where channel = 'email' and status = 'failed')::int as email_failed,
      count(*) filter (where channel = 'whatsapp' and status in ('sent','delivered','read'))::int as wa_sent,
      count(*) filter (where channel = 'whatsapp' and status in ('delivered','read'))::int as wa_delivered,
      count(*) filter (where channel = 'whatsapp' and status = 'read')::int as wa_read,
      count(*) filter (where channel = 'whatsapp' and status = 'failed')::int as wa_failed
    from public.notification_logs
    where camp_id = p_camp_id
  ), wa as (
    select
      count(*) filter (where direction = 'inbound')::int as inbound_count,
      count(distinct phone) filter (where direction = 'inbound')::int as unique_repliers,
      count(distinct phone) filter (where direction = 'outbound')::int as unique_outbound_phones,
      count(*) filter (where direction = 'inbound' and read_by_admin_at is null)::int as unread_inbound
    from public.whatsapp_messages
    where camp_id = p_camp_id
  )
  select jsonb_build_object(
    'emailSent', logs.email_sent,
    'emailFailed', logs.email_failed,
    'whatsappSent', logs.wa_sent,
    'whatsappDelivered', logs.wa_delivered,
    'whatsappRead', logs.wa_read,
    'whatsappFailed', logs.wa_failed,
    'whatsappInboundMessages', wa.inbound_count,
    'whatsappUniqueRepliers', wa.unique_repliers,
    'whatsappUnreadInbound', wa.unread_inbound,
    'whatsappResponseRatePct', case when wa.unique_outbound_phones > 0 then round((wa.unique_repliers::numeric / wa.unique_outbound_phones) * 100, 1) else 0 end
  ) into v_comms
  from logs, wa;

  -- 11. Post-camp Home-Visit Launch Waitlist Demand
  with interest_counts as (
    select interest, count(*)::int as cnt
    from public.camp_registrations r,
    lateral unnest(r.home_visit_interests) as interest
    where r.camp_id = p_camp_id
      and r.status <> 'cancelled'
      and r.wants_home_visit_launch_notify = true
    group by interest
  ), wl as (
    select
      count(*) filter (where status <> 'cancelled')::int as total_active,
      count(*) filter (where status <> 'cancelled' and wants_home_visit_launch_notify)::int as interested_count
    from public.camp_registrations
    where camp_id = p_camp_id
  )
  select jsonb_build_object(
    'interestedCount', wl.interested_count,
    'interestedPct', case when wl.total_active > 0 then round((wl.interested_count::numeric / wl.total_active) * 100, 1) else 0 end,
    'syncedLeadCount', (select count(*)::int from public.leads where source_camp_id = p_camp_id),
    'byInterest', coalesce((select jsonb_agg(jsonb_build_object('interest', interest, 'count', cnt) order by cnt desc) from interest_counts), '[]'::jsonb)
  ) into v_waitlist
  from wl;

  return jsonb_build_object(
    'camp', jsonb_build_object(
      'id', v_camp.id,
      'slug', v_camp.slug,
      'title', v_camp.title,
      'societyName', v_camp.society_name,
      'campDate', to_char(v_camp.camp_date, 'YYYY-MM-DD'),
      'status', v_camp.status
    ),
    'quotaBurn', v_quota_burn,
    'funnel', v_funnel,
    'slots', v_slots,
    'arrivalVariance', v_arrival_variance,
    'consultLift', v_consult_lift,
    'packageMix', v_package_mix,
    'towerPenetration', v_tower_penetration,
    'sourceAttribution', v_source_attribution,
    'labTat', v_lab_tat,
    'healthVitals', v_health_vitals,
    'comms', v_comms,
    'waitlistDemand', v_waitlist
  );
end $$;

revoke execute on function public.camp_analytics_summary(uuid) from public, anon, authenticated;

-- 11j. Admin WhatsApp Inbox Threads RPC (grouped by phone with unread badge & camp booking context)
create or replace function public.admin_whatsapp_inbox_threads(
  p_camp_id uuid default null,
  p_search text default null,
  p_limit int default 50,
  p_offset int default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_limit int := greatest(1, least(coalesce(p_limit, 50), 200));
  v_offset int := greatest(0, coalesce(p_offset, 0));
  v_result jsonb;
begin
  with scoped_msgs as (
    select *
    from public.whatsapp_messages
    where p_camp_id is null or camp_id = p_camp_id
  ), per_phone as (
    select
      phone,
      count(*)::int as message_count,
      count(*) filter (where direction = 'inbound' and read_by_admin_at is null)::int as unread_count,
      max(created_at) as last_message_at,
      max(created_at) filter (where direction = 'inbound') as last_inbound_at
    from scoped_msgs
    group by phone
  ), enriched as (
    select
      pp.phone,
      pp.message_count,
      pp.unread_count,
      pp.last_message_at,
      pp.last_inbound_at,
      (pp.last_inbound_at is not null and pp.last_inbound_at > now() - interval '24 hours') as within_24h_window,
      lm.direction as last_direction,
      lm.status as last_status,
      lm.message_type as last_message_type,
      lm.template_name as last_template_name,
      coalesce(nullif(lm.body_text, ''), lm.body_preview, '') as last_preview,
      prof.id as profile_id,
      prof.name as profile_name,
      prof.customer_code as profile_customer_code,
      reg.id as camp_registration_id,
      reg.camp_id as camp_id,
      reg.booking_code as camp_booking_code,
      reg.patient_name as camp_patient_name,
      reg.status as camp_status,
      reg.tower_block as camp_tower_block,
      reg.flat_number as camp_flat_number
    from per_phone pp
    left join lateral (
      select m.direction, m.status, m.message_type, m.template_name, m.body_text, m.body_preview
      from scoped_msgs m
      where m.phone = pp.phone
      order by m.created_at desc, m.id desc
      limit 1
    ) lm on true
    left join public.profiles prof on prof.phone = pp.phone and prof.role = 'customer'::public.user_role
    left join lateral (
      select r.id, r.camp_id, r.booking_code, r.patient_name, r.status, r.tower_block, r.flat_number
      from public.camp_registrations r
      where r.phone = pp.phone
        and (p_camp_id is null or r.camp_id = p_camp_id)
      order by r.created_at desc
      limit 1
    ) reg on true
    where v_term is null
       or pp.phone ilike '%' || v_term || '%'
       or lower(coalesce(prof.name, '')) ilike '%' || v_term || '%'
       or lower(coalesce(reg.patient_name, '')) ilike '%' || v_term || '%'
       or lower(coalesce(reg.booking_code, '')) ilike '%' || v_term || '%'
       or lower(coalesce(reg.flat_number, '')) ilike '%' || v_term || '%'
  ), total_unread as (
    select coalesce(sum(unread_count), 0)::int as cnt from enriched
  ), paged as (
    select *
    from enriched
    order by (unread_count > 0) desc, last_message_at desc
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'totalThreads', (select count(*)::int from enriched),
    'totalUnread', (select cnt from total_unread),
    'threads', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'phone', phone,
          'displayName', coalesce(nullif(camp_patient_name, ''), nullif(profile_name, ''), '+91 ' || phone),
          'customerCode', profile_customer_code,
          'profileId', profile_id,
          'messageCount', message_count,
          'unreadCount', unread_count,
          'lastMessageAt', last_message_at,
          'lastInboundAt', last_inbound_at,
          'within24hWindow', within_24h_window,
          'lastDirection', last_direction,
          'lastStatus', last_status,
          'lastMessageType', last_message_type,
          'lastTemplateName', last_template_name,
          'lastPreview', left(last_preview, 180),
          'campRegistration', case when camp_registration_id is not null then jsonb_build_object(
            'id', camp_registration_id,
            'campId', camp_id,
            'bookingCode', camp_booking_code,
            'status', camp_status,
            'towerBlock', camp_tower_block,
            'flatNumber', camp_flat_number
          ) else null end
        )
        order by (unread_count > 0) desc, last_message_at desc
      )
      from paged
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end $$;

revoke execute on function public.admin_whatsapp_inbox_threads(uuid, text, int, int) from public, anon, authenticated;

-- 11k. Safe cleanup RPC for seed/tests (explicit WHERE true for PostgREST safeupdate)
create or replace function public.purge_camp_data_for_cleanup(p_camp_ids uuid[] default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_camp_ids is null then
    delete from public.camp_report_access_tokens where true;
    delete from public.camp_reports where true;
    delete from public.camp_lab_samples where true;
    delete from public.camp_lab_batches where true;
    delete from public.camp_consultations where true;
    delete from public.camp_vitals where true;
    delete from public.camp_registration_items where true;
    delete from public.whatsapp_messages where camp_id is not null or camp_registration_id is not null;
    delete from public.notification_logs where camp_id is not null or camp_registration_id is not null;
    delete from public.camp_registrations where true;
    update public.camp_slots set booked_count = 0 where true;
    update public.camps set free_cbc_claimed_count = 0, last_booking_seq = 0 where true;
  else
    delete from public.camp_report_access_tokens
      where registration_id in (select id from public.camp_registrations where camp_id = any (p_camp_ids));
    delete from public.camp_reports where camp_id = any (p_camp_ids);
    delete from public.camp_lab_samples where camp_id = any (p_camp_ids);
    delete from public.camp_lab_batches where camp_id = any (p_camp_ids);
    delete from public.camp_consultations where camp_id = any (p_camp_ids);
    delete from public.camp_vitals where camp_id = any (p_camp_ids);
    delete from public.camp_registration_items where camp_id = any (p_camp_ids);
    delete from public.whatsapp_messages where camp_id = any (p_camp_ids);
    delete from public.notification_logs where camp_id = any (p_camp_ids);
    delete from public.camp_registrations where camp_id = any (p_camp_ids);
    update public.camp_slots set booked_count = 0 where camp_id = any (p_camp_ids);
    update public.camps set free_cbc_claimed_count = 0, last_booking_seq = 0 where id = any (p_camp_ids);
  end if;
end $$;

revoke execute on function public.purge_camp_data_for_cleanup(uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 12. Canonical Production Seed: Salarpuria Sanctity Pilot Camp & Catalog
--     (100% idempotent — safe across reruns; pricing DB-driven & admin-editable)
-- ---------------------------------------------------------------------------
do $$
declare
  v_society_id uuid;
  v_camp_id uuid;
  v_zone_id uuid;
  v_item_id uuid;
begin
  select id into v_zone_id from public.service_zones where slug = 'bellandur-border' limit 1;

  insert into public.camp_societies (
    slug, code, name, locality, city, pincode, zone_id, address_line, towers, total_units, is_active
  ) values (
    'salarpuria-sanctity',
    'SS',
    'Salarpuria Sanctity',
    'Sarjapur Road, Kaikondrahalli',
    'Bengaluru',
    '560035',
    v_zone_id,
    'Salarpuria Sanctity, Sarjapur Main Road, Kaikondrahalli, Bengaluru 560035',
    array['Tower A', 'Tower B', 'Tower C', 'Tower D', 'Tower E', 'Tower F'],
    420,
    true
  )
  on conflict (slug) do nothing;

  select id into v_society_id from public.camp_societies where slug = 'salarpuria-sanctity';

  insert into public.camp_society_internal (society_id, internal_notes)
  values (v_society_id, 'Pilot society health camp launch for Salarpuria Sanctity residents.')
  on conflict (society_id) do nothing;

  insert into public.camps (
    society_id, slug, booking_code_prefix, title, subtitle, mission_statement, venue,
    camp_date, date_tbd, start_time, end_time, slot_interval_minutes, default_slot_capacity,
    free_cbc_quota, one_free_cbc_per_phone, allow_multi_family_members,
    pre_test_consult_enabled, pricing_status, pricing_banner_note, status, is_featured_pilot,
    public_metadata
  ) values (
    v_society_id,
    'salarpuria-sanctity',
    'NV-SS',
    'Salarpuria Sanctity Health Camp',
    'Free 5-Parameter Vitals, Free ECG (Worth ₹399), Free CBC (First 100 Residents) & Subsidized NABL Diagnostics',
    'Bringing calm, hospital-grade preventive screening right to your apartment clubhouse — with KSNC registered nurses, sterile single-use kits, free on-site Smart ECG (worth ₹399), free live doctor consultation, and heavily subsidized NABL blood tests.',
    'Clubhouse Courtyard · Salarpuria Sanctity, Sarjapur Road',
    date '2026-12-06',
    false,
    time '07:00',
    time '17:00',
    30,
    5,
    100,
    true,
    false,
    true,
    'finalized',
    'Official Salarpuria Sanctity Camp Rates — Pay at Camp Desk (UPI / Cash)',
    'open',
    true,
    jsonb_build_object(
      'fastingRequiredNote', '8–10 hrs overnight fasting needed for FBS, Iron Profile, Lipid Profile & Health Packages (plain water allowed; avoid tea, coffee & food).',
      'noFastingNote', 'Had breakfast? Free 5-Parameter Vitals, Free ECG (worth ₹399), Free CBC, Uric Acid, HbA1c, Thyroid, LFT, KFT, Vit B12 & Vit D need no fasting.',
      'slotQueueNote', 'Slots are mainly for queue management to keep wait times under 10 mins — if you arrive early and the desk is free, we will happily take you right away!',
      'trustPillars', jsonb_build_array(
        jsonb_build_object('title', 'NABL-Accredited Partner Labs', 'sub', 'Verified diagnostic accuracy'),
        jsonb_build_object('title', 'KSNC Registered Nurses', 'sub', 'Sterile single-use kits & Free Smart ECG'),
        jsonb_build_object('title', 'Digital Reports in 12–24 hrs', 'sub', 'Secure link on WhatsApp & Nivar App'),
        jsonb_build_object('title', 'KMC Doctor Review Available', 'sub', 'Free pre-test clinical guidance')
      )
    )
  )
  on conflict (slug) do update set
    camp_date = excluded.camp_date,
    date_tbd = excluded.date_tbd,
    subtitle = excluded.subtitle,
    mission_statement = excluded.mission_statement,
    pricing_status = excluded.pricing_status,
    pricing_banner_note = excluded.pricing_banner_note,
    public_metadata = excluded.public_metadata;

  select id into v_camp_id from public.camps where slug = 'salarpuria-sanctity';

  -- Generate 20 x 30-min slots (07:00 AM - 05:00 PM, capacity 5 each = 100 pre-reg slots)
  perform public.generate_camp_slots(v_camp_id, date '2026-12-06', time '07:00', time '17:00', 30, 5);

  -- Seed Official Finalized Salarpuria Sanctity Pricing Card:
  -- Free 5-Parameter Vitals + Free CBC + 5 Health Packages + 10 Paid Individual Tests + Free On-Site ECG (Worth ₹399)
  with seed_items (
    code, item_type, name, subtitle, description, included_tests,
    requires_fasting, fasting_hours, camp_price, mrp_price,
    is_free, is_featured, badge_text, icon, sort_order,
    qxl_code, qxl_name, tubes, cogs
  ) as (
    values
      ('FREE_VITALS', 'free_vital', 'Basic Vitals Check', 'BP · SpO₂ · Instant Sugar · Weight · Height & BMI',
       'Full 5-parameter preventive bedside vitals check performed with utmost hygiene and sealed single-use sterile lancets by KSNC registered nurses.',
       array['Blood Pressure', 'SpO2', 'Instant Blood Sugar (Glucometer)', 'Weight (kg)', 'Height (cm) & Auto BMI'],
       false, null::int, 0, 299, true, true, 'FREE FOR ALL RESIDENTS', 'pulse-monitor', 1,
       '', '', array[]::text[], 0),

      ('FREE_CBC', 'free_lab', 'Complete Blood Count (CBC)', 'Hemoglobin, RBC, WBC & Platelets · No fasting needed',
       'First 100 residents get a complimentary NABL-accredited Complete Blood Count (1 free CBC per mobile number).',
       array['Hemoglobin', 'RBC', 'WBC', 'Platelets', 'PCV / MCV / MCH'],
       false, null::int, 0, 350, true, true, 'FREE · FIRST 100 FCFS', 'blood-vial', 2,
       'QXL-CBC', 'Complete Blood Count (CBC)', array['EDTA'], 90),

      -- 5 Official Finalized Health Packages
      ('PKG_HEART_HEALTH', 'subsidized_package', 'Heart Health', 'Lipid Profile · HbA1c',
       'Includes Free 5-Parameter Vitals + Free CBC along with Lipid Profile & HbA1c (individual sum ₹448).',
       array['CBC (Free)', 'Lipid Profile', 'HbA1c'],
       true, 10, 399, 448, false, false, 'Save ₹49', 'heart-ecg', 10,
       'QXL-PKG-HEART', 'Heart Health Panel (Lipid + HbA1c)', array['EDTA', 'SST'], 220),

      ('PKG_DIABETES_CARE', 'subsidized_package', 'Diabetes Care', 'HbA1c · Fasting Blood Sugar (FBS) · KFT',
       'Includes Free 5-Parameter Vitals + Free CBC along with 3-month sugar control & kidney screening (individual sum ₹677).',
       array['CBC (Free)', 'HbA1c', 'Fasting Blood Sugar (FBS)', 'Kidney Function Test (KFT)'],
       true, 10, 549, 677, false, false, 'Save ₹128', 'glucometer', 11,
       'QXL-PKG-DIAB', 'Diabetes Care Panel (HbA1c + FBS + KFT)', array['EDTA', 'Fluoride', 'SST'], 290),

      ('PKG_BASIC_HEALTH', 'subsidized_package', 'Basic Health Check', 'CBC · HbA1c · Lipid Profile · LFT · KFT',
       'Comprehensive preventive organ & metabolic check including Free Vitals + Free CBC (individual sum ₹1,146).',
       array['CBC (Free)', 'HbA1c', 'Lipid Profile', 'Liver Function Test (LFT)', 'Kidney Function Test (KFT)'],
       true, 10, 899, 1146, false, false, 'Save ₹247', 'stethoscope', 12,
       'QXL-PKG-BASIC', 'Basic Health Check (CBC + HbA1c + Lipid + LFT + KFT)', array['EDTA', 'SST'], 450),

      ('PKG_ENERGY_VITALITY', 'subsidized_package', 'Energy and Vitality Check', 'CBC · Thyroid · Iron Profile · Vitamin D · Vitamin B12',
       'Ideal for fatigue, hair fall & vitamin deficiency screening. Includes Free Vitals + Free CBC (individual sum ₹1,396).',
       array['CBC (Free)', 'Thyroid Profile (T3, T4, TSH)', 'Iron Profile (Basic, without Ferritin)', '25-Hydroxy Vitamin D (25-OH)', 'Vitamin B12'],
       true, 10, 1199, 1396, false, false, 'Save ₹197', 'biomarker-sun', 13,
       'QXL-PKG-ENERGY', 'Energy and Vitality (CBC + TFT + Iron Basic + Vit D + B12)', array['EDTA', 'SST'], 640),

      ('PKG_COMPLETE_WELLNESS', 'subsidized_package', 'Complete Package', 'CBC · HbA1c · Lipid Profile · LFT · KFT · Thyroid · Vitamin D · Vitamin B12',
       'Our most thorough annual preventive check-up panel including Free Vitals + Free CBC (individual sum ₹2,143).',
       array['CBC (Free)', 'HbA1c', 'Lipid Profile', 'Liver Function Test (LFT)', 'Kidney Function Test (KFT)', 'Thyroid Profile (T3, T4, TSH)', '25-Hydroxy Vitamin D (25-OH)', 'Vitamin B12'],
       true, 10, 1549, 2143, false, true, 'Best Value · Save ₹594', 'diagnostic-shield', 14,
       'QXL-PKG-COMPLETE', 'Complete Package (CBC+HbA1c+Lipid+LFT+KFT+TFT+VitD+B12)', array['EDTA', 'SST'], 820),

      -- 10 Official Finalized Individual Blood Tests + Free On-Site ECG (exact card order)
      ('TEST_FBS', 'subsidized_test', 'Fasting Blood Sugar (FBS)', 'Venous Lab Glucose', '8 hrs overnight fasting needed.', array['Fasting Blood Sugar'], true, 8, 79, 120, false, false, null, 'test-tube', 21, 'QXL-FBS', 'Glucose Fasting (Plasma)', array['Fluoride'], 35),
      ('TEST_URIC_ACID', 'subsidized_test', 'Serum Uric Acid', 'Joint & Metabolic Screen', 'No fasting required.', array['Serum Uric Acid'], false, null::int, 79, 180, false, false, null, 'test-tube', 22, 'QXL-URIC', 'Serum Uric Acid', array['SST'], 40),
      ('TEST_HBA1C', 'subsidized_test', 'Glycated Haemoglobin (HbA1c)', '3-Month Avg. Blood Sugar', 'No fasting required.', array['HbA1c'], false, null::int, 199, 450, false, false, null, 'test-tube', 23, 'QXL-HBA1C', 'HbA1c (HPLC)', array['EDTA'], 110),
      ('TEST_THYROID', 'subsidized_test', 'Thyroid Profile (T3, T4, TSH)', 'Complete Thyroid Panel', 'No fasting required.', array['Total T3', 'Total T4', 'TSH'], false, null::int, 199, 400, false, false, null, 'test-tube', 24, 'QXL-TFT', 'Thyroid Profile (T3, T4, TSH)', array['SST'], 105),
      ('TEST_LIPID', 'subsidized_test', 'Lipid Profile', 'Cholesterol & Triglycerides', '10 hrs overnight fasting needed.', array['Total Cholesterol', 'HDL', 'LDL', 'Triglycerides'], true, 10, 249, 450, false, false, null, 'test-tube', 25, 'QXL-LIPID', 'Lipid Profile', array['SST'], 115),
      ('TEST_LFT', 'subsidized_test', 'Liver Function Test (LFT)', 'Bilirubin, SGOT, SGPT & Proteins', 'No fasting required.', array['Bilirubin', 'SGOT', 'SGPT', 'ALP', 'Albumin'], false, null::int, 299, 600, false, false, null, 'test-tube', 26, 'QXL-LFT', 'Liver Function Test (LFT)', array['SST'], 135),
      ('TEST_IRON', 'subsidized_test', 'Iron Profile (Basic, without Ferritin)', 'Serum Iron, TIBC & Saturation', '8 hrs overnight fasting needed.', array['Serum Iron', 'TIBC', 'Transferrin Saturation'], true, 8, 399, 750, false, false, null, 'test-tube', 27, 'QXL-IRON', 'Iron Studies Basic (Iron + TIBC)', array['SST'], 190),
      ('TEST_KFT', 'subsidized_test', 'Kidney Function Test (KFT)', 'Creatinine, Urea & Electrolytes', 'No fasting required.', array['Creatinine', 'Urea', 'BUN', 'Uric Acid', 'Electrolytes'], false, null::int, 399, 650, false, false, null, 'test-tube', 28, 'QXL-KFT', 'Kidney Function Test (KFT)', array['SST'], 165),
      ('TEST_VIT_B12', 'subsidized_test', 'Vitamin B12', 'Nerve & Energy Marker', 'No fasting required.', array['Vitamin B12'], false, null::int, 399, 850, false, false, null, 'test-tube', 29, 'QXL-B12', 'Vitamin B12', array['SST'], 195),
      ('TEST_VIT_D', 'subsidized_test', '25-Hydroxy Vitamin D (25-OH)', 'Bone & Immunity Marker', 'No fasting required.', array['25-OH Vitamin D'], false, null::int, 399, 1100, false, false, null, 'test-tube', 30, 'QXL-VITD', '25-Hydroxy Vitamin D', array['SST'], 210),

      -- Free On-Site Smart ECG (performed at canopy by KSNC nurse; no blood draw / no lab handoff)
      ('FREE_ECG', 'free_vital', 'Electrocardiogram (ECG)', 'On-site 12-lead Smart ECG by KSNC nurse · Worth ₹399',
       'Complimentary on-site 12-lead Smart ECG screening performed at our society canopy by KSNC registered nurses (worth ₹399). No fasting or blood draw required.',
       array['12-Lead Smart ECG', 'Heart Rhythm & Rate Assessment'],
       false, null::int, 0, 399, true, true, 'FREE · Worth ₹399', 'heart-ecg', 120,
       '', '', array[]::text[], 0)
  )
  insert into public.camp_catalog_items (
    camp_id, code, item_type, name, subtitle, description, included_tests,
    requires_fasting, fasting_hours, camp_price, mrp_price,
    is_free, is_featured, badge_text, icon, sort_order, is_active
  )
  select
    v_camp_id, code, item_type, name, subtitle, description, included_tests,
    requires_fasting, fasting_hours, camp_price, mrp_price,
    is_free, is_featured, badge_text, icon, sort_order, true
  from seed_items
  on conflict (camp_id, code) do update set
    item_type = excluded.item_type,
    name = excluded.name,
    subtitle = excluded.subtitle,
    description = excluded.description,
    included_tests = excluded.included_tests,
    requires_fasting = excluded.requires_fasting,
    fasting_hours = excluded.fasting_hours,
    camp_price = excluded.camp_price,
    mrp_price = excluded.mrp_price,
    is_free = excluded.is_free,
    is_featured = excluded.is_featured,
    badge_text = excluded.badge_text,
    icon = excluded.icon,
    sort_order = excluded.sort_order,
    is_active = excluded.is_active;

  -- Seed internal QXL mappings strictly into admin-only table (excludes on-site free_vital items like FREE_VITALS & FREE_ECG)
  for v_item_id in
    select id from public.camp_catalog_items where camp_id = v_camp_id and item_type <> 'free_vital'
  loop
    insert into public.camp_catalog_lab_mappings (
      catalog_item_id, lab_partner, qxl_test_code, qxl_test_name, sample_tube_types, partner_cost_price
    )
    select
      ci.id,
      'QXL',
      case ci.code
        when 'FREE_CBC' then 'QXL-CBC'
        when 'PKG_HEART_HEALTH' then 'QXL-PKG-HEART'
        when 'PKG_DIABETES_CARE' then 'QXL-PKG-DIAB'
        when 'PKG_BASIC_HEALTH' then 'QXL-PKG-BASIC'
        when 'PKG_ENERGY_VITALITY' then 'QXL-PKG-ENERGY'
        when 'PKG_COMPLETE_WELLNESS' then 'QXL-PKG-COMPLETE'
        when 'TEST_HBA1C' then 'QXL-HBA1C'
        when 'TEST_FBS' then 'QXL-FBS'
        when 'TEST_LIPID' then 'QXL-LIPID'
        when 'TEST_THYROID' then 'QXL-TFT'
        when 'TEST_VIT_D' then 'QXL-VITD'
        when 'TEST_VIT_B12' then 'QXL-B12'
        when 'TEST_IRON' then 'QXL-IRON'
        when 'TEST_LFT' then 'QXL-LFT'
        when 'TEST_KFT' then 'QXL-KFT'
        when 'TEST_URIC_ACID' then 'QXL-URIC'
        else 'QXL-' || ci.code
      end,
      ci.name,
      case ci.code
        when 'FREE_CBC' then array['EDTA']
        when 'TEST_HBA1C' then array['EDTA']
        when 'TEST_FBS' then array['Fluoride']
        when 'PKG_DIABETES_CARE' then array['EDTA', 'Fluoride', 'SST']
        when 'PKG_HEART_HEALTH' then array['EDTA', 'SST']
        when 'PKG_BASIC_HEALTH' then array['EDTA', 'SST']
        when 'PKG_ENERGY_VITALITY' then array['EDTA', 'SST']
        when 'PKG_COMPLETE_WELLNESS' then array['EDTA', 'SST']
        else array['SST']
      end,
      case ci.code
        when 'FREE_CBC' then 90
        when 'PKG_HEART_HEALTH' then 220
        when 'PKG_DIABETES_CARE' then 290
        when 'PKG_BASIC_HEALTH' then 450
        when 'PKG_ENERGY_VITALITY' then 640
        when 'PKG_COMPLETE_WELLNESS' then 820
        when 'TEST_HBA1C' then 110
        when 'TEST_FBS' then 35
        when 'TEST_LIPID' then 115
        when 'TEST_THYROID' then 105
        when 'TEST_VIT_D' then 210
        when 'TEST_VIT_B12' then 195
        when 'TEST_IRON' then 190
        when 'TEST_LFT' then 135
        when 'TEST_KFT' then 165
        when 'TEST_URIC_ACID' then 40
        else 0
      end
    from public.camp_catalog_items ci
    where ci.id = v_item_id
    on conflict (catalog_item_id) do update set
      qxl_test_code = excluded.qxl_test_code,
      qxl_test_name = excluded.qxl_test_name,
      sample_tube_types = excluded.sample_tube_types,
      partner_cost_price = excluded.partner_cost_price;
  end loop;
end $$;
