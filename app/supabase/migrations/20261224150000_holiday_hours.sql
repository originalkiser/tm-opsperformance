begin;
set local lock_timeout = '5s';

-- Whole days remain in the existing POS calendar. Short days are site-specific
-- snapshots, so a later market reassignment cannot rewrite history.
create table configuration_private.short_days (
  business_date date not null check (isfinite(business_date)),
  location_id uuid not null references public.locations(id),
  regular_minutes integer not null check (regular_minutes > 0),
  opens time not null,
  closes time not null check (opens < closes and closes < time '24:00'),
  reason text not null check (length(btrim(reason)) between 1 and 200),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  primary key (business_date, location_id)
);
alter table configuration_private.short_days enable row level security;
revoke all on configuration_private.short_days from public, anon, authenticated, service_role;

-- All operating-hours consumers already read this setting. Rebuild only the
-- date/time projection, never copy the private reason or administrator ID.
create function configuration_private.project_special_hours() returns trigger
language plpgsql security definer set search_path='' as $$
declare calendar jsonb;
begin
  select jsonb_object_agg(site, dates) into calendar from (
    select site, jsonb_object_agg(business_date, hours) dates from (
      select coalesce(location_id::text,'*') site, business_date,
        '{"closed":true,"open":"00:00","close":"00:00"}'::jsonb hours
      from configuration_private.operating_closures
      union all
      select location_id::text, business_date,
        jsonb_build_object('open',to_char(opens,'HH24:MI'),'close',to_char(closes,'HH24:MI'))
      from configuration_private.short_days
    ) entries group by site
  ) grouped;
  new.value := jsonb_set(coalesce(new.value::jsonb,'{}'),'{specialHours}',coalesce(calendar,'{}'));
  return new;
end $$;
create trigger project_special_hours before insert or update of value on public.app_settings
for each row when (new.key='operating_hours') execute function configuration_private.project_special_hours();

create function configuration_private.refresh_special_hours() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- Serialize both writers, including legacy Import Center edits.
  perform pg_advisory_xact_lock(24122026);
  if exists (select 1 from configuration_private.short_days s
    join configuration_private.operating_closures c using (business_date)
    where c.location_id is null or c.location_id=s.location_id) then
    raise exception 'Remove the conflicting closure or special hours first.' using errcode='22023';
  end if;
  update public.app_settings set value=value,updated_at=now() where key='operating_hours';
  if not found then raise exception 'Operating hours unavailable'; end if;
  return null;
end $$;
create trigger refresh_closure_hours after insert or update or delete on configuration_private.operating_closures
for each statement execute function configuration_private.refresh_special_hours();
create trigger refresh_short_hours after insert or update or delete on configuration_private.short_days
for each statement execute function configuration_private.refresh_special_hours();
revoke all on function configuration_private.project_special_hours(), configuration_private.refresh_special_hours()
  from public, anon, authenticated, service_role;
insert into public.app_settings(key,value,updated_at) values ('operating_hours','{}',now())
on conflict(key) do update set value=app_settings.value,updated_at=now();

