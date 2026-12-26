begin;
set local lock_timeout='4s';

create table leadership_private.meeting_schedules (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.user_profiles(id),
  kind text not null check(kind in ('monday','friday','one_on_one')),
  market text, location_id uuid references public.locations(id), gm_id uuid references public.user_profiles(id),
  weekday int not null check(weekday between 1 and 7),
  starts time not null check(starts < '24:00'),
  zone text not null,
  enabled boolean not null default true,
  enabled_from timestamptz not null default now(),
  check(case when kind='one_on_one' then location_id is not null and gm_id is not null and market is null
    else location_id is null and gm_id is null and market is not null and weekday=case kind when 'monday' then 1 else 5 end end)
);
create unique index recurring_site on leadership_private.meeting_schedules(owner_id,location_id) where location_id is not null;
create unique index recurring_market on leadership_private.meeting_schedules(owner_id,kind,market) where market is not null;
create table leadership_private.meeting_exceptions (
  schedule_id uuid references leadership_private.meeting_schedules(id),
  monday date check(extract(isodow from monday)=1),
  skip boolean not null, weekday int not null check(weekday between 1 and 7),
  starts time not null check(starts < '24:00'),
  primary key(schedule_id,monday)
);
-- Freeze the time zone and the link for this occurrence, independent of later schedule edits.
create table leadership_private.meeting_occurrences (
  schedule_id uuid references leadership_private.meeting_schedules(id),
  monday date, entry_id uuid unique references leadership_private.entries(id) on delete cascade,
  zone text not null, starts time not null, primary key(schedule_id,monday)
);
alter table leadership_private.meeting_schedules enable row level security;
alter table leadership_private.meeting_exceptions enable row level security;
alter table leadership_private.meeting_occurrences enable row level security;
revoke all on leadership_private.meeting_schedules, leadership_private.meeting_exceptions,
  leadership_private.meeting_occurrences from public,anon,authenticated;

create function leadership_private.schedule_sites(s leadership_private.meeting_schedules)
returns uuid[] language sql stable set search_path='' as $$
  select array_agg(l.id order by l.id) from public.locations l where l.exclude_from_reporting is not true
    and (l.id=s.location_id or l.market=s.market)
$$;

-- Build the same editable fields as meetingAgendaTools. No KPI data, recipients or notifications are frozen here.
create function leadership_private.prepare_meetings(at_time timestamptz, only_owner uuid default null)
returns integer language plpgsql security definer set search_path='' as $$
declare
  s leadership_private.meeting_schedules;
  ex leadership_private.meeting_exceptions;
  local_now timestamp; wk date; day date; sites uuid[]; eid uuid; scope_key text;
  settings jsonb; rev int; agenda jsonb; blocks jsonb; content jsonb; notes jsonb;
  made int := 0;
