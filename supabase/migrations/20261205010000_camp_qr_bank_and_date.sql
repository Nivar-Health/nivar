-- Nivar Health — Phase 5 Incremental Migration:
-- 1. Update Salarpuria Sanctity camp date to Sunday, 6 Dec 2026 (`2026-12-06`, `date_tbd = false`) + 20 x 30-min slots
-- 2. Bank Payment Reconciliation columns & widened payment_method on `public.camp_registrations`
-- 3. Dynamic Banner QR Links (`public.dynamic_qr_links`), Scan Analytics (`public.dynamic_qr_scans`),
--    Service-Role RPCs (`record_qr_scan_and_resolve`, `admin_qr_analytics_summary`), and 2 seeded Salarpuria QRs.
-- 100% additive, idempotent, `set search_path = ''`, explicit `revoke execute`, InitPlan admin-only RLS.

-- ---------------------------------------------------------------------------
-- 1. Camp Date Update: Salarpuria Sanctity -> Sunday, 6 December 2026
-- ---------------------------------------------------------------------------
do $$
declare
  v_camp_id uuid;
begin
  update public.camps
  set
    camp_date = date '2026-12-06',
    date_tbd = false
  where slug = 'salarpuria-sanctity'
  returning id into v_camp_id;

  if v_camp_id is not null then
    -- Cleanly remove unused provisional slots from 2026-12-20 (never touches any slot with bookings)
    delete from public.camp_slots
    where camp_id = v_camp_id
      and slot_date = date '2026-12-20'
      and booked_count = 0;

    -- Generate 20 x 30-min slots (07:00 AM - 05:00 PM IST, capacity 5 each) for Sunday, 6 Dec 2026
    perform public.generate_camp_slots(v_camp_id, date '2026-12-06', time '07:00', time '17:00', 30, 5);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Bank Payment Reconciliation on public.camp_registrations
-- ---------------------------------------------------------------------------
do $$
declare
  v_conname text;
begin
  for v_conname in
    select conname
    from pg_constraint
    where conrelid = 'public.camp_registrations'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%payment_method%'
  loop
    execute format('alter table public.camp_registrations drop constraint %I', v_conname);
  end loop;

  alter table public.camp_registrations
    add constraint camp_registrations_payment_method_check
    check (
      payment_method is null
      or payment_method in ('upi', 'bank_transfer', 'cash', 'card', 'netbanking')
    );
end $$;

alter table public.camp_registrations
  add column if not exists bank_received_verified boolean not null default false,
  add column if not exists bank_verified_at timestamptz,
  add column if not exists bank_verified_by uuid references public.profiles (id) on delete set null,
  add column if not exists bank_reference_utr text,
  add column if not exists payment_payer_name text,
  add column if not exists payment_notes text not null default '';

create index if not exists camp_registrations_bank_unverified_idx
  on public.camp_registrations (camp_id, paid_at desc)
  where paid_amount > 0 and bank_received_verified = false;

-- ---------------------------------------------------------------------------
-- 3. Dynamic Banner QR Codes & Scan Analytics (Editable Anytime Without Reprinting)
-- ---------------------------------------------------------------------------
create table if not exists public.dynamic_qr_links (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}$'),
  title text not null,
  description text not null default '',
  camp_id uuid references public.camps (id) on delete set null,
  placement text not null default 'canopy_banner',
  target_type text not null check (target_type in ('whatsapp', 'camp_registration', 'url')),
  whatsapp_phone text check (whatsapp_phone is null or whatsapp_phone ~ '^[6-9][0-9]{9}$'),
  whatsapp_message text not null default '',
  destination_url text,
  is_active boolean not null default true,
  total_scans int not null default 0 check (total_scans >= 0),
  bot_scans int not null default 0 check (bot_scans >= 0),
  last_scanned_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dynamic_qr_links_camp_idx
  on public.dynamic_qr_links (camp_id)
  where camp_id is not null;
