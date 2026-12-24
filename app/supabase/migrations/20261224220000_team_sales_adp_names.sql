begin;
set local lock_timeout='3s';

-- Only resolve roster IDs at sites available for employee review. Never expose import rows,
-- employee numbers, compensation, hours or the private rename audit.
create function public.team_sales_adp_names(p_sites uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from public.user_profiles where id=auth.uid()
      and is_active and deleted_at is null and role in ('admin','store')) then
    raise insufficient_privilege;
  end if;
  return (
    with sites as (
      select id from public.locations where id=any(p_sites) and exclude_from_reporting is not true
        and public.can_propose_employee_mapping(id)
    ), linked as (
      select n.site,n.employee_id,n.payroll,
        nullif(labor_planner_private.display_name(n.payroll),'') payroll_name,
        nullif(labor_planner_private.display_name(n.schedule_name),'') schedule_name
      from labor_planner_private.names n join sites s on s.id=n.site
      join public.employees e on e.location_id=n.site and e.id=n.employee_id
    ), payroll as (
      select distinct p.site,p.employee,labor_planner_private.display_name(p.employee) as name
      from payroll_private.lines p join sites s on s.id=p.site
      where right(p.department,1)<>'1' and p.ending >= (
        select max(x.ending)-56 from payroll_private.lines x where x.site=p.site and right(x.department,1)<>'1'
      )
    ), exact_matches as (
      -- An imported full name can identify an existing roster entry before
      -- manual linking, but only with a one-to-one match in this wash.
      select p.site,e.id employee_id,p.name,
        count(*) over(partition by p.site,e.id) as sources,
        count(*) over(partition by p.site,lower(p.name)) as targets
      from payroll p join public.employees e on e.location_id=p.site
        and lower(trim(e.name))=lower(p.name)
      where p.name like '% %' and not exists(select from linked l where l.site=p.site
        and (l.employee_id=e.id or lower(l.payroll_name)=lower(p.name) or lower(l.schedule_name)=lower(p.name))
        and coalesce(l.payroll_name,l.schedule_name) is not null)
    ), directory as (
      select site,employee_id,coalesce(payroll_name,schedule_name) as name,
        array_remove(array[schedule_name] || array(
          select distinct r.prior_name from labor_planner_private.roster_renames r
          where r.site=l.site and r.employee_id=l.employee_id and r.payroll_name in (l.payroll_name,l.payroll)
        ),null) as aliases
      from linked l where coalesce(payroll_name,schedule_name) is not null
      union all
      select site,employee_id,name,array[]::text[] from exact_matches where sources=1 and targets=1
    )
    select coalesce(jsonb_object_agg(s.id,coalesce((
      select jsonb_agg(jsonb_build_object('id',d.employee_id,'name',d.name,'aliases',d.aliases,
        'unique_first',not exists(select from payroll p where p.site=d.site
          and lower(split_part(p.name,' ',1))=lower(split_part(d.name,' ',1)) and lower(p.name)<>lower(d.name))))
      from directory d where d.site=s.id
    ),'[]'::jsonb)),'{}'::jsonb) from sites s
  );
end $$;
revoke all on function public.team_sales_adp_names(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.team_sales_adp_names(uuid[]) to authenticated;
notify pgrst,'reload schema';
commit;
