begin;
set local lock_timeout='3s';

insert into membership_private.product_catalog(system,product,tier)
values ('DRB','unl. military sld','best'), ('DRB','best fam 10 sld','best')
on conflict(system,product) do update set tier=excluded.tier
where product_catalog.tier is distinct from excluded.tier;

-- The Dashboard already exposes company performance counts to active Store
-- users. Keep that same projection and area-manager assignment boundary.
create function public.dashboard_drb_gsr_performance(
  p_location_ids uuid[], p_month_start date, p_through_date date
)
returns table (
  location_id uuid, business_date date, total_washes integer, member_washes integer,
  memberships_sold integer, opportunities integer, premium_sold integer,
  unclassified_sold integer, non_tier_sold integer
)
language plpgsql stable security definer set search_path=''
as $$
declare reporting_role text;
begin
  select role into reporting_role from public.user_profiles
    where id=auth.uid() and is_active=true and deleted_at is null;
  if reporting_role is null or reporting_role not in ('admin','area_manager','store') then
    raise exception 'An active reporting account is required' using errcode='42501';
  end if;
  if p_month_start is null or p_through_date is null
    or p_month_start <> date_trunc('month',p_month_start)::date
    or p_through_date < p_month_start or p_through_date >= (p_month_start + interval '1 month')::date
    or coalesce(cardinality(p_location_ids),0)>1000 then
    raise exception 'Invalid Dashboard reporting range' using errcode='22023';
  end if;
  return query
    select c.location_id,c.business_date,
      (r.document#>>'{metrics,washes}')::integer,
      (r.document#>>'{metrics,redemptions}')::integer,
      case when r.document#>>'{metrics,memberships}' <> '0'
        or r.document#>'{sources,memberships,0}' is not null
        then (r.document#>>'{metrics,memberships}')::integer end,
      (r.document#>>'{metrics,opportunities}')::integer,
      (r.document#>>'{metrics,premiumSold}')::integer,
      (r.document#>>'{metrics,unclassifiedSold}')::integer,
      (r.document#>>'{quality,nonTierSold}')::integer
    from pos_import_private.current_records c
    join pos_import_private.revisions r using(location_id,business_date,revision)
    join pos_import_private.batches b on b.id=r.batch_id
    join public.locations l on l.id=c.location_id
    where b.system='DRB' and r.validation='validated'
      and l.exclude_from_reporting is not true and c.location_id=any(p_location_ids)
      and c.business_date between p_month_start and p_through_date
      and c.business_date < (statement_timestamp() at time zone
        coalesce(nullif(btrim(l.timezone),''),'America/Chicago'))::date
      and (reporting_role <> 'area_manager' or exists (
        select 1 from public.manager_locations m
        where m.manager_id=auth.uid() and m.location_id=c.location_id
      ))
    order by c.business_date,c.location_id;
end;
$$;
alter function public.dashboard_drb_gsr_performance(uuid[],date,date) owner to postgres;
revoke all on function public.dashboard_drb_gsr_performance(uuid[],date,date) from public, anon;
grant execute on function public.dashboard_drb_gsr_performance(uuid[],date,date) to authenticated;
notify pgrst,'reload schema';
commit;
