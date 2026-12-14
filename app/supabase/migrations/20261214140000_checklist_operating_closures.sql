-- Add only closure dates and scoped site IDs to the existing report.
-- No changes to grants, submissions, or the private calendar.
do $migration$
declare
  report regprocedure := 'checklist_private.compliance_summary(date,date)'::regprocedure;
  body text := (select prosrc from pg_proc where oid=report);
  addition text := $sql$
 result := result || jsonb_build_object('closures', coalesce((
   select jsonb_agg(jsonb_build_object('location_id', c.location_id, 'day', c.business_date))
   from configuration_private.operating_closures c
   where cardinality(site_ids)>0 and (c.location_id is null or c.location_id=any(site_ids))
     and (c.business_date between p_start and p_end or exists (
       select 1 from jsonb_array_elements(result->'weekly_periods') w
       where (w#>>'{weekly_timing,due_date}')::date=c.business_date
         and (c.location_id is null or (w->>'location_id')::uuid=c.location_id)
     ))
 ), '[]'::jsonb));
 return result;
$sql$;
begin
  if md5(body) is distinct from 'e0a67dd56cca56b4c1c6c2d267b95560' or strpos(body,'return result;')=0 then
    raise exception 'Review changed checklist summary before adding closure dates';
  end if;
  execute replace(pg_get_functiondef(report),'return result;',addition);
end
$migration$;
