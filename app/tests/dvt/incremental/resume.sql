begin;
insert into public.locations(id,site_code,name,market,exclude_from_reporting)
values(md5('9001')::uuid,'9001','Fixture','Test',false);
insert into dvt_private.expected_sites(site_code) values('9001');
do $test$
declare
  req jsonb:=jsonb_build_object('file_name','first.xlsx','sha256',repeat('a',64),'source_at','2025-01-05T12:00:00Z',
    'source_date','2025-01-05','layout','dvt-2026-12-v1','sites',
    '[{"code":"9001","sheet":"9001-Fixture","provider":"DRB","takeover":"2021-01-01","cutoff":"2025-01-04","closed":false,"expected":3}]'::jsonb);
  sid uuid;
  response jsonb;
  payload jsonb;
begin
  -- Old client has committed the first batch and lost the response.
  sid:=(public.official_dvt_import('begin',req)->>'id')::uuid;
  payload:=jsonb_build_object('id',sid,'site','9001','periods',
    '[{"row":43,"date":"2025-01-01","grain":"daily","values":{"T":1},"invalid":[],"provisional":false},
      {"row":44,"date":"2025-01-02","grain":"daily","values":{"T":2},"invalid":[],"provisional":false}]'::jsonb);
  perform public.official_dvt_import('batch',payload);
  perform set_config('fixture.admin','no',true);
  begin
    perform public.official_dvt_import('begin_upload',req);
    raise exception 'Non-admin resumed';
  exception when insufficient_privilege then null;
  end;
  perform set_config('fixture.admin','yes',true);
  begin
    perform public.official_dvt_import('begin_upload',jsonb_set(req,'{sites,0,expected}','4'));
    raise exception 'Changed manifest accepted';
  exception when raise_exception then
    if sqlerrm not like 'Staged DVT metadata changed%' then raise; end if;
  end;
  response:=public.official_dvt_import('begin_upload',req);
  if (response->>'id')::uuid is distinct from sid or response#>'{saved,9001}' is distinct from
    '{"rows":[43,44],"dates":["2025-01-01","2025-01-02"],"grains":["daily","daily"]}'::jsonb
    then raise exception 'Lost partial batch: %',response; end if;
  perform public.official_dvt_import('batch',jsonb_set(payload,'{periods}',
    '[{"row":45,"date":"2025-01-03","grain":"daily","values":{"T":3},"invalid":[],"provisional":false}]'));
  if (select count(*) from dvt_private.periods where snapshot_id=sid)<>3 or
     (select count(*) from dvt_private.snapshots)<>1 or exists(select from dvt_private.publication_history)
    then raise exception 'Unsafe recovery'; end if;
  update dvt_private.snapshots set actor=md5('other')::uuid where id=sid;
  response:=public.official_dvt_import('begin_upload',req);
  if (response->>'id')::uuid=sid or response ? 'saved' then raise exception 'Cross-account recovery'; end if;
  response:=public.official_dvt_import('begin_upload',jsonb_set(req,'{sha256}',to_jsonb(repeat('b',64))));
  if response ? 'saved' or (select count(*) from dvt_private.snapshots)<>3 then raise exception 'Mixed files'; end if;
end $test$;
rollback;
set fixture.admin='yes';
