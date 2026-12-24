-- Run with psql -v ON_ERROR_STOP=1 in an empty disposable database only.
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema tm_ops_authorization;
create schema am_compliance_private;
create function auth.uid() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
create function tm_ops_authorization.can_operate_at(uuid) returns boolean language sql as
$$select $1=auth.uid() or current_setting('test.admin',true)='yes'$$;
create table locations(id uuid primary key, name text, timezone text, market text, exclude_from_reporting boolean, operating_hours_override jsonb);
create table user_profiles(id uuid primary key, name text, role text, is_active boolean, deleted_at timestamptz);
create table app_settings(key text primary key,value jsonb);
create table daily_logs(location_id uuid,log_date date,time_slot time,split_index integer default 0,total_washes int default 0);
create table downtime_logs(location_id uuid,started_at timestamptz,ended_at timestamptz,status text,scope text);
create table am_compliance_private.assignments(account_id uuid, market text, timezone text, starts_on date, ends_before date);
\ir ../../supabase/migrations/20261224180000_zero_wash_alerts.sql

do $test$
declare
  site uuid:=gen_random_uuid(); am uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
  tz text; d date; result jsonb; first_id uuid; notice uuid;
begin
  select z into tz from unnest(array['UTC','Asia/Tokyo','America/Los_Angeles']) z
    order by (now() at time zone z)::time desc limit 1;
  d:=(now() at time zone tz)::date;
  insert into locations values(site,'Test',tz,'MO',false,
    '{"standard":{"monSat":{"open":"07:00","close":"14:00"},"sun":{"open":"07:00","close":"14:00"}}}');
  insert into user_profiles values(site,'GM','store',true,null),(am,'AM','admin',true,null),(other,'Other','admin',true,null);
  insert into am_compliance_private.assignments values(am,'MO',tz,d,null),(other,'MO',tz,d-1,d),(other,'MS',tz,d,null);
  perform set_config('test.actor',site::text,false);
  assert not has_function_privilege('anon','public.daily_zero_wash(uuid,date,uuid,text,text)','execute');
  assert not has_table_privilege('authenticated','zero_wash_private.responses','UPDATE');
  insert into daily_logs values(site,d,'08:00',0,0,null),(site,d,'08:15',1,0,true),(site,d,'09:00',0,0,true);
  assert daily_zero_wash(site,d)='[]'::jsonb, 'missing endpoint';
  update daily_logs set wash_total_entered=true where time_slot='08:00';
  result:=daily_zero_wash(site,d);
  assert jsonb_array_length(result)=2, 'opening zero and second hour';
  first_id:=(result->0->>'id')::uuid;
  notice:=(result->1->>'id')::uuid;
  assert (select count(*) from zero_wash_private.notices)=1, 'second hour dispatch before answering';
  perform daily_zero_wash(site,d,first_id,'Open');
  begin
    perform daily_zero_wash(site,d,notice,'Open');
    raise exception 'missing note accepted';
  exception when raise_exception then assert sqlerrm like 'Choose a status%'; end;
  perform daily_zero_wash(site,d,notice,'Open','No customers');
  begin
    perform daily_zero_wash(site,d,notice,'Down','Changed');
    raise exception 'overwrote response';
  exception when raise_exception then assert sqlerrm like 'Already answered%'; end;
  insert into daily_logs values(site,d,'10:00',0,0,true);
  assert (select count(*) from zero_wash_private.notices)=1, 'no repeated escalation';
  perform set_config('test.actor',other::text,false);
  assert zero_wash_inbox(notice)='[]'::jsonb;
  begin
    perform daily_zero_wash(site,d);
    raise exception 'cross-site history';
  exception when insufficient_privilege then null; end;
  perform set_config('test.actor',am::text,false);
  assert zero_wash_inbox()->0->>'note'='No customers';
  assert zero_wash_inbox(notice)='[]'::jsonb;
  perform set_config('test.actor',site::text,false);
  update daily_logs set total_washes=4 where time_slot='09:00';
  delete from daily_logs where time_slot='08:00';
  assert daily_zero_wash(site,d)->1->>'note'='No customers', 'history survives edits';
  truncate daily_logs;
  insert into daily_logs values(site,d,'10:00',0,8,true),(site,d,'11:00',1,12,true),(site,d,'11:00',0,8,true);
  assert jsonb_array_length(daily_zero_wash(site,d))=3, 'use last shared seller';
  insert into downtime_logs values(site,(d+time '11:10') at time zone tz,(d+time '11:30') at time zone tz,'resolved','Site');
  insert into daily_logs values(site,d,'12:00',0,12,true);
  assert jsonb_array_length(daily_zero_wash(site,d))=3, 'existing outage';
  insert into app_settings values('operating_hours',jsonb_build_object('specialHours',
    jsonb_build_object(site::text,jsonb_build_object(d::text,jsonb_build_object('open','10:00','close','12:30')))));
  insert into daily_logs values(site,d,'13:00',0,12,true);
  assert jsonb_array_length(daily_zero_wash(site,d))=3, 'early close';
  update app_settings set value=jsonb_build_object('specialHours',jsonb_build_object('*',jsonb_build_object(d::text,jsonb_build_object('closed',true))));
  insert into daily_logs values(site,d,'14:00',0,12,true);
  assert jsonb_array_length(daily_zero_wash(site,d))=3, 'closed';
  delete from app_settings;
  update am_compliance_private.assignments set ends_before=d;
  result:=daily_zero_wash(site,d);
  assert jsonb_array_length(result)=5, 'rescan after calendar change';
  assert (result->4->>'escalated')::boolean and not (result->4->>'sent')::boolean, 'unassigned market';
  update am_compliance_private.assignments set ends_before=null where account_id=am;
  result:=daily_zero_wash(site,d);
  assert (result->4->>'sent')::boolean, 'retry after assignment';
  assert (select count(*) from zero_wash_private.notices)=2, 'one per separate streak';
  insert into daily_logs values(site,d-1,'08:00',0,0,true);
  assert daily_zero_wash(site,d-1)='[]'::jsonb, 'no retrospective escalation';
end $test$;
