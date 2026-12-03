begin;
set local lock_timeout = '3s';

create function configuration_private.resolve_pending_membership_baseline(
  p_location uuid, p_entry_date date, p_members integer
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  before_target public.budget_targets%rowtype;
  after_target public.budget_targets%rowtype;
  growth integer;
begin
  -- The first morning's count is the previous month's closing count.
  if p_entry_date is null or not isfinite(p_entry_date) or p_entry_date < date '2026-12-01'
    or extract(day from p_entry_date) <> 1 or p_members is null or p_members < 0 then
    return;
  end if;
  growth := 2 * extract(day from p_entry_date + interval '1 month' - interval '1 day')::integer;
  if p_members > 2147483647 - growth then return; end if;

  select t.* into before_target
  from public.budget_targets t
  join public.locations l on l.id = t.location_id
  where t.location_id = p_location and t.target_month = p_entry_date
    and t.starting_members is null and t.membership_goal is null
    and t.membership_daily_growth = 2
    and l.show_budget_tracking is true and l.exclude_from_reporting is not true
  for update of t;
  if not found then return; end if;

  update public.budget_targets
  set starting_members = p_members, membership_goal = p_members + growth, updated_at = now()
  where id = before_target.id
  returning * into after_target;

  insert into public.edit_audit_log (
    table_name, location_id, period, changed_by, changed_by_name, summary, old_values, new_values
  ) values (
    'budget_targets', p_location, p_entry_date, auth.uid(), 'Automatic Budget Tracker resolution',
    'Membership baseline resolved automatically from first-day Budget Tracker count',
    jsonb_build_object('target', to_jsonb(before_target)),
    jsonb_build_object('target', to_jsonb(after_target), 'baseline_entry_date', p_entry_date,
      'baseline_source_count', p_members)
  );
end;
$$;

create function configuration_private.resolve_pending_membership_after_entry()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform configuration_private.resolve_pending_membership_baseline(
    new.location_id, new.entry_date, new.mtd_membership_actual
  );
  return new;
end;
$$;

revoke all on function configuration_private.resolve_pending_membership_baseline(uuid,date,integer),
  configuration_private.resolve_pending_membership_after_entry() from public, anon, authenticated, service_role;

create trigger resolve_pending_membership_after_entry
after insert or update of mtd_membership_actual on public.budget_daily_entries
for each row
when (new.entry_date >= date '2026-12-01' and extract(day from new.entry_date) = 1
  and new.mtd_membership_actual >= 0)
execute function configuration_private.resolve_pending_membership_after_entry();

-- Catch up entries saved between target approval and installation.
select configuration_private.resolve_pending_membership_baseline(e.location_id, e.entry_date, e.mtd_membership_actual)
from public.budget_daily_entries e
join public.budget_targets t on t.location_id = e.location_id and t.target_month = e.entry_date
where t.starting_members is null and t.membership_goal is null
  and t.membership_daily_growth = 2 and e.entry_date >= date '2026-12-01'
  and e.mtd_membership_actual >= 0
order by e.entry_date, e.location_id;

commit;
