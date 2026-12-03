begin;

create schema leadership_private;
revoke all on schema leadership_private from public, anon, authenticated;
grant usage on schema leadership_private to authenticated;

create table leadership_private.entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('one_on_one', 'monday', 'friday')),
  meeting_date date not null,
  week_start date generated always as (meeting_date - (extract(isodow from meeting_date)::integer - 1)) stored,
  scheduled_time time,
  location_id uuid references public.locations(id),
  market text,
  gm_id uuid references public.user_profiles(id) on delete restrict,
  reviewer_id uuid not null references public.user_profiles(id) on delete restrict,
  created_by uuid not null references public.user_profiles(id) on delete restrict,
  status text not null check (status in ('draft','complete','published')),
  body jsonb not null default '{}',
  snapshot jsonb not null default '{}',
  site_ids uuid[] not null,
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((kind = 'one_on_one') = (location_id is not null and gm_id is not null and scheduled_time is not null)),
  check ((kind <> 'one_on_one') = (market is not null)),
  check (status = 'draft' or (status = 'published') = (kind = 'friday'))
);
create unique index leadership_one_on_one_week on leadership_private.entries(week_start, location_id) where kind = 'one_on_one';
create unique index leadership_market_week on leadership_private.entries(week_start, market, kind) where market is not null;

create table leadership_private.coaching (
  entry_id uuid primary key references leadership_private.entries(id),
  responses jsonb not null default '{}'
);
create table leadership_private.actions (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references leadership_private.entries(id),
  owner_id uuid not null references public.user_profiles(id) on delete restrict,
  action text not null check (length(trim(action)) between 1 and 500),
  target text not null check (length(trim(target)) between 1 and 500),
  due_date date not null,
  completed_at timestamptz,
  completed_by uuid references public.user_profiles(id) on delete restrict
);
create index leadership_actions_entry on leadership_private.actions(entry_id);
create index leadership_actions_open on leadership_private.actions(owner_id, due_date) where completed_at is null;

create table leadership_private.recipients (
  entry_id uuid references leadership_private.entries(id),
  gm_id uuid references public.user_profiles(id) on delete restrict,
  location_id uuid not null references public.locations(id),
  acknowledged_at timestamptz,
  primary key(entry_id, gm_id)
);
create index leadership_recipients_gm on leadership_private.recipients(gm_id, entry_id);

alter table leadership_private.entries enable row level security;
alter table leadership_private.coaching enable row level security;
alter table leadership_private.actions enable row level security;
alter table leadership_private.recipients enable row level security;
revoke all on all tables in schema leadership_private from public, anon, authenticated;

create function leadership_private.active_role(actor uuid) returns text
language sql stable set search_path = '' as $$
  select role from public.user_profiles where id = actor and is_active and deleted_at is null
$$;

create function leadership_private.site_access(actor uuid, site uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(leadership_private.active_role(actor) = 'admin' and
    (configuration_private.is_super_admin(actor) or exists (
      select 1 from public.manager_locations where manager_id = actor and location_id = site
    )), false)
$$;

create function leadership_private.site_set_access(actor uuid, sites uuid[]) returns boolean
language sql stable set search_path = '' as $$
  select cardinality(sites) > 0 and not exists (
    select 1 from unnest(sites) as s(id) where not leadership_private.site_access(actor, s.id)
  )
$$;

create function leadership_private.gm_at(actor uuid, sites uuid[]) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.user_profiles where id = actor and role = 'store'
    and is_active and deleted_at is null and location_id = any(sites))
$$;

