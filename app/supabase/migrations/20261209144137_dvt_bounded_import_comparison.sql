begin;

alter table dvt_private.import_site_comparisons
  add column cursor_grain text,
  add column cursor_date date,
  add column complete boolean not null default true,
  add constraint import_comparison_cursor check (complete or (cursor_grain is not null and cursor_date is not null));

-- Existing rows represent complete site comparisons. New requests commit an
-- exact comparison of a bounded, disjoint range of the period primary key.
create function dvt_private.compare_import_chunk(
  p_next uuid, p_prior uuid, p_site text, p_grain text, p_date date
) returns table(last_grain text, last_date date, complete boolean, summary jsonb)
language plpgsql stable set search_path = '' as $$
declare
  chunk_size constant integer := 256;
  start_grain text := coalesce(p_grain, '');
  start_date date := coalesce(p_date, '-infinity'::date);
  available integer;
begin
  -- Seek using narrow index keys before fetching any metric payloads. Looking
  -- one key ahead detects an exact-boundary completion without an empty RPC.
  with next_keys as (
    select grain,period_end from dvt_private.periods
    where snapshot_id=p_next and site_code=p_site and (grain,period_end) > (start_grain,start_date)
    order by grain,period_end limit chunk_size+1
  ), prior_keys as (
    select grain,period_end from dvt_private.periods
    where snapshot_id=p_prior and site_code=p_site and (grain,period_end) > (start_grain,start_date)
    order by grain,period_end limit chunk_size+1
  ), keys as (
    select grain,period_end from next_keys
    union
    select grain,period_end from prior_keys
    order by grain,period_end limit chunk_size+1
  ), numbered as (
    select *,row_number() over(order by grain,period_end) as ordinal,count(*) over() as total from keys
  )
  select grain,period_end,total into last_grain,last_date,available
  from numbered where ordinal<=chunk_size order by ordinal desc limit 1;

  complete := coalesce(available,0)<=chunk_size;
  -- A full join still counts old-only periods and counts only truly missing
  -- metric keys (including when the losing row also changes other values).
  -- Avoid materializing both wide JSONB payloads in a site-sized tuplestore.
  with totals as (
    select count(n.period_end) as received,
      count(*) filter(where o.period_end is null) as added,
      count(*) filter(where n.period_end is null) as missing,
      count(*) filter(where n.period_end is not null and o.period_end is not null) as matched,
      count(*) filter(where n.period_end is not null and o.period_end is not null and
        (n.metrics,n.invalid_columns,n.provisional) is distinct from (o.metrics,o.invalid_columns,o.provisional)) as changed,
      coalesce(sum(case when n.period_end is not null and o.period_end is not null and n.metrics is distinct from o.metrics
        then (select count(*) from jsonb_object_keys(o.metrics) k where not n.metrics ? k)
        else 0 end),0) as missing_values
    from (
      select grain,period_end,metrics,invalid_columns,provisional from dvt_private.periods
      where snapshot_id=p_next and site_code=p_site
        and (grain,period_end) > (start_grain,start_date) and (grain,period_end) <= (last_grain,last_date)
    ) n
    full join (
      select grain,period_end,metrics,invalid_columns,provisional from dvt_private.periods
      where snapshot_id=p_prior and site_code=p_site
        and (grain,period_end) > (start_grain,start_date) and (grain,period_end) <= (last_grain,last_date)
    ) o using (grain,period_end)
  )
  select jsonb_build_object('received',received,'new',added,'missing',missing,'missing_values',missing_values,
    'changed',changed,'unchanged',matched-changed) into summary from totals;
  return next;
end;
$$;
revoke all on function dvt_private.compare_import_chunk(uuid,uuid,text,text,date) from public, anon, authenticated;

