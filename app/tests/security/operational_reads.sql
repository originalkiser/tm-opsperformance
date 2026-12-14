-- Disposable PostgreSQL database only. Model the pre-release authorization boundary.
create role anon;
create role authenticated;
create schema tm_ops_authorization;
grant usage on schema tm_ops_authorization to authenticated;
create function tm_ops_authorization.active_account() returns boolean language sql stable as
$$select current_setting('test.actor') in ('store','admin')$$;
create function tm_ops_authorization.can_operate_at(int) returns boolean language sql stable as
$$select tm_ops_authorization.active_account() and (current_setting('test.actor')='admin' or $1=1)$$;
create table locations(id int, exclude_from_reporting boolean);
insert into locations values (1,false),(2,false),(3,true);
create table daily_logs(location_id int, log_date date default current_date, time_slot time, split_index int default 0,
 employee_name text, updated_at timestamptz default now(), plans_lost_today int, net_members int, net_members_legacy boolean,
 total_washes int, member_washes int, google_reviews int, basic int, good int, better int, best int, reactivations int, opportunities int, memberships_sold int);
insert into daily_logs(location_id,time_slot,split_index,total_washes,basic,good,plans_lost_today,employee_name) values
 (1,'08:00',0,0,0,0,null,'Seller'),(2,'08:00',0,20,4,2,3,'A'),(2,'09:00',0,25,5,0,null,'B'),
 (2,'09:00',1,23,0,0,null,'C'),(3,'08:00',0,100,0,0,null,'X');
create table downtime_logs(location_id int);
insert into downtime_logs values (1),(2);
alter table daily_logs enable row level security;
alter table downtime_logs enable row level security;
create view daily_logs_computed with(security_invoker=true) as select * from daily_logs;
create view monthly_rollup with(security_invoker=true) as select * from daily_logs;
grant select on all tables in schema public to anon,authenticated;
create policy daily_logs_select on daily_logs for select to authenticated using(true);
create policy daily_logs_require_active_read on daily_logs as restrictive for select to authenticated using(tm_ops_authorization.active_account());
create policy anon_read_downtime on downtime_logs for select to anon using(true);
create policy downtime_scoped_read on downtime_logs for select to authenticated using(tm_ops_authorization.can_operate_at(location_id));
\ir ../../supabase/migrations/20261214190000_retire_downtime_feed.sql
\ir ../../supabase/migrations/20261214190100_daily_performance_totals.sql
\ir ../../supabase/migrations/20261214190200_scope_daily_log_reads.sql
set role authenticated;
set test.actor='store';
do $$ begin
 assert not has_table_privilege('anon','daily_performance_totals','select');
 assert not has_table_privilege('anon','downtime_logs','select');
 assert not has_table_privilege('anon','daily_logs','select');
 assert (select count(*)=1 and min(location_id)=1 from daily_logs);
 assert (select count(*)=1 from daily_logs_computed);
 assert (select count(*)=1 from monthly_rollup);
 assert (select count(*)=1 from downtime_logs);
 assert (select count(*)=2 from daily_performance_totals);
 assert (select reported and total_washes=0 from daily_performance_totals where location_id=1);
 assert (select total_washes=23 and basic=5 and good=2 and plans_lost_today=3 and google_reviews is null
   and not (to_jsonb(d) ?| array['employee_name','employee_id','time_slot','id','split_index']) from daily_performance_totals d where location_id=2);
end $$;
set test.actor='disabled';
do $$ begin
 assert not exists(select from daily_performance_totals);
 assert not exists(select from daily_logs);
 assert not exists(select from downtime_logs);
end $$;
set test.actor='admin';
do $$ begin
 assert (select count(*)=5 from daily_logs);
 assert (select count(*)=2 from downtime_logs);
end $$;
reset role;
