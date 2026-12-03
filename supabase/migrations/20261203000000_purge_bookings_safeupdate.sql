-- PostgREST connects as `authenticator`, which preloads `safeupdate`: a DELETE with no WHERE clause is
-- rejected ("DELETE requires a WHERE clause"), so `purge_bookings_for_cleanup(null)` failed and with it
-- `pnpm seed` and the test suite's global setup. Same function as before, with a filter on the full purge.
create or replace function public.purge_bookings_for_cleanup(p_ids uuid[] default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('nivar.allow_cleanup', 'on', true);
  if p_ids is null then
    delete from public.bookings where true;
  else
    delete from public.bookings where id = any (p_ids);
  end if;
end $$;
