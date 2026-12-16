// Isolated, in-memory Postgres. Never reads a database URL.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const migrations = [
  "20261207163513_official_dvt_foundation.sql",
  "20261207204710_site_performance_dvt_authority.sql",
  "20261207222923_dvt_reporting_metrics.sql",
  "20261208002311_official_dvt_sync_attempts.sql",
  "20261208185500_dvt_resumable_comparison.sql",
  "20261209144137_dvt_bounded_import_comparison.sql",
  "20261209173512_dvt_customer_review_retention.sql",
  "20261209210000_site_performance_reporting_and_widths.sql"
]
const migration = name => read('../../../supabase/migrations/' + name)
const install = migration('20261215124500_incremental_dvt_periods.sql')
async function fixture(run) {
  const db = new PGlite()
  try {
    await db.exec(read('setup.sql'))
    for (const name of migrations) {
      const sql = migration(name)
      // Skip the unrelated layout dependency in the final reporting migration.
      if (name === migrations.at(-1)) {
        const pos = sql.indexOf('create or replace function dvt_private.report')
        if (pos < 0) throw Error('Missing reporting function')
        await db.exec('begin;\n' + sql.slice(pos))
      } else await db.exec(sql)
    }
    await run(db)
  } finally { await db.close() }
}

await fixture(async db => {
  await db.exec(read('seed.sql'))
  await db.exec(install)
  await db.exec(migration('20261215204000_dvt_completed_dates.sql'))
  await db.exec(migration('20261216143000_resume_dvt_upload.sql'))
  await db.exec(migration('20261216154000_dvt_batch_lookup_and_review.sql'))
  await db.exec(read('verify.sql'))
  await db.exec(read('completed.sql'))
  await db.exec(read('../../../supabase/maintenance/finish_dvt_period_conversion.sql'))
  await db.exec(read('post.sql'))
  await db.exec(read('batch.sql'))
  console.log('PASS conversion, report parity, finalization, retries, corrections, access')
})

await fixture(async db => {
  await db.exec(install)
  await db.exec(migration('20261215204000_dvt_completed_dates.sql'))
  await db.exec(migration('20261216143000_resume_dvt_upload.sql'))
  await db.exec(migration('20261216154000_dvt_batch_lookup_and_review.sql'))
  await db.exec(read('resume.sql'))
  console.log('PASS interrupted upload, account isolation, workbook identity and metadata checks')
  // Adapt the two older suites' fixture setup to the combined schema.
  // Check the additional preview details separately from the legacy totals.
  const feed = "insert into dvt_private.review_feeds select id,actor,clock_timestamp(),source_date,source_date,'{}'::jsonb from dvt_private.snapshots;"
  const comparison = read('../bounded_comparison_postgres.sql')
    .replace("  token := result->>'comparison_token';", `
      if jsonb_array_length(result->'examples') is distinct from 2
        or not (result->'examples' @> '[{"sheet":"9001-Fixture","period_end":"2025-01-12","col":null,"source_row":null},
          {"sheet":"9001-Fixture","source_row":313,"col":"T","previous":12,"invalid":false}]'::jsonb)
      then raise exception 'Incorrect omission examples: %',result; end if;
      result := result - 'examples';
      token := result->>'comparison_token';`)
    .replace('insert into dvt_private.review_feeds(snapshot_id) select id from dvt_private.snapshots;', feed)
    .replace('begin;', 'begin; create temporary table fixture_periods (like dvt_private.periods) on commit drop;')
    .replaceAll('insert into dvt_private.periods', 'insert into fixture_periods')
    .replace('insert into dvt_private.publication_history', `
      select dvt_private.write_periods(snapshot_id,site_code,
        array_agg(row(grain,period_end,source_row,metrics,invalid_columns,provisional)::dvt_private.period_input))
      from fixture_periods group by snapshot_id,site_code;
      insert into dvt_private.publication_history`)
  await db.exec(comparison)
  await db.exec(read('../customer_review_retention_postgres.sql')
    .replace('insert into dvt_private.snapshot_sites', feed + '\n  insert into dvt_private.snapshot_sites'))
  console.log('PASS bounded comparison, omission approval, publish, rollback, review retention')
})
