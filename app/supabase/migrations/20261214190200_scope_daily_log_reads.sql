begin;
set local lock_timeout = '3s';
alter policy daily_logs_select on public.daily_logs to authenticated
  using (tm_ops_authorization.can_operate_at(location_id));
revoke all on public.daily_logs, public.daily_logs_computed, public.monthly_rollup from public, anon;
do $$ begin
  if not has_table_privilege('authenticated','public.daily_performance_totals','SELECT')
    or has_any_column_privilege('anon','public.daily_logs','SELECT')
    or not (select relrowsecurity from pg_class where oid='public.daily_logs'::regclass)
    or exists (select from pg_policies where schemaname='public' and tablename='daily_logs'
      and cmd in ('ALL','SELECT') and permissive='PERMISSIVE' and policyname <> 'daily_logs_select')
  then raise exception 'Unexpected Daily Log permissions'; end if;
end $$;
commit;