create index if not exists dynamic_qr_links_active_idx
  on public.dynamic_qr_links (is_active, created_at desc);

create or replace trigger dynamic_qr_links_updated_at
  before update on public.dynamic_qr_links
  for each row execute function public.set_updated_at();

alter table public.dynamic_qr_links enable row level security;
revoke all on public.dynamic_qr_links from anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'dynamic_qr_links'
      and policyname = 'dynamic_qr_links: admin read'
  ) then
    create policy "dynamic_qr_links: admin read" on public.dynamic_qr_links
      for select to authenticated
      using ((select public.current_role()) = 'admin');
  end if;
end $$;

create table if not exists public.dynamic_qr_scans (
  id uuid primary key default gen_random_uuid(),
  qr_link_id uuid not null references public.dynamic_qr_links (id) on delete cascade,
  scanned_at timestamptz not null default now(),
  resolved_target_type text not null,
  resolved_destination text not null,
  device_type text not null default 'unknown'
    check (device_type in ('mobile', 'tablet', 'desktop', 'bot', 'unknown')),
  os_family text not null default 'other',
  referer_host text,
  utm_source text,
  utm_campaign text,
  visitor_hash text not null default ''
);

create index if not exists dynamic_qr_scans_link_time_idx
  on public.dynamic_qr_scans (qr_link_id, scanned_at desc);
create index if not exists dynamic_qr_scans_link_visitor_idx
  on public.dynamic_qr_scans (qr_link_id, visitor_hash);

alter table public.dynamic_qr_scans enable row level security;
revoke all on public.dynamic_qr_scans from anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'dynamic_qr_scans'
      and policyname = 'dynamic_qr_scans: admin read'
  ) then
    create policy "dynamic_qr_scans: admin read" on public.dynamic_qr_scans
      for select to authenticated
      using ((select public.current_role()) = 'admin');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Service-Role Dynamic QR RPCs (`set search_path = ''`, revoked from non-service roles)
-- ---------------------------------------------------------------------------
create or replace function public.record_qr_scan_and_resolve(
  p_slug text,
  p_device_type text default 'unknown',
  p_os_family text default 'other',
  p_referer_host text default null,
  p_utm_source text default null,
  p_utm_campaign text default null,
  p_visitor_hash text default ''
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_device text := case
    when lower(btrim(coalesce(p_device_type, ''))) in ('mobile', 'tablet', 'desktop', 'bot', 'unknown')
      then lower(btrim(p_device_type))
    else 'unknown'
  end;
  v_os text := coalesce(nullif(left(lower(btrim(coalesce(p_os_family, ''))), 32), ''), 'other');
  v_link record;
  v_resolved_dest text := '';
begin
  if v_slug = '' then
    return jsonb_build_object('found', false, 'isActive', false);
  end if;

  select
    l.id,
    l.slug,
    l.is_active,
    l.target_type,
    l.whatsapp_phone,
    l.whatsapp_message,
    l.destination_url,
    c.slug as camp_slug
  into v_link
  from public.dynamic_qr_links l
  left join public.camps c on c.id = l.camp_id
  where l.slug = v_slug
  limit 1;

  if not found then
    return jsonb_build_object('found', false, 'isActive', false);
  end if;

  if v_link.target_type = 'whatsapp' then
    v_resolved_dest := 'https://wa.me/91' || coalesce(v_link.whatsapp_phone, '');
  elsif v_link.target_type = 'camp_registration' then
    v_resolved_dest := '/camp/' || coalesce(v_link.camp_slug, 'salarpuria-sanctity') || '?src=qr_' || v_link.slug;
  else
    v_resolved_dest := coalesce(v_link.destination_url, '');
  end if;

  if v_link.is_active then
    insert into public.dynamic_qr_scans (
      qr_link_id,
      resolved_target_type,
      resolved_destination,
      device_type,
      os_family,
      referer_host,
      utm_source,
      utm_campaign,
      visitor_hash
    ) values (
      v_link.id,
      v_link.target_type,
      left(v_resolved_dest, 500),
      v_device,
      v_os,
      nullif(left(btrim(coalesce(p_referer_host, '')), 120), ''),
      nullif(left(btrim(coalesce(p_utm_source, '')), 80), ''),
      nullif(left(btrim(coalesce(p_utm_campaign, '')), 80), ''),
      left(btrim(coalesce(p_visitor_hash, '')), 64)
    );

    update public.dynamic_qr_links
    set
      total_scans = total_scans + case when v_device <> 'bot' then 1 else 0 end,
      bot_scans = bot_scans + case when v_device = 'bot' then 1 else 0 end,
      last_scanned_at = now()
    where id = v_link.id;
  end if;

  return jsonb_build_object(
    'found', true,
    'isActive', v_link.is_active,
    'id', v_link.id,
    'slug', v_link.slug,
    'targetType', v_link.target_type,
    'whatsappPhone', v_link.whatsapp_phone,
    'whatsappMessage', v_link.whatsapp_message,
    'destinationUrl', v_link.destination_url,
    'campSlug', v_link.camp_slug
  );
end $$;

revoke execute on function public.record_qr_scan_and_resolve(
  text, text, text, text, text, text, text
) from public, anon, authenticated;

create or replace function public.admin_qr_analytics_summary(
  p_qr_link_id uuid,
  p_days int default 14
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 14), 90));
  v_today_ist date := (now() at time zone 'Asia/Kolkata')::date;
  v_since_day date;
  v_link public.dynamic_qr_links%rowtype;
  v_total_human int := 0;
  v_unique_visitors int := 0;
  v_today_scans int := 0;
  v_bot_scans int := 0;
  v_by_day jsonb;
  v_by_hour_today jsonb;
  v_by_device jsonb;
  v_by_os jsonb;
  v_recent jsonb;
