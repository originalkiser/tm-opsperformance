begin;
set local lock_timeout='3s';
-- Keep the deployed authorization and canceled-incident filters intact.
do $migration$
declare
  body text := pg_get_functiondef('public.revenue_impact(date,date)'::regprocedure);
  marker text := $m$'events',(select jsonb_agg$m$;
begin
  if array_length(string_to_array(body,marker),1) is distinct from 2
     or position('''hourly''' in body)>0 or position('status=''resolved''' in body)=0 then
    raise exception 'Unexpected revenue_impact definition';
  end if;
  -- One closing checkpoint per clock hour. No employee, split or shift identifiers.
  execute replace(body,marker,$insert$
  'hourly',(select jsonb_object_agg(h.log_date,h.counts) from (
    select c.log_date,jsonb_object_agg(c.hr,jsonb_build_array(c.total_washes,c.member_washes)) counts
    from (
      select distinct on (a.log_date,extract(hour from a.time_slot::time))
        a.log_date,extract(hour from a.time_slot::time)::int hr,a.total_washes,a.member_washes
      from public.daily_logs a
      where a.location_id=l.id and a.log_date between greatest(p_start-28,x.takeover)
          and least(p_end-7,x.cutoff,pub.source_date-1)
        and exists (
          select 1 from public.downtime_logs e cross join generate_series(1,4) w(n)
          where e.location_id=l.id and a.log_date+7*w.n between p_start and p_end
            and (e.status='resolved' and e.ended_at is not null or e.status='active' and e.ended_at is null)
            and (e.started_at at time zone coalesce(l.timezone,'America/Chicago'))::date <= a.log_date+7*w.n
            and (coalesce(e.ended_at,now()) at time zone coalesce(l.timezone,'America/Chicago'))::date >= a.log_date+7*w.n)
      order by a.log_date,extract(hour from a.time_slot::time),a.time_slot desc,a.split_index desc
    ) c group by c.log_date
  ) h),
  $insert$||marker);
end
$migration$;
commit;
