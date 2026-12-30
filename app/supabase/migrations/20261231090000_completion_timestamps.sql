begin;
set local lock_timeout = '3s';

-- The original submission time and frozen site zone travel together.
-- Preserve the existing occurrence and market scopes and omit draft times.
create or replace function public.checklist_occurrence_status(p_location uuid, p_date date)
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
 return jsonb_build_object('weekly_periods',periods,'management_audits',true,'occurrences',coalesce((
   select jsonb_agg(jsonb_build_object('template_key',s.template_key,'period_date',s.period_date,'status',s.status)
      || case when s.status='submitted' then jsonb_build_object(
           'submitted_at',s.submitted_at,'timezone',s.template_snapshot->>'timezone')
         else '{}'::jsonb end
      || case when s.audit_approval is null then '{}'::jsonb
         else jsonb_build_object('approval_status',s.audit_approval->>'status','rejection_reason',s.audit_approval->>'reason') end
      order by s.period_date,s.template_key)
   from public.checklist_submissions s
   where s.location_id=p_location and not checklist_private.audit_replaced(s) and (
     (s.template_key in ('opening','midday','closing') and s.period_date=p_date)
     or (s.template_key in ('weekly','weekly_pm') and exists (
       select 1 from jsonb_array_elements(periods) p where coalesce((p->>'recent')::boolean,true)
         and s.period_date=(p->>'period_date')::date
     ))
     or (s.template_key in ('monthly_site_assessment','quarterly_safety_audit')
       and exists(select 1 from public.locations l where l.id=p_location and l.exclude_from_reporting is not true)
       and s.period_date=case s.template_key when 'monthly_site_assessment'
         then date_trunc('month',p_date::timestamp)::date
         else date_trunc('quarter',p_date::timestamp)::date end)
   )
 ),'[]'::jsonb));
end;
$$;

create or replace function public.pending_market_audits(p_id uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'revision',s.revision,'site_code',l.site_code,'name',l.name,
    'template_key',s.template_key,'period_date',s.period_date,
    'submitted_at',s.submitted_at,'timezone',s.template_snapshot->>'timezone'
  ) order by s.submitted_at,s.id),'[]'::jsonb)
  from public.checklist_submissions s join public.locations l on l.id=s.location_id
  where s.template_key in ('monthly_site_assessment','quarterly_safety_audit')
    and s.status='submitted'
    and (s.audit_approval->>'status'='pending' or (p_id is not null and s.audit_approval is null))
    and (p_id is null or s.id=p_id) and checklist_private.market_approver(l.market);
$$;

notify pgrst,'reload schema';
commit;
