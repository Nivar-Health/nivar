-- Nivar Health — Camp slot windows:
-- Salarpuria Sanctity runs two sittings instead of one continuous 07:00-17:00 day:
--   Morning   07:00 - 12:00 IST (10 x 30-min slots)
--   Afternoon 15:00 - 18:00 IST (6 x 30-min slots)
-- The 12:00-15:00 lunch gap closes. Slots that already carry bookings are never deleted —
-- the desk reschedules those residents by hand, so nobody silently loses a reserved slot.
-- Additive and idempotent.

do $$
declare
  v_camp_id uuid;
  v_stranded int;
begin
  select id into v_camp_id from public.camps where slug = 'salarpuria-sanctity';
  if v_camp_id is null then
    return;
  end if;

  -- The camp's own window now spans both sittings; the gap lives in the slot rows.
  update public.camps
  set start_time = time '07:00',
      end_time = time '18:00'
  where id = v_camp_id;

  -- Retire the empty lunch-gap slots (12:00-15:00). Booked ones stay put on purpose.
  delete from public.camp_slots
  where camp_id = v_camp_id
    and start_time >= time '12:00'
    and start_time < time '15:00'
    and booked_count = 0;

  select count(*) into v_stranded
  from public.camp_slots
  where camp_id = v_camp_id
    and start_time >= time '12:00'
    and start_time < time '15:00';

  if v_stranded > 0 then
    -- Hide them from new bookings but keep the rows so existing passes still resolve.
    update public.camp_slots
    set is_active = false
    where camp_id = v_camp_id
      and start_time >= time '12:00'
      and start_time < time '15:00';

    raise notice 'camp_slot_windows: % booked lunch-gap slot(s) deactivated, reschedule at the desk', v_stranded;
  end if;

  -- Morning 07:00-12:00 already exists from the launch migration; this fills any hole.
  perform public.generate_camp_slots(v_camp_id, date '2026-12-06', time '07:00', time '12:00', 30, 5);
  -- Afternoon 15:00-18:00: 15:00-17:00 already exists, this adds 17:00-18:00.
  perform public.generate_camp_slots(v_camp_id, date '2026-12-06', time '15:00', time '18:00', 30, 5);
end $$;
