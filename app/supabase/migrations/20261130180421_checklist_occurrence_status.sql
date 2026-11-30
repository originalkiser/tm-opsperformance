begin;

-- Publication boundary for operational status. Do not change submission RLS or
-- expose IDs, authors, answers, evidence links, or edit capabilities.
create function public.checklist_occurrence_status(p_location uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare periods jsonb;
begin
 if not exists (
   select 1 from public.user_profiles p where p.id=auth.uid() and p.is_active is true and p.deleted_at is null
     and (p.role='admin' or (p.role='store' and p.location_id=p_location))
 ) then raise exception 'Assigned location required' using errcode='42501'; end if;

 -- The existing schedule endpoint validates the location, site timezone and
 -- selected business date and supplies the applicable weekly periods.
 periods:=checklist_private.authenticated_weekly_periods(p_location,p_date);
 return jsonb_build_object('weekly_periods',periods,'occurrences',coalesce((
   select jsonb_agg(jsonb_build_object('template_key',s.template_key,'period_date',s.period_date,'status',s.status)
      order by s.period_date,s.template_key)
   from public.checklist_submissions s
   where s.location_id=p_location and (
     (s.template_key in ('opening','midday','closing') and s.period_date=p_date)
     or (s.template_key in ('weekly','weekly_pm') and exists (
       select 1 from jsonb_array_elements(periods) p where coalesce((p->>'recent')::boolean,true)
         and s.period_date=(p->>'period_date')::date
     ))
   )
 ),'[]'::jsonb));
end;
$$;

revoke all on function public.checklist_occurrence_status(uuid,date) from public,anon,authenticated,service_role;
grant execute on function public.checklist_occurrence_status(uuid,date) to authenticated;
notify pgrst,'reload schema';
commit;
