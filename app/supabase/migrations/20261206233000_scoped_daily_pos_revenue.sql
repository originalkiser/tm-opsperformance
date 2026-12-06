begin;

-- Reporting roles receive only supported revenue totals for their existing
-- financial scope. The full report and customer/source documents remain admin-only.
create function public.report_daily_pos_revenue(p_location_ids uuid[], p_start date, p_end date)
returns table(location_id uuid, business_date date, system text, total_cents bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare
  reporting_role text;
  assigned_location uuid;
begin
  select p.role, p.location_id into reporting_role, assigned_location
  from public.user_profiles p
  where p.id = auth.uid() and p.is_active and p.deleted_at is null;

  if reporting_role is null or reporting_role not in ('admin', 'area_manager', 'store') then
    raise exception 'Active reporting access required' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 366
    or coalesce(cardinality(p_location_ids), 0) > 1000 then
    raise exception 'Invalid revenue reporting range' using errcode = '22023';
  end if;

  return query select r.location_id, r.business_date, b.system,
    (r.document #>> '{metrics,total}')::bigint
  from pos_import_private.current_records c
  join pos_import_private.revisions r using (location_id, business_date, revision)
  join pos_import_private.batches b on b.id = r.batch_id
  join public.locations l on l.id = r.location_id
  where r.location_id = any(p_location_ids) and r.business_date between p_start and p_end
    and l.exclude_from_reporting is not true
    and (reporting_role = 'admin'
      or (reporting_role = 'store' and l.id = assigned_location)
      or (reporting_role = 'area_manager' and exists (
        select 1 from public.manager_locations m
        where m.manager_id = auth.uid() and m.location_id = l.id
      )))
    and case when r.document -> 'quality' is not null
      then r.document #>> '{quality,revenueStatus}' = 'supported'
      else r.financial_status <> 'provisional' end
    and r.document #>> '{metrics,total}' ~ '^[0-9]{1,15}$'
  order by r.business_date, r.location_id;
end;
$$;

revoke all on function public.report_daily_pos_revenue(uuid[], date, date) from public, anon, authenticated, service_role;
grant execute on function public.report_daily_pos_revenue(uuid[], date, date) to authenticated;

commit;