-- Only verified server identity enters the access rules. Status summaries omit coaching and narrative.
create function leadership_private.read_workspace(selected_week date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role text := leadership_private.active_role(actor);
  result jsonb;
begin
  if actor_role not in ('admin','store') or actor_role is null then
    raise exception 'An active account is required' using errcode = '42501';
  end if;

  if actor_role = 'store' then
    return jsonb_build_object(
      'briefings', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'market', e.market, 'meeting_date', e.meeting_date, 'body', e.body, 'snapshot', e.snapshot,
        'acknowledged_at', r.acknowledged_at) order by e.meeting_date desc)
        from leadership_private.recipients r join leadership_private.entries e on e.id = r.entry_id
        where r.gm_id = actor and e.week_start = selected_week and e.status = 'published'
          and leadership_private.gm_at(actor, array[r.location_id])), '[]'),
      'recaps', coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'meeting_date',e.meeting_date,'body',e.body) order by e.meeting_date desc)
        from leadership_private.entries e where e.kind='one_on_one' and e.status='complete' and e.gm_id=actor
          and e.week_start=selected_week and leadership_private.gm_at(actor,e.site_ids)), '[]'),
      'actions', coalesce((select jsonb_agg(to_jsonb(a) order by a.due_date)
        from leadership_private.actions a join leadership_private.entries e on e.id = a.entry_id
        where a.owner_id = actor and e.status <> 'draft'
          and leadership_private.gm_at(actor, e.site_ids)
          and (a.completed_at is null or e.week_start = selected_week)), '[]'));
  end if;

  with sites as (
    select l.id, l.name, l.market, l.site_code, l.timezone, l.show_budget_tracking, l.show_ownership_tools
    from public.locations l
    where l.exclude_from_reporting is not true and leadership_private.site_access(actor, l.id)
  ), visible_entries as (
    select e.* from leadership_private.entries e
    where leadership_private.site_set_access(actor, e.site_ids)
  )
  select jsonb_build_object(
    'sites', coalesce((select jsonb_agg(to_jsonb(s) order by s.site_code) from sites s),'[]'),
    'markets', coalesce((select jsonb_agg(m.market order by m.market) from (
      select l.market from public.locations l where l.exclude_from_reporting is not true and nullif(trim(l.market),'') is not null
      group by l.market having bool_and(leadership_private.site_access(actor,l.id))
    ) m),'[]'),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'role',p.role,'location_id',p.location_id,
        'site_ids',(select coalesce(jsonb_agg(s.id),'[]') from sites s where leadership_private.site_access(p.id,s.id))) order by p.name)
      from public.user_profiles p where p.is_active and p.deleted_at is null
      and ((p.role = 'store' and p.location_id in (select id from sites))
        or (p.role = 'admin' and exists(select 1 from sites s where leadership_private.site_access(p.id,s.id))))),'[]'),
    'assignments', coalesce((select jsonb_agg(jsonb_build_object('location_id',m.location_id,'reviewer_id',m.manager_id,'name',p.name))
      from public.manager_locations m join public.user_profiles p on p.id=m.manager_id
      where m.location_id in (select id from sites) and leadership_private.active_role(p.id)='admin'),'[]'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.id, 'kind', e.kind, 'meeting_date', e.meeting_date, 'location_id', e.location_id,
      'market', e.market, 'status', e.status, 'reviewer_id', e.reviewer_id,
      'site_ids', e.site_ids, 'finished_at', e.finished_at,
      'can_open', e.created_by = actor or e.reviewer_id = actor or e.kind <> 'one_on_one',
      'recipients', (select coalesce(jsonb_agg(jsonb_build_object('gm_id', r.gm_id,
        'location_id', r.location_id, 'acknowledged_at', r.acknowledged_at)),'[]')
        from leadership_private.recipients r where r.entry_id = e.id)
      ) order by e.meeting_date, e.kind) from visible_entries e where e.week_start = selected_week),'[]'),
    'actions', coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('site_ids', e.site_ids,
        'market', e.market, 'location_id', e.location_id, 'meeting_date', e.meeting_date)
        order by a.due_date)
      from leadership_private.actions a join visible_entries e on e.id = a.entry_id
      where e.status <> 'draft' and (a.completed_at is null or e.week_start = selected_week)),'[]')
  ) into result;
  return result;
end;
$$;

