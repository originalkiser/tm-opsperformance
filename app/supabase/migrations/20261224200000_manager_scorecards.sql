begin;
set local lock_timeout='4s';

create schema manager_scores;
revoke all on schema manager_scores from public,anon,authenticated,service_role;
create table manager_scores.history (
  site uuid not null, period date not null, manager uuid not null,
  version integer not null, evidence jsonb not null,
  published_by uuid not null, published_at timestamptz not null default now(),
  primary key(site,period,version)
);
create index own_score_history on manager_scores.history(manager,period);
alter table manager_scores.history enable row level security;
revoke all on manager_scores.history from public,anon,authenticated,service_role;

-- Preserve first report time independently of later corrections or client clocks.
create table manager_scores.receipts (event text primary key, received timestamptz not null default now());
alter table manager_scores.receipts enable row level security;
revoke all on manager_scores.receipts from public,anon,authenticated,service_role;
create function manager_scores.receive() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into manager_scores.receipts(event) values(new.id::text) on conflict do nothing;
  return new;
end $$;
revoke all on function manager_scores.receive() from public,anon,authenticated,service_role;
create trigger manager_score_receipt after insert on public.downtime_logs
for each row execute function manager_scores.receive();

-- Return counts only. Never send payroll lines, meeting details, audit answers or alert notes.
create function manager_scores.facts(s uuid, m uuid, first_day date, last_day date, zone text)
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
  select (a.completed_at at time zone zone)::date<=a.due_date ok
  from leadership_private.actions a join leadership_private.entries e on e.id=a.entry_id
  where a.owner_id=m and a.due_date between first_day and last_day and e.status='complete'
    and (e.location_id=s or (e.location_id is null and s=any(e.site_ids)))
)
select jsonb_build_object(
  'labor',(select case when count(*)=0 then null when bool_and(full_service) then '[0,0]'::jsonb
    when bool_and(worked is not null and budget is not null and not full_service) and sum(budget)>0
    then jsonb_build_array(sum(worked),sum(budget)) end from weeks),
  'audit',(select case when count(*)>0 then jsonb_build_array(count(*) filter(where answer='Passed'),count(*)) end
    from checks where answer in ('Passed','Failed')),
  'actions',(select jsonb_build_array(count(*) filter(where ok),count(*)) from tasks),
  'reporting',(select jsonb_build_array(count(*) filter(where ok),count(*)) from reports),
  'uptime',case when (select tracked from settings) is false then '[0,0]'::jsonb else jsonb_build_array(
    coalesce((select sum(extract(epoch from upper(span)-lower(span)))/60 from outages),0),
    coalesce((select sum(extract(epoch from upper(span)-lower(span)))/60 from windows),0)) end
)
$$;
revoke all on function manager_scores.facts(uuid,uuid,date,date,text) from public,anon,authenticated,service_role;

