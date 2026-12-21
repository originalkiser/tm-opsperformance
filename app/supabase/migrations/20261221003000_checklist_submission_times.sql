-- Extend only the existing scoped checklist projection. No new read path,
-- response contents, identities, or changes to submission/weekly scoring rules.
do $migration$
declare
  report regprocedure := 'checklist_private.compliance_summary(date,date)'::regprocedure;
  definition text := pg_get_functiondef(report);
  marker constant text := 's.status,s.is_pilot,checklist_private.weekly_timing(';
begin
  if array_length(string_to_array(definition,marker),1) is distinct from 2 then
    raise exception 'Review changed checklist summary before adding submission times';
  end if;
  execute replace(definition,marker,
    's.status,s.is_pilot,case when s.status=''submitted'' then s.submitted_at end as submitted_at,checklist_private.weekly_timing(');
end
$migration$;
