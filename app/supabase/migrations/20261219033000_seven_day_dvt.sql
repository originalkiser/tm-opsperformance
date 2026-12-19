-- A rolling upload stages a complete publication by sharing immutable versions.
-- All comparison, publication, rollback and access checks stay in the existing RPC.
begin;
set local lock_timeout='3s';
alter table dvt_private.snapshots add column rolling_base uuid references dvt_private.snapshots(id);

create function dvt_private.stage_seven(p jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  base uuid;
  sid uuid;
  stamp timestamptz := (p->>'source_at')::timestamptz;
  last_day date := (stamp at time zone 'America/New_York')::date - 1;
  active_codes text[];
  code text;
  prior record;
  entry jsonb;
  dt date;
  patch jsonb;
  merged jsonb;
  invalid text[];
  inputs dvt_private.period_input[];
  next_row integer;
  allowed constant text[] := string_to_array('AR AS AT AU AV AW AX AY AZ BA BB BC BF BG BL BM BN BO BP BQ BR BS BT BU BV BW BX BY BZ CA CB CC CD CE CF CG CH CI CJ CK CL CM CN CO CP CQ CR CS CT CU CV CW CX CY CZ DA DB DC DD DE DF DG DH DI DJ DK DL DM DN DO DP DQ DR DS DT DV DW DY EA EB EC ED EE',' ');
  required constant text[] := string_to_array('BF BS BT BU BV BW BX BY CI CJ CK CM CN CO CP CR CS CT CU CX DL DM DN DO',' ');
begin
  if not coalesce(configuration_private.is_super_admin(auth.uid()),false) then
    raise exception 'Super Admin access is required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(98351171);
  select snapshot_id into base from dvt_private.publication_history order by id desc limit 1;
  if base is null then raise exception 'Import a full DVT before using seven days.'; end if;
  select id into sid from dvt_private.snapshots where status='published' and sha256=p->>'sha256';
  if found then return jsonb_build_object('duplicate',true,'id',sid); end if;
  if base is distinct from (p->>'baseline')::uuid or stamp is null or stamp>now()
    or exists(select from dvt_private.snapshots where status='published' and source_at>=stamp)
    then raise exception 'Publication changed or workbook is stale. Refresh and select a newer export.'; end if;

  select array_agg(x.site_code order by x.site_code) into active_codes
    from dvt_private.snapshot_sites x join dvt_private.expected_sites e using(site_code)
    join public.locations l on l.id=x.location_id
    where x.snapshot_id=base and not e.historical_only and not x.closed_in_workbook
      and l.exclude_from_reporting is not true and x.site_code<>'1509';
  if active_codes is null or jsonb_typeof(p->'rows') is distinct from 'array'
    or jsonb_array_length(p->'rows')<>cardinality(active_codes)*7
    or (select array_agg(distinct r->>'code' order by r->>'code') from jsonb_array_elements(p->'rows') r)
        is distinct from active_codes
    or exists(select from dvt_private.snapshot_sites x left join dvt_private.period_maps m using(snapshot_id,site_code)
      where x.snapshot_id=base and cardinality(m.version_ids) is distinct from x.expected_records)
    then raise exception 'Check active sites and full DVT history. Every active site needs seven days.'; end if;
  if exists(select from dvt_private.snapshot_sites x join public.locations l on x.location_id=l.id
    where x.snapshot_id=base and x.site_code=any(active_codes) and
      (x.takeover>last_day-6 or x.cutoff>last_day or split_part(l.site_code,'-',1)<>x.site_code or
       coalesce(dvt_private.last_report_day(base,x.site_code,x.takeover,x.cutoff),date '1900-01-01')<last_day-7))
    then raise exception 'The update would skip dates or move a cutoff backward. Use Full DVT.'; end if;

  -- Retrying an interrupted comparison reuses only this actor's exact draft.
  select id into sid from dvt_private.snapshots where rolling_base=base and status='staged'
    and actor=auth.uid() and sha256=p->>'sha256' and source_at=stamp order by captured_at desc limit 1;
  if found then return jsonb_build_object('id',sid); end if;
  update dvt_private.snapshots set status='abandoned'
    where actor=auth.uid() and status='staged' and rolling_base is not null;
  insert into dvt_private.snapshots(actor,sha256,file_name,source_at,source_date,layout,rolling_base)
    values(auth.uid(),p->>'sha256',p->>'file_name',stamp,last_day+1,'dvt-2026-12-v1',base) returning id into sid;
  insert into dvt_private.snapshot_sites
    select sid,site_code,location_id,sheet,provider,takeover,
      case when site_code=any(active_codes) then last_day else cutoff end,closed_in_workbook,expected_records
    from dvt_private.snapshot_sites where snapshot_id=base;
  insert into dvt_private.period_maps
    select sid,site_code,version_ids,source_rows,grains,ends from dvt_private.period_maps where snapshot_id=base;
  insert into dvt_private.review_feeds
    select sid,attached_by,attached_at,first_day,f.last_day,sites from dvt_private.review_feeds f where snapshot_id=base;
  if not found then raise exception 'Full DVT review history required.'; end if;

  foreach code in array active_codes loop
    -- Confirm the duplicate daily wash and revenue blocks on a prior complete
    -- day at each location before supplying the six reporting aliases.
    if not exists(select from dvt_private.periods a where a.snapshot_id=base and a.site_code=code
       and a.grain='daily' and not a.provisional and a.period_end between last_day-30 and last_day
       and a.metrics->'F'=a.metrics->'BW' and a.metrics->'G'=a.metrics->'BX' and a.metrics->'H'=a.metrics->'BY'
       and (a.metrics->>'H')::numeric>0
       and abs((a.metrics->>'R')::numeric-(a.metrics->>'CI')::numeric)<0.005
       and abs((a.metrics->>'S')::numeric-(a.metrics->>'CJ')::numeric)<0.005
       and abs((a.metrics->>'T')::numeric-(a.metrics->>'CK')::numeric)<0.005)
      then raise exception 'Cannot verify wash and revenue fields at %. Use Full DVT.',code; end if;
    select max(v) into next_row from dvt_private.period_maps m cross join lateral unnest(m.source_rows) v
      where m.snapshot_id=base and m.site_code=code;
    inputs := '{}';
    for entry in select r from jsonb_array_elements(p->'rows') r where r->>'code'=code order by r->>'date' loop
      dt := (entry->>'date')::date;
      if dt is distinct from last_day-6+cardinality(inputs) or cardinality(inputs)>=7
        or jsonb_typeof(entry->'values') is distinct from 'object' then raise exception 'Invalid seven-day window at %',code; end if;
      if exists(select from jsonb_each_text(entry->'values') where not(key=any(allowed)) or value is null
        or length(value)>48 or value !~ '^-?[0-9]+(\.[0-9]+)?([Ee][+-]?[0-9]{1,3})?$')
        then raise exception 'Invalid seven-day metric at % %',code,dt; end if;
      select jsonb_object_agg(key,value::numeric) into patch from jsonb_each_text(entry->'values');
      if (patch ?& required) is not true or ((patch->>'BF')::numeric>0 and not patch ? 'CV')
        or (patch->>'BW')::numeric+(patch->>'BX')::numeric<>(patch->>'BY')::numeric
        or abs((patch->>'CI')::numeric+(patch->>'CJ')::numeric-(patch->>'CK')::numeric)>0.005
        then raise exception 'Missing or inconsistent totals at % %',code,dt; end if;
      patch := patch || jsonb_build_object('F',patch->'BW','G',patch->'BX','H',patch->'BY',
        'R',patch->'CI','S',patch->'CJ','T',patch->'CK');
      select * into prior from dvt_private.periods a where a.snapshot_id=base and a.site_code=code
        and a.grain='daily' and a.period_end=dt;
      if not found then
        next_row := next_row+1;
      elsif not prior.provisional and exists(
        select from (values ('F','BW'),('G','BX'),('H','BY'),('R','CI'),('S','CJ'),('T','CK')) k(a,b)
          where abs((prior.metrics->>k.a)::numeric-(prior.metrics->>k.b)::numeric)>=0.005
      ) then
        raise exception 'Full DVT columns disagree at % %. Use Full DVT to preserve separate totals.',code,dt;
      end if;
      merged := coalesce(prior.metrics,'{}'::jsonb) || patch;
      if not patch ? 'CV' and coalesce((prior.metrics->>'CV')::numeric,0)<>0 then
        raise exception 'Missing conversion conflicts with a prior value at % %. Use Full DVT.',code,dt;
      end if;
      invalid := array(select k from unnest(prior.invalid_columns) k where not patch ? k);
      inputs := array_append(inputs,row('daily',dt,coalesce(prior.source_row,next_row),merged,invalid,false)::dvt_private.period_input);
    end loop;
    if cardinality(inputs)<>7 then raise exception 'Incomplete window at %',code; end if;
    perform dvt_private.write_periods(sid,code,inputs);
    update dvt_private.snapshot_sites x set expected_records=cardinality(m.version_ids)
      from dvt_private.period_maps m where x.snapshot_id=sid and x.site_code=code and m.snapshot_id=sid and m.site_code=code;
  end loop;
  return jsonb_build_object('id',sid);
end $$;
revoke all on function dvt_private.stage_seven(jsonb) from public,anon,authenticated;

-- Keep a rolling draft bound to the publication it inherited. Never let it
-- accept omissions or receive arbitrary replacement batches, even on resume.
do $install$
declare
  def text := pg_get_functiondef('dvt_private.manage(text,jsonb)'::regprocedure);
  gate text := $old$  if p_action = 'resume' then$old$;
  guard text := $old$  if p_action = 'abandon' then$old$;
begin
  if cardinality(string_to_array(def,gate))<>2 or cardinality(string_to_array(def,guard))<>2
    or position('configuration_private.is_super_admin(actor_id)' in def)=0
    or position('begin_upload' in def)=0 then raise exception 'Unexpected importer'; end if;
  def := replace(def,gate,$new$  if p_action='stage_seven' then return dvt_private.stage_seven(p_request); end if;
$new$ || gate);
  execute replace(def,guard,$new$  if snapshot.rolling_base is not null and p_action<>'abandon' and
    (snapshot.rolling_base is distinct from current_id or p_action='batch' or
     (p_action='publish' and p_request->>'allow_missing'='true')) then
    raise exception 'Rolling update cannot replace history. Reopen the latest DVT and retry.';
  end if;
$new$ || guard);
end $install$;
commit;
