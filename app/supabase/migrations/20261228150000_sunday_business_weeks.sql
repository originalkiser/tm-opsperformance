begin;
set local lock_timeout='4s';

-- Do not choose between existing records or alter their dates or published snapshots.
lock table leadership_private.meeting_schedules, leadership_private.entries,
  leadership_private.meeting_exceptions, leadership_private.meeting_occurrences,
  leadership_private.draft_deletions in access exclusive mode;
do $$
begin
  if exists (
    select 1 from leadership_private.entries where kind='one_on_one'
    group by location_id, meeting_date - extract(dow from meeting_date)::int having count(*)>1
  ) then
    raise exception 'Two GM meetings fall in one Sunday week. Review conflicting records before migrating.';
  end if;
end $$;

alter table leadership_private.entries alter column week_start
  set expression as (meeting_date - extract(dow from meeting_date)::int);

-- Deleted drafts recorded only a week, not a specific meeting date.
update leadership_private.draft_deletions
  set week_start=week_start-1, scope=jsonb_set(scope::jsonb,'{1}',to_jsonb(week_start-1))::text;

create or replace function leadership_private.draft_scope(kind text, day date, site uuid, market text)
returns text language sql immutable set search_path = '' as $$
  select jsonb_build_array(kind, day - extract(dow from day)::int,
    case when kind = 'one_on_one' then site::text else market end)::text
$$;

-- Accept any day in the requested week, including older clients sending Monday.
create or replace function public.leadership_workspace(p_week date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select leadership_private.workspace_with_draft_permissions(p_week - extract(dow from p_week)::int)
$$;

alter table leadership_private.meeting_exceptions drop constraint meeting_exceptions_monday_check;
alter table leadership_private.meeting_exceptions rename column monday to sunday;
update leadership_private.meeting_exceptions set sunday=sunday-1;
alter table leadership_private.meeting_exceptions add constraint meeting_exceptions_sunday_check
  check(extract(dow from sunday)=0);

-- Prepared occurrences follow the actual meeting date, including old Sunday 1:1s.
alter table leadership_private.meeting_occurrences rename column monday to sunday;
update leadership_private.meeting_occurrences o set sunday=e.week_start
  from leadership_private.entries e where e.id=o.entry_id;
alter table leadership_private.meeting_occurrences add constraint meeting_occurrences_sunday_check
  check(extract(dow from sunday)=0);

create or replace function leadership_private.prepare_meetings(at_time timestamptz, only_owner uuid default null)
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
    wk := local_now::date - extract(dow from local_now)::int;
    if (s.enabled_from at time zone s.zone)::date > wk or local_now < wk + time '06:00' then continue; end if;
    if exists(select from leadership_private.meeting_occurrences o where o.schedule_id=s.id and o.sunday=wk) then continue; end if;
    select * into ex from leadership_private.meeting_exceptions where schedule_id=s.id and sunday=wk;
    if ex.skip then continue; end if;
    day := wk + (coalesce(ex.weekday,s.weekday) % 7);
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

create or replace function public.leadership_schedule(p_change jsonb default null)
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
        if extract(dow from wk)=1 then wk:=wk-1; end if;
        if wk is null or extract(dow from wk)<>0 or wk+6 < (now() at time zone s.zone)::date then raise exception 'Choose a current or future Sunday'; end if;
        if exists(select from leadership_private.entries e where e.week_start=wk and e.kind=s.kind
          and (e.market=s.market or e.location_id=s.location_id)) then
          raise exception 'Already prepared. Open this week’s meeting to edit the time or delete its draft to skip.';
        end if;
        delete from leadership_private.meeting_exceptions where schedule_id=s.id and sunday=wk;
        if op<>'reset' then
          insert into leadership_private.meeting_exceptions values(s.id,wk,op='skip',
            case when op='skip' or s.kind<>'one_on_one' then s.weekday else (p_change->>'weekday')::int end,
            case when op='skip' then s.starts else (p_change->>'starts')::time end);
        end if;
      else raise exception 'Unsupported schedule change'; end if;
    end if;
  end if;
  return coalesce((select jsonb_agg(to_jsonb(m) || jsonb_build_object('exceptions',
    coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('monday', x.sunday+1) order by x.sunday) from leadership_private.meeting_exceptions x
      where x.schedule_id=m.id and x.sunday>=current_date-7),'[]')) order by (m.weekday % 7),m.starts)
    from leadership_private.meeting_schedules m where owner_id=actor
      and leadership_private.site_set_access(actor,leadership_private.schedule_sites(m))),'[]');
exception when unique_violation then raise exception 'This meeting is already scheduled. Edit the existing schedule.';
end;
$$;

notify pgrst,'reload schema';
commit;