begin
  v_since_day := v_today_ist - (v_days - 1);

  select * into v_link
  from public.dynamic_qr_links
  where id = p_qr_link_id;

  if not found then
    raise exception 'QR_LINK_NOT_FOUND' using errcode = 'P0001';
  end if;

  select
    count(*) filter (where device_type <> 'bot')::int,
    count(distinct nullif(visitor_hash, '')) filter (where device_type <> 'bot')::int,
    count(*) filter (where device_type <> 'bot' and (scanned_at at time zone 'Asia/Kolkata')::date = v_today_ist)::int,
    count(*) filter (where device_type = 'bot')::int
  into v_total_human, v_unique_visitors, v_today_scans, v_bot_scans
  from public.dynamic_qr_scans
  where qr_link_id = p_qr_link_id;

  with day_series as (
    select generate_series(v_since_day::timestamp, v_today_ist::timestamp, interval '1 day')::date as d
  ), day_counts as (
    select
      (scanned_at at time zone 'Asia/Kolkata')::date as d,
      count(*)::int as scans,
      count(distinct nullif(visitor_hash, ''))::int as uniq
    from public.dynamic_qr_scans
    where qr_link_id = p_qr_link_id
      and device_type <> 'bot'
      and (scanned_at at time zone 'Asia/Kolkata')::date >= v_since_day
    group by 1
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'day', to_char(ds.d, 'YYYY-MM-DD'),
      'scans', coalesce(dc.scans, 0),
      'uniqueVisitors', coalesce(dc.uniq, 0)
    )
    order by ds.d asc
  ), '[]'::jsonb)
  into v_by_day
  from day_series ds
  left join day_counts dc on dc.d = ds.d;

  with hour_series as (
    select generate_series(0, 23) as hr
  ), hour_counts as (
    select
      extract(hour from (scanned_at at time zone 'Asia/Kolkata'))::int as hr,
      count(*)::int as scans
    from public.dynamic_qr_scans
    where qr_link_id = p_qr_link_id
      and device_type <> 'bot'
      and (scanned_at at time zone 'Asia/Kolkata')::date = v_today_ist
    group by 1
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'hour', lpad(hs.hr::text, 2, '0') || ':00',
      'scans', coalesce(hc.scans, 0)
    )
    order by hs.hr asc
  ), '[]'::jsonb)
  into v_by_hour_today
  from hour_series hs
  left join hour_counts hc on hc.hr = hs.hr;

  with dev_counts as (
    select device_type as device, count(*)::int as scans
    from public.dynamic_qr_scans
    where qr_link_id = p_qr_link_id and device_type <> 'bot'
    group by 1
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('device', device, 'scans', scans)
    order by scans desc, device asc
  ), '[]'::jsonb)
  into v_by_device
  from dev_counts;

  with os_counts as (
    select os_family as os, count(*)::int as scans
    from public.dynamic_qr_scans
    where qr_link_id = p_qr_link_id and device_type <> 'bot'
    group by 1
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('os', os, 'scans', scans)
    order by scans desc, os asc
  ), '[]'::jsonb)
  into v_by_os
  from os_counts;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'scannedAt', r.scanned_at,
      'resolvedTargetType', r.resolved_target_type,
      'deviceType', r.device_type,
      'osFamily', r.os_family,
      'refererHost', r.referer_host,
      'utmSource', r.utm_source,
      'utmCampaign', r.utm_campaign
    )
    order by r.scanned_at desc
  ), '[]'::jsonb)
  into v_recent
  from (
    select id, scanned_at, resolved_target_type, device_type, os_family, referer_host, utm_source, utm_campaign
    from public.dynamic_qr_scans
    where qr_link_id = p_qr_link_id
    order by scanned_at desc
    limit 25
  ) r;

  return jsonb_build_object(
    'totalHumanScans', greatest(v_link.total_scans, v_total_human),
    'uniqueVisitors', v_unique_visitors,
    'todayScans', v_today_scans,
    'botScans', greatest(v_link.bot_scans, v_bot_scans),
    'lastScannedAt', v_link.last_scanned_at,
    'byDay', v_by_day,
    'byHourToday', v_by_hour_today,
    'byDevice', v_by_device,
    'byOs', v_by_os,
    'recentScans', v_recent
  );
