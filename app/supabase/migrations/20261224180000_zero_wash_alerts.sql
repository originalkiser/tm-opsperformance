begin;
set local lock_timeout='3s';

-- Existing zeroes may be defaults from another field. Only an explicit zero is evidence.
alter table public.daily_logs add column wash_total_entered boolean;
create schema zero_wash_private;
revoke all on schema zero_wash_private from public,anon,authenticated,service_role;

-- No FK to daily_logs. Undo, correction and deletion must not erase the original observation.
create table zero_wash_private.alerts (
  id uuid primary key default gen_random_uuid(),
  site uuid not null references public.locations(id),
  day date not null,
  until_time time not null,
  total integer not null,
  detected_at timestamptz not null default now(),
  unique(site,day,until_time)
);
create table zero_wash_private.responses (
  alert uuid primary key references zero_wash_private.alerts(id),
  actor uuid not null,
  actor_name text not null,
  answer text not null check (answer in ('Open','Partially operational','Down','Entry error')),
  note text not null check (length(note)<=500),
  answered_at timestamptz not null default now()
);
-- Preserve a two-hour escalation even if a market temporarily has no active assignment.
create table zero_wash_private.escalations (
  alert uuid primary key references zero_wash_private.alerts(id)
);
alter table zero_wash_private.escalations enable row level security;
create table zero_wash_private.notices (
  alert uuid references zero_wash_private.alerts(id),
  recipient uuid not null,
  sent_at timestamptz not null default now(),
  read_at timestamptz,
  primary key(alert,recipient)
);
create index zero_wash_unread on zero_wash_private.notices(recipient) where read_at is null;
alter table zero_wash_private.alerts enable row level security;
alter table zero_wash_private.responses enable row level security;
alter table zero_wash_private.notices enable row level security;
revoke all on all tables in schema zero_wash_private from public,anon,authenticated,service_role;

create function zero_wash_private.scan(p_site uuid,p_day date) returns void
language plpgsql set search_path='' as $$
declare
  loc public.locations; cfg jsonb; season text; weekday text; hours jsonb;
  local_now timestamp; zone text; opening time; closing time;
  item record; previous_end time; run_start time; notified boolean; target uuid;
begin
  select * into strict loc from public.locations where id=p_site;
  zone:=coalesce(nullif(loc.timezone,''),'America/Chicago');
  local_now:=now() at time zone zone;
  if p_day<>local_now::date or loc.exclude_from_reporting is true then return; end if;
  perform pg_advisory_xact_lock(35614,hashtext(p_site::text));
  if not exists(select from public.daily_logs where location_id=p_site and log_date=p_day
      and wash_total_entered is true) then return; end if;
  select value::jsonb into cfg from public.app_settings where key='operating_hours';
  season:=case when cfg->>'active'='winter' then 'winter' else 'standard' end;
  weekday:=case when extract(dow from p_day)=0 then 'sun' else 'monSat' end;
  hours:=coalesce(cfg->'specialHours'->'*'->p_day::text,
    cfg->'specialHours'->p_site::text->p_day::text,
    loc.operating_hours_override::jsonb->season->weekday,cfg->season->weekday);
  if hours->>'closed'='true' then return; end if;
  opening:=coalesce((hours->>'open')::time,case when weekday='sun' or season='winter' then time '08:00' else time '07:00' end);
  closing:=coalesce((hours->>'close')::time,case when weekday='sun' then time '18:00' when season='winter' then time '19:00' else time '20:00' end);

  -- The last seller closes a shared checkpoint. A missing endpoint never proves a quiet hour.
  for item in
    with readings as (
      select distinct on (time_slot) time_slot::time as t,total_washes as n,wash_total_entered as entered
      from public.daily_logs
      where location_id=p_site and log_date=p_day and (total_washes>0 or wash_total_entered is true)
      order by time_slot,split_index desc nulls last
    )
    select b.t,b.n from readings b left join readings a on a.t=b.t-interval '1 hour'
    where b.entered is true and b.t>=opening+interval '1 hour' and b.t<=closing
      and b.t<=local_now::time and extract(minute from b.t)=0 and extract(second from b.t)=0
      and b.n=coalesce(a.n,case when b.t=opening+interval '1 hour' then 0 end)
      and not exists(select from readings r where r.t>=opening and r.t<b.t and
        (r.n>b.n or (r.t>b.t-interval '1 hour' and r.n<>b.n)))
      and not exists(select from public.downtime_logs d where d.location_id=p_site
        and coalesce(d.scope,'Site')='Site' and d.status in ('active','resolved')
        and d.started_at<((p_day+b.t) at time zone zone)
        and coalesce(d.ended_at,now())>((p_day+b.t-interval '1 hour') at time zone zone))
    order by b.t
  loop
    if previous_end is null or item.t<>previous_end+interval '1 hour' then
      run_start:=item.t;
      notified:=false;
    end if;
    previous_end:=item.t;
    insert into zero_wash_private.alerts(site,day,until_time,total)
      values(p_site,p_day,item.t,item.n) on conflict do nothing;
    select id into target from zero_wash_private.alerts
      where site=p_site and day=p_day and until_time=item.t;
    if exists(select from zero_wash_private.notices where alert=target) then notified:=true; end if;
    if not notified and item.t>=run_start+interval '1 hour' then
      insert into zero_wash_private.escalations(alert) values(target) on conflict do nothing;
      insert into zero_wash_private.notices(alert,recipient)
        select distinct target,a.account_id from am_compliance_private.assignments a
        join public.user_profiles u on u.id=a.account_id
        where a.market=loc.market and a.starts_on<=p_day and (a.ends_before is null or a.ends_before>p_day)
          and u.is_active and u.deleted_at is null
        on conflict do nothing;
      notified:=true;
    end if;
  end loop;
