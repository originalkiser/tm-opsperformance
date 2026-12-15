-- Keep the public RPC and publication history intact. No historic data is
-- copied or removed during installation. Run the owner steps separately.
begin;
set local lock_timeout = '3s';
select pg_advisory_xact_lock(98351171);
do $$
begin
  if exists(select from dvt_private.snapshots where status='staged') then
    raise exception 'Complete or abandon the existing DVT draft first';
  end if;
  if exists(select from pg_depend where refobjid='dvt_private.periods'::regclass
            and refclassid='pg_class'::regclass and deptype='n'
            and not (classid='pg_constraint'::regclass and exists (
              select from pg_constraint c where c.oid=objid and c.conrelid=refobjid and c.contype='c'))) then
    raise exception 'Review direct dependencies on the original DVT table first';
  end if;
end $$;

create type dvt_private.period_input as (
  grain text, period_end date, source_row integer, metrics jsonb,
  invalid_columns text[], provisional boolean
);
create table dvt_private.period_versions (
  id bigint generated always as identity primary key,
  site_code text not null,
  grain text not null check (grain in ('daily','monthly','unclassified')),
  period_end date not null,
  metrics jsonb not null check (jsonb_typeof(metrics)='object' and metrics <> '{}'::jsonb),
  invalid_columns text[] not null,
  provisional boolean not null,
  check (grain <> 'monthly' or period_end =
    (date_trunc('month',period_end::timestamp) + interval '1 month - 1 day')::date)
);
create index period_versions_lookup on dvt_private.period_versions(site_code,grain,period_end);
-- Keep the original row numbers independently. Row movement is not a metric change.
create table dvt_private.period_maps (
  snapshot_id uuid not null,
  site_code text not null,
  version_ids bigint[] not null,
  source_rows integer[] not null,
  grains text[] not null,
  ends date[] not null,
  primary key(snapshot_id,site_code),
  foreign key(snapshot_id,site_code) references dvt_private.snapshot_sites(snapshot_id,site_code),
  check (cardinality(version_ids)=cardinality(source_rows)
    and cardinality(version_ids)=cardinality(grains) and cardinality(grains)=cardinality(ends)
    and cardinality(version_ids) between 1 and 12000
    and array_position(version_ids,null) is null and array_position(source_rows,null) is null
    and 24 <= all(source_rows) and 1048576 >= all(source_rows))
);
alter table dvt_private.period_versions enable row level security;
alter table dvt_private.period_maps enable row level security;

create view dvt_private.packed_periods with (security_invoker=true) as
select m.snapshot_id,m.site_code,x.grain,x.period_end,x.sr as source_row,
       v.metrics,v.invalid_columns,v.provisional
from dvt_private.period_maps m
cross join lateral unnest(m.version_ids,m.source_rows,m.grains,m.ends) x(vid,sr,grain,period_end)
-- Apply report date filters to the narrow keys before reading metric payloads.
cross join lateral (
  select metrics,invalid_columns,provisional from dvt_private.period_versions t
  where t.id=x.vid and t.site_code=m.site_code and t.grain=x.grain and t.period_end=x.period_end
  offset 0
) v;

alter table dvt_private.periods rename to periods_legacy;
create view dvt_private.periods with (security_invoker=true) as
select l.* from dvt_private.periods_legacy l
where not exists(select from dvt_private.period_maps m
  where m.snapshot_id=l.snapshot_id and m.site_code=l.site_code)
union all select * from dvt_private.packed_periods;

-- Sole writer. The import RPC and conversion take the same transaction lock.
create function dvt_private.write_periods(sid uuid, code text, batch dvt_private.period_input[])
returns void language plpgsql set search_path='' as $$
declare
  ids bigint[];
  nums integer[];
  kinds text[];
  dates date[];
  n integer;
  key_count integer;
  row_count_distinct integer;
begin
  perform pg_advisory_xact_lock(98351171);
  if cardinality(batch) is null or cardinality(batch) not between 1 and 12000
    or cardinality(batch) <> (select count(distinct (grain,period_end)) from unnest(batch))
    or exists(select from dvt_private.period_maps where snapshot_id=sid and site_code=code)
       and not exists(select from dvt_private.snapshots where id=sid and status='staged') then
    raise exception 'Invalid DVT batch or immutable publication';
  end if;

  insert into dvt_private.period_versions(site_code,grain,period_end,metrics,invalid_columns,provisional)
  select code,b.grain,b.period_end,b.metrics,b.invalid_columns,b.provisional from unnest(batch) b
  where not exists (
    select from dvt_private.period_versions v
    where v.site_code=code and v.grain=b.grain and v.period_end=b.period_end
      and v.metrics=b.metrics and v.invalid_columns=b.invalid_columns and v.provisional=b.provisional
  );

  with incoming as materialized (select * from unnest(batch)),
  combined as (
    select b.grain,b.period_end,b.source_row,v.id
    from incoming b left join dvt_private.period_versions v
      on v.site_code=code and v.grain=b.grain and v.period_end=b.period_end
      and v.metrics=b.metrics and v.invalid_columns=b.invalid_columns and v.provisional=b.provisional
    union all
    select x.grain,x.period_end,x.sr,x.vid
    from dvt_private.period_maps m
    cross join lateral unnest(m.version_ids,m.source_rows,m.grains,m.ends) x(vid,sr,grain,period_end)
    where m.snapshot_id=sid and m.site_code=code and not exists (
      select from incoming b where b.grain=x.grain and b.period_end=x.period_end)
  )
  select array_agg(id order by source_row),array_agg(source_row order by source_row),
         array_agg(grain order by source_row),array_agg(period_end order by source_row),
         count(*), count(distinct (grain,period_end)), count(distinct source_row)
  into ids,nums,kinds,dates,n,key_count,row_count_distinct from combined;
  if n<>key_count or n<>row_count_distinct then
    raise exception 'Duplicate DVT period or worksheet row';
  end if;
  insert into dvt_private.period_maps as m values(sid,code,ids,nums,kinds,dates)
  on conflict(snapshot_id,site_code) do update set version_ids=excluded.version_ids,
    source_rows=excluded.source_rows,grains=excluded.grains,ends=excluded.ends
  where (m.version_ids,m.source_rows) is distinct from (excluded.version_ids,excluded.source_rows);