create function public.holiday_hours(p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform pos_import_private.require_admin();
  return (select coalesce(jsonb_agg(r order by location_id),'[]') from (
    select location_id, reason, true closed, null::text opens, null::text closes, recorded_at
    from configuration_private.operating_closures where business_date=p_day
    union all
    select location_id, reason, false, to_char(opens,'HH24:MI'), to_char(closes,'HH24:MI'), recorded_at
    from configuration_private.short_days where business_date=p_day
  ) r);
end $$;

-- The client previews a concrete set of locations. No empty list means "all".
create function public.save_holiday_hours(p_day date,p_sites uuid[],p_network boolean,
  p_closed boolean,p_open time,p_close time,p_reason text) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  site record; settings jsonb; season text; weekday text; normal jsonb;
  starts time; ends time; actual_open time; actual_close time;
begin
  perform pos_import_private.require_admin();
  perform pg_advisory_xact_lock(24122026);
  if p_day is null or not isfinite(p_day) or p_closed is null or p_network is null
    or coalesce(length(btrim(p_reason)),0) not between 1 and 200
    or coalesce(cardinality(p_sites),0)=0
    or cardinality(p_sites)<>(select count(*) from public.locations where id=any(p_sites) and exclude_from_reporting is not true)
    or (p_network and exists(select 1 from public.locations where exclude_from_reporting is not true and not(id=any(p_sites))))
    or (p_closed and (p_open is not null or p_close is not null))
    or (not p_closed and p_open is null and p_close is null)
    or extract(second from p_open)<>0 or extract(second from p_close)<>0 then
    raise exception 'Check the date, sites, times and reason.' using errcode='22023';
  end if;
  if exists(select 1 from configuration_private.operating_closures where business_date=p_day
      and (p_network or location_id is null or location_id=any(p_sites)))
    or exists(select 1 from configuration_private.short_days where business_date=p_day
      and (p_network or location_id=any(p_sites))) then
    raise exception 'A selected location already has an exception. Review it before saving.' using errcode='22023';
  end if;
  if p_closed and p_network then
    return public.pos_import_center_set_closure(p_day,null,btrim(p_reason));
  end if;
  select value into settings from public.app_settings where key='operating_hours' for update;
  season := case when settings->>'active'='winter' then 'winter' else 'standard' end;
  weekday := case when extract(dow from p_day)=0 then 'sun' else 'monSat' end;
  for site in select * from public.locations where id=any(p_sites) order by id loop
    if p_closed then
      perform public.pos_import_center_set_closure(p_day,site.id,btrim(p_reason));
      continue;
    end if;
    normal := coalesce(site.operating_hours_override::jsonb->season->weekday,settings->season->weekday);
    starts := coalesce((normal->>'open')::time,case when weekday='sun' or season='winter' then time '08:00' else time '07:00' end);
    ends := coalesce((normal->>'close')::time,case when weekday='sun' then time '18:00' when season='winter' then time '19:00' else time '20:00' end);
    actual_open := coalesce(p_open,starts);
    actual_close := coalesce(p_close,ends);
    if actual_open>=actual_close or (p_open is not null and p_open<=starts) or (p_close is not null and p_close>=ends) then
      raise exception 'Special hours must shorten regular hours at site %.',site.site_code using errcode='22023';
    end if;
    insert into configuration_private.short_days(business_date,location_id,regular_minutes,opens,closes,reason,recorded_by)
    values(p_day,site.id,extract(epoch from ends-starts)/60,actual_open,actual_close,btrim(p_reason),auth.uid());
  end loop;
  return true;
end $$;

create function public.remove_holiday_hours(p_day date,p_site uuid,p_closed boolean,p_recorded timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform pos_import_private.require_admin();
  perform pg_advisory_xact_lock(24122026);
  if p_closed then
    delete from configuration_private.operating_closures where business_date=p_day
      and location_id is not distinct from p_site and recorded_at=p_recorded;
  else
    delete from configuration_private.short_days where business_date=p_day and location_id=p_site and recorded_at=p_recorded;
  end if;
  return found;
end $$;
revoke all on function public.holiday_hours(date), public.save_holiday_hours(date,uuid[],boolean,boolean,time,time,text),
  public.remove_holiday_hours(date,uuid,boolean,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.holiday_hours(date), public.save_holiday_hours(date,uuid[],boolean,boolean,time,time,text),
  public.remove_holiday_hours(date,uuid,boolean,timestamptz) to authenticated;

-- Extend the same scoped response as full closures. Do not alter submissions.
do $migration$
declare
  definition text := pg_get_functiondef('checklist_private.compliance_summary(date,date)'::regprocedure);
  marker constant text := 'return result;';
begin
  if array_length(string_to_array(definition,marker),1) is distinct from 2 or strpos(definition,'site_ids')=0 then
    raise exception 'Review checklist summary before adding Mid-Day exemptions';
  end if;
  execute replace(definition,marker,$sql$
    return result || jsonb_build_object('midday_excused',coalesce((
      select jsonb_agg(jsonb_build_object('location_id',s.location_id,'day',s.business_date))
      from configuration_private.short_days s where s.business_date between p_start and p_end
        and s.location_id=any(site_ids) and s.closes < time '15:00'
    ),'[]'::jsonb));
  $sql$);
end $migration$;

-- Each calendar day owns 1/7 of the non-salary budget. Snapshot the normal
-- duration at entry so a later seasonal switch cannot change past budgets.
create function labor_planner_private.holiday_budget(
  p_site uuid, p_sunday date, p_hourly numeric, p_combined numeric, p_salary boolean
) returns numeric language sql stable set search_path='' as $$
  with lost as (
    select count(distinct business_date)::numeric as days
    from configuration_private.operating_closures
    where business_date between p_sunday and p_sunday+6 and (location_id is null or location_id=p_site)
    union all
    select coalesce(sum(1 - extract(epoch from closes-opens)/(60 * regular_minutes)),0)
    from configuration_private.short_days
    where business_date between p_sunday and p_sunday+6 and location_id=p_site
  )
  select case
    when sum(days)=0 or p_hourly is null or p_hourly<=0 then case when p_salary then p_combined else p_hourly end
    else round(p_hourly*(7-sum(days))/7) + case when p_salary then 45 else 0 end
  end from lost
$$;
revoke all on function labor_planner_private.holiday_budget(uuid,date,numeric,numeric,boolean)
  from public,anon,authenticated,service_role;

-- Use identical targets for planner reads, draft validation, payroll and
-- meeting KPIs. Keep the existing access checks and full-service cap paths.
do $migration$
declare
  proc regprocedure;
  args text;
  definition text;
  hourly constant text := 't.labor_hours_non_salary';
  combined constant text := 't.labor_hours_with_salary';
  expr text;
begin
  for proc,args in values
    ('public.weekly_labor_planner(uuid,date)'::regprocedure,'p_location,p_week'),
    ('public.save_weekly_labor_plan(uuid,date,integer,jsonb)'::regprocedure,'p_location,p_week'),
    ('public.weekly_payroll_report(date,boolean)'::regprocedure,'s.site,p_end-6'),
    ('public.meeting_labor_hours(date,uuid[])'::regprocedure,'w.site,p_end-6')
  loop
    definition := pg_get_functiondef(proc);
    if array_length(string_to_array(definition,hourly),1) is distinct from 2
       or array_length(string_to_array(definition,combined),1) is distinct from 2 then
      raise exception 'Review changed labor calculation in % before applying holiday hours',proc;
    end if;
    expr := 'labor_planner_private.holiday_budget(' || args || ',t.labor_hours_non_salary,t.labor_hours_with_salary,';
    definition := replace(definition,combined,'__holiday_combined__');
    definition := replace(definition,hourly,expr || 'false)');
    definition := replace(definition,'__holiday_combined__',expr || 'true)');
    if proc='public.weekly_labor_planner(uuid,date)'::regprocedure then
      definition := replace(definition,'''labor_hours_non_salary'',',
        '''regular_hourly'',t.labor_hours_non_salary,''labor_hours_non_salary'',');
    end if;
    execute definition;
  end loop;
end $migration$;
notify pgrst, 'reload schema';
commit;
