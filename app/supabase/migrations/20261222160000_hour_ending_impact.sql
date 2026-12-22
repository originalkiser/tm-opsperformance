begin;
set local lock_timeout = '3s';
-- Keep location scope, DVT cutoff, role checks and final split selection intact.
-- A handoff such as 09:45 must never replace the 09:00 cumulative reading.
do $migration$
declare
  body text := pg_get_functiondef('public.revenue_impact(date,date)'::regprocedure);
  marker text := 'where a.location_id=l.id and a.log_date between greatest(p_start-28,x.takeover)';
  replacement text := 'where a.location_id=l.id and extract(minute from a.time_slot::time)=0
        and extract(second from a.time_slot::time)=0
        and a.log_date between greatest(p_start-28,x.takeover)';
begin
  if position(replacement in body)>0 then return; end if;
  if array_length(string_to_array(body,marker),1) is distinct from 2
    or position('''hourly''' in body)=0 or position('a.split_index desc' in body)=0 then
    raise exception 'Unexpected revenue_impact hourly query';
  end if;
  execute replace(body,marker,replacement);
end
$migration$;
commit;
