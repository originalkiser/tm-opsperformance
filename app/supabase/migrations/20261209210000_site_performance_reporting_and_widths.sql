begin;


-- Extend the existing layout allowlist. Keep the stored layout and function grants.
create or replace function public.site_performance_company_layout(p_layout jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  allowed boolean;
  result jsonb;
  keys text[] := array['name','tw','mw','ms','opp','gr','p_mix','conversion','nm','rank','revenue','members',
    'revenuePct','planPct','growth','expectedGrowth','rating','score','retailRevenue','memberRevenue','target','comparison','rpc','retailMix','redeemMix','seller',
    'netNewDaily','memberGrowthPct','opportunities','cancellations','declines','reactivations'];
begin
  if not exists(select 1 from public.user_profiles p where p.id=actor and p.is_active and p.deleted_at is null
    and p.role in ('admin','store','area_manager')) then
    raise exception 'Active reporting access required' using errcode='42501';
  end if;
  allowed := configuration_private.is_super_admin(actor);
  if p_layout is not null then
    if not allowed then raise exception 'Super Admin required' using errcode='42501'; end if;
    perform 1 from configuration_private.super_admins where user_id=actor for share;
    if not configuration_private.is_super_admin(actor) then raise exception 'Super Admin required' using errcode='42501'; end if;
    if jsonb_typeof(p_layout) is distinct from 'object' or octet_length(p_layout::text)>4000
      or p_layout-array['order','hidden','sort','widths'] <> '{}'::jsonb
      or jsonb_typeof(p_layout->'order') is distinct from 'array'
      or jsonb_typeof(p_layout->'hidden') is distinct from 'array'
      or jsonb_typeof(p_layout->'sort') is distinct from 'object'
      or (p_layout->'sort')-array['col','dir'] <> '{}'::jsonb
      or coalesce(p_layout#>>'{sort,dir}','') not in ('asc','desc')
      or not coalesce((p_layout#>>'{sort,col}')=any(keys),false)
      or p_layout->'order'->>0 is distinct from 'name'
      or p_layout->'hidden' ? 'name' then raise exception 'Invalid Site Performance layout'; end if;
    if jsonb_array_length(p_layout->'order')>cardinality(keys)
      or jsonb_array_length(p_layout->'hidden')>=cardinality(keys)
      or exists(select 1 from jsonb_array_elements_text((p_layout->'order')||(p_layout->'hidden')) as entry(key)
        where key is null or not key=any(keys)) then raise exception 'Invalid Site Performance columns'; end if;
    if p_layout ? 'widths' then
      if jsonb_typeof(p_layout->'widths') is distinct from 'object' then
        raise exception 'Invalid Site Performance column widths';
      end if;
      if exists(select 1 from jsonb_each(p_layout->'widths') as w(key,value)
        where not key=any(keys) or jsonb_typeof(value) <> 'number'
          or value::text !~ '^[0-9]{2,3}$'
          or case when value::text ~ '^[0-9]{2,3}$' then value::text::integer not between 64 and 480 else true end)
      then raise exception 'Invalid Site Performance column widths'; end if;
    end if;
    update configuration_private.site_performance_layout set layout=p_layout,updated_at=statement_timestamp(),updated_by=actor;
  end if;
  select layout into result from configuration_private.site_performance_layout where singleton;
  return jsonb_build_object('layout',result,'can_set',allowed);
end;
$$;

create or replace function dvt_private.report_official_metrics(
  p_locations uuid[], p_start date, p_end date, p_enabled boolean, p_company_counts boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  reporting_role text;
  assigned_location uuid;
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

  select s.id, s.source_at, s.source_date, h.occurred_at into publication
  from dvt_private.publication_history h join dvt_private.snapshots s on s.id = h.snapshot_id
  order by h.id desc limit 1;

  use_dvt := publication.id is not null;
  return jsonb_build_object('enabled', use_dvt, 'can_manage', false,
    'snapshot', publication.id, 'source_at', publication.source_at, 'published_at', publication.occurred_at,
    'completed_through', (
      select max(completed.day)
      from dvt_private.snapshot_sites x join public.locations l on l.id = x.location_id
      cross join lateral (
        select day.period_end as day from dvt_private.periods day
        where day.snapshot_id = x.snapshot_id and day.site_code = x.site_code
          and day.grain = 'daily' and not day.provisional and day.metrics ?& array['T','H']
          and day.period_end between x.takeover and least(x.cutoff, publication.source_date - 1)
        order by day.period_end desc limit 1
      ) completed
      where x.snapshot_id = publication.id and l.exclude_from_reporting is not true
        and split_part(l.site_code, '-', 1) <> '1509'
    ),
    'review_through', (select rf.last_day from dvt_private.review_feeds rf where rf.snapshot_id = publication.id),
    'sites', case when use_dvt then coalesce((
      select jsonb_agg(jsonb_build_object(
        'location_id', x.location_id,
        'reviews', case when rf.snapshot_id is not null and (reporting_role <> 'store' or not p_company_counts or l.id = assigned_location) then
          jsonb_build_object('start', rf.first_day, 'end', least(rf.last_day, publication.source_date - 1), 'days',
            coalesce((select jsonb_object_agg(key, value) from jsonb_each(rf.sites->x.site_code)
              where key between p_start::text and p_end::text), '{}'::jsonb)) end,
        'takeover', case when reporting_role <> 'store' or not p_company_counts or l.id = assigned_location then x.takeover else p_start + 1 end,
        'cutoff', case when reporting_role <> 'store' or not p_company_counts or l.id = assigned_location then x.cutoff else p_end end,
        'closed', (reporting_role <> 'store' or not p_company_counts or l.id = assigned_location) and x.closed_in_workbook, 'completed_through', case when reporting_role <> 'store' or not p_company_counts or l.id = assigned_location then (
          select max(day.period_end)
          from dvt_private.periods day
          where day.snapshot_id = x.snapshot_id and day.site_code = x.site_code
            and day.grain = 'daily' and not day.provisional
            and day.period_end between x.takeover and least(x.cutoff, publication.source_date - 1)
            and day.metrics ?& array['T', 'H']
        ) end, 'periods', coalesce((
          select jsonb_agg(jsonb_build_object(
            'date', r.period_end, 'grain', r.grain, 'provisional', r.provisional,
            'values', coalesce((
              select jsonb_object_agg(key, value #>> '{}')
              from jsonb_each(r.metrics)
              where key = any(allowed.columns)
            ), '{}'::jsonb),
            'invalid', array(select c from unnest(r.invalid_columns) c where c = any(allowed.columns))
          ) order by r.period_end, r.grain)
          from dvt_private.periods r
          where r.snapshot_id = x.snapshot_id and r.site_code = x.site_code
            and (reporting_role <> 'store' or not p_company_counts or l.id = assigned_location or (
              not r.provisional and r.period_end between p_start + 1 and p_end
            ))
            and ((r.grain = 'daily' and r.period_end between p_start and p_end)
              or (r.grain = 'monthly' and r.period_end between p_start
                and (date_trunc('month', p_end::timestamp) + interval '1 month - 1 day')::date))
        ), '[]'::jsonb)
      ) order by x.site_code)
      from dvt_private.snapshot_sites x join public.locations l on l.id = x.location_id
      left join dvt_private.review_feeds rf on rf.snapshot_id = x.snapshot_id
      cross join lateral (select case when reporting_role <> 'store' or not p_company_counts or l.id = assigned_location then
        array['T','S','H','F','G','R','CR','CS','CT','CU','BF','CV','CX','CO','CP','BU','BV','BW','DN','DO','BX']
        else array['H','F','G','CR','BF','CV','CO','CP'] end as columns) allowed
      where x.snapshot_id = publication.id and l.id = any(p_locations)
        and l.exclude_from_reporting is not true and split_part(l.site_code, '-', 1) <> '1509'
        and (reporting_role = 'admin'
          or (reporting_role = 'store' and (not p_company_counts or l.id = assigned_location or (
            p_company_counts and p_start + 1 = date_trunc('month', p_end)::date
            and p_end < (statement_timestamp() at time zone coalesce(nullif(btrim(l.timezone), ''), 'America/Chicago'))::date
          )))
          or (reporting_role = 'area_manager' and exists (
            select 1 from public.manager_locations m
            where m.manager_id = auth.uid() and m.location_id = l.id
          )))
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

commit;
