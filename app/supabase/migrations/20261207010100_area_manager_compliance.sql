begin;

create schema am_compliance_private;
revoke all on schema am_compliance_private from public, anon, authenticated;
grant usage on schema am_compliance_private to authenticated;

create table am_compliance_private.assignments (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.user_profiles(id),
  market text not null,
  timezone text not null,
  starts_on date not null,
  ends_before date,
  check (ends_before is null or ends_before >= starts_on)
);
create unique index am_assignment_current on am_compliance_private.assignments(account_id, market) where ends_before is null;

create table am_compliance_private.versions (
  id uuid primary key default gen_random_uuid(),
  cadence text not null check (cadence in ('daily', 'weekly', 'monthly')),
  effective_on date not null,
  questions jsonb not null,
  deadline_day smallint not null,
  deadline_time time not null,
  published_by uuid references public.user_profiles(id),
  published_at timestamptz not null default now(),
  unique (cadence, effective_on)
);

create table am_compliance_private.reviews (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references am_compliance_private.assignments(id),
  version_id uuid not null references am_compliance_private.versions(id),
  period_start date not null,
  due_at timestamptz not null,
  timing jsonb not null,
  answers jsonb not null default '{}',
  revision integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  submitted_at timestamptz,
  signature text,
  unique (assignment_id, period_start, version_id),
  check ((submitted_at is null) = (signature is null))
);

create table am_compliance_private.actions (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references am_compliance_private.reviews(id),
  question_id integer not null,
  sequence integer not null,
  location_id uuid not null references public.locations(id),
  details text not null,
  follow_up_on date not null,
  resolved_at timestamptz,
  resolved_by uuid references public.user_profiles(id),
  resolution text,
  unique (review_id, question_id, sequence)
);

create table am_compliance_private.audit (
  id bigint generated always as identity primary key,
  review_id uuid references am_compliance_private.reviews(id),
  actor_id uuid not null references public.user_profiles(id),
  event text not null,
  data jsonb not null,
  recorded_at timestamptz not null default now()
);
create index am_audit_review on am_compliance_private.audit(review_id, id);
alter table am_compliance_private.assignments enable row level security;
alter table am_compliance_private.versions enable row level security;
alter table am_compliance_private.reviews enable row level security;
alter table am_compliance_private.actions enable row level security;
alter table am_compliance_private.audit enable row level security;
revoke all on all tables in schema am_compliance_private from public, anon, authenticated;

-- A reviewer is a Super Admin. Assigned accounts retain their existing app role.
create function am_compliance_private.actor_role() returns text
language sql stable set search_path = '' as $$
  select case when configuration_private.is_super_admin(p.id) then 'reviewer' else 'assignee' end
  from public.user_profiles p
  where p.id = auth.uid() and p.is_active and p.deleted_at is null
$$;

create function am_compliance_private.period(cadence text, day date) returns date
language sql immutable strict set search_path = '' as $$
  select case cadence when 'daily' then day
    when 'weekly' then day - extract(dow from day)::integer
    when 'monthly' then date_trunc('month', day::timestamp)::date end
$$;

create function am_compliance_private.deadline(v am_compliance_private.versions, start_on date, zone text)
returns timestamptz language sql stable set search_path = '' as $$
  select ((case when v.cadence = 'monthly'
    then least((start_on + interval '1 month')::date - 1, start_on + v.deadline_day - 1)
    else start_on + v.deadline_day - 1 end) + v.deadline_time) at time zone zone
$$;

-- A market-wide morning review is due by the first enabled site's 10 AM local cutoff.
-- Retain the absolute times on the review so reassignment or site time-zone edits
-- cannot reclassify a recorded response.
create function am_compliance_private.question_timing(
  v am_compliance_private.versions, a am_compliance_private.assignments, period_start date
) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(question->>'id', jsonb_build_object(
    'opens_at', (period_start + case when question->>'schedule'='tuesday' then 2 else 0 end)::timestamp
      at time zone a.timezone,
    'due_at', case question->>'schedule'
      when 'morning' then coalesce((
        select min((period_start + time '10:00') at time zone l.timezone)
        from public.locations l
        where l.market=a.market and l.exclude_from_reporting is not true
          and (l.show_budget_tracking or l.show_ownership_tools)
          and exists(select from pg_catalog.pg_timezone_names tz where tz.name=l.timezone)
      ), (period_start + time '10:00') at time zone a.timezone)
      when 'sunday_monday' then (period_start + 2)::timestamp at time zone a.timezone
      when 'tuesday' then (period_start + 3)::timestamp at time zone a.timezone
      else am_compliance_private.deadline(v,period_start,a.timezone) end
  )), '{}') from jsonb_array_elements(v.questions) q(question)
