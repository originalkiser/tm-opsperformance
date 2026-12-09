-- Run against an isolated fixture database with the DVT migrations installed.
begin;

insert into dvt_private.expected_sites(site_code,historical_only) values ('9001',true),('9002',true);
insert into dvt_private.snapshots(id,actor,sha256,file_name,source_at,source_date,status,layout) values
  ('11111111-1111-4111-8111-111111111111',auth.uid(),repeat('1',64),'prior.xlsx','2026-12-07 15:00Z','2026-12-07','published','dvt-2026-12-v1'),
  ('22222222-2222-4222-8222-222222222222',auth.uid(),repeat('2',64),'next.xlsx','2026-12-08 15:00Z','2026-12-08','staged','dvt-2026-12-v1');
insert into dvt_private.review_feeds(snapshot_id) select id from dvt_private.snapshots;
insert into dvt_private.snapshot_sites
  select id,code,null,code||'-Fixture','DRB','2025-01-01','2026-12-07',true,
    case when code='9001' then 600 else 1 end
  from dvt_private.snapshots cross join (values ('9001'),('9002')) v(code);
insert into dvt_private.periods
  select id,'9001','daily','2025-01-01'::date+day,day+50,
    case when status='staged' and day=263 then '{"H":5}'::jsonb else '{"H":4,"T":12}'::jsonb end,
    case when status='staged' and day=511 then array['S'] else array[]::text[] end,false
  from dvt_private.snapshots
  cross join generate_series(1,601) d(day)
  where (status='published' and day<>601) or (status='staged' and day<>11);
insert into dvt_private.periods
  select id,'9002','monthly','2025-01-31',25,'{"H":37}',array[]::text[],false from dvt_private.snapshots;
insert into dvt_private.publication_history(snapshot_id,actor,action)
  values('11111111-1111-4111-8111-111111111111',auth.uid(),'publish');

do $$
declare
  next_id uuid := '22222222-2222-4222-8222-222222222222';
  prior_id uuid := '11111111-1111-4111-8111-111111111111';
  args jsonb := jsonb_build_object('id',next_id);
  result jsonb;
  expected jsonb;
  token text;
begin
  result := public.official_dvt_import('preview',args);
  if result <> '{"compared":0,"total":2}' or
    not exists(select from dvt_private.import_site_comparisons where snapshot_id=next_id
      and site_code='9001' and not complete and (summary->>'received')::int=255) then
    raise exception 'First window did not commit exactly once: %',result;
  end if;

  begin
    perform public.official_dvt_import('publish',args);
    raise exception 'Partial comparison published';
  exception when raise_exception then
    if sqlerrm <> 'Resume the import review before publishing' then raise; end if;
  end;

  result := public.official_dvt_import('preview',args);
  if result <> '{"compared":0,"total":2}' or
    (select (summary->>'received')::int from dvt_private.import_site_comparisons
      where snapshot_id=next_id and site_code='9001') <> 511 then
    raise exception 'Second window repeated or skipped a key';
  end if;

  -- A changed review feed invalidates the saved cursor and all totals.
  update dvt_private.review_feeds set attached_at=attached_at+interval '1 second' where snapshot_id=next_id;
  perform public.official_dvt_import('preview',args);
  if (select (summary->>'received')::int from dvt_private.import_site_comparisons
      where snapshot_id=next_id and site_code='9001') <> 255 then
    raise exception 'Comparison reused obsolete review evidence';
  end if;

  for i in 1..3 loop result := public.official_dvt_import('preview',args); end loop;
  token := result->>'comparison_token';
  expected := dvt_private.preview(next_id,prior_id);
  if token is null or (result-'comparison_token'-'baseline') <> expected
     or result->>'missing' <> '1' or result->>'missing_values' <> '1'
     or result->>'changed' <> '2' or result->>'new' <> '1' then
    raise exception 'Bounded comparison changed validation results: % versus %',result,expected;
  end if;
  if public.official_dvt_import('preview',args)->>'comparison_token' is distinct from token then
    raise exception 'Retry changed token for a completed comparison';
  end if;
  begin
    perform public.official_dvt_import('publish',args||jsonb_build_object('baseline',prior_id,'comparison_token',token));
    raise exception 'Unapproved omissions published';
  exception when raise_exception then
    if sqlerrm <> 'Review and confirm omitted reporting periods before publishing' then raise; end if;
  end;

  -- Replacing staged periods invalidates only that site's accumulated evidence,
  -- along with the snapshot-wide token.
  perform public.official_dvt_import('batch',args||jsonb_build_object('site','9001','periods',
    '[{"grain":"daily","date":"2025-01-02","row":51,"values":{"H":4,"T":12},"invalid":[],"provisional":false}]'::jsonb));
  if exists(select from dvt_private.import_site_comparisons where snapshot_id=next_id and site_code='9001')
     or not exists(select from dvt_private.import_site_comparisons where snapshot_id=next_id and site_code='9002' and complete)
     or (select comparison_token from dvt_private.snapshots where id=next_id) is not null then
    raise exception 'Restaging retained invalid evidence or discarded an unrelated site';
  end if;
  for i in 1..3 loop result := public.official_dvt_import('preview',args); end loop;
  if result->>'comparison_token' is null or result->>'comparison_token'=token then
    raise exception 'Revalidation did not issue a fresh token';
  end if;
  result := public.official_dvt_import('publish',args||jsonb_build_object(
    'baseline',prior_id,'comparison_token',result->>'comparison_token','allow_missing',true));
  if result->>'current' <> next_id::text then raise exception 'Reviewed workbook did not publish'; end if;
  result := public.official_dvt_import('rollback',jsonb_build_object('id',prior_id,'reason','Fixture rollback'));
  if result->>'current' <> prior_id::text
     or (select count(*) from dvt_private.periods where snapshot_id=next_id) <> 601 then
    raise exception 'Rollback did not preserve the refreshed snapshot';
  end if;
end;
$$;

rollback;