create function public.manager_scorecard(p_site uuid,p_month date,p_manager uuid default null,
  p_publish jsonb default null,p_legacy jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  viewer public.user_profiles; admin_view boolean; zone text; today date; cutoff date;
  people jsonb; history jsonb; legacy jsonb; facts jsonb; manager uuid; k text; pair jsonb;
begin
  select * into viewer from public.user_profiles where id=auth.uid() and is_active and deleted_at is null;
  if not found or viewer.role is null or viewer.role not in ('admin','store') then raise insufficient_privilege; end if;
  admin_view:=viewer.role='admin';
  if admin_view then
    if not coalesce(leadership_private.site_access(viewer.id,p_site),false) then raise insufficient_privilege; end if;
  elsif viewer.location_id is distinct from p_site or p_manager is not null or p_publish is not null or p_legacy is not null then
    raise insufficient_privilege;
  end if;
  select coalesce(nullif(timezone,''),'America/Chicago') into strict zone from public.locations
    where id=p_site and exclude_from_reporting is not true;
  today:=(now() at time zone zone)::date;
  if p_month is null or not isfinite(p_month) or extract(day from p_month)<>1 or p_month>today then
    raise exception 'Choose a current or previous month.';
  end if;
  cutoff:=least(today-1,(p_month+interval '1 month')::date-1);

  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id),'[]') into people
    from public.user_profiles where role='store' and location_id=p_site and is_active and deleted_at is null;
  if p_manager is not null then
    if not people @> jsonb_build_array(jsonb_build_object('id',p_manager)) then raise insufficient_privilege; end if;
    manager:=p_manager;
  elsif jsonb_array_length(people)=1 then
    manager:=(people->0->>'id')::uuid;
  end if;
  if not admin_view then
    manager:=case when p_month=date_trunc('month',today::timestamp)::date then viewer.id end;
  end if;

  if admin_view then
    select jsonb_build_object('name',c.manager_name,'values',jsonb_build_array(
      c.problem_solving,
      c.consistency,
      c.stay_open_mentality,
      c.team_leadership,
      c.compliance,
      c.communication,
      c.car_wash_knowledge,
      c.kpi_targeting,
      c.team_player,
      c.site_management))
      into legacy from public.ownership_scorecard_entries c where c.location_id=p_site and c.score_month=p_month;
  end if;
  if manager is not null and cutoff>=p_month and not exists(
    select from manager_scores.history where site=p_site and period=p_month and version=1
  ) then
    facts:=manager_scores.facts(p_site,manager,p_month,cutoff,zone);
  end if;
  if p_publish is not null or p_legacy is not null then
    if not admin_view or manager is null or (p_publish is not null and p_legacy is not null) then raise insufficient_privilege; end if;
    if p_legacy is not null then
      if legacy is distinct from p_legacy or legacy->'values' @> '[null]'::jsonb then raise exception 'Recheck the original ratings.'; end if;
      insert into manager_scores.history values(p_site,p_month,manager,0,legacy->'values',viewer.id,now());
    else
      if p_month+interval '1 month'>today or facts is null or p_publish->'facts' is distinct from facts
        or exists(select from jsonb_each(facts) where value='null'::jsonb) then
        raise exception 'Month open, incomplete or changed. Refresh the scorecard.';
      end if;
      if (p_publish->'conversion'->>1)::numeric not in (0,0.1)
        or (p_publish->'mix'->>1)::numeric not in (0,0.6)
        or (p_publish->'rating'->>1)::numeric not in (0,4.8)
        or (p_publish->'revenue'->>1)::numeric<=0
        or p_publish->'reviews'->1 is distinct from p_publish->'growth'->1 then
        raise exception 'Invalid targets. Reload the reports.';
      end if;
      -- Admin attests to the public report inputs. Private measures are always rebuilt here.
      foreach k in array array['revenue','conversion','mix','growth','rating','reviews','daily','weekly','entries'] loop
        pair:=p_publish->k;
        if jsonb_typeof(pair) is distinct from 'array' or jsonb_array_length(pair)<>2
          or jsonb_typeof(pair->0)<>'number' or jsonb_typeof(pair->1)<>'number' or (pair->>1)::numeric<0 then
          raise exception 'Incomplete report. Refresh the scorecard.';
        end if;
        if ((pair->>1)::numeric=0 and (pair->>0)::numeric<>0)
          or (k in ('daily','weekly','entries') and ((pair->>0)::numeric<0 or (pair->>0)::numeric>(pair->>1)::numeric)) then
          raise exception 'Invalid coverage. Reload the reports.';
        end if;
        facts:=facts||jsonb_build_object(k,pair);
      end loop;
      insert into manager_scores.history values(p_site,p_month,manager,1,facts,viewer.id,now());
    end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('site',h.site,'location',l.name,'month',h.period,'manager',h.manager,
    'name',u.name,'version',h.version,'evidence',h.evidence,'published',h.published_at) order by h.period desc,h.version desc),'[]')
    into history from manager_scores.history h join public.locations l on l.id=h.site
    left join public.user_profiles u on u.id=h.manager
    where case when admin_view then h.site=p_site else h.manager=viewer.id end;
  return jsonb_build_object('history',history,'people',case when admin_view then people else '[]'::jsonb end,
    'manager',manager,'facts',facts,'legacy',legacy,'end',cutoff,'today',today);
end $$;
revoke all on function public.manager_scorecard(uuid,date,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.manager_scorecard(uuid,date,uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