end $$;

-- Dispatch on the saved observation, independently of a response or an open browser.
create function zero_wash_private.observe() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform zero_wash_private.scan(new.location_id,new.log_date);
  return new;
end $$;
create trigger zero_wash_checkpoint after insert or update of total_washes,wash_total_entered,time_slot,split_index
on public.daily_logs for each row when (new.wash_total_entered is true)
execute function zero_wash_private.observe();
revoke all on all functions in schema zero_wash_private from public,anon,authenticated,service_role;

create function public.daily_zero_wash(p_site uuid,p_day date,p_alert uuid default null,
  p_answer text default null,p_note text default '') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who public.user_profiles; local_day date; selected zero_wash_private.alerts; explanation text:=btrim(coalesce(p_note,''));
begin
  select * into who from public.user_profiles where id=auth.uid() and is_active and deleted_at is null;
  if not found or who.role not in ('admin','store') or not coalesce(tm_ops_authorization.can_operate_at(p_site),false)
    or p_day is null then raise insufficient_privilege; end if;
  select (now() at time zone coalesce(nullif(timezone,''),'America/Chicago'))::date into strict local_day
    from public.locations where id=p_site;
  -- Recheck pre-entered readings as their local hour ends.
  if p_day=local_day then perform zero_wash_private.scan(p_site,p_day); end if;
  if p_alert is not null then
    select * into selected from zero_wash_private.alerts where id=p_alert and site=p_site;
    if not found then raise exception 'Reload the Daily Log to check this alert.'; end if;
    if p_answer is null or p_answer not in ('Open','Partially operational','Down','Entry error')
      or length(explanation)>500 or (explanation='' and (p_answer<>'Open' or exists(
        select from zero_wash_private.alerts a where a.site=p_site and a.day=selected.day
          and a.until_time=selected.until_time-interval '1 hour' and a.total=selected.total))) then
      raise exception 'Choose a status and explain consecutive hours or exceptions.';
    end if;
    insert into zero_wash_private.responses(alert,actor,actor_name,answer,note)
      values(p_alert,who.id,coalesce(who.name,'TM Ops user'),p_answer,explanation) on conflict do nothing;
    if not found then raise exception 'Already answered. Refresh to see the recorded response.'; end if;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',a.id,'day',a.day,'ending',to_char(a.until_time,'HH24:MI'),'total',a.total,'detected',a.detected_at,
    'answer',r.answer,'note',r.note,'by',r.actor_name,'at',r.answered_at,
    'consecutive',exists(select from zero_wash_private.alerts prev where prev.site=a.site and prev.day=a.day
      and prev.until_time=a.until_time-interval '1 hour' and prev.total=a.total),
    'escalated',exists(select from zero_wash_private.escalations q where q.alert=a.id),
    'sent',exists(select from zero_wash_private.notices n where n.alert=a.id))
    order by a.day,a.until_time),'[]'::jsonb)
    from zero_wash_private.alerts a left join zero_wash_private.responses r on r.alert=a.id
    where a.site=p_site and (a.day=p_day or (p_day=local_day and r.alert is null)));
end $$;

create function public.zero_wash_inbox(p_read uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select from public.user_profiles where id=auth.uid() and is_active
    and deleted_at is null) then raise insufficient_privilege; end if;
  if p_read is not null then
    update zero_wash_private.notices set read_at=now()
      where recipient=auth.uid() and alert=p_read and read_at is null;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'site',l.name,'day',a.day,
    'ending',to_char(a.until_time,'HH24:MI'),'total',a.total,'answer',r.answer,'note',r.note,
    'firstAnswer',first_response.answer,'firstNote',first_response.note) order by n.sent_at desc),'[]'::jsonb)
    from zero_wash_private.notices n join zero_wash_private.alerts a on a.id=n.alert
    join public.locations l on l.id=a.site
    left join zero_wash_private.responses r on r.alert=a.id
    left join zero_wash_private.alerts prev on prev.site=a.site and prev.day=a.day and prev.until_time=a.until_time-interval '1 hour'
    left join zero_wash_private.responses first_response on first_response.alert=prev.id
    where n.recipient=auth.uid() and n.read_at is null
      and exists(select from am_compliance_private.assignments m where m.market=l.market and m.account_id=auth.uid()
        and m.starts_on<=(now() at time zone m.timezone)::date
        and (m.ends_before is null or m.ends_before>(now() at time zone m.timezone)::date)));
end $$;
revoke all on function public.daily_zero_wash(uuid,date,uuid,text,text),public.zero_wash_inbox(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.daily_zero_wash(uuid,date,uuid,text,text),public.zero_wash_inbox(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