$$;

create function am_compliance_private.action_status(resolved_at timestamptz, follow_up_on date, zone text)
returns text language sql stable set search_path = '' as $$
  select case when resolved_at is not null then 'resolved'
    when follow_up_on < (now() at time zone zone)::date then 'overdue' else 'open' end
$$;

create function am_compliance_private.review_json(r am_compliance_private.reviews) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(r) - 'signature'
$$;

create function am_compliance_private.read(payload jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  role_name text := am_compliance_private.actor_role();
  mode text := payload->>'mode';
  assignment am_compliance_private.assignments;
  version am_compliance_private.versions;
  review am_compliance_private.reviews;
  from_day date := (payload->>'from')::date;
  to_day date := (payload->>'through')::date;
  selected_cadence text := payload->>'cadence';
  selected_market text := payload->>'market';
  selected_period date := am_compliance_private.period(selected_cadence, (payload->>'date')::date);
  local_day date;
begin
  if role_name is null then raise exception 'Active account required' using errcode='42501'; end if;
  if mode = 'access' then
    return jsonb_build_object('reviewer', role_name = 'reviewer', 'assigned', exists (
      select from am_compliance_private.assignments a where a.account_id = actor and a.ends_before is null));
  end if;
  if mode = 'directory' then
    return jsonb_build_object(
      'assignments', coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('name', p.name)
        order by p.name, a.market, a.starts_on) from am_compliance_private.assignments a
        join public.user_profiles p on p.id=a.account_id
        where (role_name='reviewer' or (a.account_id=actor and a.ends_before is null))), '[]'),
      'markets', case when role_name='reviewer' then coalesce((
        select jsonb_agg(market order by market) from (select distinct market from public.locations
          where nullif(btrim(market),'') is not null and exclude_from_reporting is not true) m), '[]') else '[]' end,
      'accounts', case when role_name='reviewer' then coalesce((
        select jsonb_agg(jsonb_build_object('id',id,'name',name,'email',email) order by name,email)
        from public.user_profiles where is_active and deleted_at is null), '[]') else '[]' end,
      'versions', case when role_name='reviewer' then coalesce((
        select jsonb_agg(to_jsonb(v) order by cadence,effective_on desc) from am_compliance_private.versions v), '[]') else '[]' end
    );
  end if;
  if mode = 'report' then
    if from_day is null or to_day is null or not isfinite(from_day) or not isfinite(to_day)
      or to_day < from_day or to_day - from_day > 91 or selected_cadence not in ('daily','weekly','monthly')
      or selected_cadence is null then
      raise exception 'Choose a reporting range of up to 92 days and a frequency' using errcode='22023';
    end if;
    return coalesce((
      with periods as (
        select distinct am_compliance_private.period(selected_cadence, from_day + n) as first_day
        from generate_series(0,to_day-from_day) g(n)
      ), occurrences as (
        select a.id, a.account_id, p.name, a.market, a.timezone, d.first_day,
          coalesce(r.due_at,am_compliance_private.deadline(v,d.first_day,a.timezone)) due_at,
          coalesce(r.timing,am_compliance_private.question_timing(v,a,d.first_day)) timing,
          coalesce(snapshot.questions,v.questions) questions, r.id review_id,
          r.answers,r.completed_at,r.submitted_at,r.updated_at,r.revision
        from am_compliance_private.assignments a
        join public.user_profiles p on p.id=a.account_id
        cross join periods d
        cross join lateral (select * from am_compliance_private.versions
          where cadence=selected_cadence and effective_on<=d.first_day order by effective_on desc limit 1) v
        left join am_compliance_private.reviews r on r.assignment_id=a.id and r.period_start=d.first_day
          and exists(select from am_compliance_private.versions x where x.id=r.version_id and x.cadence=selected_cadence)
        left join am_compliance_private.versions snapshot on snapshot.id=r.version_id
        where (role_name='reviewer' or (a.account_id=actor and a.ends_before is null))
          and (selected_market is null or a.market=selected_market)
          and (payload->>'account' is null or a.account_id=(payload->>'account')::uuid)
          and d.first_day <= (now() at time zone a.timezone)::date
          and d.first_day >= am_compliance_private.period(selected_cadence,a.starts_on)
          and (a.ends_before is null or (am_compliance_private.deadline(v,d.first_day,a.timezone) at time zone a.timezone)::date < a.ends_before or r.id is not null)
      )
      select jsonb_agg(to_jsonb(o) || jsonb_build_object(
        'cadence',selected_cadence,'pending',o.submitted_at is null and now()<=o.due_at,'as_of',now(),
        'submission_timing',case when o.submitted_at is not null
          then case when o.submitted_at<=o.due_at then 'on_time' else 'late' end end,
        'actions',coalesce((select jsonb_agg(to_jsonb(ac) || jsonb_build_object('location',l.name,'status',am_compliance_private.action_status(ac.resolved_at,ac.follow_up_on,coalesce(tz.name,o.timezone))) order by question_id, sequence)
          from am_compliance_private.actions ac join public.locations l on l.id=ac.location_id
          left join pg_catalog.pg_timezone_names tz on tz.name=l.timezone where ac.review_id=o.review_id),'[]')
      ) order by o.first_day desc,o.market,o.name) from occurrences o
    ),'[]');
  end if;

  if mode = 'action_report' then
    if from_day is null or to_day is null or not isfinite(from_day) or not isfinite(to_day)
      or to_day < from_day or to_day-from_day > 91 then
      raise exception 'Choose an action reporting range of up to 92 days' using errcode='22023';
    end if;
    return coalesce((
      select jsonb_agg(to_jsonb(items) order by case items.status when 'overdue' then 0 when 'open' then 1 else 2 end,
        items.follow_up_on,items.name,items.id)
      from (
        select ac.*, a.market, p.name, l.name as location, r.period_start, v.cadence,
          am_compliance_private.action_status(ac.resolved_at,ac.follow_up_on,coalesce(tz.name,a.timezone)) status
        from am_compliance_private.actions ac
        join am_compliance_private.reviews r on r.id=ac.review_id
        join am_compliance_private.versions v on v.id=r.version_id
        join am_compliance_private.assignments a on a.id=r.assignment_id
        join public.user_profiles p on p.id=a.account_id
        join public.locations l on l.id=ac.location_id
        left join pg_catalog.pg_timezone_names tz on tz.name=l.timezone
        where (role_name='reviewer' or (a.account_id=actor and a.ends_before is null))
          and (selected_market is null or a.market=selected_market)
          and (payload->>'account' is null or a.account_id=(payload->>'account')::uuid)
          and (ac.resolved_at is null or (ac.resolved_at at time zone coalesce(tz.name,a.timezone))::date between from_day and to_day)
      ) items
    ),'[]');
  end if;

  select * into assignment from am_compliance_private.assignments a where a.id=(payload->>'assignment')::uuid;
  if assignment.id is null or (role_name <> 'reviewer' and (assignment.account_id <> actor or assignment.ends_before is not null)) then
    raise exception 'Assignment unavailable' using errcode='42501';
  end if;
  local_day := (now() at time zone assignment.timezone)::date;
  if mode = 'actions' then
    return coalesce((select jsonb_agg(to_jsonb(ac) || jsonb_build_object('location',l.name,'period_start',r.period_start,
      'status',am_compliance_private.action_status(ac.resolved_at,ac.follow_up_on,coalesce(tz.name,assignment.timezone)))
      order by ac.resolved_at nulls first,ac.follow_up_on,ac.id) from am_compliance_private.actions ac
      join am_compliance_private.reviews r on r.id=ac.review_id join public.locations l on l.id=ac.location_id
      left join pg_catalog.pg_timezone_names tz on tz.name=l.timezone
      where r.assignment_id=assignment.id), '[]');
  end if;
  if selected_period is null or not isfinite(selected_period) then raise exception 'Invalid reporting period' using errcode='22023'; end if;
  select r.* into review from am_compliance_private.reviews r join am_compliance_private.versions v on v.id=r.version_id
  where r.assignment_id=assignment.id and r.period_start=selected_period and v.cadence=selected_cadence;
  if review.id is not null then
    select * into version from am_compliance_private.versions where id=review.version_id;
  else
    select * into version from am_compliance_private.versions
    where cadence=selected_cadence and effective_on<=selected_period order by effective_on desc limit 1;
  end if;
  if mode = 'history' then
    return jsonb_build_object('signature',review.signature,'history',coalesce((
      select jsonb_agg(jsonb_build_object('event',a.event,'recorded_at',a.recorded_at,'actor',p.name,'data',a.data) order by a.id desc)
      from am_compliance_private.audit a join public.user_profiles p on p.id=a.actor_id where a.review_id=review.id
    ),'[]'));
  end if;
  if mode = 'support' then
    if assignment.ends_before is not null or selected_period > local_day
      or selected_period < am_compliance_private.period(selected_cadence,assignment.starts_on) then
      raise exception 'Supporting evidence is outside the active assignment' using errcode='42501';
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'site',l.name,'location_id',l.id,
      'template_key',s.template_key,'period_date',s.period_date,'submitted_at',s.submitted_at,'status',s.status,
      'can_open', checklist_private.can_read_submission(s.id))
      order by l.site_code,s.template_key,s.period_date)
      from public.checklist_submissions s join public.locations l on l.id=s.location_id
      where l.market=assignment.market and l.exclude_from_reporting is not true
      and ((selected_cadence='daily' and (
        s.template_key='opening' and s.period_date=selected_period or
        s.template_key in ('midday','closing') and s.period_date=selected_period-1
      )) or (selected_cadence='weekly' and s.template_key in ('weekly','weekly_pm')
        and s.period_date in (checklist_private.period_start('weekly',selected_period+2),
          checklist_private.period_start('weekly',selected_period-5))))), '[]');
  end if;
  if mode = 'workspace' then
    return jsonb_build_object(
      'period',selected_period,'today',local_day,'questions',version.questions,'as_of',now(),
      'timing',coalesce(review.timing,am_compliance_private.question_timing(version,assignment,selected_period)),
      'due_at',coalesce(review.due_at,am_compliance_private.deadline(version,selected_period,assignment.timezone)),
      'editable',assignment.account_id=actor and assignment.ends_before is null
        and selected_period between am_compliance_private.period(selected_cadence,assignment.starts_on) and local_day
        and review.submitted_at is null,
      'review',case when review.id is not null then am_compliance_private.review_json(review) end,
      'sites',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'site_code',l.site_code,
        'market',l.market,'timezone',l.timezone,'show_budget_tracking',l.show_budget_tracking,
        'show_ownership_tools',l.show_ownership_tools,'exclude_from_reporting',l.exclude_from_reporting,
        'pos_system',to_jsonb(l)->>'pos_system','opportunities_formula',to_jsonb(l)->>'opportunities_formula') order by l.site_code)
        from public.locations l where l.market=assignment.market and l.exclude_from_reporting is not true
        and exists (select from pg_catalog.pg_timezone_names z where z.name=l.timezone)
        and assignment.ends_before is null),'[]')
    );
  end if;
  raise exception 'Unknown compliance request' using errcode='22023';
