-- `audit_logs.actor_id` is declared `on delete set null`, but the append-only trigger rejected that
-- referential update like any other, so a profile with even one audit row could never be deleted, and
-- with it the auth user ("Database error deleting user"). The trail stays append-only; the one change
-- let through is the foreign key's own: clearing `actor_id` once the actor's profile no longer exists.
-- Security definer so the profile lookup is exact whatever role runs the delete (profiles has RLS).
create or replace function public.prevent_audit_log_mutation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE'
     and old.actor_id is not null and new.actor_id is null
     and to_jsonb(new) - 'actor_id' = to_jsonb(old) - 'actor_id'
     and not exists (select 1 from public.profiles where id = old.actor_id) then
    return new;
  end if;
  raise exception 'audit_logs is append-only and cannot be modified or deleted'
    using errcode = '55000';
end $$;
