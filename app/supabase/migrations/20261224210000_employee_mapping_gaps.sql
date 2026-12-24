begin;
set local lock_timeout='3s';

-- Preserve the installed authorization, checkpoint lock, audit and reversal logic.
-- Replace only the interval check inside the existing atomic consolidation.
do $patch$
declare
  body text:=pg_get_functiondef('public.employee_identity_consolidation(uuid,text,jsonb)'::regprocedure);
  original text:=$old$  -- Existing decisions are left intact. A covering decision for this retained
  -- employee already does the job. Any other overlap goes through legacy review.
  if exists(select 1 from public.employee_name_mappings m where m.location_id=loc_id and m.original_name=recorded
    and m.employee_id=retained and m.status in ('approved','locked')
    and daterange(m.start_date,m.end_date,'[]') @> daterange(observed_start,observed_end,'[]')) then continue;end if;
  if exists(select 1 from public.employee_name_mappings m where m.location_id=loc_id and m.original_name=recorded
    and m.status in ('approved','locked')
    and daterange(m.start_date,m.end_date,'[]') && daterange(observed_start,observed_end,'[]')) then
    raise exception 'An approved mapping already covers part of %. Review the existing decision.',recorded using errcode='23P01';end if;
  insert into public.employee_name_mappings(location_id,original_name,employee_id,start_date,end_date,status,proposed_by,reviewed_by,reviewed_at,note)
   values(loc_id,recorded,retained,observed_start,observed_end,'approved',actor_id,actor_id,now(),reason_text) returning * into decision;
  insert into public.employee_name_mapping_audit(mapping_id,location_id,actor_id,operation,after_state,reason)
   values(decision.id,loc_id,actor_id,'consolidation_apply',to_jsonb(decision),reason_text);
  approved:=approved||jsonb_build_array(jsonb_build_object('id',decision.id,'version',decision.version,'name',recorded));$old$;
  replacement text:=$new$  -- A different owner still requires explicit review, even for one day.
  if exists(select from public.employee_name_mappings m where m.location_id=loc_id
    and m.original_name=recorded and m.status in ('approved','locked') and m.employee_id<>retained
    and daterange(m.start_date,m.end_date,'[]') && daterange(observed_start,observed_end,'[]')) then
    raise exception 'Another employee owns part of %. Review Approved for this spelling or narrow the date range.',recorded using errcode='23P01';
  end if;
  -- Subtract existing approvals. Only add uncovered intervals containing
  -- activity and only record new IDs for undo. Never extend an open end.
  declare gap daterange;
  begin
    for gap in
      select unnest(datemultirange(daterange(observed_start,observed_end,'[]')) -
        coalesce(range_agg(daterange(m.start_date,m.end_date,'[]')),'{}'::datemultirange))
      from public.employee_name_mappings m where m.location_id=loc_id
        and m.original_name=recorded and m.status in ('approved','locked') and m.employee_id=retained
    loop
      if not exists(select from public.daily_logs d where d.location_id=loc_id
        and d.employee_name=recorded and d.log_date <@ gap) then continue; end if;
      insert into public.employee_name_mappings(location_id,original_name,employee_id,start_date,end_date,status,proposed_by,reviewed_by,reviewed_at,note)
        values(loc_id,recorded,retained,lower(gap),upper(gap)-1,'approved',actor_id,actor_id,now(),reason_text) returning * into decision;
      insert into public.employee_name_mapping_audit(mapping_id,location_id,actor_id,operation,after_state,reason)
        values(decision.id,loc_id,actor_id,'consolidation_apply',to_jsonb(decision),reason_text);
      approved:=approved||jsonb_build_array(jsonb_build_object('id',decision.id,'version',decision.version,'name',recorded));
    end loop;
  end;$new$;
begin
  if array_length(string_to_array(body,original),1) is distinct from 2 then
    raise exception 'Check installed employee consolidation before updating';
  end if;
  execute replace(body,original,replacement);
end $patch$;
commit;
