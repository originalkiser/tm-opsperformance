begin;

-- File-level metadata only. Existing source tables and importer safeguards own
-- the data. The journal captures new filenames and isolated save failures.
create table pos_import_private.center_attempts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('gsr','drb-membership','mla-activity','mla-commissions')),
  file_name text not null check (length(file_name) between 1 and 255),
  locations uuid[] not null,
  starts date not null,
  ends date not null check (ends >= starts),
  state text not null check (state in ('Saved','Already imported','Import Failed')),
  source_id uuid,
  results jsonb not null,
  failure_scope jsonb,
  actor uuid not null,
  attempted_at timestamptz not null default now()
);
alter table pos_import_private.center_attempts enable row level security;
revoke all on pos_import_private.center_attempts from public,anon,authenticated,service_role;
create index center_attempts_recent on pos_import_private.center_attempts (attempted_at desc);
create index center_attempts_source on pos_import_private.center_attempts (kind, source_id) where source_id is not null;

create function public.pos_import_center_save(p_kind text, p_file_name text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  first_day date; last_day date; locs uuid[]; system_code text; result jsonb;
  summary jsonb; failed_scope jsonb; source_id uuid; state text; conflict boolean:=false;
begin
  perform pos_import_private.require_admin();
  if p_kind is null or p_kind not in ('gsr','drb-membership','mla-activity','mla-commissions')
    or coalesce(length(btrim(p_file_name)),0) not between 1 and 255
    or coalesce(jsonb_typeof(p_payload),'') <> 'object'
    or pg_column_size(p_payload)>10000000 then
    raise exception 'Invalid POS workbook metadata' using errcode='22023';
  end if;
  if p_kind<>'gsr' and reconciliation_private.allowed() is distinct from true then
    raise exception 'Authorized sales reviewer required' using errcode='42501';
  end if;
  if p_kind='gsr' then
    first_day:=(p_payload->>'p_day')::date; last_day:=first_day;
    select array_agg(distinct l.id) into locs
    from jsonb_array_elements(p_payload->'p_rows') x
    join public.locations l on l.id=(x->>'locationId')::uuid
      and split_part(l.site_code,'-',1)=pos_import_private.site_code(p_payload->>'p_system',x->>'sourceId')
      and l.exclude_from_reporting is not true;
  else
    system_code:=case when p_kind='drb-membership' then 'DRB' else 'Micrologic' end;
    first_day:=(p_payload->>'start')::date; last_day:=(p_payload->>'end')::date;
    if p_kind='mla-commissions' then
      locs:=array[membership_private.site(system_code,p_payload->>'site')];
    else
      if p_payload->>'system' is distinct from system_code then
        raise exception 'Invalid POS workbook type' using errcode='22023';
      end if;
      select array_agg(distinct loc) into locs from (
        select membership_private.site(system_code,x->>'site') loc
        from jsonb_array_elements(coalesce(p_payload->'events','[]')||coalesce(p_payload->'snapshots','[]')) x
      ) locations where loc is not null;
    end if;
  end if;
  if first_day is null or last_day is null or not isfinite(first_day) or not isfinite(last_day)
     or last_day-first_day not between 0 and 366 or coalesce(cardinality(locs),0)=0 or array_position(locs,null) is not null then
    raise exception 'Invalid POS workbook scope' using errcode='22023';
  end if;

  begin
    if p_kind='gsr' then
      result:=public.pos_daily_commit(btrim(p_file_name),p_payload->>'p_sha',p_payload->>'p_parser',
        p_payload->>'p_system',first_day,p_payload->'p_rows');
      source_id:=(result->>'batchId')::uuid;
      summary:=result-array['batchId','fileDuplicate'];
    elsif p_kind='mla-commissions' then
      result:=public.pos_membership_commissions('commit',p_payload);
      source_id:=case when not coalesce((result->>'repeat')::boolean,false) then (result->>'report')::uuid end;
      summary:=jsonb_build_object(
        'signup units',(select coalesce(sum((x->>'reported')::int),0) from jsonb_array_elements(result->'users') x),
        'credited',(select coalesce(sum((x->>'credited')::int),0) from jsonb_array_elements(result->'users') x),
        'superseded prior report',result->>'replaces' is not null);
    else
      result:=public.pos_membership_import('commit',p_payload);
      source_id:=(result->>'batch')::uuid;
      summary:=jsonb_build_object('transactions',coalesce(jsonb_array_length(result->'rows'),0),
        'snapshot groups',coalesce(jsonb_array_length(result->'snapshots'),0));
    end if;
    state:=case when source_id is null then 'Already imported' else 'Saved' end;
  exception
    when insufficient_privilege then raise;
    when raise_exception or integrity_constraint_violation or data_exception or sqlstate 'PT409' then
      -- The subtransaction rolls back all source writes on a rejected import.
      -- Do not persist source payloads, identifiers, or database error details.
      state:='Import Failed';
      source_id:=null;
      conflict:=sqlstate='PT409' or sqlerrm ilike '%preview again%';
      summary:=jsonb_build_object('code',sqlstate);
  end;
  if state='Import Failed' and p_kind in ('drb-membership','mla-activity') then
    select coalesce(jsonb_agg(jsonb_build_object('kind',p_kind,'locations',array[loc],'start',business_day,'end',business_day)),'[]') into failed_scope
    from (
      select distinct membership_private.site(system_code,x->>'site') loc,x->>'date' as business_day
      from jsonb_array_elements(coalesce(p_payload->'events','[]')||coalesce(p_payload->'snapshots','[]')) x
      where x->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    ) scope where loc is not null;
  end if;
  insert into pos_import_private.center_attempts(kind,file_name,locations,starts,ends,state,source_id,results,failure_scope,actor)
  values (p_kind,btrim(p_file_name),locs,first_day,last_day,state,source_id,summary,failed_scope,auth.uid());
  return jsonb_build_object('status',state,'results',summary,'conflict',conflict);
end;
$$;

create function public.pos_import_center_report(p_start date,p_end date,p_offset bigint default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare report jsonb; reviewer boolean;
begin
  perform pos_import_private.require_admin();
  reviewer:=reconciliation_private.allowed() is true;
  if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
    or p_end-p_start not between 0 and 92 then
    raise exception 'Choose a coverage window up to 93 calendar days' using errcode='22023';
  end if;
  with sites as materialized (
    select l.id,l.site_code,l.name,l.timezone,case when membership_private.site('DRB',split_part(l.site_code,'-',1))=l.id
      then 'DRB' else 'Micrologic' end as system
    from public.locations l where l.exclude_from_reporting is not true and l.id in
      (membership_private.site('DRB',split_part(l.site_code,'-',1)),membership_private.site('Micrologic',split_part(l.site_code,'-',1)))
  ), expected as (
    select s.*,t.kind from sites s
    cross join lateral (select 'gsr' kind
      union all select 'drb-membership' where reviewer and s.system='DRB'
      union all select 'mla-activity' where reviewer and s.system='Micrologic'
      union all select 'mla-commissions' where reviewer and s.system='Micrologic') t
  ), active_commissions as materialized (
    select r.* from membership_private.commission_reports r where reviewer
      and not exists(select 1 from membership_private.commission_reports newer where newer.supersedes=r.id)
  ), last_observation as (
    select o.event_id,o.revision,max(b.created_at) observed_at
    from membership_private.observations o join membership_private.batches b on b.id=o.batch_id
    where reviewer group by o.event_id,o.revision
  ), intervals as (
    select c.location_id,'gsr' kind,c.business_date starts,c.business_date ends,
      b.imported_at
    from pos_import_private.current_records c
    join pos_import_private.revisions r using(location_id,business_date,revision)
    join pos_import_private.batches b on b.id=r.batch_id
    union all
    select e.location_id,case e.system when 'DRB' then 'drb-membership' else 'mla-activity' end,
      r.business_date,r.business_date,greatest(b.created_at,o.observed_at)
    from membership_private.events e
    join lateral (select v.business_date,v.batch_id,v.revision from membership_private.revisions v where v.event_id=e.id order by revision desc limit 1) r on true
    join membership_private.batches b on b.id=r.batch_id
    left join last_observation o on o.event_id=e.id and o.revision=r.revision where reviewer
    union all
    select s.location_id,'mla-activity',s.business_date,s.business_date,b.created_at
    from membership_private.snapshots s join membership_private.batches b on b.id=s.batch_id
    where reviewer and b.system='Micrologic'
    union all
    select location_id,'mla-commissions',starts,ends,received_at from active_commissions
  ), coverage as (
    select e.id location_id,e.site_code,e.name,e.timezone,e.kind,
      max(i.ends) latest,max(i.imported_at) last_import,
      range_agg(daterange(greatest(i.starts,p_start),least(i.ends,p_end),'[]'))
        filter (where i.ends>=p_start and i.starts<=p_end) ranges
    from expected e left join intervals i on i.location_id=e.id and i.kind=e.kind
    group by e.id,e.site_code,e.name,e.timezone,e.kind
  ), membership_batches as (
    select b.id,b.starts,b.ends,b.system,b.created_at,
      coalesce((select array_agg(distinct location_id) from (
        select e.location_id from membership_private.observations o join membership_private.events e on e.id=o.event_id where o.batch_id=b.id
        union select s.location_id from membership_private.snapshots s where s.batch_id=b.id
      ) scoped),'{}'::uuid[]) locations,
      (select count(*) from membership_private.observations o where o.batch_id=b.id) observations,
      (select count(*) from membership_private.snapshots s where s.batch_id=b.id) snapshots
    from membership_private.batches b where reviewer and b.ends>=p_start and b.starts<=p_end
  ), history as (
    select 'attempt-'||a.id id,a.attempted_at,a.kind,a.file_name,a.locations,a.starts,a.ends,
      case when a.kind='mla-commissions' and a.state='Saved' and exists(
        select 1 from membership_private.commission_reports r where r.supersedes=a.source_id) then 'Superseded' else a.state end state,
      a.results
    from pos_import_private.center_attempts a
    where (reviewer or a.kind='gsr') and a.ends>=p_start and a.starts<=p_end
    union all
    select b.id::text,b.imported_at,'gsr',b.file_name,array_agg(distinct r.location_id),b.business_date,b.business_date,
      'Saved',jsonb_build_object('location records',count(*))
    from pos_import_private.batches b join pos_import_private.revisions r on r.batch_id=b.id
    where b.business_date between p_start and p_end and not exists (
      select 1 from pos_import_private.center_attempts a where a.kind='gsr' and a.source_id=b.id)
    group by b.id
    union all
    select b.id::text,b.created_at,case b.system when 'DRB' then 'drb-membership' else 'mla-activity' end,null,
      b.locations,b.starts,b.ends,'Saved',jsonb_build_object('transactions',b.observations,'snapshot groups',b.snapshots)
    from membership_batches b where not exists (
      select 1 from pos_import_private.center_attempts a where a.kind in ('drb-membership','mla-activity') and a.source_id=b.id)
    union all
    select r.id::text,r.received_at,'mla-commissions',null,array[r.location_id],r.starts,r.ends,
      case when exists(select 1 from active_commissions a where a.id=r.id) then 'Saved' else 'Superseded' end,
      jsonb_build_object('signup units',(select coalesce(sum(quantity),0) from membership_private.commission_signups where report_id=r.id))
    from membership_private.commission_reports r where reviewer and r.ends>=p_start and r.starts<=p_end and not exists (
      select 1 from pos_import_private.center_attempts a where a.kind='mla-commissions' and a.source_id=r.id)
  ), page as (
    select * from history order by attempted_at desc,id desc limit 101 offset greatest(coalesce(p_offset,0),0)
  )
  select jsonb_build_object(
    'reviewer',reviewer,
    'coverage',coalesce((select jsonb_agg((to_jsonb(c)-'ranges')||jsonb_build_object('ranges',
      coalesce((select jsonb_agg(jsonb_build_object('start',lower(r),'end',upper(r)-1) order by lower(r)) from unnest(c.ranges) r),'[]')))
      from coverage c),'[]'),
    'failures',coalesce((select jsonb_agg(f.scope)
      from pos_import_private.center_attempts a
      cross join lateral jsonb_array_elements(coalesce(a.failure_scope,
        jsonb_build_array(jsonb_build_object('kind',a.kind,'locations',a.locations,'start',a.starts,'end',a.ends)))) f(scope)
      where a.state='Import Failed' and (reviewer or a.kind='gsr')
      and a.ends>=p_start and a.starts<=p_end),'[]'),
    'history',coalesce((select jsonb_agg(to_jsonb(p) order by attempted_at desc,id desc)
      from (select * from page limit 100) p),'[]'),
    'has_more',(select count(*)>100 from page)
  ) into report;
  return report;
end;
$$;

create function public.pos_import_center_seen(p_kind text,p_sha text,p_start date,p_end date)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  perform pos_import_private.require_admin();
  if p_kind='gsr' then
    return exists(select 1 from pos_import_private.batches where file_sha256=p_sha);
  end if;
  if reconciliation_private.allowed() is distinct from true then
    raise exception 'Authorized sales reviewer required' using errcode='42501';
  end if;
  return exists(select 1 from membership_private.batches b where b.sha=p_sha and b.starts=p_start
    and b.ends=p_end and b.system=case p_kind when 'drb-membership' then 'DRB' when 'mla-activity' then 'Micrologic' end);
end;
$$;

revoke all on function public.pos_import_center_seen(text,text,date,date) from public,anon,authenticated,service_role;
grant execute on function public.pos_import_center_seen(text,text,date,date) to authenticated;
revoke all on function public.pos_import_center_save(text,text,jsonb),public.pos_import_center_report(date,date,bigint)
  from public,anon,authenticated,service_role;
grant execute on function public.pos_import_center_save(text,text,jsonb),public.pos_import_center_report(date,date,bigint) to authenticated;
notify pgrst,'reload schema';
commit;
