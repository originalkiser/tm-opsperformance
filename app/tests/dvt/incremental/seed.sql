-- Disposable test database ONLY. Run before the incremental migration.
insert into public.user_profiles values(auth.uid(),'admin',true,null,null);
insert into public.locations(id,site_code,name,market,exclude_from_reporting)
select md5(i::text)::uuid,i::text,'Fixture','Test',false from generate_series(9001,9020) i;
insert into dvt_private.expected_sites(site_code) select site_code from public.locations;
insert into dvt_private.snapshots(id,actor,sha256,file_name,source_at,source_date,status,layout,published_at)
select md5('snapshot'||i)::uuid,auth.uid(),repeat(i::text,64),'fixture.xlsx',
  '2026-12-01'::date+i,'2026-12-01'::date+i,
  case when i=3 then 'abandoned' else 'published' end,'dvt-2026-12-v1','2026-12-01'::date+i
from generate_series(1,3) i;
insert into dvt_private.snapshot_sites
select s.id,l.site_code,l.id,l.site_code||'-Fixture','DRB','2021-01-01','2026-12-01',false,
  case when s.sha256=repeat('1',64) then 1849 else 1850 end
from dvt_private.snapshots s cross join public.locations l;
insert into dvt_private.periods
select x.snapshot_id,x.site_code,'daily',date '2021-01-01'+d,d+50+(s.sha256=repeat('2',64))::int,
  jsonb_build_object('H',case when d=100 then left(s.sha256,1)::int else 4 end,'T',d),
  array[]::text[],false
from dvt_private.snapshot_sites x join dvt_private.snapshots s on s.id=x.snapshot_id
cross join lateral generate_series(1,case when s.status='abandoned' then 101 else x.expected_records end) d;
insert into dvt_private.publication_history(snapshot_id,actor,action)
select id,actor,'publish' from dvt_private.snapshots where status='published' order by source_at;
create function public.fixture_report() returns jsonb language sql as $$
  select dvt_private.report_official_metrics(array(select id from public.locations),
    '2026-01-01','2026-01-20',true,false);
$$;
create temp table original as select public.fixture_report() as payload;
analyze dvt_private.periods;
