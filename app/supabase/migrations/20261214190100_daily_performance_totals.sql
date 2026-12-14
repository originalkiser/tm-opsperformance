begin;
set local lock_timeout = '3s';
-- Intentional owner-read view. Only grouped performance measures cross site boundaries.
-- Like runningDailyCounts, use each counter's last positive reading, even after corrections.
create view public.daily_performance_totals with (security_barrier=true) as
select d.location_id, d.log_date,
  max(d.updated_at) filter (where entered) as updated_at,
  bool_or(entered) as reported,
  max(plans_lost_today) filter (where time_slot='08:00' and split_index=0) as plans_lost_today,
  (array_agg(net_members order by time_slot desc, split_index desc)
    filter (where net_members_legacy or net_members<>0))[1] as net_members,
  coalesce((array_agg(total_washes order by time_slot desc, split_index desc) filter (where total_washes>0))[1],max(total_washes) filter (where total_washes=0)) as total_washes,
  coalesce((array_agg(member_washes order by time_slot desc, split_index desc) filter (where member_washes>0))[1],max(member_washes) filter (where member_washes=0)) as member_washes,
  coalesce((array_agg(google_reviews order by time_slot desc, split_index desc) filter (where google_reviews>0))[1],max(google_reviews) filter (where google_reviews=0)) as google_reviews,
  coalesce((array_agg(basic order by time_slot desc, split_index desc) filter (where basic>0))[1],max(basic) filter (where basic=0)) as basic,
  coalesce((array_agg(good order by time_slot desc, split_index desc) filter (where good>0))[1],max(good) filter (where good=0)) as good,
  coalesce((array_agg(better order by time_slot desc, split_index desc) filter (where better>0))[1],max(better) filter (where better=0)) as better,
  coalesce((array_agg(best order by time_slot desc, split_index desc) filter (where best>0))[1],max(best) filter (where best=0)) as best,
  coalesce((array_agg(reactivations order by time_slot desc, split_index desc) filter (where reactivations>0))[1],max(reactivations) filter (where reactivations=0)) as reactivations,
  coalesce((array_agg(opportunities order by time_slot desc, split_index desc) filter (where opportunities>0))[1],max(opportunities) filter (where opportunities=0)) as opportunities,
  coalesce((array_agg(memberships_sold order by time_slot desc, split_index desc) filter (where memberships_sold>0))[1],max(memberships_sold) filter (where memberships_sold=0)) as memberships_sold
from (
  select r.*, (plans_lost_today is not null or coalesce(net_members,0)<>0
    or coalesce(btrim(employee_name),'')<>'' or greatest(total_washes,member_washes,google_reviews,basic,good,better,best,reactivations,0)>0) as entered
  from public.daily_logs r
) d
join public.locations l on l.id=d.location_id
where (select tm_ops_authorization.active_account()) and l.exclude_from_reporting is not true
group by d.location_id, d.log_date;
revoke all on public.daily_performance_totals from public, anon, authenticated;
grant select on public.daily_performance_totals to authenticated;
commit;
