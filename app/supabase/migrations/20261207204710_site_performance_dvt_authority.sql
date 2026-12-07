begin;

create table dvt_private.site_performance_authority (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  changed_at timestamptz,
  changed_by uuid
);
alter table dvt_private.site_performance_authority enable row level security;
insert into dvt_private.site_performance_authority default values;

create function public.site_performance_dvt(
  p_locations uuid[], p_start date, p_end date, p_enabled boolean default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  reporting_role text;
  assigned_location uuid;
  can_manage boolean;
  use_dvt boolean;
  publication record;
begin
  select p.role, p.location_id into reporting_role, assigned_location
  from public.user_profiles p
  where p.id = auth.uid() and p.is_active and p.deleted_at is null;

  if reporting_role is null or reporting_role not in ('admin', 'area_manager', 'store') then
    raise exception 'Active reporting access required' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 12000
    or coalesce(cardinality(p_locations), 0) not between 1 and 60 then
    raise exception 'Invalid Site Performance scope' using errcode = '22023';
  end if;

  can_manage := reporting_role = 'admin' and coalesce(configuration_private.is_super_admin(auth.uid()), false);
  select s.id, s.source_at, s.source_date, h.occurred_at into publication
  from dvt_private.publication_history h join dvt_private.snapshots s on s.id = h.snapshot_id
  order by h.id desc limit 1;

  if p_enabled is not null then
    if not can_manage then
      raise exception 'Super Admin access required' using errcode = '42501';
    end if;
    if p_enabled and publication.id is null then
      raise exception 'Publish an official DVT snapshot before enabling this reporting source';
    end if;
    update dvt_private.site_performance_authority
    set enabled = p_enabled, changed_at = clock_timestamp(), changed_by = auth.uid()
    where singleton and enabled is distinct from p_enabled;
  end if;

  select enabled into use_dvt from dvt_private.site_performance_authority where singleton;
  return jsonb_build_object('enabled', use_dvt, 'can_manage', can_manage,
    'snapshot', publication.id, 'source_at', publication.source_at, 'published_at', publication.occurred_at,
    'sites', case when use_dvt then coalesce((
      select jsonb_agg(jsonb_build_object(
        'location_id', x.location_id, 'takeover', x.takeover, 'cutoff', x.cutoff,
        'closed', x.closed_in_workbook, 'completed_through', (
          select max(day.period_end)
          from dvt_private.periods day
          where day.snapshot_id = x.snapshot_id and day.site_code = x.site_code
            and day.grain = 'daily' and not day.provisional
            and day.period_end between x.takeover and least(x.cutoff, publication.source_date - 1)
            and day.metrics ?& array['T', 'H']
        ), 'periods', coalesce((
          select jsonb_agg(jsonb_build_object(
            'date', r.period_end, 'grain', r.grain, 'provisional', r.provisional,
            'values', jsonb_build_object('T', r.metrics->>'T', 'S', r.metrics->>'S',
              'H', r.metrics->>'H', 'F', r.metrics->>'F', 'G', r.metrics->>'G'),
            'invalid', array(select c from unnest(r.invalid_columns) c where c in ('T','S','H','F','G'))
          ) order by r.period_end, r.grain)
          from dvt_private.periods r
          where r.snapshot_id = x.snapshot_id and r.site_code = x.site_code
            and ((r.grain = 'daily' and r.period_end between p_start and p_end)
              or (r.grain = 'monthly' and r.period_end between p_start
                and (date_trunc('month', p_end::timestamp) + interval '1 month - 1 day')::date))
        ), '[]'::jsonb)
      ) order by x.site_code)
      from dvt_private.snapshot_sites x join public.locations l on l.id = x.location_id
      where x.snapshot_id = publication.id and l.id = any(p_locations)
        and l.exclude_from_reporting is not true and split_part(l.site_code, '-', 1) <> '1509'
        and (reporting_role = 'admin'
          or (reporting_role = 'store' and l.id = assigned_location)
          or (reporting_role = 'area_manager' and exists (
            select 1 from public.manager_locations m
            where m.manager_id = auth.uid() and m.location_id = l.id
          )))
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

revoke all on function public.site_performance_dvt(uuid[], date, date, boolean) from public, anon, authenticated;
grant execute on function public.site_performance_dvt(uuid[], date, date, boolean) to authenticated;

commit;
