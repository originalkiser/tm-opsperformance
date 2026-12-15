-- One more complete workbook. All worksheet numbers move, one correction
-- across the entire company, one new date per site. Replay every batch.
do $$
declare
  sid uuid:=md5('snapshot4')::uuid;
  code text;
  req jsonb;
  before_count integer;
begin
  select count(*) into before_count from dvt_private.period_versions;
  insert into dvt_private.snapshots(id,actor,sha256,file_name,source_at,source_date,layout)
  values(sid,auth.uid(),repeat('4',64),'fixture.xlsx','2026-12-05','2026-12-05','dvt-2026-12-v1');
  insert into dvt_private.snapshot_sites
  select sid,l.site_code,l.id,l.site_code||'-Fixture','DRB','2021-01-01','2026-12-01',false,1851
  from public.locations l;
  for code in select site_code from public.locations loop
    for i in 0..7 loop
      select jsonb_build_object('id',sid,'site',code,'periods',jsonb_agg(jsonb_build_object(
        'grain','daily','date',date '2021-01-01'+d,'row',d+55,
        'values',jsonb_build_object('H',case when d=100 then 2 when code='9001' and d=101 then 17 else 4 end,'T',d),
        'invalid','[]'::jsonb,'provisional',false))) into req
      from generate_series(1+i*250,least(1851,250+i*250)) d;
      perform public.official_dvt_import('batch',req);
      perform public.official_dvt_import('batch',req);
    end loop;
  end loop;
  if (select count(*) from dvt_private.period_versions) <> before_count+21
    or (select count(*) from dvt_private.periods where snapshot_id=sid) <> 37020
    or (select metrics->>'H' from dvt_private.periods where snapshot_id=sid and site_code='9001'
      and source_row=156) is distinct from '17'
    or (select metrics->>'H' from dvt_private.periods where snapshot_id=md5('snapshot2')::uuid
      and site_code='9001' and source_row=152) is distinct from '4'
    then raise exception 'Incorrect incremental write'; end if;
  begin
    perform public.official_dvt_import('batch',jsonb_set(req,'{periods,0,row}','56'));
    raise exception 'Duplicate worksheet row accepted';
  exception when raise_exception then
    if sqlerrm <> 'Duplicate DVT period or worksheet row' then raise; end if;
  end;
  perform set_config('fixture.admin','no',true);
  begin
    perform public.official_dvt_import('batch',req);
    raise exception 'Non-admin could import';
  exception when insufficient_privilege then null;
  end;
end $$;
