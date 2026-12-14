begin;
set local lock_timeout = '3s';
drop policy if exists anon_read_downtime on public.downtime_logs;
revoke all on public.downtime_logs from public, anon;
do $$ begin
  if has_any_column_privilege('anon','public.downtime_logs','SELECT')
    or not has_table_privilege('authenticated','public.downtime_logs','SELECT')
    or not exists (select from pg_policies where schemaname='public' and tablename='downtime_logs' and policyname='downtime_scoped_read')
  then raise exception 'Unexpected downtime permissions'; end if;
end $$;
commit;
