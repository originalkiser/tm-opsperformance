begin;
do $$
declare
  sid uuid := md5('snapshot2')::uuid;
  first_day date := date '2021-01-02';
  last_day date := first_day+1849;
begin
  if has_function_privilege('authenticated','dvt_private.last_report_day(uuid,text,date,date)','EXECUTE')
     or has_function_privilege('anon','dvt_private.last_report_day(uuid,text,date,date)','EXECUTE') then
    raise exception 'Private completion lookup exposed';
  end if;
  update dvt_private.period_versions set provisional=true where site_code='9001' and period_end=last_day;
  update dvt_private.period_versions set metrics=metrics-'T' where site_code='9001' and period_end=last_day-1;
  if dvt_private.last_report_day(sid,'9001',first_day,last_day) is distinct from last_day-2
    or dvt_private.last_report_day(sid,'9001',last_day-1,last_day) is not null
    or dvt_private.last_report_day(sid,'9001',first_day,first_day) is distinct from first_day then
    raise exception 'Incorrect provisional, missing metric or boundary handling';
  end if;
end $$;
rollback;