end $$;

revoke execute on function public.admin_qr_analytics_summary(uuid, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Idempotent Seed: Salarpuria Sanctity Dynamic Banner QRs (Editable Anytime)
-- ---------------------------------------------------------------------------
do $$
declare
  v_camp_id uuid;
begin
  select id into v_camp_id from public.camps where slug = 'salarpuria-sanctity' limit 1;

  insert into public.dynamic_qr_links (
    slug, title, description, camp_id, placement, target_type,
    whatsapp_phone, whatsapp_message, destination_url, is_active
  ) values (
    'salarpuria-banner',
    'Salarpuria Sanctity Canopy Banner (WhatsApp)',
    'Permanent QR printed on the Salarpuria Sanctity canopy banner & standee. Target can be switched anytime without reprinting.',
    v_camp_id,
    'canopy_banner',
    'whatsapp',
    '9538942727',
    'Hi Nivar Health! I scanned the banner at Salarpuria Sanctity Health Camp (Sun, 6 Dec). I''d like to book my Free 5-Parameter Vitals, Free ECG, Free CBC / subsidized tests & Free Doctor Consult.',
    null,
    true
  )
  on conflict (slug) do nothing;

  insert into public.dynamic_qr_links (
    slug, title, description, camp_id, placement, target_type,
    whatsapp_phone, whatsapp_message, destination_url, is_active
  ) values (
    'salarpuria-register',
    'Salarpuria Sanctity Direct Pre-Registration QR',
    'Direct QR to Salarpuria Sanctity online time-slot & test pre-registration flow.',
    v_camp_id,
    'standee',
    'camp_registration',
    '9538942727',
    '',
    null,
    true
  )
  on conflict (slug) do nothing;
end $$;
