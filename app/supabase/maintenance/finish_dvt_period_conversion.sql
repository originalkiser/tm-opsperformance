-- Owner only. Separate, optional final step after backup, parity and report review.
-- Re-read the original once more. Allow time for this work off peak.
begin;
set local lock_timeout='3s';
select pg_advisory_xact_lock(98351171);
lock table dvt_private.periods_legacy,dvt_private.period_maps,dvt_private.period_versions in share mode;
do $$
declare
  r record;
begin
  if exists(select from dvt_private.snapshots where status='staged') then
    raise exception 'Active DVT draft';
  end if;
  if exists(
    select from dvt_private.snapshot_sites x
    join dvt_private.snapshots s on s.id=x.snapshot_id
    left join dvt_private.period_maps m on m.snapshot_id=x.snapshot_id and m.site_code=x.site_code
    where s.status='published' and cardinality(m.version_ids) is distinct from x.expected_records
  ) then raise exception 'Unconverted or incomplete DVT publication'; end if;
  -- Include partial abandoned imports. Never infer their original row count.
  for r in select distinct snapshot_id,site_code from dvt_private.periods_legacy loop
    perform dvt_private.check_period_copy(r.snapshot_id,r.site_code);
  end loop;
end $$;
create or replace view dvt_private.periods with (security_invoker=true) as
  select * from dvt_private.packed_periods;
drop function dvt_private.compact_period_site(uuid,text);
drop function dvt_private.check_period_copy(uuid,text);
drop table dvt_private.periods_legacy restrict;
commit;
