-- Run only in the disposable historical mapping fixture with the consolidation
-- and interval migrations installed. No production identifiers or records.
begin;
do $test$
declare
  s uuid:='10000000-0000-0000-0000-000000000001';
  actor uuid:='20000000-0000-0000-0000-000000000001';
  person uuid:='30000000-0000-0000-0000-000000000001';
  rival uuid:=gen_random_uuid();
  aliases jsonb:='[{"name":"sample","start":"2026-01-01","end":"2026-01-05","appearances":5}]';
  payload jsonb; result jsonb;
begin
  perform set_config('request.jwt.claim.sub',actor::text,true);
  insert into public.employees(id,location_id,name,is_active) values(rival,s,'Second person',true);
  insert into public.daily_logs(id,location_id,log_date,employee_name,basic)
    select gen_random_uuid(),s,'2026-01-01'::date+i,'sample',2 from generate_series(0,4) i;
  insert into public.employee_name_mappings(location_id,original_name,employee_id,start_date,end_date,status,proposed_by,note)
    values(s,'sample',person,null,'2026-01-01','approved',actor,'first'),
      (s,'sample',person,'2026-01-03','2026-01-03','locked',actor,'middle'),
      (s,'sample',person,null,null,'proposed',actor,'pending'),
      (s,'sample',person,null,'2026-01-02','proposed',actor,'shorter');
  payload:=jsonb_build_object('retained',person,'confirmed',true,'reason','Confirmed aliases',
    'aliases',aliases,'roster','[]'::jsonb,'checkpointDigest',employee_identity_private.checkpoint_digest(s,aliases));
  result:=public.employee_identity_consolidation(s,'apply',payload);
  if jsonb_array_length(result->'mappings')<>2 or exists(
    select d.log_date from public.daily_logs d left join public.employee_name_mappings m
      on m.location_id=d.location_id and m.original_name=d.employee_name and m.status in ('approved','locked')
      and m.employee_id=person and d.log_date <@ daterange(m.start_date,m.end_date,'[]')
    where d.location_id=s and d.employee_name='sample' group by d.log_date having count(m.id)<>1
  ) then raise exception 'Expected precisely one owner per day'; end if;
  perform public.employee_identity_consolidation(s,'reverse',jsonb_build_object('id',result->>'id','reason','test undo'));
  if (select count(*) from public.employee_name_mappings where original_name='sample' and status in ('approved','locked'))<>2 then
    raise exception 'Undo affected prior decisions'; end if;
  begin
    perform public.employee_identity_consolidation(s,'apply',payload||jsonb_build_object('retained',rival));
    raise exception 'Allowed a different owner';
  exception when exclusion_violation then null;
  end;
end $test$;
rollback;
