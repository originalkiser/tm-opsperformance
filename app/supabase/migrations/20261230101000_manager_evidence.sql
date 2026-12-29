begin;
set local lock_timeout='4s';
create or replace function manager_scores.facts(s uuid, m uuid, first_day date, last_day date, zone text)
returns jsonb language sql stable set search_path='' as $$
with days as (
  select first_day+i as day, case when extract(dow from first_day+i)=0 then 'sun' else 'monSat' end as weekday
  from generate_series(0,last_day-first_day) i
), settings as (
  select l.operating_hours_override::jsonb as overrides, l.downtime_tracking_enabled as tracked,
    (select value::jsonb from public.app_settings where key='operating_hours') cfg
  from public.locations l where id=s
), calendar as (
  select day,weekday,season,coalesce(cfg->'specialHours'->'*'->day::text,
    cfg->'specialHours'->s::text->day::text,overrides->season->weekday,cfg->season->weekday) hours
  from days cross join settings cross join lateral
    (select case when cfg->>'active'='winter' then 'winter' else 'standard' end season) mode
), windows as (
  select tstzrange((day+coalesce((hours->>'open')::time,case when weekday='sun' or season='winter' then time '08:00' else time '07:00' end)) at time zone zone,
    (day+coalesce((hours->>'close')::time,case when weekday='sun' then time '18:00' when season='winter' then time '19:00' else time '20:00' end)) at time zone zone,'[)') as span
  from calendar where hours->>'closed' is distinct from 'true'
), events as (
  select d.started_at,tstzrange(d.started_at,coalesce(d.ended_at,now()),'[)') span,
    coalesce(d.scope,'Site')='Site' as whole,
    coalesce(d.downtime_type,'') not in ('Weather','Utility','Planned') as chargeable,
    coalesce(r.received,(to_jsonb(d)->>'created_at')::timestamptz) received
  from public.downtime_logs d left join manager_scores.receipts r on r.event=d.id::text
  where d.location_id=s and d.status in ('active','resolved')
    and d.started_at<((last_day+1)::timestamp at time zone zone)
    and coalesce(d.ended_at,now())>greatest(first_day::timestamp at time zone zone,d.started_at)
), outages as (
  select unnest(range_agg(w.span * e.span)) as span
  from windows w join events e on w.span && e.span where whole and chargeable
), reports as (
  select received<=started_at+interval '60 minutes' ok from events
  where started_at>=first_day::timestamp at time zone zone and received is not null
  union all
  select r.answered_at<=a.detected_at+interval '60 minutes' and
    (r.answer in ('Open','Entry error') or exists (
      select from events e where (e.whole or r.answer='Partially operational')
      and e.span && tstzrange((a.day+a.until_time-interval '1 hour') at time zone zone,
                              (a.day+a.until_time) at time zone zone,'[)')))
  from zero_wash_private.alerts a left join zero_wash_private.responses r on a.id=r.alert
  where a.site=s and a.day between first_day and last_day
), weeks as (
  select day,t.full_service_labor_percentage is not null as full_service,
    labor_planner_private.holiday_budget(s,day-6,t.labor_hours_non_salary,t.labor_hours_with_salary,false) as budget,
    (select coalesce(sum(hours) filter(where description in ('Regular','Overtime')),0)
     from payroll_private.lines where site=s and ending=day and right(department,1)<>'1' having count(*)>0) worked
  from days left join public.budget_targets t on t.location_id=s
    and t.target_month=date_trunc('month',(day-6)::timestamp)::date
  where extract(dow from day)=6
), audit as (
  select answers::jsonb a,template_snapshot::jsonb->'definition' items
  from public.checklist_submissions c where location_id=s and template_key='monthly_site_assessment'
    and status='submitted' and period_date between first_day and last_day
    and coalesce(c.audit_approval->>'status','approved')='approved'
    and to_jsonb(c)->>'working_copy_id' is null
  order by submitted_at desc limit 1
), checks as (
  select a->(q->>'id')->>'value' answer from audit cross join lateral jsonb_array_elements(items) q
  where q->>'type' is distinct from 'text'
    and (q#>>'{condition,item_id}' is null or a->(q#>>'{condition,item_id}')->>'value'=q#>>'{condition,value}')
    and q->'options' ? (a->(q->>'id')->>'value')
), tasks as (
  select a.id,a.action,a.due_date,a.completed_at,a.disposition, (a.completed_at at time zone zone)::date<=a.due_date ok
  from leadership_private.actions a join leadership_private.entries e on e.id=a.entry_id
  where a.owner_id=m and a.due_date between first_day and (first_day+interval '1 month')::date-1 and e.status in ('complete','published')
    and (a.assigned_site=s or (a.assigned_site is null and (e.location_id=s or (e.location_id is null and s=any(e.site_ids)))))
)
select jsonb_build_object(
  'labor',(select case when count(*)=0 then null when bool_and(full_service) then '[0,0]'::jsonb
    when bool_and(worked is not null and budget>0 and budget is not null and not full_service) and sum(budget)>0
    then jsonb_build_array(sum(worked),sum(budget)) end from weeks),
  'audit',(select case when count(*)>0 then jsonb_build_array(count(*) filter(where answer='Passed'),count(*)) end
    from checks where answer in ('Passed','Failed')),
  'actions',(select jsonb_build_array(count(*) filter(where ok),count(*)) from tasks where disposition is null and due_date<=last_day),
  'actionDetails',coalesce((select jsonb_agg(jsonb_build_object('title',action,'due',due_date,
    'status',coalesce(disposition,case when ok then 'On time' when completed_at is not null then 'Completed late'
      when due_date>last_day then 'Not yet due' else 'Overdue' end)) order by due_date,id) from tasks),'[]'::jsonb),
  'laborWeeks',coalesce((select jsonb_agg(jsonb_build_object('ending',day,'worked',worked,
    'budget',budget,'percentageOnly',full_service) order by day) from weeks),'[]'::jsonb),
  'safety',case when exists(select from public.checklist_submissions c where c.location_id=s
    and c.period_date=date_trunc('quarter',first_day::timestamp)::date and c.template_key='quarterly_safety_audit'
    and c.status='submitted' and coalesce(c.audit_approval->>'status','approved')='approved'
    and to_jsonb(c)->>'working_copy_id' is null) then 'Approved'
    when (date_trunc('quarter',first_day::timestamp)+interval '3 months')::date<=last_day+1 then 'No approved submission'
    else 'Pending this quarter' end,
  'reporting',(select jsonb_build_array(count(*) filter(where ok),count(*)) from reports),
  'uptime',case when (select tracked from settings) is false then '[0,0]'::jsonb else jsonb_build_array(
    coalesce((select sum(extract(epoch from upper(span)-lower(span)))/60 from outages),0),
    coalesce((select sum(extract(epoch from upper(span)-lower(span)))/60 from windows),0)) end
)
$$;
commit;
