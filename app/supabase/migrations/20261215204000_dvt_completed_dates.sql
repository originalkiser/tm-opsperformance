-- Sort narrow keys before looking up any JSON. A normal site needs only its newest
-- eligible metric row. Do not assume worksheet rows are chronological.
begin;
set local lock_timeout='3s';
create function dvt_private.last_report_day(sid uuid,code text,first_day date,last_day date)
returns date language plpgsql stable security invoker set search_path='' as $$
declare
  candidate record;
begin
  if not exists(select from dvt_private.period_maps where snapshot_id=sid and site_code=code) then
    -- The compatibility view also works after legacy retirement.
    return (select max(p.period_end) from dvt_private.periods p
      where p.snapshot_id=sid and p.site_code=code and p.grain='daily'
        and p.period_end between first_day and last_day and not p.provisional
        and p.metrics ?& array['T','H']);
  end if;
  for candidate in
    select x.id,x.day from dvt_private.period_maps m
    cross join lateral unnest(m.version_ids,m.grains,m.ends) x(id,grain,day)
    where m.snapshot_id=sid and m.site_code=code and x.grain='daily'
      and x.day between first_day and last_day order by x.day desc
  loop
    if exists(select from dvt_private.period_versions v
      where v.id=candidate.id and v.site_code=code and v.grain='daily'
        and v.period_end=candidate.day and not v.provisional and v.metrics ?& array['T','H']) then
      return candidate.day;
    end if;
  end loop;
  return null;
end $$;
revoke all on function dvt_private.last_report_day(uuid,text,date,date) from public,anon,authenticated;

-- Keep the installed reporting permissions, date window and response projection intact.
do $patch$
declare
  def text := pg_get_functiondef('dvt_private.report_official_metrics(uuid[],date,date,boolean,boolean)'::regprocedure);
  old_global text := $a$select max(completed.day)
      from dvt_private.snapshot_sites x join public.locations l on l.id = x.location_id
      cross join lateral (
        select day.period_end as day from dvt_private.periods day
        where day.snapshot_id = x.snapshot_id and day.site_code = x.site_code
          and day.grain = 'daily' and not day.provisional and day.metrics ?& array['T','H']
          and day.period_end between x.takeover and least(x.cutoff, publication.source_date - 1)
        order by day.period_end desc limit 1
      ) completed
      where x.snapshot_id = publication.id and l.exclude_from_reporting is not true
        and split_part(l.site_code, '-', 1) <> '1509'$a$;
  old_site text := $b$select max(day.period_end)
          from dvt_private.periods day
          where day.snapshot_id = x.snapshot_id and day.site_code = x.site_code
            and day.grain = 'daily' and not day.provisional
            and day.period_end between x.takeover and least(x.cutoff, publication.source_date - 1)
            and day.metrics ?& array['T', 'H']$b$;
begin
  if array_length(string_to_array(def,old_global),1) is distinct from 2
     or array_length(string_to_array(def,old_site),1) is distinct from 2 then
    raise exception 'Unexpected DVT report definition. Review before applying.';
  end if;
  def := replace(def,old_global,$c$select max(dvt_private.last_report_day(x.snapshot_id,x.site_code,x.takeover,least(x.cutoff,publication.source_date-1)))
      from dvt_private.snapshot_sites x join public.locations l on l.id=x.location_id
      where x.snapshot_id=publication.id and l.exclude_from_reporting is not true
        and split_part(l.site_code,'-',1)<>'1509'$c$);
  execute replace(def,old_site,$d$select dvt_private.last_report_day(x.snapshot_id,x.site_code,x.takeover,least(x.cutoff,publication.source_date-1))$d$);
end $patch$;
commit;
