# Incremental Official DVT periods

The uploader still validates and transmits the entire workbook. Each site in a publication stores ordered references and worksheet coordinates. Only a new combination of site, grain, date, metrics, invalid columns or provisional status creates a metric version. An unchanged row with a new worksheet position reuses the version. A reversion can reuse an older version. The publication ledger, source fingerprints, confirmation of omissions, review feeds and rollback targets are unchanged. Drafts and abandoned data remain retained. No GSR data changes.

## Rehearse

Run `node app/tests/dvt/incremental/run.mjs` with @electric-sql/pglite 0.6.3 available in an isolated checkout. This uses synthetic locations and mock authorization helpers. Also rehearse on an isolated restore with the deployed functions and real permission policies. Save the baseline report output and timings for a daily, monthly and historical request using both Admin and assigned GM scopes. Check comparison latency on a full workbook. The new lookup pattern can affect reporting I/O. Do not proceed on a regression.

## Install and copy

1. Verify the correct project, recent restorable backup, capacity for the additional data and write log, recovered I/O budget and no active import. Pause uploads during installation. Check for other writers or external dependencies on the original table. Stop if present. Apply `20261215124500_incremental_dvt_periods.sql` once as database owner. This does not remove any existing rows. A web deployment alone cannot install it.
2. As owner, generate a work list with the query below. Run just the first returned statement and verify its count and report parity. Continue one returned statement per transaction, newest publication first, during quiet periods. Stop on errors, import activity, latency increases or I/O pressure. Regenerate the list to resume. If uploads resume before the initial copy, the first upload can create versions for all rows yet to be converted. Unconverted sites continue reading the old table.

```sql
select format('select dvt_private.compact_period_site(%L,%L);',x.snapshot_id,x.site_code) as command
from dvt_private.snapshot_sites x
join dvt_private.snapshots s on s.id=x.snapshot_id
where exists (select from dvt_private.periods_legacy l
  where l.snapshot_id=x.snapshot_id and l.site_code=x.site_code)
  and not exists (select from dvt_private.period_maps m
    where m.snapshot_id=x.snapshot_id and m.site_code=x.site_code)
order by s.published_at desc nulls last,x.site_code;
```

3. Each copy checks every field in both directions before committing. Sites with no retained original rows are skipped. Keep prior recovery keys intact. Analyze the two new tables and repeat the baseline checks. Verify the next real publication and compare its changes with the workbook. A rollback through Publication history switches reporting to the selected publication without rewriting the data.
4. If conversion fails, leave the old table intact. A failed transaction exposes no partial copy. Before retirement, an owner can switch a converted site back by removing only its map under the same advisory lock after independently confirming the original site is complete. Never remove a map for a new import. Do not revert the migration by renaming the table over new data. For structural recovery, preserve post-install imports and restore the backup separately for reconciliation.

## Retire the original table separately

After explicit approval, verified backup, empty work list and successful checks, run `finish_dvt_period_conversion.sql` as owner off peak. This takes the import lock and rechecks all historical copies, including partial abandoned imports. Allow enough I/O and time for a full read. Errors roll back the transaction. The script removes only the verified legacy table and temporary conversion helpers. It does not remove publication records or old values. Repeat report comparisons and measure storage after commit.

```sql
select relname,pg_size_pretty(pg_total_relation_size(oid)) as allocated
from pg_class where relnamespace='dvt_private'::regnamespace
  and relkind='r' and relname in ('periods','periods_legacy','period_maps','period_versions');
```

The periods view is read-only. For any later authorized recovery from retained keys, use it as the source. Reconstruct the full original site including source row numbers in a separate restore first. Use the owner writer with a complete period_input array for a previously absent site only. Never write to the view, versions or individual array elements directly.
