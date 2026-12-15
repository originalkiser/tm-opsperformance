-- After installing the incremental migration in the same test session.
do $$
declare
  r record;
  sid uuid := md5('snapshot2')::uuid;
begin
  if has_table_privilege('authenticated','dvt_private.period_versions','SELECT')
    or has_table_privilege('anon','dvt_private.period_maps','SELECT')
    or has_function_privilege('authenticated','dvt_private.compact_period_site(uuid,text)','EXECUTE')
    or has_function_privilege('authenticated','dvt_private.write_periods(uuid,text,dvt_private.period_input[])','EXECUTE')
    then raise exception 'Private storage exposed'; end if;
  perform dvt_private.compact_period_site(sid,'9001');
  perform dvt_private.compact_period_site(sid,'9001');
  if public.fixture_report() is distinct from (select payload from original)
    then raise exception 'Mixed report changed'; end if;
  for r in select snapshot_id,site_code from dvt_private.snapshot_sites loop
    perform dvt_private.compact_period_site(r.snapshot_id,r.site_code);
  end loop;
  if (select count(*) from dvt_private.period_versions) <> 20*(1850+2)
    or (select count(*) from dvt_private.periods) <> 20*(1849+1850+101)
    or (select count(*) from dvt_private.period_maps) <> 60
    then raise exception 'Unexpected period storage'; end if;
  begin
    update dvt_private.period_maps set source_rows[1]=5000 where snapshot_id=sid and site_code='9001';
    perform dvt_private.check_period_copy(sid,'9001');
    raise exception 'Corrupt copy passed validation';
  exception when raise_exception then
    if sqlerrm not like 'DVT copy differs%' then raise; end if;
  end;
  if public.fixture_report() is distinct from (select payload from original)
    or jsonb_array_length(public.fixture_report()->'sites')<>20
    or jsonb_array_length(public.fixture_report()->'sites'->0->'periods')<>20
    then raise exception 'Report changed or fixture empty'; end if;
  if public.official_dvt_import('begin',jsonb_build_object('sha256',repeat('2',64)))->>'duplicate'
     is distinct from 'true' then raise exception 'Duplicate published workbook accepted'; end if;
end $$;
analyze dvt_private.period_versions;
analyze dvt_private.period_maps;
