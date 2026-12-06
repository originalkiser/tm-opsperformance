begin;

-- Reporting roles receive only whitelisted site financial metrics for their existing
-- financial scope. The full report and customer/source documents remain admin-only.
create function public.report_daily_pos_metrics(p_location_ids uuid[], p_start date, p_end date, p_company_counts boolean default false)
returns table(location_id uuid, business_date date, revision integer, system text, validation text, financial_status text, document jsonb)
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

  return query select r.location_id, r.business_date, r.revision, b.system,
    case when corrected.document is distinct from r.document then pos_import_private.validation(corrected.document) else r.validation end,
    r.financial_status, jsonb_build_object(
      'metrics', (select jsonb_object_agg(m.key, m.value)
        from jsonb_each(corrected.document -> 'metrics') m
        where m.key = any(array['total','retail','member','washes','redemptions','memberships','opportunities',
          'premiumRetail','eligibleRetail','premiumRedeemed','unclassifiedRedeemed','premiumSold','unclassifiedSold',
          'basicSold','goodSold','betterSold','bestSold'])
          and (m.key not in ('total','retail','member') or reporting_role <> 'store' or l.id = assigned_location)),
      'membershipSourceReported', coalesce(jsonb_array_length(corrected.document #> '{sources,memberships}'), 0) > 0
    ) || case when corrected.document -> 'quality' is null then '{}'::jsonb else jsonb_build_object(
      'quality', jsonb_build_object('revenueStatus', corrected.document #> '{quality,revenueStatus}',
        'nonTierSold', corrected.document #> '{quality,nonTierSold}',
        'nonTierRedeemed', corrected.document #> '{quality,nonTierRedeemed}')
    ) end
  from pos_import_private.current_records c
  join pos_import_private.revisions r using (location_id, business_date, revision)
  join pos_import_private.batches b on b.id = r.batch_id
  join public.locations l on l.id = r.location_id
  cross join lateral (select case when b.system = 'Micrologic' then
    pos_import_private.mla_financial_projection(r.document, b.file_sha256, split_part(l.site_code, '-', 1))
    else r.document end as document) corrected
  where r.location_id = any(p_location_ids) and r.business_date between p_start and p_end
    and l.exclude_from_reporting is not true and split_part(l.site_code, '-', 1) <> '1509'
    and (reporting_role = 'admin'
      or (reporting_role = 'store' and (l.id = assigned_location or (
        p_company_counts is true
        and p_start = date_trunc('month', p_end)::date
        and p_end < (statement_timestamp() at time zone coalesce(nullif(btrim(l.timezone), ''), 'America/Chicago'))::date
      )))
      or (reporting_role = 'area_manager' and exists (
        select 1 from public.manager_locations m
        where m.manager_id = auth.uid() and m.location_id = l.id
      )))
  order by r.business_date, r.location_id;
end;
$$;

revoke all on function public.report_daily_pos_metrics(uuid[], date, date, boolean) from public, anon, authenticated, service_role;
grant execute on function public.report_daily_pos_metrics(uuid[], date, date, boolean) to authenticated;

commit;
