-- Disposable database only. Extend the prior release fixture.
\ir operational_reads.sql
create role service_role;
create function tm_ops_authorization.can_operate_at(uuid,boolean) returns boolean language sql stable as $$select current_setting('test.actor')='admin'$$;
create table downtime_reasons(id int);
create table dvt_locations(id int);
create table dvt_daily_entries(id int);
create table dvt_column_configs(id int);
do $$ declare t text; f text;
begin
 foreach t in array array['downtime_reasons','dvt_locations','dvt_daily_entries','dvt_column_configs'] loop
  execute format('insert into %I values (1)',t);
  execute format('alter table %I enable row level security',t);
  execute format('grant select,insert,update,delete on %I to anon,authenticated',t);
 end loop;
 foreach f in array array['current_user_role()','get_user_role()','user_manages_location(uuid)','user_can_manage_location(uuid)','user_can_edit_location(uuid)','update_updated_at()','handle_new_user()','protect_profile_privileged_columns()','pos_drb_automation_save(text,text,text,date,jsonb)'] loop
  execute format('create function public.%s returns boolean language sql as %L',f,'select true');
 end loop;
end $$;
create policy auth_all_reasons on downtime_reasons using (true);
create policy dvt_anon_locations on dvt_locations using (true);
create policy dvt_anon_entries on dvt_daily_entries using (true);
create policy dvt_anon_column_configs on dvt_column_configs using (true);
create policy dvt_auth_configs_all on dvt_column_configs using (true);
create policy dvt_auth_entries_all on dvt_daily_entries using (true);
create policy dvt_admin_locations_write on dvt_locations using (true);
create policy dvt_auth_locations_read on dvt_locations using (true);
\ir ../../supabase/migrations/20261214233000_reporting_permissions.sql
set role authenticated;
set test.actor='store';
do $$ begin
 assert not has_schema_privilege('anon','performance_private','usage');
 assert not has_table_privilege('anon','daily_performance_totals','select');
 assert not has_function_privilege('anon','public.pos_drb_automation_save(text,text,text,date,jsonb)','execute');
 assert (select count(*)=2 from daily_performance_totals);
 assert (select count(*)=1 from daily_logs);
 assert (select count(*)=1 from downtime_reasons);
 update downtime_reasons set id=2;
 assert not found;
 assert not exists(select from dvt_daily_entries);
 assert not exists(select from dvt_column_configs);
end $$;
set test.actor='disabled';
do $$ begin
 assert not exists(select from daily_performance_totals);
 assert not exists(select from downtime_reasons);
end $$;
set test.actor='admin';
do $$ begin
 update downtime_reasons set id=3;
 assert found;
 assert (select count(*)=1 from dvt_daily_entries);
end $$;
reset role;