create or replace function dvt_private.manage(p_action text, p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  source_time timestamptz;
  source_day date;
  snapshot dvt_private.snapshots%rowtype;
  current_id uuid;
  baseline_event bigint;
  attached_time timestamptz;
  compared integer;
  progress dvt_private.import_site_comparisons%rowtype;
  next_chunk record;
  target_sites text[];
  review_token uuid;
  published_id uuid;
  id_arg uuid;
  site_arg text;
  site_info dvt_private.snapshot_sites%rowtype;
  site jsonb;
  location_ids uuid[];
  unresolved text[] := array[]::text[];
  summary jsonb;
  expected_codes text[];
  reason_arg text;
  first_date date;
  last_date date;
begin
  if p_action = 'access' then
    return jsonb_build_object('allowed', configuration_private.is_super_admin(actor_id));
  end if;
  if not configuration_private.is_super_admin(actor_id) then
    raise exception 'Super Admin access is required' using errcode = '42501';
  end if;

  if p_action in ('begin','batch','preview','publish','rollback','abandon','add_site','initialize_roster') then
    perform pg_advisory_xact_lock(98351171);
  end if;
  select array_agg(site_code order by site_code) into expected_codes from dvt_private.expected_sites;
  if p_action = 'initialize_roster' then
    if expected_codes is not null then raise exception 'The approved DVT roster is already initialized'; end if;
    reason_arg := nullif(btrim(p_request->>'reason'),'');
    if reason_arg is null or length(reason_arg)>500
      or jsonb_typeof(p_request->'sites') is distinct from 'array'
      or jsonb_array_length(p_request->'sites') not between 1 and 200 then
      raise exception 'Supply an approved roster and a reason';
    end if;
    if exists (
      select 1 from jsonb_to_recordset(p_request->'sites') as r(code text,historical_only boolean)
      left join public.locations l on split_part(l.site_code,'-',1)=r.code
      group by r.code,r.historical_only
      having r.code is null or r.code !~ '^[0-9]{4}$' or r.historical_only is null
        or count(l.id) <> case when r.historical_only then 0 else 1 end
    ) then raise exception 'Check the site codes and existing location matches in the approved roster'; end if;
    insert into dvt_private.expected_sites(site_code,historical_only,added_by,reason)
      select r.code,r.historical_only,actor_id,reason_arg
      from jsonb_to_recordset(p_request->'sites') as r(code text,historical_only boolean);
    return '{}'::jsonb;
  end if;
  if p_action = 'add_site' then
    if expected_codes is null then raise exception 'Initialize the approved DVT roster first'; end if;

    site_arg := p_request->>'site';
    reason_arg := nullif(btrim(p_request->>'reason'),'');
    if site_arg is null or site_arg !~ '^[0-9]{4}$' or reason_arg is null or length(reason_arg) > 500 then
      raise exception 'Supply a four-digit DVT site number and a reason';
    end if;
    if (select count(*) from public.locations l where split_part(l.site_code,'-',1) = site_arg) <> 1 then
      raise exception 'Add the site to the TM Ops location roster and resolve any duplicates first';
    end if;
    insert into dvt_private.expected_sites(site_code,added_by,reason) values(site_arg,actor_id,reason_arg);
    return jsonb_build_object('site', site_arg);
  end if;
  select h.snapshot_id,h.id into current_id,baseline_event from dvt_private.publication_history h order by h.id desc limit 1;

  if p_action = 'resume' then
    select s.id,s.source_at,s.file_name into snapshot.id,snapshot.source_at,snapshot.file_name
      from dvt_private.snapshots s join dvt_private.review_feeds r on r.snapshot_id=s.id
      where s.actor=actor_id and s.status='staged'
        and (select array_agg(x.site_code order by x.site_code) from dvt_private.snapshot_sites x where x.snapshot_id=s.id)=expected_codes
        and not exists (
          select 1 from dvt_private.snapshot_sites x where x.snapshot_id=s.id and x.expected_records <>
            (select count(*) from dvt_private.periods p where p.snapshot_id=s.id and p.site_code=x.site_code))
      order by s.source_at desc limit 1;
    return case when found then jsonb_build_object('id',snapshot.id,'source_at',snapshot.source_at,'file_name',snapshot.file_name) else null end;
  end if;

  if p_action = 'overview' then
    return jsonb_build_object(
      'current',current_id,
      'published_at',(select max(published_at) from dvt_private.snapshots where status='published'),
      'completed_date',(select max(x.cutoff) from dvt_private.snapshot_sites x
         join public.locations l on l.id=x.location_id
         where x.snapshot_id=current_id and not coalesce(l.exclude_from_reporting,false) and not x.closed_in_workbook),
      'roster',coalesce(to_jsonb(expected_codes),'[]'::jsonb),
      'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.id desc) from (
        select p.id,p.action,p.reason,p.occurred_at,p.snapshot_id,s.source_at,s.file_name
        from dvt_private.publication_history p join dvt_private.snapshots s on s.id=p.snapshot_id
        order by p.id desc limit 30
      ) h),'[]'::jsonb));
  end if;

  if p_action = 'status' then
    return jsonb_build_object('roster', coalesce(to_jsonb(expected_codes), '[]'::jsonb), 'current', current_id, 'history', coalesce((
      select jsonb_agg(to_jsonb(h) order by h.id desc) from (
        select p.id, p.action, p.reason, p.occurred_at, p.snapshot_id, s.source_at, s.file_name
        from dvt_private.publication_history p join dvt_private.snapshots s on s.id = p.snapshot_id
        order by p.id desc limit 30
      ) h
    ), '[]'::jsonb), 'coverage', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.site_code) from (
        select x.site_code, x.sheet, x.takeover, x.cutoff, x.closed_in_workbook, x.location_id is null as historical_only, l.exclude_from_reporting,
          count(*) filter (where y.grain = 'daily' and not y.provisional) as daily,
          count(*) filter (where y.grain = 'monthly' and not y.provisional) as monthly,
          count(*) filter (where y.grain = 'unclassified') as unclassified,
          count(*) filter (where y.provisional) as provisional,
          min(y.period_end) filter (where y.grain = 'daily' and not y.provisional and y.period_end >= x.takeover
            and y.metrics ?& array['H','T']) as first_complete_day,
          max(y.period_end) filter (where y.grain = 'daily' and not y.provisional and y.period_end >= x.takeover
            and y.metrics ?& array['H','T']) as last_complete_day,
          greatest(0,least(x.cutoff,(select source_date-1 from dvt_private.snapshots where id = current_id))-x.takeover+1) as expected_days,
          count(*) filter (where y.grain = 'daily' and not y.provisional and y.period_end >= x.takeover
            and y.metrics ?& array['H','T']) as days_with_washes_and_revenue
        from dvt_private.snapshot_sites x
        left join public.locations l on l.id = x.location_id
        join dvt_private.periods y on y.snapshot_id = x.snapshot_id and y.site_code = x.site_code
        where x.snapshot_id = current_id
        group by x.snapshot_id, x.site_code, l.exclude_from_reporting
      ) c
    ), '[]'::jsonb));
  end if;

  if p_action = 'comparison' then
    if not exists (select 1 from dvt_private.preview_settings where enabled) then
      raise exception 'The development DVT comparison is disabled' using errcode = '42501';
    end if;
    first_date := (p_request->>'start')::date;
    last_date := (p_request->>'end')::date;
    if first_date is null or last_date is null or first_date > last_date or last_date - first_date > 12000 then
      raise exception 'Supply a valid reporting date range';
    end if;
    if jsonb_typeof(p_request->'locations') is distinct from 'array' or
        jsonb_array_length(p_request->'locations') not between 1 and 60 then
      raise exception 'Supply the selected locations for the comparison';
    end if;
    return jsonb_build_object('snapshot',current_id, 'published_source_at',(
      select source_at from dvt_private.snapshots where id=current_id
    ), 'sites',coalesce((
      select jsonb_agg(jsonb_build_object('location_id',x.location_id,'takeover',x.takeover,
        'cutoff',x.cutoff,'closed',x.closed_in_workbook,'periods',coalesce((
          select jsonb_agg(jsonb_build_object('date',r.period_end,'grain',r.grain,'provisional',r.provisional,
            'values', jsonb_build_object('T',r.metrics->>'T','S',r.metrics->>'S','R',r.metrics->>'R',
              'H',r.metrics->>'H','F',r.metrics->>'F','G',r.metrics->>'G'),
            'invalid',r.invalid_columns) order by r.period_end)
          from dvt_private.periods r where r.snapshot_id=x.snapshot_id and r.site_code=x.site_code
            and ((r.grain='daily' and r.period_end between first_date and last_date)
              or (r.grain='monthly' and r.period_end between first_date
                and (date_trunc('month',last_date::timestamp) + interval '1 month - 1 day')::date))
        ),'[]'::jsonb)) order by x.site_code)
      from dvt_private.snapshot_sites x join public.locations l on l.id=x.location_id
      where x.snapshot_id=current_id and not coalesce(l.exclude_from_reporting,false)
        and x.location_id in (select value::uuid from jsonb_array_elements_text(p_request->'locations'))
    ),'[]'::jsonb));
  end if;

  if p_action = 'begin' then
    if expected_codes is null then raise exception 'Initialize the approved DVT roster before importing'; end if;
    select s.id into published_id from dvt_private.snapshots s
      where s.sha256 = p_request->>'sha256' and status = 'published';
    if found then return jsonb_build_object('duplicate', true, 'id', published_id); end if;
    source_time := (p_request->>'source_at')::timestamptz;
    source_day := (p_request->>'source_date')::date;
    if source_time is null or source_day is null or source_time > now() or
        source_day <> (source_time at time zone 'America/New_York')::date then
      raise exception 'Enter the published source timestamp in Eastern time';
    end if;
    if exists (select 1 from dvt_private.snapshots where status = 'published' and source_at >= source_time) then
      raise exception 'This source timestamp is not newer than the last published DVT snapshot';
    end if;
    if jsonb_typeof(p_request->'sites') is distinct from 'array' or
      (select array_agg(x->>'code' order by x->>'code') from jsonb_array_elements(p_request->'sites') x)
        is distinct from expected_codes then raise exception 'Workbook site roster differs from the approved DVT roster'; end if;

    for site in select value from jsonb_array_elements(p_request->'sites') loop
      select array_agg(l.id order by l.id) into location_ids from public.locations l
        where split_part(l.site_code,'-',1) = site->>'code';
      if coalesce(cardinality(location_ids),0) <> 1 and not (
        location_ids is null and exists (select 1 from dvt_private.expected_sites e where e.site_code = site->>'code' and e.historical_only) and (site->>'closed')::boolean is true
      ) then
        unresolved := array_append(unresolved, site->>'code');
      end if;
    end loop;
    if cardinality(unresolved) > 0 then
      return jsonb_build_object('unmatched', unresolved);
    end if;

    update dvt_private.snapshots set status = 'abandoned' where actor = actor_id and status = 'staged';
    insert into dvt_private.snapshots(actor,sha256,file_name,source_at,source_date,layout)
      values (actor_id,p_request->>'sha256',p_request->>'file_name',source_time,source_day,p_request->>'layout')
      returning * into snapshot;
    insert into dvt_private.snapshot_sites
      select snapshot.id, x->>'code', l.id, x->>'sheet', x->>'provider', (x->>'takeover')::date,
        (x->>'cutoff')::date, (x->>'closed')::boolean, (x->>'expected')::integer
      from jsonb_array_elements(p_request->'sites') x
      left join public.locations l on split_part(l.site_code,'-',1) = x->>'code';
    if exists (select 1 from dvt_private.snapshot_sites s where s.snapshot_id = snapshot.id and (
        s.cutoff > source_day or s.sheet not like s.site_code || '-%' or s.takeover > source_day
        or exists (select 1 from dvt_private.snapshot_sites prior
          where prior.snapshot_id in (select id from dvt_private.snapshots where status = 'published')
            and prior.site_code = s.site_code and (prior.cutoff > s.cutoff or prior.location_id is distinct from s.location_id))
      )) then raise exception 'The site cutoff or location mapping changed unexpectedly'; end if;
    return jsonb_build_object('id', snapshot.id);
  end if;

  id_arg := (p_request->>'id')::uuid;
  select * into snapshot from dvt_private.snapshots where id = id_arg;
  if not found then raise exception 'DVT snapshot was not found'; end if;

  if p_action = 'rollback' then
    if snapshot.status <> 'published' or id_arg = current_id or nullif(btrim(p_request->>'reason'), '') is null then
      raise exception 'Choose an earlier publication and enter a rollback reason';
    end if;
    insert into dvt_private.publication_history(snapshot_id,previous_snapshot_id,actor,action,reason)
      values(id_arg,current_id,actor_id,'rollback',left(btrim(p_request->>'reason'),500));
    return jsonb_build_object('current', id_arg);
  end if;
  if p_action = 'publish' and snapshot.status = 'published' and snapshot.actor = actor_id then
    return jsonb_build_object('current', current_id, 'duplicate', true);
  end if;
  if snapshot.actor <> actor_id or snapshot.status <> 'staged' then
    raise exception 'Only the importer may change their staged snapshot' using errcode = '42501';
  end if;

  if p_action = 'abandon' then
    update dvt_private.snapshots set status = 'abandoned' where id = id_arg;
    return '{}'::jsonb;
  elsif p_action = 'batch' then
    site_arg := p_request->>'site';
    select * into site_info from dvt_private.snapshot_sites where snapshot_id = id_arg and site_code = site_arg;
    if not found or jsonb_typeof(p_request->'periods') is distinct from 'array' or
      jsonb_array_length(p_request->'periods') not between 1 and 300 then
      raise exception 'Invalid DVT site batch'; end if;
    if exists (
      select 1 from jsonb_array_elements(p_request->'periods') r
      where (r->>'date')::date > snapshot.source_date
         or (r->>'provisional')::boolean is distinct from ((r->>'date')::date > site_info.cutoff or (r->>'date')::date = snapshot.source_date)
         or ((r->>'grain') = 'monthly' and (r->>'row')::integer > 42)
         or ((r->>'grain') <> 'monthly' and (r->>'row')::integer < 43)
         or jsonb_typeof(r->'values') is distinct from 'object'
         or exists (select 1 from jsonb_each_text(r->'values') x where x.key !~ '^[A-Z]{1,2}$'
              or x.value is null or x.value !~ '^-?([0-9]+([.][0-9]*)?|[.][0-9]+)([Ee][+-]?[0-9]{1,3})?$'
              or length(x.value) > 60)
         or jsonb_typeof(r->'invalid') is distinct from 'array'
         or exists (select 1 from jsonb_array_elements_text(r->'invalid') x where x !~ '^[A-Z]{1,2}$')
    ) then raise exception 'Invalid DVT reporting period or metric value'; end if;
    insert into dvt_private.periods
      select id_arg,site_arg,r->>'grain',(r->>'date')::date,(r->>'row')::integer,
        (select jsonb_object_agg(key, value::numeric) from jsonb_each_text(r->'values')),
        array(select jsonb_array_elements_text(r->'invalid') order by 1),
        (r->>'provisional')::boolean
      from jsonb_array_elements(p_request->'periods') r
    on conflict (snapshot_id,site_code,grain,period_end) do update
      set source_row = excluded.source_row, metrics = excluded.metrics,
          invalid_columns = excluded.invalid_columns, provisional = excluded.provisional;
    delete from dvt_private.import_site_comparisons where snapshot_id=id_arg and site_code=site_arg;
    update dvt_private.snapshots set comparison_token=null where id=id_arg and comparison_token is not null;
    return '{}'::jsonb;
  elsif p_action in ('preview','publish') then
    if (select array_agg(site_code order by site_code) from dvt_private.snapshot_sites where snapshot_id=id_arg)
        is distinct from expected_codes then
      raise exception 'The approved site roster changed. Validate the workbook again';
    end if;
    select attached_at into attached_time from dvt_private.review_feeds where snapshot_id=id_arg;
    if attached_time is null then raise exception 'Stage the workbook ratings and reviews before comparison'; end if;
    -- Include prior-only sites so removed reporting periods are always counted.
    select array_agg(site_code order by site_code) into target_sites
      from (select site_code from dvt_private.snapshot_sites where snapshot_id in (id_arg,current_id) group by site_code) s;

    delete from dvt_private.import_site_comparisons c where c.snapshot_id=id_arg and
      (c.publication_id is distinct from baseline_event
       or c.roster is distinct from expected_codes or c.review_time is distinct from attached_time);
    if found then
      update dvt_private.snapshots set comparison_token=null where id=id_arg;
      snapshot.comparison_token := null;
    end if;

    if p_action = 'preview' then
      select code into site_arg from unnest(target_sites) as sites(code)
        where not exists(select 1 from dvt_private.import_site_comparisons c
          where c.snapshot_id=id_arg and c.site_code=code and c.complete)
        order by code limit 1;
      if found then
        select * into progress from dvt_private.import_site_comparisons c
          where c.snapshot_id=id_arg and c.site_code=site_arg;
        select * into next_chunk from dvt_private.compare_import_chunk(
          id_arg,current_id,site_arg,progress.cursor_grain,progress.cursor_date);
        -- Commit both the checkpoint and its totals together. A retry resumes
        -- at the next key and cannot count a committed range twice.
        select jsonb_object_agg(key,total) into summary from (
          select key,sum(value::bigint) as total from (
            select * from jsonb_each_text(coalesce(progress.summary,'{}'::jsonb))
            union all
            select * from jsonb_each_text(next_chunk.summary)
          ) counts
          group by key
        ) totals;
        insert into dvt_private.import_site_comparisons
          (snapshot_id,site_code,publication_id,roster,review_time,summary,cursor_grain,cursor_date,complete)
        values(id_arg,site_arg,baseline_event,expected_codes,attached_time,summary,
          next_chunk.last_grain,next_chunk.last_date,next_chunk.complete)
        on conflict(snapshot_id,site_code) do update set
          summary=excluded.summary,cursor_grain=excluded.cursor_grain,cursor_date=excluded.cursor_date,complete=excluded.complete;
      end if;
    end if;
    select count(*) into compared from dvt_private.import_site_comparisons c
      where c.snapshot_id=id_arg and c.site_code=any(target_sites) and c.complete;
    if compared <> cardinality(target_sites) then
      if p_action='publish' then raise exception 'Resume the import review before publishing'; end if;
      return jsonb_build_object('compared',compared,'total',cardinality(target_sites));
    end if;
    -- Recheck the entire declared shape before issuing or consuming a token,
    -- rather than rescanning every staged site for each small chunk.
    if exists (
      select 1 from dvt_private.snapshot_sites s where s.snapshot_id = id_arg and
        (select count(*) from dvt_private.periods r where r.snapshot_id = id_arg and r.site_code = s.site_code) <> s.expected_records
    ) then raise exception 'Snapshot is incomplete'; end if;
    select jsonb_object_agg(key,total) into summary from (
      select key,sum(value::bigint) total from dvt_private.import_site_comparisons c
      cross join lateral jsonb_each_text(c.summary)
      where c.snapshot_id=id_arg and c.site_code=any(target_sites) group by key
    ) totals;
    if p_action = 'preview' then
      review_token := coalesce(snapshot.comparison_token,gen_random_uuid());
      update dvt_private.snapshots set comparison_token=review_token where id=id_arg and comparison_token is null;
      return summary || jsonb_build_object('baseline',current_id,'comparison_token',review_token);
    end if;
    if snapshot.comparison_token is null or snapshot.comparison_token is distinct from (p_request->>'comparison_token')::uuid then
      raise exception 'The import changed. Resume the import review before publishing'; end if;
    if current_id is distinct from (p_request->>'baseline')::uuid then
      raise exception 'The official snapshot changed. Review this import again'; end if;
    if exists(select 1 from dvt_private.snapshots where status = 'published' and source_at >= snapshot.source_at)
       or exists (select 1 from dvt_private.snapshot_sites n join dvt_private.snapshot_sites o using (site_code)
          join dvt_private.snapshots p on p.id = o.snapshot_id and p.status = 'published'
          where n.snapshot_id = id_arg and (n.location_id is distinct from o.location_id or n.cutoff < o.cutoff))
      then raise exception 'A newer snapshot or conflicting location mapping already exists'; end if;
    if ((summary->>'missing')::integer > 0 or (summary->>'missing_values')::integer > 0) and (p_request->>'allow_missing') is distinct from 'true'
      then raise exception 'Review and confirm omitted reporting periods before publishing'; end if;
    update dvt_private.snapshots set status = 'published', published_at = clock_timestamp() where id = id_arg;
    insert into dvt_private.publication_history(snapshot_id,previous_snapshot_id,actor,action)
      values (id_arg,current_id,actor_id,'publish');
    return summary || jsonb_build_object('current', id_arg);
  end if;
  raise exception 'Unsupported DVT action';
end;
$$;

commit;