end
$$;

create function am_compliance_private.write(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  role_name text := am_compliance_private.actor_role();
  mode text := payload->>'mode';
  selected_cadence text := payload->>'cadence';
  start_on date := (payload->>'date')::date;
  market_name text := nullif(btrim(payload->>'market'),'');
  zone text;
  today date;
  assignment am_compliance_private.assignments;
  version am_compliance_private.versions;
  review am_compliance_private.reviews;
  action_row am_compliance_private.actions;
  answers_in jsonb := payload->'answers';
  questions_in jsonb := payload->'questions';
  question jsonb;
  answer jsonb;
  current_answer jsonb;
  previous_answer jsonb;
  item_timing jsonb;
  item_valid boolean;
  result jsonb := '{}';
  normalized jsonb := '{}';
  item_id text;
  status_name text;
  notes text;
  issue jsonb;
  issues jsonb;
  normalized_issues jsonb;
  signature_bytes bytea;
  location uuid;
  follow_up date;
  signed_image text := payload->>'signature';
  event_time timestamptz := now();
  all_answered boolean := true;
  deadline_day_in integer := (payload->>'deadline_day')::integer;
begin
  if role_name is null then raise exception 'Active account required' using errcode='42501'; end if;
  if mode in ('assign','end_assignment','publish') then
    if role_name <> 'reviewer' then raise exception 'Super Admin required' using errcode='42501'; end if;
    if mode = 'assign' then
      select l.timezone into zone from public.locations l
      where l.market=market_name and l.exclude_from_reporting is not true
        and exists (select from pg_catalog.pg_timezone_names tz where tz.name=l.timezone)
      order by l.site_code,l.id limit 1;
      if zone is null or not exists(select from public.user_profiles
        where id=(payload->>'account')::uuid and is_active and deleted_at is null) then
        raise exception 'Choose an active account and a market with a valid site time zone' using errcode='22023';
      end if;
      -- Serialize assignment changes for the same account, including reassignment on the same day.
      perform 1 from public.user_profiles where id=(payload->>'account')::uuid for update;
      insert into am_compliance_private.assignments(account_id,market,timezone,starts_on)
      values ((payload->>'account')::uuid,market_name,zone,(event_time at time zone zone)::date)
      on conflict (account_id,market) where ends_before is null do nothing returning * into assignment;
      if assignment.id is not null then
        insert into am_compliance_private.audit(actor_id,event,data) values(actor,'assignment added',to_jsonb(assignment));
      end if;
    elsif mode = 'end_assignment' then
      update am_compliance_private.assignments a set ends_before=(event_time at time zone a.timezone)::date
      where a.id=(payload->>'assignment')::uuid and a.ends_before is null returning * into assignment;
      if assignment.id is not null then
        insert into am_compliance_private.audit(actor_id,event,data) values(actor,'assignment ended',to_jsonb(assignment));
      end if;
    else
      if selected_cadence is null or selected_cadence not in ('daily','weekly','monthly')
        or start_on is null or not isfinite(start_on) or start_on <> am_compliance_private.period(selected_cadence,start_on)
        or start_on <= greatest((event_time at time zone 'UTC')::date,
          (select max((event_time at time zone a.timezone)::date) from am_compliance_private.assignments a
           where a.ends_before is null))
        or deadline_day_in is null or deadline_day_in not between 1 and
          (case selected_cadence when 'daily' then 1 when 'weekly' then 7 else 31 end)
        or payload->>'deadline_time' is null or (payload->>'deadline_time')::time >= time '24:00'
        or jsonb_typeof(questions_in) is distinct from 'array' then
        raise exception 'Choose a future period start, a deadline and at least one question' using errcode='22023';
      end if;
      if jsonb_array_length(questions_in) not between 1 and 50 or exists(
        select from jsonb_array_elements(questions_in) as q(item)
        where jsonb_typeof(item) <> 'object' or coalesce(length(btrim(item->>'text')),0) not between 1 and 1000
          or coalesce(item->>'evidence','') not in ('', 'performance')
          and not (selected_cadence='daily' and item->>'evidence' in ('shifts','entries','prior_performance'))
          and not (selected_cadence='weekly' and item->>'evidence' in ('admin','pm'))
          or coalesce(item->>'schedule','period') <> 'period'
          and not (selected_cadence='daily' and item->>'schedule'='morning')
          and not (selected_cadence='weekly' and item->>'schedule' in ('sunday_monday','tuesday'))
      ) then raise exception 'Enter 1–50 valid checklist questions' using errcode='22023'; end if;
      perform pg_advisory_xact_lock(hashtext('am-compliance:' || selected_cadence));
      if exists(select from am_compliance_private.versions where cadence=selected_cadence and effective_on>=start_on) then
        raise exception 'Publish a version after the latest scheduled version' using errcode='22023';
      end if;
      insert into am_compliance_private.versions(cadence,effective_on,questions,deadline_day,deadline_time,published_by)
      select selected_cadence,start_on,jsonb_agg(jsonb_build_object('id',idx,'text',btrim(q->>'text'),
        'evidence',coalesce(q->>'evidence',''),'schedule',coalesce(q->>'schedule','period')) order by idx),deadline_day_in,(payload->>'deadline_time')::time,actor
      from jsonb_array_elements(questions_in) with ordinality t(q,idx) returning * into version;
      insert into am_compliance_private.audit(actor_id,event,data) values(actor,'version published',to_jsonb(version));
    end if;
    return result;
  end if;

  if mode = 'resolve' then
    select ac.* into action_row from am_compliance_private.actions ac
    join am_compliance_private.reviews r on r.id=ac.review_id
    join am_compliance_private.assignments a on a.id=r.assignment_id
    where ac.id=(payload->>'action')::uuid and (role_name='reviewer' or (a.account_id=actor and a.ends_before is null))
    for update of ac;
    if action_row.id is null then raise exception 'Corrective action unavailable' using errcode='42501'; end if;
    if action_row.resolved_at is not null then raise exception 'Action was already resolved' using errcode='PT409'; end if;
    notes := btrim(payload->>'resolution');
    if coalesce(length(notes),0) not between 1 and 4000 then raise exception 'Enter resolution details'; end if;
    update am_compliance_private.actions set resolved_at=event_time,resolved_by=actor,resolution=notes where id=action_row.id;
    insert into am_compliance_private.audit(review_id,actor_id,event,data)
    values(action_row.review_id,actor,'action resolved',jsonb_build_object('question_id',action_row.question_id,'action_id',action_row.id,'resolution',notes));
    return result;
  end if;

  if mode is null or mode not in ('save','submit') then raise exception 'Unknown compliance update' using errcode='22023'; end if;
  select * into assignment from am_compliance_private.assignments
  where id=(payload->>'assignment')::uuid and account_id=actor and ends_before is null for share;
  if assignment.id is null then raise exception 'Active market assignment required' using errcode='42501'; end if;
  today := (event_time at time zone assignment.timezone)::date;
  if start_on is null or not isfinite(start_on) or am_compliance_private.period(selected_cadence,start_on) is distinct from start_on
    or start_on > today or start_on < am_compliance_private.period(selected_cadence,assignment.starts_on) then
    raise exception 'The selected period is outside this assignment or in the future' using errcode='22023';
  end if;
  select * into version from am_compliance_private.versions
    where cadence=selected_cadence and effective_on<=start_on order by effective_on desc limit 1;
  if version.id is null or jsonb_typeof(answers_in) is distinct from 'object' or pg_column_size(answers_in)>260000 then
    raise exception 'Invalid checklist answers' using errcode='22023';
  end if;
  insert into am_compliance_private.reviews(assignment_id,version_id,period_start,due_at,timing)
  values(assignment.id,version.id,start_on,am_compliance_private.deadline(version,start_on,assignment.timezone),
    am_compliance_private.question_timing(version,assignment,start_on))
  on conflict (assignment_id,period_start,version_id) do nothing;
  select * into review from am_compliance_private.reviews
    where assignment_id=assignment.id and version_id=version.id and period_start=start_on for update;
  if review.submitted_at is not null then raise exception 'This signed submission is locked' using errcode='PT409'; end if;
  if review.revision is distinct from (payload->>'revision')::integer then
    raise exception 'This draft changed in another session. Reload before saving.' using errcode='PT409';
  end if;
  for question in select value from jsonb_array_elements(version.questions) loop
    item_id := question->>'id';
    answer := answers_in->item_id;
    previous_answer := review.answers->item_id;
    item_timing := review.timing->item_id;
    item_valid := true;
    status_name := nullif(answer->>'status','');
    notes := case when status_name='na' then nullif(btrim(answer->>'details'),'') end;
    if status_name is not null and status_name not in ('complete','action_required','na') then
      raise exception 'Invalid checklist response' using errcode='22023';
    end if;
    if status_name is not null and event_time < (item_timing->>'opens_at')::timestamptz then
      raise exception 'This responsibility is not open yet' using errcode='22023';
    end if;
    if length(notes)>4000 then raise exception 'Invalid N/A explanation' using errcode='22023'; end if;
    normalized_issues := '[]';
    if status_name='action_required' then
      issues := coalesce(answer->'actions','[]');
      if jsonb_typeof(issues) is distinct from 'array' then
        raise exception 'Invalid corrective actions' using errcode='22023';
      end if;
      if jsonb_array_length(issues)>20 then raise exception 'A response can contain up to 20 corrective actions'; end if;
      if jsonb_array_length(issues)=0 then item_valid := false; end if;
      for issue in select value from jsonb_array_elements(issues) loop
        if jsonb_typeof(issue) is distinct from 'object' then
          raise exception 'Invalid corrective action' using errcode='22023';
        end if;
        location := nullif(issue->>'location_id','')::uuid;
        follow_up := nullif(issue->>'follow_up_on','')::date;
        if length(issue->>'details')>4000 or (follow_up is not null and not isfinite(follow_up)) then
          raise exception 'Invalid corrective action details or follow-up date' using errcode='22023';
        end if;
        if location is not null and not exists(select from public.locations l
          where l.id=location and l.market=assignment.market and l.exclude_from_reporting is not true) then
          raise exception 'Corrective action location must belong to the assigned market' using errcode='42501';
        end if;
        if nullif(btrim(issue->>'details'),'') is null or location is null or follow_up is null then
          item_valid := false;
        end if;
        normalized_issues := normalized_issues || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
          'details',nullif(btrim(issue->>'details'),''),'location_id',location,'follow_up_on',follow_up)));
      end loop;
    end if;
    if status_name is null or (status_name='na' and notes is null) then item_valid := false; end if;
    all_answered := all_answered and item_valid;
    if status_name is not null then
      current_answer := jsonb_strip_nulls(jsonb_build_object('status',status_name,'details',notes,
        'actions',case when status_name='action_required' then normalized_issues end));
      normalized := normalized || jsonb_build_object(item_id,
        current_answer || jsonb_strip_nulls(jsonb_build_object(
          'answered_at',case when previous_answer->>'status'=status_name
            then coalesce((previous_answer->>'answered_at')::timestamptz,event_time) else event_time end,
          'completed_at',case when item_valid then case
            when (previous_answer - 'answered_at' - 'completed_at' - 'timing_status') = current_answer
              then coalesce((previous_answer->>'completed_at')::timestamptz,event_time)
            else event_time end end,
          'timing_status',case when item_valid then case when
            (case when (previous_answer - 'answered_at' - 'completed_at' - 'timing_status') = current_answer
              then coalesce((previous_answer->>'completed_at')::timestamptz,event_time)
              else event_time end) < (item_timing->>'due_at')::timestamptz
            then 'on_time' else 'late' end end
        )));
    end if;
  end loop;
  if mode='submit' then
    if not all_answered or signed_image is null or length(signed_image) not between 100 and 350000
      or signed_image !~ '^[A-Za-z0-9+/]+={0,2}$' or length(signed_image)%4<>0 then
      raise exception 'Complete all required fields and draw a signature before submitting' using errcode='22023';
    end if;
    signature_bytes := decode(signed_image,'base64');
    -- The reused signature canvas exports 900 × 260 PNGs.
    if substr(signature_bytes,1,24) <> decode('89504e470d0a1a0a0000000d494844520000038400000104','hex')
      or right(encode(signature_bytes,'hex'),24) <> '0000000049454e44ae426082' then
      raise exception 'Use the checklist signature pad to submit a PNG signature' using errcode='22023';
    end if;
  end if;
  if mode='save' and review.revision>0 and normalized=review.answers then
    return am_compliance_private.review_json(review);
  end if;
  update am_compliance_private.reviews set answers=normalized,revision=revision+1,updated_at=event_time,
    completed_at=case when all_answered then coalesce(completed_at,event_time) end,
    submitted_at=case when mode='submit' then event_time end,
    signature=case when mode='submit' then signed_image end
  where id=review.id returning * into review;
  if mode='submit' then
    insert into am_compliance_private.actions(review_id,question_id,sequence,location_id,details,follow_up_on)
    select review.id,k::integer,idx,(item->>'location_id')::uuid,item->>'details',(item->>'follow_up_on')::date
    from jsonb_each(normalized) t(k,value)
    cross join lateral jsonb_array_elements(value->'actions') with ordinality a(item,idx);
  end if;
  insert into am_compliance_private.audit(review_id,actor_id,event,data)
  values (review.id,actor,case when mode='submit' then 'signed submission' else 'draft saved' end,
    jsonb_build_object('revision',review.revision,'answers',normalized,'completed_at',review.completed_at));
  return am_compliance_private.review_json(review);
