begin;
set local lock_timeout='3s';
-- Preserve the existing access checks, grants and cancellation rules.
do $migration$
declare
  labor text := pg_get_functiondef('public.meeting_labor_hours(date,uuid[])'::regprocedure);
  board text := pg_get_functiondef('public.maintenance_board(date)'::regprocedure);
  prev text;
  next text;
begin
  for prev,next in values
    ('as hours,',$s$as hours,
      coalesce(sum(hours) filter(where description in ('Regular','Overtime')),0) as hourly_hours,$s$),
    ($s$'budget',case when t.full_service_labor_percentage$s$,
     $s$'hourlyHours',w.hourly_hours,'hourlyBudget',case when t.full_service_labor_percentage is null then t.labor_hours_non_salary end,
     'budget',case when t.full_service_labor_percentage$s$)
  loop
    if array_length(string_to_array(labor,prev),1) is distinct from 2 then
      raise exception 'Unexpected meeting labor definition';
    end if;
    labor:=replace(labor,prev,next);
  end loop;
  execute labor;
  for prev,next in values
    ($s$'code',l.site_code$s$,$s$'code',l.site_code,'timezone',l.timezone$s$),
    ('d.started_at < p_week+7 and d.ended_at>=p_week',
     $s$(d.started_at at time zone coalesce(l.timezone,'America/Chicago')) < p_week+7
       and (d.ended_at at time zone coalesce(l.timezone,'America/Chicago')) > p_week$s$),
    ('j.updated_at>=p_week and j.updated_at<p_week+7',
     $s$(j.updated_at at time zone coalesce((select z.timezone from public.locations z where z.id=j.location_id),'America/Chicago'))::date between p_week and p_week+6$s$),
    ('s.period_date=p_week',
     $s$s.period_date=case when extract(dow from p_week)=0 then checklist_private.period_start('weekly',p_week+1) else p_week end$s$)
  loop
    if array_length(string_to_array(board,prev),1) is distinct from 2 then
      raise exception 'Unexpected maintenance board definition';
    end if;
    board:=replace(board,prev,next);
  end loop;
  execute board;
end
$migration$;
commit;
