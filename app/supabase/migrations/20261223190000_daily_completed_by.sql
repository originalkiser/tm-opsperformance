begin;

-- The person completing the work may share a site login. Keep the typed
-- name separate from account audit identifiers and historical timestamps.
alter table public.budget_daily_entries add column completed_by_name text
  check (completed_by_name is null or (length(completed_by_name) between 1 and 120
    and completed_by_name ~ '[^[:space:]]' and completed_by_name !~ '[[:cntrl:]]'));
alter table public.ownership_log_entries add column completed_by_name text
  check (completed_by_name is null or (length(completed_by_name) between 1 and 120
    and completed_by_name ~ '[^[:space:]]' and completed_by_name !~ '[[:cntrl:]]'));

-- Check the final operation after ON CONFLICT so unnamed legacy rows can
-- still be corrected without making up a name. Never clear a recorded name.
create function public.require_daily_completed_by() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' or old.completed_by_name is not null then
    raise exception 'Enter the name of the person who completed this entry.' using errcode = '23502';
  end if;
  return null;
end;
$$;
revoke all on function public.require_daily_completed_by() from public, anon, authenticated;

create trigger budget_completed_by_required
after insert or update of completed_by_name on public.budget_daily_entries
for each row when (new.completed_by_name is null)
execute function public.require_daily_completed_by();

create trigger ownership_completed_by_required
after insert or update of completed_by_name on public.ownership_log_entries
for each row when (new.completed_by_name is null)
execute function public.require_daily_completed_by();

commit;
