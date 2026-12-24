-- Run only in an isolated, migrated test database with a synthetic location.
begin;
do $test$
declare
  site uuid := (select id from public.locations limit 1);
  sunday date := date '2099-12-20';
  hourly numeric;
  combined numeric;
begin
  if site is null then raise exception 'A fixture location is required'; end if;
  if has_function_privilege('anon','public.save_holiday_hours(date,uuid[],boolean,boolean,time,time,text)','EXECUTE')
    or has_function_privilege('authenticated','labor_planner_private.holiday_budget(uuid,date,numeric,numeric,boolean)','EXECUTE')
    then raise exception 'Unexpected calendar privileges'; end if;
  insert into configuration_private.operating_closures (business_date,location_id,reason)
    values(sunday+5,null,'Synthetic closure');
  hourly := labor_planner_private.holiday_budget(site,sunday,185,230,false);
  combined := labor_planner_private.holiday_budget(site,sunday,185,230,true);
  if hourly is distinct from 159 or combined is distinct from 204 then raise exception 'Expected 159 and 204'; end if;
  insert into configuration_private.short_days(business_date,location_id,regular_minutes,opens,closes,reason,recorded_by)
    values(sunday+4,site,720,'08:00','14:00','Half day',gen_random_uuid());
  hourly := labor_planner_private.holiday_budget(site,sunday,185,230,false);
  combined := labor_planner_private.holiday_budget(site,sunday,185,230,true);
  if hourly is distinct from 145 or combined is distinct from 190 then raise exception 'Expected 145 and 190'; end if;
  if labor_planner_private.holiday_budget(site,sunday+7,185,230,false) is distinct from 185 then
    raise exception 'Adjacent week changed';
  end if;
end
$test$;
rollback;