begin
  for s in select * from leadership_private.meeting_schedules
    where enabled and (only_owner is null or owner_id=only_owner) order by id for update
  loop
    local_now := at_time at time zone s.zone;
    wk := date_trunc('week',local_now + interval '1 day')::date;
    if (s.enabled_from at time zone s.zone)::date >= wk or local_now < (wk-1) + time '06:00' then continue; end if;
    if exists(select from leadership_private.meeting_occurrences o where o.schedule_id=s.id and o.monday=wk) then continue; end if;
    select * into ex from leadership_private.meeting_exceptions where schedule_id=s.id and monday=wk;
    if ex.skip then continue; end if;
    day := wk + (coalesce(ex.weekday,s.weekday)-1);
    sites := leadership_private.schedule_sites(s);
    if not coalesce(leadership_private.site_set_access(s.owner_id,sites),false)
      or (s.kind='one_on_one' and not leadership_private.gm_at(s.gm_id,sites)) then continue; end if;
    scope_key := leadership_private.draft_scope(s.kind,day,s.location_id,s.market);
    perform pg_advisory_xact_lock(hashtextextended(scope_key,7146));
    -- Surface an existing entry only for its reviewer. Never replace its content or claim another AM's work.
    select e.id into eid from leadership_private.entries e where e.week_start=wk and e.kind=s.kind
      and (e.location_id=s.location_id or e.market=s.market) and e.reviewer_id=s.owner_id
      and leadership_private.site_set_access(s.owner_id,e.site_ids) for key share;
    if found then
      insert into leadership_private.meeting_occurrences values(s.id,wk,eid,s.zone,coalesce(ex.starts,s.starts))
        on conflict do nothing;
      continue;
    end if;
    if exists(select from leadership_private.draft_deletions d where d.scope=scope_key) then continue; end if;
    content := '{}'; notes := '{}'; blocks := '[]';
    if s.kind='one_on_one' then
      select t.settings,t.revision into settings,rev from leadership_private.gm_template t;
      agenda := coalesce(settings->'sectionOrder','["previous","performance","photos","coaching","recap","content","new_actions","email"]');
      notes := jsonb_strip_nulls(jsonb_build_object('templateRevision',rev,'sectionOrder',agenda,
        'topicOrder',settings->'topicOrder','templatePrompts',settings->'prompts'));
      if agenda ? 'content' and btrim(settings->>'intro')<>'' then
        blocks := jsonb_build_array(jsonb_build_object('kind','text','section','content','id',gen_random_uuid(),'text',settings->>'intro'));
      end if;
    else
      select t.settings,t.revision into settings,rev from leadership_private.market_templates t where t.kind=s.kind;
      agenda := coalesce(settings->'sectionOrder',case s.kind when 'monday' then
        '["briefing","compliance","photos","performance","cancellations","actions","forecast","notes"]'::jsonb
        else '["briefing","reviews","cancellations","compliance","photos","performance","forecast","actions","notes"]'::jsonb end);
      if s.kind='monday' and agenda ? 'briefing' and btrim(settings#>>'{starters,briefing}')<>'' then
        content := jsonb_build_object('leadership',settings#>>'{starters,briefing}');
      end if;
      select coalesce(jsonb_agg(jsonb_build_object('kind','text','section',k,'id',gen_random_uuid(),'text',v)),'[]')
        into blocks from jsonb_each_text(settings->'starters') as fields(k,v)
        where btrim(v)<>'' and (s.kind='friday' or k='photo_review')
          and agenda ? (case when k='photo_review' then 'photos' when k in ('market_reviews','five_star','one_star') then 'reviews' else k end);
    end if;
    if blocks <> '[]' then content := content || jsonb_build_object('briefing_content',blocks::text); end if;
    insert into leadership_private.entries(kind,meeting_date,scheduled_time,location_id,market,gm_id,reviewer_id,
      created_by,status,site_ids,body,snapshot)
    values(s.kind,day,coalesce(ex.starts,s.starts),s.location_id,s.market,s.gm_id,s.owner_id,s.owner_id,'draft',sites,content,
      case when s.kind='one_on_one' then '{}'::jsonb else jsonb_build_object('marketOrder',agenda,'templateRevision',rev) end)
    on conflict do nothing returning id into eid;
    if eid is null then continue; end if;
    if s.kind='one_on_one' then
      insert into leadership_private.coaching(entry_id,responses) values(eid,notes);
    end if;
    insert into leadership_private.meeting_occurrences values(s.id,wk,eid,s.zone,coalesce(ex.starts,s.starts));
    made := made+1;
  end loop;
  return made;
end;
$$;
revoke all on function leadership_private.prepare_meetings(timestamptz,uuid),
  leadership_private.schedule_sites(leadership_private.meeting_schedules) from public,anon,authenticated;

create function public.leadership_schedule(p_change jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  s leadership_private.meeting_schedules;
  sites uuid[]; wk date; op text := p_change->>'op';
begin
  if leadership_private.active_role(actor) is distinct from 'admin' then raise exception 'Access denied'; end if;
  if p_change is not null then
    if op='add' then
      s.owner_id := actor;
      s.kind := p_change->>'kind';
      s.location_id := (p_change->>'location_id')::uuid;
      s.market := p_change->>'market';
    else
      select * into s from leadership_private.meeting_schedules
        where owner_id=actor and id=(p_change->>'id')::uuid for update;
      if not found then raise exception 'Schedule unavailable'; end if;
    end if;
    if op='pause' then
      update leadership_private.meeting_schedules set enabled=false where id=s.id;
    else
      sites := leadership_private.schedule_sites(s);
      if not coalesce(leadership_private.site_set_access(actor,sites),false) then raise exception 'Location access required'; end if;
      if op in ('add','save') then
        s.gm_id := (p_change->>'gm_id')::uuid;
        s.starts := (p_change->>'starts')::time;
        s.weekday := (p_change->>'weekday')::int;
        s.zone := p_change->>'zone';
        if s.kind='one_on_one' then
          if not leadership_private.gm_at(s.gm_id,sites) then raise exception 'Choose an active GM at this site'; end if;
          select timezone into s.zone from public.locations where id=s.location_id;
        end if;
        if not exists(select from pg_timezone_names where name=s.zone) then raise exception 'Choose a valid time zone'; end if;
        perform pg_advisory_xact_lock(hashtextextended(s.kind || coalesce(s.market,s.location_id::text), 7103));
        if exists(select from leadership_private.meeting_schedules other where other.owner_id<>actor and other.enabled
          and other.kind=s.kind and (other.market=s.market or other.location_id=s.location_id)
          and leadership_private.site_set_access(other.owner_id,sites)) then
          raise exception 'Another area manager already schedules this meeting. Pause the original schedule first.';
        end if;
        if op='add' then
          insert into leadership_private.meeting_schedules(owner_id,kind,market,location_id,gm_id,weekday,starts,zone)
            values(actor,s.kind,s.market,s.location_id,s.gm_id,s.weekday,s.starts,s.zone);
        else
          update leadership_private.meeting_schedules set gm_id=s.gm_id,weekday=s.weekday,starts=s.starts,zone=s.zone,enabled=true,
            enabled_from=case when enabled then enabled_from else now() end where id=s.id;
        end if;
      elsif op in ('skip','move','reset') then
        wk := (p_change->>'week')::date;
        if wk is null or extract(isodow from wk)<>1 or wk+6 < (now() at time zone s.zone)::date then raise exception 'Choose a current or future Monday'; end if;
        if exists(select from leadership_private.entries e where e.week_start=wk and e.kind=s.kind
          and (e.market=s.market or e.location_id=s.location_id)) then
          raise exception 'Already prepared. Open this week’s meeting to edit the time or delete its draft to skip.';
        end if;
        delete from leadership_private.meeting_exceptions where schedule_id=s.id and monday=wk;
        if op<>'reset' then
          insert into leadership_private.meeting_exceptions values(s.id,wk,op='skip',
            case when op='skip' or s.kind<>'one_on_one' then s.weekday else (p_change->>'weekday')::int end,
            case when op='skip' then s.starts else (p_change->>'starts')::time end);
        end if;
      else raise exception 'Unsupported schedule change'; end if;
    end if;
  end if;
  return coalesce((select jsonb_agg(to_jsonb(m) || jsonb_build_object('exceptions',
    coalesce((select jsonb_agg(to_jsonb(x) order by x.monday) from leadership_private.meeting_exceptions x
      where x.schedule_id=m.id and x.monday>=current_date-7),'[]')) order by m.weekday,m.starts)
    from leadership_private.meeting_schedules m where owner_id=actor
      and leadership_private.site_set_access(actor,leadership_private.schedule_sites(m))),'[]');
exception when unique_violation then raise exception 'This meeting is already scheduled. Edit the existing schedule.';
end;
$$;

create function public.leadership_meeting_inbox()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'date',e.meeting_date,
    'name',coalesce(e.market,l.name),'starts',coalesce(e.scheduled_time,o.starts),'zone',o.zone,
    'state',case when e.status<>'draft' then 'Completed'
      when e.meeting_date+coalesce(e.scheduled_time,o.starts) < (now() at time zone o.zone) then 'Overdue'
      when e.meeting_date=(now() at time zone o.zone)::date then 'Meeting today'
      else 'Ready for review' end)
    order by e.status<>'draft',e.meeting_date,coalesce(e.scheduled_time,o.starts)),'[]')
  from leadership_private.meeting_occurrences o join leadership_private.entries e on e.id=o.entry_id
  left join public.locations l on l.id=e.location_id
  where e.reviewer_id=auth.uid() and leadership_private.site_set_access(auth.uid(),e.site_ids)
    and (e.status='draft' or e.meeting_date >= (now() at time zone o.zone)::date-7)
$$;
revoke all on function public.leadership_schedule(jsonb),public.leadership_meeting_inbox() from public,anon,authenticated;
grant execute on function public.leadership_schedule(jsonb),public.leadership_meeting_inbox() to authenticated;

-- Hourly UTC checks also catch up after a missed Sunday run, including DST transitions.
create extension if not exists pg_cron;
select cron.schedule('tm-prepare-meetings','0 * * * *','select leadership_private.prepare_meetings(now())');
commit;