end
$$;

create function am_compliance_private.lock_signed_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.submitted_at is not null then
    raise exception 'Signed Area Manager Compliance submissions are immutable' using errcode='PT409';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$$;

create trigger locked_am_compliance_review before update or delete on am_compliance_private.reviews
for each row execute function am_compliance_private.lock_signed_review();

create function public.read_area_manager_compliance(payload jsonb) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select am_compliance_private.read(payload)
$$;

create function public.write_area_manager_compliance(payload jsonb) returns jsonb
language sql security invoker set search_path = '' as $$
  select am_compliance_private.write(payload)
$$;

revoke all on all functions in schema am_compliance_private from public, anon, authenticated;
grant execute on function am_compliance_private.read(jsonb), am_compliance_private.write(jsonb) to authenticated;
revoke all on function public.read_area_manager_compliance(jsonb), public.write_area_manager_compliance(jsonb)
  from public, anon, authenticated;
grant execute on function public.read_area_manager_compliance(jsonb), public.write_area_manager_compliance(jsonb) to authenticated;

-- The original draft migration has not shipped. Default templates form version one.
insert into am_compliance_private.versions(cadence,effective_on,questions,deadline_day,deadline_time) values
  ('daily',date '2000-01-01',$questions$[{"id": 1, "text": "Verify current-day Opening and prior-day Mid-Day and Closing checklists. Review all photos and address concerns.", "evidence": "shifts"}, {"id": 2, "text": "Verify Budget Tracker and Ownership Log completion before 10 AM site-local time, accuracy and alignment.", "evidence": "entries", "schedule": "morning"}, {"id": 3, "text": "Review previous day's hourly scorecards for completeness and accuracy.", "evidence": "prior_performance"}, {"id": 4, "text": "Monitor live hourly scorecards, sustained performance dips, employee sales and GM presence. Address underperformance.", "evidence": "performance"}, {"id": 5, "text": "Verify schedule adherence, late arrivals, early departures and unapproved labor hours.", "evidence": ""}, {"id": 6, "text": "Review new damage claims and contact the applicable sites promptly.", "evidence": ""}, {"id": 7, "text": "Verify damage claim compliance with established webinar standards.", "evidence": ""}]$questions$::jsonb,1,time '23:59:59'),
  ('weekly',date '2000-01-01',$questions$[{"id": 1, "text": "Sunday/Monday: Verify GM minimum 45 hours and schedule adherence.", "evidence": "", "schedule": "sunday_monday"}, {"id": 2, "text": "Tuesday: Review Manager Administrative Checklist completion, accuracy and photos.", "evidence": "admin", "schedule": "tuesday"}, {"id": 3, "text": "Tuesday: Review PM Checklist completion, accuracy, photos and alignment with the most recent site audit.", "evidence": "pm", "schedule": "tuesday"}, {"id": 4, "text": "Before GM 1:1 calls: Gather performance data, review previous commitments and establish action plans.", "evidence": ""}, {"id": 5, "text": "Identify a deserving market team member and submit recognition to Sara.", "evidence": ""}]$questions$::jsonb,7,time '23:59:59'),
  ('monthly',date '2000-01-01',$questions$[{"id": 1, "text": "Review Site Manager Scorecards, evaluate trends and establish coaching and accountability actions.", "evidence": "performance"}, {"id": 2, "text": "Identify district standout locations and notable wins and submit recognition to Steven.", "evidence": ""}]$questions$::jsonb,31,time '23:59:59');

notify pgrst,'reload schema';
commit;
