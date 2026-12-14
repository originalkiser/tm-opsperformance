begin;
set local lock_timeout='3s';
-- Keep the aggregate definition and its active-account guard intact.
create schema performance_private;
revoke all on schema performance_private from public,anon,authenticated;
grant usage on schema performance_private to authenticated,service_role;
alter view public.daily_performance_totals set schema performance_private;
create view public.daily_performance_totals with (security_invoker=true,security_barrier=true) as
select * from performance_private.daily_performance_totals;
revoke all on public.daily_performance_totals from public,anon,authenticated;
grant select on public.daily_performance_totals,performance_private.daily_performance_totals to authenticated,service_role;

-- Limit legacy writes and reason administration to active admins.
drop policy dvt_anon_locations on public.dvt_locations;
drop policy dvt_anon_entries on public.dvt_daily_entries;
drop policy dvt_anon_column_configs on public.dvt_column_configs;
drop policy dvt_auth_configs_all on public.dvt_column_configs;
drop policy dvt_auth_entries_all on public.dvt_daily_entries;
drop policy dvt_admin_locations_write on public.dvt_locations;
drop policy dvt_auth_locations_read on public.dvt_locations;
drop policy auth_all_reasons on public.downtime_reasons;
revoke all on public.dvt_locations,public.dvt_daily_entries,public.dvt_column_configs,public.downtime_reasons from public,anon;
do $$
declare t text;
begin
  foreach t in array array['dvt_locations','dvt_daily_entries','dvt_column_configs','downtime_reasons'] loop
    execute format('create policy admin_control on public.%I for all to authenticated using ((select tm_ops_authorization.can_operate_at(null::uuid,true))) with check ((select tm_ops_authorization.can_operate_at(null::uuid,true)))',t);
  end loop;
end $$;
create policy active_read on public.downtime_reasons for select to authenticated using ((select tm_ops_authorization.active_account()));
create policy active_read on public.dvt_locations for select to authenticated using ((select tm_ops_authorization.active_account()));

-- public is not client-writable. These older helpers use unqualified public tables.
do $$
declare f regprocedure;
begin
  if has_schema_privilege('anon','public','create') or has_schema_privilege('authenticated','public','create') then raise exception 'Unexpected schema privileges'; end if;
  foreach f in array array['public.current_user_role()','public.user_manages_location(uuid)','public.user_can_manage_location(uuid)','public.user_can_edit_location(uuid)','public.update_updated_at()','public.handle_new_user()','public.protect_profile_privileged_columns()']::regprocedure[] loop
    execute format('alter function %s set search_path=pg_catalog,public,pg_temp',f);
  end loop;
end $$;
revoke execute on function public.current_user_role(),public.get_user_role(),public.user_manages_location(uuid),public.user_can_edit_location(uuid),public.user_can_manage_location(uuid) from public,anon;
grant execute on function public.current_user_role(),public.get_user_role(),public.user_manages_location(uuid),public.user_can_edit_location(uuid),public.user_can_manage_location(uuid) to authenticated,service_role;
revoke execute on function public.handle_new_user(),public.update_updated_at(),public.protect_profile_privileged_columns() from public,anon,authenticated;
-- The DRB collector was retired. Manual POS imports use separate functions.
revoke execute on function public.pos_drb_automation_save(text,text,text,date,jsonb) from public,anon,authenticated;
commit;
