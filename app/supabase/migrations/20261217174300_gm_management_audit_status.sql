begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- Share only the existence/status of a monthly or quarterly occurrence with
-- an assigned signed-in GM; the existing unique occurrence, owner-only draft
-- and correction permissions, RLS, evidence and anonymous QR rules remain intact.
-- The current operational status function already authenticates the caller
-- and validates location and date in authenticated_weekly_periods.
do $patch$
declare
  def text := pg_get_functiondef('public.checklist_occurrence_status(uuid,date)'::regprocedure);
  header_before constant text := $old$return jsonb_build_object('weekly_periods',periods,'occurrences',coalesce(($old$;
  header_after constant text := $new$return jsonb_build_object('weekly_periods',periods,'management_audits',true,'occurrences',coalesce(($new$;
  filter_before constant text := $old$     ))
   )
 ),'[]'::jsonb));$old$;
  filter_after constant text := $new$     ))
     or (s.template_key in ('monthly_site_assessment','quarterly_safety_audit')
       and exists(select 1 from public.locations l where l.id=p_location and l.exclude_from_reporting is not true)
       and s.period_date=case s.template_key when 'monthly_site_assessment'
         then date_trunc('month',p_date::timestamp)::date
         else date_trunc('quarter',p_date::timestamp)::date end)
   )
 ),'[]'::jsonb));$new$;
  replacement text;
begin
  if array_length(string_to_array(def, header_before), 1) is distinct from 2
     or array_length(string_to_array(def, filter_before), 1) is distinct from 2
     or position('p.role=''store'' and p.location_id=p_location' in def)=0
     or position('checklist_private.authenticated_weekly_periods(p_location,p_date)' in def)=0 then
    raise exception 'Review installed checklist occurrence status before changing audit coverage';
  end if;
  replacement := replace(replace(def, header_before, header_after), filter_before, filter_after);
  execute replacement;
  if pg_get_functiondef('public.checklist_occurrence_status(uuid,date)'::regprocedure)
     is distinct from replacement then
    raise exception 'Unexpected checklist occurrence status function after patch';
  end if;
end $patch$;
notify pgrst, 'reload schema';
commit;
