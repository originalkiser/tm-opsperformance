begin;
set local lock_timeout='3s';
select pg_advisory_xact_lock(98351171);
do $$
begin
  if (select md5(prosrc) from pg_proc where oid=
    'dvt_private.write_periods(uuid,text,dvt_private.period_input[])'::regprocedure)
    is distinct from '165c6296fc270353cdad10f4ee69deba' then
    raise exception 'Review changed DVT writer before installation';
  end if;
end $$;

create or replace function dvt_private.write_periods(sid uuid, code text, batch dvt_private.period_input[])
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

  -- One indexed lookup per input key. A second exact match fails closed.
  -- Batch keys are unique above and the writer holds the import lock.
  with incoming as materialized (
    select b.*, (select v.id from dvt_private.period_versions v
      where v.site_code=code and v.grain=b.grain and v.period_end=b.period_end
        and v.metrics=b.metrics and v.invalid_columns=b.invalid_columns
        and v.provisional=b.provisional) as existing_id
    from unnest(batch) b
  ), created as (
    insert into dvt_private.period_versions(site_code,grain,period_end,metrics,invalid_columns,provisional)
    select code,grain,period_end,metrics,invalid_columns,provisional from incoming
    where existing_id is null
    returning id,grain,period_end
  ), combined as (
    select b.grain,b.period_end,b.source_row,coalesce(b.existing_id,c.id) as id
    from incoming b left join created c using(grain,period_end)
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
  if array_position(ids,null) is not null or n<>key_count or n<>row_count_distinct then
    raise exception 'Duplicate DVT period or worksheet row';
  end if;
  insert into dvt_private.period_maps as m values(sid,code,ids,nums,kinds,dates)
  on conflict(snapshot_id,site_code) do update set version_ids=excluded.version_ids,
    source_rows=excluded.source_rows,grains=excluded.grains,ends=excluded.ends
  where (m.version_ids,m.source_rows) is distinct from (excluded.version_ids,excluded.source_rows);
end $$;

-- Run only for completed comparisons with omissions. Use the authoritative
-- periods view so a prior publication still in legacy storage is supported.
create function dvt_private.omission_examples(draft uuid, prior_id uuid, sites text[])
returns jsonb language plpgsql stable set search_path='' as $$
declare
  code text;
  examples jsonb := '[]';
  part jsonb;
begin
  for code in
    select site_code from dvt_private.import_site_comparisons
    where snapshot_id=draft and complete and site_code=any(sites)
      and ((summary->>'missing')::int>0 or (summary->>'missing_values')::int>0)
    order by site_code
  loop
    select jsonb_agg(to_jsonb(e)) into part from (
      select coalesce(ns.sheet,os.sheet) as sheet, o.grain, o.period_end,
        n.source_row, k.col, o.metrics->k.col as previous,
        k.col=any(n.invalid_columns) as invalid
      from dvt_private.periods o
      join dvt_private.snapshot_sites os using(snapshot_id,site_code)
      left join dvt_private.snapshot_sites ns on ns.snapshot_id=draft and ns.site_code=code
      left join dvt_private.periods n on n.snapshot_id=draft and n.site_code=code
        and n.grain=o.grain and n.period_end=o.period_end
      left join lateral (
        select key as col from jsonb_object_keys(
          case when n.period_end is not null and o.metrics is distinct from n.metrics
            then o.metrics else '{}'::jsonb end) key where not n.metrics ? key
      ) k on true
      where o.snapshot_id=prior_id and o.site_code=code
        and (n.period_end is null or k.col is not null)
      order by o.period_end,o.grain,k.col
      limit (20-jsonb_array_length(examples))
    ) e;
    examples := examples || coalesce(part,'[]'::jsonb);
    exit when jsonb_array_length(examples)>=20;
  end loop;
  return examples;
end $$;
revoke all on function dvt_private.omission_examples(uuid,uuid,text[]) from public, anon, authenticated;

-- Keep the existing authorization, comparison token and publication gates.
do $install$
declare
  def text := pg_get_functiondef('dvt_private.manage(text,jsonb)'::regprocedure);
  anchor text := $old$return summary || jsonb_build_object('baseline',current_id,'comparison_token',review_token);$old$;
begin
  if cardinality(string_to_array(def,anchor))<>2 then
    raise exception 'Review changed DVT preview before installation';
  end if;
  execute replace(def,anchor,$new$if (summary->>'missing')::int>0 or (summary->>'missing_values')::int>0 then
        summary := summary || jsonb_build_object('examples',
          dvt_private.omission_examples(id_arg,current_id,target_sites));
      end if;
      $new$ || anchor);
end $install$;
commit;
