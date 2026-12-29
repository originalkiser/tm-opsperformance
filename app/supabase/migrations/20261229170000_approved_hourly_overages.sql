begin;
set local lock_timeout='4s';

-- Extra hourly hours an Admin approves for one site and payroll week, such as
-- covering a salaried GM on PTO. Zero hours records a removed approval.
create table labor_planner_private.hourly_overages (
  location_id uuid not null references public.locations(id),
  week_start date not null check (extract(dow from week_start)=0),
  hours numeric(6,2) not null check (hours between 0 and 500),
  reason text not null check (length(btrim(reason)) between 1 and 200),
  approved_by uuid not null,
  approved_by_name text,
  approved_at timestamptz not null default now(),
  primary key (location_id,week_start)
);
alter table labor_planner_private.hourly_overages enable row level security;
revoke all on labor_planner_private.hourly_overages from public,anon,authenticated,service_role;

-- Planner, draft validation, payroll, meetings, Bloom Growth and the Manager
-- Scorecard already read their hours budgets here, so they all stay in step.
-- The combined budget keeps the GM's 45 hours, which already cover hourly hours
-- worked while the GM is off. It rises only if the hourly budget passes it.
create or replace function labor_planner_private.holiday_budget(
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
  ), base as (
    select case when unchanged then p_hourly else round(p_hourly*(7-days)/7) end as hourly,
      case when unchanged then p_combined else round(p_hourly*(7-days)/7)+45 end as combined
    from (select sum(days) as days, sum(days)=0 or p_hourly is null or p_hourly<=0 as unchanged from lost) l
  ), extra as (
    select coalesce(sum(hours),0) as hours from labor_planner_private.hourly_overages
    where location_id=p_site and week_start=p_sunday and p_hourly>0
  )
  select case
    when not p_salary then hourly+extra.hours
    when extra.hours=0 or combined is null then combined
    else greatest(combined,hourly+extra.hours)
  end from base cross join extra
$$;

create function public.approve_weekly_labor_overage(p_location uuid,p_week date,p_hours numeric,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  approver text;
  previous labor_planner_private.hourly_overages;
begin
  if labor_planner_private.site_role(p_location) is distinct from 'admin' then
    raise exception 'Only authorized Admin accounts can approve extra hours' using errcode='42501';
  end if;
  if p_week is null or not isfinite(p_week) or extract(dow from p_week)<>0 then raise exception 'Select a Sunday'; end if;
  if p_hours is null or p_hours not between 0 and 500 then raise exception 'Enter up to 500 extra hours'; end if;
  if coalesce(length(btrim(p_reason)),0) not between 1 and 200 then raise exception 'Enter a reason, up to 200 characters'; end if;
  if p_hours>0 and not exists (
    select from public.budget_targets t where t.location_id=p_location
      and t.target_month=date_trunc('month',p_week::timestamp)::date
      and t.full_service_labor_percentage is null and t.labor_hours_non_salary>0
  ) then raise exception 'Set this month''s hourly labor budget first'; end if;
  select coalesce(name,email) into approver from public.user_profiles where id=auth.uid();
  perform pg_advisory_xact_lock(hashtextextended(p_location::text||p_week,0));
  select * into previous from labor_planner_private.hourly_overages where location_id=p_location and week_start=p_week;
  insert into labor_planner_private.hourly_overages as o
    values(p_location,p_week,p_hours,btrim(p_reason),auth.uid(),approver,now())
  on conflict(location_id,week_start) do update set hours=excluded.hours,reason=excluded.reason,
    approved_by=excluded.approved_by,approved_by_name=excluded.approved_by_name,approved_at=excluded.approved_at;
  insert into public.edit_audit_log(table_name,location_id,period,changed_by,changed_by_name,summary,old_values,new_values)
  values('hourly_overages',p_location,date_trunc('month',p_week::timestamp)::date,auth.uid(),approver,
    'Week of '||p_week||' extra hourly hours: '||trim_scale(coalesce(previous.hours,0))||' → '||trim_scale(p_hours)||' ('||btrim(p_reason)||')',
    case when previous.location_id is null then '{}' else jsonb_build_object('hours',previous.hours,'reason',previous.reason) end,
    jsonb_build_object('week',p_week,'hours',p_hours,'reason',btrim(p_reason)));
  return true;
end $$;
revoke all on function public.approve_weekly_labor_overage(uuid,date,numeric,text) from public,anon,authenticated,service_role;
grant execute on function public.approve_weekly_labor_overage(uuid,date,numeric,text) to authenticated;

-- Show the approval beside the budget it changes. Keep the existing access checks.
do $migration$
declare
  definition text := pg_get_functiondef('public.weekly_labor_planner(uuid,date)'::regprocedure);
  marker constant text := '''cap'', (select';
begin
  if array_length(string_to_array(definition,marker),1) is distinct from 2 then
    raise exception 'Review the changed planner before adding approved hours';
  end if;
  execute replace(definition,marker,$sql$'overage', (select jsonb_build_object('hours',o.hours,'reason',o.reason,
      'by',o.approved_by_name,'at',o.approved_at) from labor_planner_private.hourly_overages o
      where o.location_id=p_location and o.week_start=p_week and o.hours>0),
    $sql$||marker);
end $migration$;
notify pgrst,'reload schema';
commit;
