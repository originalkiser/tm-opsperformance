begin;
set local lock_timeout='3s';
create function public.revenue_impact(p_start date,p_end date) returns jsonb
language sql stable security definer set search_path='' as $$
with actor as (
  select id,role from public.user_profiles
  where id=auth.uid() and is_active and deleted_at is null
    and coalesce(auth.jwt()->>'is_anonymous','false')<>'true'
    and p_end between p_start and p_start+92
), pub as (
  select s.id,s.source_date from dvt_private.publication_history h
  join dvt_private.snapshots s on s.id=h.snapshot_id order by h.id desc limit 1
)
select jsonb_agg(jsonb_build_object(
  'id',l.id,'name',l.name,'market',l.market,'code',split_part(l.site_code,'-',1),
  'timezone',l.timezone,'operating_hours_override',l.operating_hours_override,
  'source',pub.source_date,'hours',(select value from public.app_settings where key='operating_hours'),
  'sales',(select jsonb_object_agg(d.period_end,jsonb_build_array(d.metrics->>'S',d.metrics->>'Z',
    d.metrics->>'T',d.metrics->>'F',d.metrics->>'CR'))
    from dvt_private.periods d where d.snapshot_id=pub.id and d.site_code=x.site_code
    and d.grain='daily' and not d.provisional
    and d.period_end between greatest(p_start-56,x.takeover) and least(p_end,x.cutoff,pub.source_date-1)),
  'plans',(select jsonb_object_agg(business_date,total_revenue_goal) from public.budget_daily_revenue_goals
    where location_id=l.id and business_date between p_start and p_end),
  'events',(select jsonb_agg(jsonb_build_array(started_at,ended_at)) from public.downtime_logs
    where location_id=l.id and started_at<p_end+2 and (ended_at is null or ended_at>=p_start-57))
) order by l.site_code)
from actor a cross join public.locations l
left join pub on true
left join dvt_private.snapshot_sites x on x.snapshot_id=pub.id and x.location_id=l.id
where l.exclude_from_reporting is not true and split_part(l.site_code,'-',1)<>'1509'
  and (a.role='admin' or facilities_private.allowed() or (a.role='area_manager' and exists (
    select from public.manager_locations m where m.manager_id=a.id and m.location_id=l.id)))
$$;
revoke all on function public.revenue_impact(date,date) from public,anon,authenticated;
grant execute on function public.revenue_impact(date,date) to authenticated;
commit;
