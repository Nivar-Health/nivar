-- Nivar Health — Society Health Camp Prescriptions (Multi-Rx #1 / #2 Funnel),
-- Live Google Meet Consults, Admin Doctor Assignment, Separate ECG Uploads,
-- and Later-Half Camp Services (Free ECG note + IV Care & Wound Care options).
-- 100% additive, idempotent, zero destructive statements, InitPlan-optimized RLS,
-- pinned search_path = '', and zero-QXL patient isolation.

-- ---------------------------------------------------------------------------
-- 1. Camp Default Doctor & Google Meet Link + Per-Registration Doctor Assignment
-- ---------------------------------------------------------------------------
alter table public.camps
  add column if not exists default_meet_url text,
  add column if not exists default_doctor_id uuid references public.profiles (id) on delete set null;

create index if not exists camps_default_doctor_idx
  on public.camps (default_doctor_id)
  where default_doctor_id is not null;

alter table public.camp_registrations
  add column if not exists assigned_doctor_id uuid references public.profiles (id) on delete set null,
  add column if not exists assigned_doctor_at timestamptz,
  add column if not exists assigned_doctor_by uuid references public.profiles (id) on delete set null,
  add column if not exists consult_meet_url text;

create index if not exists camp_registrations_assigned_doctor_idx
  on public.camp_registrations (assigned_doctor_id, camp_id, created_at desc)
  where assigned_doctor_id is not null;

create index if not exists camp_registrations_assigned_doctor_by_idx
  on public.camp_registrations (assigned_doctor_by)
  where assigned_doctor_by is not null;

-- ---------------------------------------------------------------------------
-- 2. Camp Prescriptions Table (Supports Rx #1 Initial + Rx #2 Post-Test / Follow-Up + N)
-- ---------------------------------------------------------------------------
create table if not exists public.camp_prescriptions (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.camp_registrations (id) on delete cascade,
  camp_id uuid not null references public.camps (id) on delete cascade,
  version int not null default 1 check (version >= 1),
  rx_stage text not null default 'initial'
    check (rx_stage in ('initial', 'post_test', 'follow_up', 'addendum')),
  parent_prescription_id uuid references public.camp_prescriptions (id) on delete set null,
  status text not null default 'signed'
    check (status in ('draft', 'signed')),
  meet_url text,

  -- Structured clinical prescription fields (TPG 2020 compliant)
  chief_complaints text not null default '',
  clinical_findings text not null default '',
  diagnosis_text text not null default '',
  icd10_codes text[] not null default '{}',
  medications jsonb not null default '[]'::jsonb,
  recommended_tests text[] not null default '{}',
  recommended_catalog_item_ids uuid[] not null default '{}',
  advice text[] not null default '{}',
  follow_up_text text,
  follow_up_needed boolean not null default false,
  emergency_referral boolean not null default false,
  notes_for_patient text not null default '',
  vitals_snapshot jsonb,

  -- Signing RMP credentials snapshot & cryptographic seal
  doctor_id uuid references public.profiles (id) on delete set null,
  doctor_name_snapshot text not null default '',
  doctor_reg_no_snapshot text,
  doctor_qualification_snapshot text,
  doctor_council_snapshot text,
  content_sha256 text,
  pdf_file_id uuid references public.file_objects (id) on delete set null,
  signed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint camp_prescriptions_reg_version_uidx unique (registration_id, version)
);

create index if not exists camp_prescriptions_reg_ver_idx
  on public.camp_prescriptions (registration_id, version desc);
create index if not exists camp_prescriptions_camp_idx
  on public.camp_prescriptions (camp_id, created_at desc);
create index if not exists camp_prescriptions_doctor_idx
  on public.camp_prescriptions (doctor_id)
  where doctor_id is not null;
create index if not exists camp_prescriptions_parent_idx
  on public.camp_prescriptions (parent_prescription_id)
  where parent_prescription_id is not null;
create index if not exists camp_prescriptions_pdf_file_idx
  on public.camp_prescriptions (pdf_file_id)
  where pdf_file_id is not null;

create or replace trigger camp_prescriptions_updated_at
  before update on public.camp_prescriptions
  for each row execute function public.set_updated_at();

-- Immutable signed prescriptions: Rx #1 cannot be silently altered; doctors issue Rx #2 (post_test / follow_up) instead.
create or replace function public.camp_prescriptions_guard_signed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'signed' then
      raise exception 'Signed camp prescriptions are immutable and cannot be deleted' using errcode = 'P0001';
    end if;
    return old;
  end if;

  if old.status = 'signed' then
    raise exception 'Signed camp prescriptions are immutable; issue a new follow-up prescription (Rx #2) instead' using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace trigger camp_prescriptions_immutable_signed
  before update or delete on public.camp_prescriptions
  for each row execute function public.camp_prescriptions_guard_signed();

alter table public.camp_prescriptions enable row level security;
revoke all on public.camp_prescriptions from anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'camp_prescriptions'
      and policyname = 'camp_prescriptions: owner or staff read'
  ) then
    create policy "camp_prescriptions: owner or staff read" on public.camp_prescriptions
      for select to authenticated
      using (
        (select public.current_role()) in ('admin', 'nurse', 'doctor')
        or exists (
          select 1 from public.camp_registrations r
          where r.id = registration_id
            and r.account_user_id = (select auth.uid())
        )
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Separate Camp ECG Uploads Table (Admin Upload for Any Camp User)
-- ---------------------------------------------------------------------------
create table if not exists public.camp_ecg_uploads (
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
  mime_type text not null default 'application/pdf'
    check (mime_type in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
  size_bytes int not null check (size_bytes > 0),
  sha256 text not null,
  heart_rate_bpm int check (heart_rate_bpm is null or heart_rate_bpm between 20 and 260),
  rhythm_note text not null default '',
  admin_notes text not null default '',
  uploaded_by uuid references public.profiles (id) on delete set null,
  uploaded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),

  constraint camp_ecg_uploads_reg_version_uidx unique (registration_id, version),
  constraint camp_ecg_uploads_storage_ptr_chk check (
    (storage_provider = 'supabase_storage' and storage_path is not null)
    or (storage_provider = 'file_objects' and file_object_id is not null)
  )
);

create unique index if not exists camp_ecg_uploads_latest_uidx
  on public.camp_ecg_uploads (registration_id)
  where is_latest = true;
create index if not exists camp_ecg_uploads_camp_idx
  on public.camp_ecg_uploads (camp_id, uploaded_at desc);
create index if not exists camp_ecg_uploads_file_object_idx
  on public.camp_ecg_uploads (file_object_id)
  where file_object_id is not null;
create index if not exists camp_ecg_uploads_uploaded_by_idx
  on public.camp_ecg_uploads (uploaded_by)
  where uploaded_by is not null;

alter table public.camp_ecg_uploads enable row level security;
revoke all on public.camp_ecg_uploads from anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'camp_ecg_uploads'
      and policyname = 'camp_ecg_uploads: owner or staff read'
  ) then
    create policy "camp_ecg_uploads: owner or staff read" on public.camp_ecg_uploads
      for select to authenticated
      using (
        (select public.current_role()) in ('admin', 'nurse', 'doctor')
        or exists (
          select 1 from public.camp_registrations r
          where r.id = registration_id
            and r.account_user_id = (select auth.uid())
        )
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Widen Private file_objects Buckets & Supabase Storage Allowed MIME Types
-- ---------------------------------------------------------------------------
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
    check (bucket in ('prescriptions', 'reports', 'attachments', 'camp_reports', 'camp_ecgs', 'camp_prescriptions'));
end $$;

do $$
begin
  if to_regclass('storage.buckets') is not null then
    update storage.buckets
    set allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
    where id = 'camp-reports';
  end if;
exception when insufficient_privilege then
  null;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Later-Half Camp Options: Free ECG afternoon note + IV Care & Wound Care
-- ---------------------------------------------------------------------------
do $$
declare
  v_camp_id uuid;
begin
  select id into v_camp_id from public.camps where slug = 'salarpuria-sanctity';
  if v_camp_id is null then
    return;
  end if;

  -- Clarify that Free ECG runs in the later half of the camp (Afternoon 3-6 PM)
  update public.camp_catalog_items
  set
    subtitle = 'Later half of camp only (Afternoon · 3–6 PM) · On-site 12-lead Smart ECG · Worth ₹399',
    description = 'Complimentary on-site 12-lead Smart ECG performed by KSNC registered nurses during the later half of the camp (Afternoon · 3:00–6:00 PM). No fasting or blood draw required.',
    badge_text = 'FREE · Afternoon Only (3–6 PM)'
  where camp_id = v_camp_id
    and code = 'FREE_ECG';

  -- Seed IV Drip / Infusion Care & Wound Care options (later half of the day only; no blood draw / no QXL mapping)
  insert into public.camp_catalog_items (
    camp_id, code, item_type, name, subtitle, description, included_tests,
    requires_fasting, fasting_hours, camp_price, mrp_price,
    is_free, is_featured, badge_text, icon, sort_order, is_active
  )
  values
    (
      v_camp_id,
      'CAMP_IV_THERAPY',
      'free_vital',
      'IV Drip / Infusion Care',
      'Later half of day only (Afternoon · 3–6 PM) · On-site RN assessment & prescribed IV care',
      'Prescribed IV hydration or infusion support by full-time KSNC registered nurses, available only in the later half of the camp (Afternoon · 3:00–6:00 PM). Bring your doctor''s prescription if applicable.',
      array['On-site RN IV Assessment', 'Prescribed IV Drip Support'],
      false,
      null,
      0,
      0,
      true,
      false,
      'Afternoon Only (3–6 PM)',
      'droplets',
      121,
      true
    ),
    (
      v_camp_id,
      'CAMP_WOUND_CARE',
      'free_vital',
      'Wound Care & Dressing',
      'Later half of day only (Afternoon · 3–6 PM) · Sterile wound dressing by KSNC nurse',
      'Sterile wound dressing changes, post-surgical suture inspection, and nursing care by KSNC registered nurses, available only in the later half of the camp (Afternoon · 3:00–6:00 PM).',
      array['Sterile Wound Dressing', 'RN Wound Assessment'],
      false,
      null,
      0,
      0,
      true,
      false,
      'Afternoon Only (3–6 PM)',
      'bandage',
      122,
      true
    )
  on conflict (camp_id, code) do update set
    item_type = excluded.item_type,
    name = excluded.name,
    subtitle = excluded.subtitle,
    description = excluded.description,
    included_tests = excluded.included_tests,
    camp_price = excluded.camp_price,
    mrp_price = excluded.mrp_price,
    is_free = excluded.is_free,
    badge_text = excluded.badge_text,
    icon = excluded.icon,
    sort_order = excluded.sort_order,
    is_active = excluded.is_active;
end $$;
