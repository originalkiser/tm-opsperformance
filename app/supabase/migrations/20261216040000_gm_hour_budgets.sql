begin;
set local lock_timeout='3s';
-- Change only the GM response. Keep the existing access checks and leadership detail branch.
do $patch$
declare
  def text := pg_get_functiondef('public.weekly_payroll_report(date,boolean)'::regprocedure);
  old text := $old$return jsonb_build_object('scope',scope,'rows','[]'::jsonb,'hours',(
      select coalesce(sum(hours) filter(where description in ('Regular','Overtime','Salary Regular Hours')),0) from payroll_private.lines where ending=p_end
        and site in (select payroll_private.allowed_sites()) and right(department,1)<>'1'
        having count(*)>0));$old$;
  replacement text := $new$return (
      with worked as (
        select site,
          coalesce(sum(hours) filter(where description in ('Regular','Overtime')),0) as hourly,
          coalesce(sum(hours) filter(where description in ('Regular','Overtime','Salary Regular Hours')),0) as combined
        from payroll_private.lines
        where ending=p_end and right(department,1)<>'1'
          and site in (select payroll_private.allowed_sites())
        group by site
      )
      select jsonb_build_object('scope',scope,'rows','[]'::jsonb,
        'hours',w.combined,'hourlyHours',w.hourly,
        'hourlyBudget',case when t.full_service_labor_percentage is null then t.labor_hours_non_salary end,
        'combinedBudget',case when t.full_service_labor_percentage is not null then c.hours else t.labor_hours_with_salary end)
      from (select payroll_private.allowed_sites() as site) s
      left join worked w on w.site=s.site
      left join public.budget_targets t on t.location_id=s.site
        and t.target_month=date_trunc('month',(p_end-6)::timestamp)::date
      left join labor_planner_private.full_service_caps c on c.location_id=s.site and c.week_start=p_end-6
    );$new$;
begin
  if array_length(string_to_array(def,old),1) is distinct from 2 then
    raise exception 'Check installed GM payroll report before updating';
  end if;
  execute replace(def,old,replacement);
end $patch$;
commit;