end $$;

-- Fail closed on a different importer. Preserve other changes to the RPC body.
do $install$
declare
  def text := pg_get_functiondef('dvt_private.manage(text,jsonb)'::regprocedure);
  original text := $old$    insert into dvt_private.periods
      select id_arg,site_arg,r->>'grain',(r->>'date')::date,(r->>'row')::integer,
        (select jsonb_object_agg(key, value::numeric) from jsonb_each_text(r->'values')),
        array(select jsonb_array_elements_text(r->'invalid') order by 1),
        (r->>'provisional')::boolean
      from jsonb_array_elements(p_request->'periods') r
    on conflict (snapshot_id,site_code,grain,period_end) do update
      set source_row = excluded.source_row, metrics = excluded.metrics,
          invalid_columns = excluded.invalid_columns, provisional = excluded.provisional;$old$;
  replacement text := $new$    perform dvt_private.write_periods(id_arg,site_arg,array(
      select row(r->>'grain',(r->>'date')::date,(r->>'row')::integer,
        (select jsonb_object_agg(key,value::numeric) from jsonb_each_text(r->'values')),
        array(select jsonb_array_elements_text(r->'invalid') order by 1),
        (r->>'provisional')::boolean)::dvt_private.period_input
      from jsonb_array_elements(p_request->'periods') r));$new$;
begin
  if cardinality(string_to_array(def,original))<>2 then raise exception 'Unexpected DVT writer'; end if;
  execute replace(def,original,replacement);
end $install$;


-- Recheckable, bounded proof of equivalence including omissions, flags and rows.
create function dvt_private.check_period_copy(sid uuid,code text)
returns integer language plpgsql set search_path='' as $$
declare
  n integer;
  mismatches integer;
begin
  select count(*),count(*) filter(where
    (l.source_row,l.metrics,l.invalid_columns,l.provisional) is distinct from
    (p.source_row,p.metrics,p.invalid_columns,p.provisional))
  into n,mismatches
  from (select * from dvt_private.periods_legacy where snapshot_id=sid and site_code=code) l
  full join (select * from dvt_private.packed_periods where snapshot_id=sid and site_code=code) p
  using(grain,period_end);
  if mismatches<>0 or n=0 or n is distinct from (
    select cardinality(version_ids) from dvt_private.period_maps where snapshot_id=sid and site_code=code)
    or exists(select from dvt_private.snapshots s join dvt_private.snapshot_sites x on x.snapshot_id=s.id
              where s.id=sid and x.site_code=code and s.status='published' and x.expected_records<>n)
  then raise exception 'DVT copy differs for % / %',sid,code; end if;
  return n;
end $$;

create function dvt_private.compact_period_site(sid uuid,code text)
returns integer language plpgsql set search_path='' as $$
begin
  if not pg_try_advisory_xact_lock(98351171) then raise exception 'DVT busy, retry later'; end if;
  if exists(select from dvt_private.snapshots where status='staged') then
    raise exception 'Complete the active DVT draft first';
  end if;
  if not exists(select from dvt_private.period_maps where snapshot_id=sid and site_code=code) then
    perform dvt_private.write_periods(sid,code,array(
      select row(grain,period_end,source_row,metrics,invalid_columns,provisional)::dvt_private.period_input
      from dvt_private.periods_legacy where snapshot_id=sid and site_code=code));
  end if;
  return dvt_private.check_period_copy(sid,code);
end $$;

revoke all on dvt_private.period_versions,dvt_private.period_maps,dvt_private.periods,
  dvt_private.packed_periods from public,anon,authenticated;
revoke all on sequence dvt_private.period_versions_id_seq from public,anon,authenticated;
revoke all on function dvt_private.write_periods(uuid,text,dvt_private.period_input[]),
  dvt_private.check_period_copy(uuid,text),dvt_private.compact_period_site(uuid,text)
  from public,anon,authenticated;
commit;
