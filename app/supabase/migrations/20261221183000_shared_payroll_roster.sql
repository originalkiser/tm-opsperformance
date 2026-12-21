begin;
set local lock_timeout='3s';

-- Existing roster members keep their current eligibility. A payroll-only
-- employee joins the hourly list only through an explicit choice.
alter table public.employees add column show_hourly boolean not null default true;
grant select(show_hourly), update(show_hourly) on public.employees to authenticated;

create function labor_planner_private.display_name(payroll text) returns text
language sql immutable strict set search_path='' as $$
  select regexp_replace(trim(string_agg(trim(part),' ' order by n desc)), '[[:space:]]+', ' ', 'g')
  from unnest(string_to_array(payroll,',')) with ordinality as parts(part,n)
$$;

-- Keep a private rename history without reassigning name-only sales or daily logs.
create table labor_planner_private.roster_renames (
  site uuid not null, employee_id uuid not null, prior_name text not null,
  payroll_name text not null, changed_by uuid, changed_at timestamptz not null default now()
);
alter table labor_planner_private.roster_renames enable row level security;
revoke all on labor_planner_private.roster_renames from public,anon,authenticated;

create function labor_planner_private.sync_roster_name() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  existing text;
  canonical text := labor_planner_private.display_name(new.payroll);
begin
  if new.payroll is null then return new; end if;
  select name into strict existing from public.employees
    where id=new.employee_id and location_id=new.site for update;
  if existing is distinct from canonical then
    insert into labor_planner_private.roster_renames(site,employee_id,prior_name,payroll_name,changed_by)
      values(new.site,new.employee_id,existing,canonical,auth.uid());
    update public.employees set name=canonical where id=new.employee_id and location_id=new.site;
  end if;
  return new;
end $$;
create trigger shared_payroll_name after insert or update of payroll on labor_planner_private.names
  for each row execute function labor_planner_private.sync_roster_name();

create function labor_planner_private.enforce_linked_name() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.name is distinct from old.name and exists(
    select from labor_planner_private.names where site=old.location_id and employee_id=old.id
      and payroll is not null and labor_planner_private.display_name(payroll) is distinct from new.name
  ) then raise exception 'This name is linked to ADP. Correct the payroll match instead.'; end if;
  return new;
end $$;
create trigger preserve_payroll_name before update of name on public.employees
  for each row execute function labor_planner_private.enforce_linked_name();

-- Reuse the same match table as the weekly planner. Never infer identity from a name.
create function public.link_payroll_roster(p_site uuid,p_payroll text,p_employee uuid,
  p_expected_name text,p_hourly boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  target uuid := p_employee;
  canonical text := labor_planner_private.display_name(p_payroll);
begin
  if labor_planner_private.site_role(p_site) is null or public.can_maintain_employee_roster(p_site) is not true
    then raise insufficient_privilege using message='Location access denied'; end if;
  if p_hourly is null or not exists (
    select from payroll_private.lines where site=p_site and employee=p_payroll and right(department,1)<>'1'
    and ending >= (select max(ending) from payroll_private.lines where site=p_site and right(department,1)<>'1')-84
  ) then raise exception 'Reload and choose a current payroll name for this wash.'; end if;
  if target is null then
    insert into public.employees(location_id,name,is_active,show_hourly)
      values(p_site,canonical,true,p_hourly) returning id into target;
  else
    perform 1 from labor_planner_private.names where employee_id=target and site=p_site for update;
    update public.employees set show_hourly=p_hourly where id=target and location_id=p_site
      and is_active and name=p_expected_name and show_hourly=p_hourly;
    if not found then raise exception 'Roster changed. Reload before matching.'; end if;
  end if;
  insert into labor_planner_private.names as n(site,employee_id,first_week,payroll)
    values(p_site,target,current_date-extract(dow from current_date)::int,p_payroll)
    on conflict(site,employee_id) do update set payroll=excluded.payroll,revision=n.revision+1
      where n.payroll is null or n.payroll=excluded.payroll;
  if not found then raise exception 'Already linked. Reload the roster.'; end if;
  return target;
end $$;
revoke all on function labor_planner_private.display_name(text),labor_planner_private.sync_roster_name(),
  labor_planner_private.enforce_linked_name(),public.link_payroll_roster(uuid,text,uuid,text,boolean)
  from public,anon,authenticated;
grant execute on function public.link_payroll_roster(uuid,text,uuid,text,boolean) to authenticated;

-- Existing links are reviewed under a signed-in, authorized site account.
notify pgrst,'reload schema';
commit;
