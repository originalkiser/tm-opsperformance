begin;
set local lock_timeout='3s';

-- Respond to old clients with an empty detail list as well. No earnings lines for GMs.
create or replace function public.weekly_payroll_report(p_end date,p_oil boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare scope text := payroll_private.access_level();
begin
  if scope is null or (scope='gm' and p_oil is not false) then raise exception 'Access denied'; end if;
  if scope='gm' then
    return jsonb_build_object('scope',scope,'rows','[]'::jsonb,'hours',(
      select coalesce(sum(hours) filter(where description in ('Regular','Overtime','Salary Regular Hours')),0) from payroll_private.lines where ending=p_end
        and site in (select payroll_private.allowed_sites()) and right(department,1)<>'1'
        having count(*)>0));
  end if;
  return jsonb_build_object('scope',scope,'rows',coalesce((
    select jsonb_agg(jsonb_build_object('site',site,'department',department,'employee',employee,
      'description',description,'hours',hours,'rate',case when description<>'Salary Regular Hours' then rate end)
      || case when scope in ('super','area') then jsonb_build_object('dollars',dollars) else '{}'::jsonb end)
    from payroll_private.lines where ending=p_end and site in (select payroll_private.allowed_sites())
      and (right(department,1)='1')=p_oil
  ),'[]'::jsonb));
end $$;

-- The previous summary endpoint remains compatible with admin preparation.
create or replace function public.weekly_wash_hours(p_end date,p_site uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('hours',coalesce(sum(hours) filter(where description in ('Regular','Overtime','Salary Regular Hours')),0))
    || case when payroll_private.access_level()='gm' then '{}'::jsonb
       else jsonb_build_object('overtime',coalesce(sum(hours) filter(where description='Overtime'),0)) end
  from payroll_private.lines where site=p_site and ending=p_end and right(department,1)<>'1'
    and p_site in (select payroll_private.allowed_sites()) having count(*)>0
$$;

-- Use the same Sunday and target month as Weekly Labor Planner. One call per meeting.
create or replace function public.meeting_labor_hours(p_end date,p_sites uuid[])
returns jsonb language sql stable security definer set search_path='' as $$
  with worked as (
    select site, coalesce(sum(hours) filter(where description in ('Regular','Overtime','Salary Regular Hours')),0) as hours,
      coalesce(sum(hours) filter(where description='Overtime'),0) as overtime
    from payroll_private.lines
    where ending=p_end and right(department,1)<>'1' and site=any(p_sites)
      and payroll_private.access_level() in ('area','super')
      and site in (select payroll_private.allowed_sites())
    group by site
  )
  select coalesce(jsonb_object_agg(w.site,jsonb_build_object('hours',w.hours,'overtime',w.overtime,
    'budget',case when t.full_service_labor_percentage is not null then c.hours else t.labor_hours_with_salary end)),'{}')
  from worked w left join public.budget_targets t on t.location_id=w.site
    and t.target_month=date_trunc('month',(p_end-6)::timestamp)::date
  left join labor_planner_private.full_service_caps c on c.location_id=w.site and c.week_start=p_end-6
$$;
revoke all on function public.meeting_labor_hours(date,uuid[]) from public,anon,authenticated;
grant execute on function public.meeting_labor_hours(date,uuid[]) to authenticated;

-- Apply the site restriction before returning evidence. Preserve checklist read checks.
create function public.gm_meeting_photos(p_site uuid,p_start date,p_end date)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'evidence_id',a.id,'object_path',a.object_path,'period_date',s.period_date,
    'question',coalesce(q.item->>'text',a.item_id),'reason',f.reason,
    'notes',f.notes,'addressed_at',f.addressed_at) order by f.flagged_at desc),'[]')
  from leadership_private.checklist_photo_flags f
  join public.checklist_attachments a on a.id=f.attachment_id
  join public.checklist_submissions s on s.id=a.submission_id
  join public.locations l on l.id=s.location_id
  left join lateral (select item from jsonb_array_elements(s.template_snapshot->'definition') item
    where item->>'id'=a.item_id limit 1) q on true
  where s.location_id=p_site and l.exclude_from_reporting is not true
    and s.status='submitted' and a.kind='photo'
    and coalesce(auth.jwt()->>'is_anonymous','false') <> 'true'
    and leadership_private.site_access(auth.uid(),s.location_id)
    and checklist_private.can_read_submission(s.id)
    and s.period_date<=p_end and (s.period_date>=p_start or f.addressed_at is null)
$$;
revoke all on function public.gm_meeting_photos(uuid,date,date) from public,anon,authenticated;
grant execute on function public.gm_meeting_photos(uuid,date,date) to authenticated;

-- Project only the allowed aggregate and layout fields into the assigned GM's recap.
do $patch$
declare
  def text := pg_get_functiondef('leadership_private.read_workspace(date)'::regprocedure);
  old text := $old$'complianceError',e.snapshot->'complianceError'$old$;
  addition text := $new$,'sectionOrder',e.snapshot->'sectionOrder',
    'labor',case when e.snapshot ? 'labor' then jsonb_build_object(
      'hours',e.snapshot#>'{labor,hours}','overtime',e.snapshot#>'{labor,overtime}',
      'start',e.snapshot#>'{labor,start}','end',e.snapshot#>'{labor,end}',
      'status',e.snapshot#>'{labor,status}','budget',e.snapshot#>'{labor,budget}',
      'carsPerHour',e.snapshot#>'{labor,carsPerHour}') end$new$;
begin
  if array_length(string_to_array(def,old),1) is distinct from 2 or def like '%''sectionOrder''%' then
    raise exception 'Review installed recap projection before applying meeting hours';
  end if;
  execute replace(def,old,old||addition);
end $patch$;
commit;
