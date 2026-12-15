# December 15 database maintenance

## Site Health
The newest timestamp lookup at 1508 changed from a bitmap lookup of 1,306 entries plus a sort to a single index-only result. Production SQL editor test times were 6.007 and 0.560 ms. The digest across all 21 latest timestamps matched. These are single query plans under the editor role, not signed-in client timings. The concurrent index is valid and ready. No application release is needed.

## Abandoned import recovery
Only two never-published imports were compacted. December 11 had 22,097 rows and December 14 had 36,997. Both have the same source file SHA-256 as their respective published versions. All dates, grains, sites, source row numbers, metrics, invalid columns and provisional flags matched. All nine published snapshots and event history remain. The December 8 abandoned imports were distinct from published files and left intact.

A private table dvt_private.abandoned_period_recovery holds the original snapshot ID, published snapshot ID, site and source row numbers. Preserve those published snapshots together with the manifest. No production-specific identifiers or data are stored in the repository.

If restoration becomes necessary, validate the source snapshots, counts and absence of conflicting records. Run the following in an authorized maintenance session. The transaction defaults to rollback. Only commit after checking counts and getting approval for restoration.

```sql
begin;
insert into dvt_private.periods
(snapshot_id,site_code,grain,period_end,source_row,metrics,invalid_columns,provisional)
select r.abandoned_id,p.site_code,p.grain,p.period_end,p.source_row,p.metrics,p.invalid_columns,p.provisional
from dvt_private.abandoned_period_recovery r
join dvt_private.snapshots a on a.id=r.abandoned_id and a.status='abandoned' and a.published_at is null
join dvt_private.snapshots b on b.id=r.published_id and b.status='published' and b.sha256=a.sha256
join dvt_private.periods p on p.snapshot_id=b.id and p.site_code=r.site_code and p.source_row=any(r.source_rows);
select s.source_date,count(*) restored from dvt_private.periods d
join dvt_private.snapshots s on s.id=d.snapshot_id
where s.id in (select abandoned_id from dvt_private.abandoned_period_recovery)
group by 1;
rollback;
```

The historic raw Daily Log sort generated significant temporary writes, but the current dashboard reads aggregated daily_performance_totals. The sampled statement counters did not establish the trigger for the provider warning. Avoid repeated scans of full pg_stat_statements query text under low work_mem, as the diagnostics themselves can generate temporary writes.
