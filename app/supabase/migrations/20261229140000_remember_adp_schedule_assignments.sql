begin;
set local lock_timeout='3s';

-- Retain every confirmed spelling of an ADP PDF name. The latest spelling
-- remains on names.schedule_name for existing consumers of that field.
create function labor_planner_private.schedule_name_key(value text) returns text
language sql immutable strict set search_path='' as $$
  select trim(regexp_replace(lower(replace(normalize(labor_planner_private.display_name(value), NFKC),'.','')), '[[:space:]]+', ' ', 'g'))
$$;
revoke all on function labor_planner_private.schedule_name_key(text) from public,anon,authenticated;

create table labor_planner_private.schedule_aliases (
  site uuid not null,
  employee_id uuid not null,
  name_key text not null check(length(name_key)>0),
  schedule_name text not null check(length(schedule_name) between 1 and 200),
  primary key(site,name_key),
  foreign key(site,employee_id) references labor_planner_private.names(site,employee_id) on delete cascade
);
alter table labor_planner_private.schedule_aliases enable row level security;
revoke all on labor_planner_private.schedule_aliases from public,anon,authenticated;
create index schedule_aliases_employee on labor_planner_private.schedule_aliases(site,employee_id);

-- All currently saved, unambiguous matches remain available on day one.
-- Do not pick an owner for an existing collision after normalization.
insert into labor_planner_private.schedule_aliases(site,employee_id,name_key,schedule_name)
select site,employee_id,name_key,schedule_name from (
  select site,employee_id,schedule_name,
    labor_planner_private.schedule_name_key(schedule_name) name_key,
    count(*) over(partition by site,labor_planner_private.schedule_name_key(schedule_name)) owners
  from labor_planner_private.names where schedule_name is not null
) existing where owners=1 and length(name_key)>0;

create or replace function public.planner_names(p_location uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if labor_planner_private.site_role(p_location) is null then
    raise insufficient_privilege using message='Location access denied';
  end if;
  return jsonb_build_object(
    'payroll',coalesce((select jsonb_agg(distinct employee order by employee)
      from payroll_private.lines where site=p_location and right(department,1)<>'1'
      and ending >= (select max(ending) from payroll_private.lines where site=p_location and right(department,1)<>'1') - 84),'[]'),
    'links',coalesce((select jsonb_object_agg(n.employee_id,jsonb_build_object(
      'first',n.first_week,'payroll',n.payroll,'alias',n.schedule_name,'role',n.position_name,'revision',n.revision,
      'aliases',coalesce((select jsonb_agg(a.schedule_name order by a.name_key)
        from labor_planner_private.schedule_aliases a where a.site=n.site and a.employee_id=n.employee_id),'[]')))
      from labor_planner_private.names n where n.site=p_location),'{}'));
end $$;

create or replace function labor_planner_private.save_names() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  emp uuid;
  changes jsonb;
  previous labor_planner_private.names%rowtype;
  chosen text;
  pdf text;
  job text;
  k text;
  owner_id uuid;
  employees uuid[];
begin
  if labor_planner_private.site_role(new.location_id) is null then
    raise insufficient_privilege using message='Location access denied';
  end if;
  -- All week saves for this site serialize alias edits. The draft revision
  -- and all employee revisions are still checked independently.
  perform pg_advisory_xact_lock(hashtextextended('planner names:'||new.location_id::text,0));
  select coalesce(array_agg(distinct e.id order by e.id),'{}') into employees
    from jsonb_array_elements((new.plan->'shifts') || coalesce(new.plan->'pto','[]')) item
    join public.employees e on e.id::text=item->>'employeeId'
    where e.location_id=new.location_id and e.is_active;
  perform 1 from labor_planner_private.names where site=new.location_id order by employee_id for update;

  foreach emp in array employees loop
    select * into previous from labor_planner_private.names
      where site=new.location_id and employee_id=emp;
    changes := new.plan->'nameChanges'->(emp::text);
    if changes is not null and (changes->>'revision')::int is distinct from coalesce(previous.revision,0) then
      raise exception 'Employee matches changed. Reload the draft before saving.';
    end if;
    pdf := nullif(trim(changes->>'alias'),'');
    if pdf is null then continue; end if;
    k := labor_planner_private.schedule_name_key(pdf);
    if length(k)=0 or length(pdf)>200 then raise exception 'Invalid ADP schedule name'; end if;
    if exists(select 1 from unnest(employees) other
      where other<>emp and labor_planner_private.schedule_name_key(new.plan->'nameChanges'->other::text->>'alias')=k) then
      raise exception 'That ADP schedule name is repeated. Review employee assignments.';
    end if;
    select employee_id into owner_id from labor_planner_private.schedule_aliases
      where site=new.location_id and name_key=k;
    if changes ? 'aliasOwner' and owner_id is distinct from nullif(changes->>'aliasOwner','')::uuid then
      raise exception 'Employee matches changed. Reload the draft before saving.';
    end if;
    if owner_id is not null and owner_id<>emp and not (changes ? 'aliasOwner') then
      raise exception 'That ADP name is already linked at this wash. Check employee matches and reload.';
    end if;
  end loop;

  -- Corrections are explicit selections tied to the previously observed
  -- owner. Do not modify payroll links, employee IDs or prior schedules.
  foreach emp in array employees loop
    changes := new.plan->'nameChanges'->(emp::text);
    pdf := nullif(trim(changes->>'alias'),'');
    if pdf is null then continue; end if;
    k := labor_planner_private.schedule_name_key(pdf);
    select employee_id into owner_id from labor_planner_private.schedule_aliases
      where site=new.location_id and name_key=k;
    if owner_id is not null and owner_id<>emp then
      delete from labor_planner_private.schedule_aliases where site=new.location_id and name_key=k;
      update labor_planner_private.names set
        schedule_name=case when labor_planner_private.schedule_name_key(schedule_name)=k then null else schedule_name end,
        revision=revision+1
        where site=new.location_id and employee_id=owner_id;
    end if;
  end loop;

  foreach emp in array employees loop
    select * into previous from labor_planner_private.names
      where site=new.location_id and employee_id=emp;
    changes := new.plan->'nameChanges'->(emp::text);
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
    if nullif(trim(changes->>'alias'),'') is not null then
      k := labor_planner_private.schedule_name_key(pdf);
      insert into labor_planner_private.schedule_aliases(site,employee_id,name_key,schedule_name)
        values(new.location_id,emp,k,pdf)
        on conflict(site,name_key) do update set schedule_name=excluded.schedule_name
        where labor_planner_private.schedule_aliases.employee_id=excluded.employee_id;
      if not found then raise exception 'Employee matches changed. Reload the draft before saving.'; end if;
    end if;
  end loop;
  new.plan := new.plan - 'nameChanges';
  return new;
exception when unique_violation then
  raise exception 'That ADP name is already linked at this wash. Check employee matches and reload.';
end $$;
revoke all on function public.planner_names(uuid),labor_planner_private.save_names() from public,anon,authenticated;
grant execute on function public.planner_names(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