create function leadership_private.open_entry(entry uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  saved leadership_private.entries;
begin
  select * into saved from leadership_private.entries where id = entry;
  if not found or not leadership_private.site_set_access(actor,saved.site_ids)
    or (saved.kind='one_on_one' and actor not in (saved.created_by,saved.reviewer_id)) then
    raise exception 'Meeting is unavailable' using errcode='42501';
  end if;
  return to_jsonb(saved) || jsonb_build_object(
    'coaching', coalesce((select responses from leadership_private.coaching where entry_id=entry),'{}'),
    'actions', coalesce((select jsonb_agg(to_jsonb(a) order by a.due_date,a.id) from leadership_private.actions a where entry_id=entry),'[]'));
end;
$$;

create function leadership_private.save_entry(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  saved_id uuid := (payload->>'id')::uuid;
  kind_value text := payload->>'kind';
  day date := (payload->>'meeting_date')::date;
  site uuid := (payload->>'location_id')::uuid;
  gm uuid := (payload->>'gm_id')::uuid;
  reviewer uuid := coalesce((payload->>'reviewer_id')::uuid, actor);
  market_value text := payload->>'market';
  sites uuid[];
  status_value text := payload->>'status';
  private_responses jsonb := coalesce(payload->'coaching','{}');
  public_body jsonb := coalesce(payload->'body','{}');
  metrics jsonb := coalesce(payload->'snapshot','{}');
  actions jsonb := coalesce(payload->'actions','[]');
  previous leadership_private.entries;
  action_row jsonb;
  owner uuid;
begin
  if kind_value is null or kind_value not in ('one_on_one','monday','friday')
     or day is null or reviewer is null or status_value is null
     or status_value not in ('draft',case when kind_value='friday' then 'published' else 'complete' end)
     or jsonb_typeof(public_body) <> 'object' or jsonb_typeof(private_responses) <> 'object'
     or jsonb_typeof(metrics) <> 'object' or jsonb_typeof(actions) <> 'array'
     or jsonb_array_length(actions) > 30 or octet_length(public_body::text)>48000
     or octet_length(private_responses::text)>48000 or octet_length(metrics::text)>240000 then
    raise exception 'Invalid leadership entry' using errcode='22023';
  end if;
  if exists (select 1 from jsonb_each(public_body) as j(key,value)
     where jsonb_typeof(j.value)<>'string' or not j.key=any(
       case kind_value when 'one_on_one' then array['summary','support']
       when 'monday' then array['leadership','marketing','hr','newsletters','operations','priorities']
       else array['company','market','revenue_target','membership_target','staffing','sales','equipment','expectations'] end
     )) then raise exception 'Unexpected shared meeting field' using errcode='22023'; end if;

  if kind_value='one_on_one' then
    if market_value is not null or (payload->>'scheduled_time') is null
      or not leadership_private.gm_at(gm,array[site])
      or not exists (select 1 from public.locations l where l.id=site and l.exclude_from_reporting is not true) then
      raise exception 'Choose an active GM, location, and scheduled time' using errcode='22023';
    end if;
    sites := array[site];
  else
    if site is not null or gm is not null or nullif(trim(market_value),'') is null
        or (kind_value='monday' and extract(isodow from day)<>1)
        or (kind_value='friday' and extract(isodow from day)<>5) then
      raise exception 'Choose a market and the scheduled weekday' using errcode='22023';
    end if;
    select array_agg(l.id order by l.id) into sites from public.locations l
    where l.market=market_value and l.exclude_from_reporting is not true;
  end if;
  if not coalesce(leadership_private.site_set_access(actor,sites),false)
    or not coalesce(leadership_private.site_set_access(reviewer,sites),false) then
    raise exception 'Leadership scope does not cover the selected locations' using errcode='42501';
  end if;

  if status_value<>'draft' and (jsonb_typeof(metrics->'periods') is distinct from 'array'
    or jsonb_array_length(metrics->'periods')<>2) then
    raise exception 'Capture the performance periods before finalizing' using errcode='22023';
  end if;
  if kind_value='one_on_one' and status_value='complete'
    and coalesce(nullif(private_responses->>'interviews','')::integer,0)<1 then
    raise exception 'Record at least one interview scheduled this week, per the meeting standard' using errcode='22023';
  end if;
  if status_value='published' and not exists (
    select 1 from jsonb_each_text(public_body) where trim(value)<>''
  ) then raise exception 'Enter a written briefing before publishing' using errcode='22023'; end if;

  if saved_id is null then
    insert into leadership_private.entries(kind,meeting_date,scheduled_time,location_id,market,gm_id,reviewer_id,
      created_by,status,body,snapshot,site_ids,finished_at)
    values(kind_value,day,(payload->>'scheduled_time')::time,site,market_value,gm,reviewer,
      actor,status_value,public_body,metrics,sites,case when status_value<>'draft' then now() end)
    returning id into saved_id;
  else
    select * into previous from leadership_private.entries where id=saved_id for update;
    if not found or not leadership_private.site_set_access(actor,previous.site_ids)
      or (previous.kind='one_on_one' and actor not in (previous.created_by,previous.reviewer_id)) then
      raise exception 'Meeting is unavailable' using errcode='42501';
    end if;
    if previous.status <> 'draft' or previous.revision is distinct from (payload->>'revision')::integer
      or previous.kind <> kind_value or previous.location_id is distinct from site
      or previous.market is distinct from market_value then
      raise exception 'The draft changed or was finalized. Reopen it before saving.' using errcode='40001';
    end if;
    update leadership_private.entries set meeting_date=day, scheduled_time=(payload->>'scheduled_time')::time,
      gm_id=gm, reviewer_id=reviewer, status=status_value, body=public_body, snapshot=metrics, site_ids=sites,
      revision=revision+1, updated_at=now(), finished_at=case when status_value<>'draft' then now() end
    where id=saved_id;
    delete from leadership_private.actions a where a.entry_id=saved_id;
  end if;

  if kind_value='one_on_one' then
    insert into leadership_private.coaching(entry_id,responses) values(saved_id,private_responses)
    on conflict on constraint coaching_pkey do update set responses=excluded.responses;
  end if;
  for action_row in select value from jsonb_array_elements(actions) loop
    owner := (action_row->>'owner_id')::uuid;
    if not leadership_private.gm_at(owner,sites) and not coalesce(leadership_private.site_set_access(owner,sites),false) then
      raise exception 'Action owner is outside the meeting scope' using errcode='42501';
    end if;
    insert into leadership_private.actions(entry_id,owner_id,action,target,due_date)
    values(saved_id,owner,action_row->>'action',action_row->>'target',(action_row->>'due_date')::date);
  end loop;

  if status_value='published' then
    insert into leadership_private.recipients(entry_id,gm_id,location_id)
      select saved_id,p.id,p.location_id from public.user_profiles p
      where p.role='store' and p.is_active and p.deleted_at is null and p.location_id=any(sites);
    if not found then raise exception 'No active GMs are assigned to this market' using errcode='22023'; end if;
  end if;
  return leadership_private.open_entry(saved_id);
end;
$$;

create function leadership_private.acknowledge(entry uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update leadership_private.recipients r
  set acknowledged_at=coalesce(r.acknowledged_at,now())
  from leadership_private.entries e
  where r.entry_id=entry and e.id=r.entry_id and e.status='published'
    and r.gm_id=auth.uid() and leadership_private.gm_at(auth.uid(),array[r.location_id]);
  if not found then raise exception 'Briefing is unavailable' using errcode='42501'; end if;
end;
$$;

create function leadership_private.complete_action(action_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update leadership_private.actions a
  set completed_at=coalesce(a.completed_at,now()), completed_by=coalesce(a.completed_by,auth.uid())
  from leadership_private.entries e
  where a.id=action_id and e.id=a.entry_id and e.status<>'draft'
    and (leadership_private.site_set_access(auth.uid(),e.site_ids)
      or (a.owner_id=auth.uid() and leadership_private.gm_at(auth.uid(),e.site_ids)));
  if not found then raise exception 'Action is unavailable' using errcode='42501'; end if;
end;
$$;

create function leadership_private.record_recap_sent(entry uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  saved leadership_private.entries;
begin
  select * into saved from leadership_private.entries where id=entry;
  if not found or saved.kind<>'one_on_one' or saved.status<>'complete'
     or not leadership_private.site_set_access(auth.uid(),saved.site_ids)
     or auth.uid() not in (saved.created_by,saved.reviewer_id) then
    raise exception 'Meeting is unavailable' using errcode='42501';
  end if;
  update leadership_private.coaching set responses=responses || jsonb_build_object(
    'recap_sent',true,'recap_sent_at',coalesce(responses->>'recap_sent_at',now()::text))
  where entry_id=entry;
  return leadership_private.open_entry(entry);
end;
$$;

revoke all on all functions in schema leadership_private from public, anon, authenticated;
grant execute on function leadership_private.read_workspace(date), leadership_private.open_entry(uuid),
  leadership_private.save_entry(jsonb), leadership_private.acknowledge(uuid), leadership_private.complete_action(uuid), leadership_private.record_recap_sent(uuid) to authenticated;

create function public.leadership_workspace(p_week date) returns jsonb
language sql stable security invoker set search_path='' as $$ select leadership_private.read_workspace(p_week) $$;
create function public.leadership_open_entry(p_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$ select leadership_private.open_entry(p_id) $$;
create function public.leadership_save_entry(p_payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select leadership_private.save_entry(p_payload) $$;
create function public.leadership_acknowledge(p_id uuid) returns void
language sql security invoker set search_path='' as $$ select leadership_private.acknowledge(p_id) $$;
create function public.leadership_complete_action(p_id uuid) returns void
language sql security invoker set search_path='' as $$ select leadership_private.complete_action(p_id) $$;

create function public.leadership_record_recap_sent(p_id uuid) returns jsonb
language sql security invoker set search_path='' as $$ select leadership_private.record_recap_sent(p_id) $$;

revoke all on function public.leadership_workspace(date), public.leadership_open_entry(uuid),
  public.leadership_save_entry(jsonb), public.leadership_acknowledge(uuid), public.leadership_complete_action(uuid), public.leadership_record_recap_sent(uuid)
  from public, anon, authenticated;
grant execute on function public.leadership_workspace(date), public.leadership_open_entry(uuid),
  public.leadership_save_entry(jsonb), public.leadership_acknowledge(uuid), public.leadership_complete_action(uuid), public.leadership_record_recap_sent(uuid)
  to authenticated;

commit;
