begin;
set local lock_timeout='3s';
-- Preserve the deployed function signatures, access checks, grants and unrelated logic.
do $migration$
declare
  board text := pg_get_functiondef('public.maintenance_board(date)'::regprocedure);
  impact text := pg_get_functiondef('public.revenue_impact(date,date)'::regprocedure);
  board_filter text := 'where d.ended_at is null or (d.started_at < p_week+7 and d.ended_at>=p_week)';
  impact_filter text := 'where location_id=l.id and started_at<p_end+2 and (ended_at is null or ended_at>=p_start-57)';
begin
  if array_length(string_to_array(board,board_filter),1) is distinct from 2
    or array_length(string_to_array(impact,impact_filter),1) is distinct from 2 then
    raise exception 'Unexpected downtime query. Review both functions before applying.';
  end if;
  execute replace(board,board_filter,$b$where (d.status='active' and d.ended_at is null)
        or (d.status='resolved' and d.started_at < p_week+7 and d.ended_at>=p_week)$b$);
  execute replace(impact,impact_filter,$i$where location_id=l.id and started_at<p_end+2
      and ((status='active' and ended_at is null) or (status='resolved' and ended_at>=p_start-57))$i$);
end
$migration$;
commit;
