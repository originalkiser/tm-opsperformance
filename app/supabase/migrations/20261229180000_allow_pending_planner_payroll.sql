begin;
set local lock_timeout='3s';

-- Keep verified payroll links and saved ADP schedule aliases independent.
-- Existing permissions, concurrency checks and duplicate guards are retained.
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
    -- A confirmed roster identity can be scheduled even when payroll has not
    -- supplied a matching name. Keep payroll null until reviewed; do not infer
    -- a payroll identity or change the existing roster name.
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
revoke all on function labor_planner_private.save_names() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
