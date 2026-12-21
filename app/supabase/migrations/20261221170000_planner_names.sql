begin;
set local lock_timeout='3s';

-- Link identities without changing the name or ID used in historical entries.
create table labor_planner_private.names (
  site uuid not null references public.locations,
  employee_id uuid not null references public.employees on delete cascade,
  first_week date not null,
  payroll text,
  schedule_name text check(length(schedule_name) between 1 and 200),
  position_name text check(position_name in ('CWA','GM','AGM','TL 1','TL 2')),
  revision int not null default 1,
  primary key(site, employee_id)
);
create unique index planner_unique_payroll on labor_planner_private.names(site,lower(trim(payroll)));
create unique index planner_unique_schedule on labor_planner_private.names(site,lower(trim(schedule_name)));
alter table labor_planner_private.names enable row level security;
revoke all on labor_planner_private.names from public, anon, authenticated;

create function public.planner_names(p_location uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if labor_planner_private.site_role(p_location) is null then
    raise insufficient_privilege using message='Location access denied';
  end if;
  return jsonb_build_object(
    'payroll',coalesce((select jsonb_agg(distinct employee order by employee)
      from payroll_private.lines where site=p_location and right(department,1)<>'1'
      and ending >= (select max(ending) from payroll_private.lines where site=p_location and right(department,1)<>'1') - 84),'[]'),
    'links',coalesce((select jsonb_object_agg(employee_id,jsonb_build_object(
      'first',first_week,'payroll',payroll,'alias',schedule_name,'role',position_name,'revision',revision))
      from labor_planner_private.names where site=p_location),'{}'));
end $$;

-- Run after the existing draft validation and revision check, in the same transaction.
create function labor_planner_private.save_names() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  emp uuid;
  changes jsonb;
  previous labor_planner_private.names%rowtype;
  chosen text;
  pdf text;
  job text;
begin
  if labor_planner_private.site_role(new.location_id) is null then
    raise insufficient_privilege using message='Location access denied';
  end if;
  for emp in
    select distinct e.id from jsonb_array_elements((new.plan->'shifts') ||
      coalesce(new.plan->'pto','[]')) item
    join public.employees e on e.id::text=item->>'employeeId'
    where e.location_id=new.location_id and e.is_active order by e.id
  loop
    select * into previous from labor_planner_private.names
      where site=new.location_id and employee_id=emp for update;
    changes := new.plan->'nameChanges'->(emp::text);
    if changes is not null and (changes->>'revision')::int is distinct from coalesce(previous.revision,0) then
      raise exception 'Employee matches changed. Reload the draft before saving.';
    end if;
    chosen := case when changes ? 'payroll' then nullif(changes->>'payroll','') else previous.payroll end;
    pdf := coalesce(nullif(trim(changes->>'alias'),''),previous.schedule_name);
    job := coalesce(nullif(changes->>'role',''),previous.position_name);
    if chosen is distinct from previous.payroll and not exists (
      select from payroll_private.lines where site=new.location_id and employee=chosen and right(department,1)<>'1'
    ) then raise exception 'Choose a payroll name from this wash.'; end if;
    if chosen is null and new.week_start>previous.first_week then
      raise exception 'Match returning employees to ADP payroll before saving the next schedule.';
    end if;
    if previous.employee_id is null then
      insert into labor_planner_private.names(site,employee_id,first_week,payroll,schedule_name,position_name)
        values(new.location_id,emp,new.week_start,chosen,pdf,job);
    elsif (chosen,pdf,job) is distinct from (previous.payroll,previous.schedule_name,previous.position_name) then
      update labor_planner_private.names set payroll=chosen,schedule_name=pdf,position_name=job,revision=revision+1
        where site=new.location_id and employee_id=emp;
    end if;
  end loop;
  new.plan := new.plan - 'nameChanges';
  return new;
exception when unique_violation then
  raise exception 'That ADP name is already linked at this wash. Check employee matches and reload.';
end $$;
revoke all on function labor_planner_private.save_names() from public,anon,authenticated;
create trigger planner_save_names before insert or update of plan on labor_planner_private.drafts
  for each row execute function labor_planner_private.save_names();
revoke all on function public.planner_names(uuid) from public,anon;
grant execute on function public.planner_names(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
