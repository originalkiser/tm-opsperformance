begin;
insert into public.user_profiles values(auth.uid(),'admin',true,null,null);
insert into public.locations(id,site_code,name,market,exclude_from_reporting)
select md5(i::text)::uuid,i::text,'Fixture','Test',false from generate_series(9001,9021) i;
insert into dvt_private.expected_sites(site_code,historical_only) select site_code,site_code='9021' from public.locations;
insert into dvt_private.snapshots(id,actor,sha256,file_name,source_at,source_date,status,layout,published_at)
values(md5('base')::uuid,auth.uid(),repeat('a',64),'base.xlsx','2025-10-07 15:00Z','2025-10-07','published','dvt-2026-12-v1','2025-10-07');
insert into dvt_private.snapshot_sites
select md5('base')::uuid,site_code,id,'Fixture','DRB','2025-01-01','2025-10-06',site_code='9021',4 from public.locations;
insert into dvt_private.review_feeds values(md5('base')::uuid,auth.uid(),now(),'2025-09-01','2025-10-06','{"9001":{"2025-09-01":[0,0,0,1,2]}}');
insert into dvt_private.publication_history(snapshot_id,actor,action) values(md5('base')::uuid,auth.uid(),'publish');
select dvt_private.write_periods(md5('base')::uuid,site_code,array[
  row('monthly','2025-09-30',24,'{"H":500}','{}',false)::dvt_private.period_input,
  row('daily','2025-09-30',45,'{"H":30}','{}',false)::dvt_private.period_input,
  row('daily','2025-10-06',46,'{"F":3,"G":2,"H":5,"BW":3,"BX":2,"BY":5,"R":10,"S":20,"T":30,"CI":10,"CJ":20,"CK":30,"DU":42,"CX":100}','{}',false)::dvt_private.period_input,
  row('daily','2025-10-07',47,'{"H":1,"T":0}','{}',true)::dvt_private.period_input
]) from public.locations;
create temp table original_periods as select * from dvt_private.periods;
do $$
declare
  base uuid := md5('base')::uuid;
  body jsonb;
  sid uuid;
  result jsonb;
  bad jsonb;

begin
  select jsonb_build_object('baseline',base,'sha256',repeat('b',64),'file_name','week.xlsx',
    'source_at','2025-10-08T15:00:00Z','rows',jsonb_agg(jsonb_build_object('code',site_code,'date',date '2025-10-01'+i,
    'values','{"BF":2,"BS":0,"BT":0,"BU":2,"BV":0,"BW":2,"BX":1,"BY":3,"CI":0,"CJ":2,"CK":2,"CM":0,"CN":0,"CO":0,"CP":0,"CR":0,"CS":0,"CT":0,"CU":0,"CV":0,"CX":99,"DL":1,"DM":0,"DN":0,"DO":0}'::jsonb)))
  into body from public.locations cross join generate_series(0,6) i where site_code<>'9021';
  perform set_config('fixture.admin','no',true);
  begin
    perform public.official_dvt_import('stage_seven',body);
    raise exception 'unauthorized';
  exception when insufficient_privilege then null; end;
  perform set_config('fixture.admin','yes',true);
  for bad in select * from (values (body #- '{rows,0}'),(body #- '{rows,0,values,BY}'),
    (jsonb_set(body,'{rows,0}',body#>'{rows,1}')),(jsonb_set(body,'{rows,0,values,H}','0')),
    (body||'{"source_at":"2025-10-02T15:00:00Z"}'),(body||'{"baseline":null}')) t(b) loop
    begin
      perform public.official_dvt_import('stage_seven',bad);
      raise exception 'accepted bad input';
    exception when raise_exception then
      if sqlerrm='accepted bad input' then raise; end if;
    end;
  end loop;
  sid := (public.official_dvt_import('stage_seven',body)->>'id')::uuid;
  if (public.official_dvt_import('stage_seven',body)->>'id')::uuid is distinct from sid then raise exception 'retry'; end if;
  if exists(select from dvt_private.publication_history where snapshot_id=sid) then raise exception 'premature publish'; end if;
  loop
    result := public.official_dvt_import('preview',jsonb_build_object('id',sid));
    exit when result ? 'comparison_token';
  end loop;
  if result->>'missing'<>'0' or result->>'missing_values'<>'0' then raise exception 'Unexpected omissions %',result; end if;
  perform public.official_dvt_import('publish',result||jsonb_build_object('id',sid));
  if (select count(*) from dvt_private.periods where snapshot_id=sid)<>184
    or exists(select * from original_periods except select * from dvt_private.periods)
    or exists(select site_code,grain,period_end,source_row,metrics,invalid_columns,provisional from original_periods
       where site_code='9021' or period_end<'2025-10-01'
       except select site_code,grain,period_end,source_row,metrics,invalid_columns,provisional from dvt_private.periods where snapshot_id=sid)
    or (select count(*) from dvt_private.periods where snapshot_id=sid and period_end='2025-10-06' and metrics @> '{"DU":42,"H":3,"R":0,"CX":99}')<>20
    or exists(select from dvt_private.periods where snapshot_id=sid and provisional and site_code<>'9021')
    or (select sites from dvt_private.review_feeds where snapshot_id=sid) is distinct from (select sites from dvt_private.review_feeds where snapshot_id=base)
    then raise exception 'Rolling preservation failed'; end if;
  if public.official_dvt_import('stage_seven',body)->>'duplicate' is distinct from 'true' then raise exception 'duplicate'; end if;
  body := body||jsonb_build_object('baseline',sid,'sha256',repeat('c',64),'source_at','2025-10-08T16:00:00Z');
  sid := (public.official_dvt_import('stage_seven',body)->>'id')::uuid;
  perform public.official_dvt_import('rollback',jsonb_build_object('id',base,'reason','fixture'));
  begin
    perform public.official_dvt_import('preview',jsonb_build_object('id',sid));
    raise exception 'Stale preview accepted';
  exception when raise_exception then
    if sqlerrm not like 'Rolling update%' then raise; end if;
  end;
end $$;
rollback;
set fixture.admin='yes';
