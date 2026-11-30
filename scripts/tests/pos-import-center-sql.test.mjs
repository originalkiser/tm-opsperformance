import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const migration = name => readFile(new URL('../../app/supabase/migrations/' + name, import.meta.url), 'utf8')
const admin = '00000000-0000-4000-8000-000000000001'
const store = '00000000-0000-4000-8000-000000000002'
const otherAdmin = '00000000-0000-4000-8000-000000000003'
const drb = '00000000-0000-4000-8000-000000000010'
const mla = '00000000-0000-4000-8000-000000000011'
const day = '2026-11-23'
const payload = {
  p_parser: 'daily-pos-v2.0.0', p_system: 'DRB', p_day: day,
  p_rows: [{ locationId: drb, sourceId: '1518-Greenwood', expectedRevision: 0, document: {
    metrics: { total: 30000, member: 20000, retail: 10000, payments: 30000, cards: 29000, house: 0, other: 0,
      cash: 1000, reportedCash: 1000, balance: 0, washes: 45, governmentWashes: 2, policeWashes: 3, opportunities: 40,
      redemptions: 30, overrides: null, memberships: 5, basicSold: 2, goodSold: 0, betterSold: 1, bestSold: 2,
      recharges: 3, terminations: 0, premiumSold: 3, unclassifiedSold: 0, premiumRetail: 4, eligibleRetail: 6,
      premiumRedeemed: 15, unclassifiedRedeemed: 0 },
    sources: {}, warnings: [], financialWarnings: [], provisionalFinancial: false,
  } }],
}

test('POS center reuses native commits and isolates rejected files, retries and commission replacements', async () => {
  const { PGlite } = await import(process.env.PGLITE_MODULE)
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role; create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table public.locations(id uuid primary key,site_code text,exclude_from_reporting boolean,name text,timezone text);
      create table public.user_profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz,location_id uuid);
      create table public.employees(id uuid primary key,location_id uuid,name text,is_active boolean);
      create table public.manager_locations(manager_id uuid,location_id uuid);
      create function public.can_propose_employee_mapping(loc_id uuid) returns boolean language sql stable as $$select true$$;
      insert into auth.users values('${admin}');
      insert into public.user_profiles values('${admin}','admin',true,null,null),('${store}','store',true,null,'${drb}'),('${otherAdmin}','admin',true,null,null);
      insert into public.locations values('${drb}','1518-Greenwood',false,'Greenwood','America/Chicago'),('${mla}','1512-Fort Mohave',false,'Fort Mohave','America/Phoenix');
    `)
    for (const file of [
      '20261119162120_drb_sales_reconciliation.sql', '20261125150136_daily_pos_import.sql',
      '20261125201500_pos_v31_reprocessing.sql', '20261126160000_pos_membership_v4.sql',
      '20261126180000_micrologic_membership_identity.sql', '20261128150724_micrologic_commission_coverage.sql',
      '20261130153552_pos_import_center.sql',
    ]) await db.exec(await migration(file))
    await db.query('insert into reconciliation_private.reviewers(user_id) values($1)', [admin])
    const login = async id => {
      await db.exec('reset role; set role authenticated')
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
    }
    const read = async () => (await db.query("select public.pos_import_center_report('2026-11-23','2026-11-26') j")).rows[0].j
    const save = async (kind, name, request) => (await db.query('select public.pos_import_center_save($1,$2,$3) j',
      [kind, name, JSON.stringify(request)])).rows[0].j
    await db.exec('set role anon')
    await assert.rejects(read(), { code: '42501' })
    await login(store)
    await assert.rejects(read(), { code: '42501' })
    await login(admin)
    await assert.rejects(db.query('select * from pos_import_private.center_attempts'), { code: '42501' })
    const first = { ...payload, p_sha: 'a'.repeat(64) }
    assert.equal((await save('gsr', 'first.xlsx', first)).status, 'Saved')
    assert.equal((await save('gsr', 'retry.xlsx', first)).status, 'Already imported')
    assert.equal((await db.query("select public.pos_import_center_seen('gsr',$1,$2,$2) seen",[first.p_sha,day])).rows[0].seen,true)
    const invalid = structuredClone(payload)
    invalid.p_rows[0].document.metrics.opportunities = 45
    assert.equal((await save('gsr', 'broken.xlsx', { ...invalid, p_day: '2026-11-24', p_sha: 'b'.repeat(64) })).status, 'Import Failed')
    assert.equal((await save('gsr', 'third.xlsx', { ...payload, p_day: '2026-11-25', p_sha: 'c'.repeat(64) })).status, 'Saved')

    const commission = { site: '1512', start: day, end: '2026-11-24', sha: 'd'.repeat(64), activeOnly: false,
      details: [{ username: 'employee', product: 'Best Wash Unlimited Sign Up', quantity: 2 }] }
    await login(otherAdmin)
    assert.equal((await read()).coverage.length, 2)
    await assert.rejects(save('mla-commissions', 'commission.xlsx', commission), { code: '42501' })
    await login(admin)
    assert.equal((await save('mla-commissions', 'commission.xlsx', commission)).status, 'Saved')
    const replacement = { ...commission, end: '2026-11-26', sha: 'e'.repeat(64) }
    const preview = (await db.query("select public.pos_membership_commissions('preview',$1) j",[JSON.stringify(replacement)])).rows[0].j
    assert.ok(preview.replaces)
    assert.equal((await save('mla-commissions', 'expanded.xlsx', replacement)).conflict, true)
    assert.equal((await save('mla-commissions', 'expanded.xlsx', { ...replacement, expectedReport: preview.replaces })).status, 'Saved')
    const resolved = { site: '1512', date: day, ticket: 'ML123', product: 'Basic Wash Unlimited Sign Up',
      tier: 'basic', activity: 'new', greeter: 'employee', expectedRevision: 0 }
    const activity = { system: 'Micrologic', sha: 'f'.repeat(64), start: day, end: '2026-11-26',
      events: [resolved], snapshots: [] }
    assert.equal((await save('mla-activity', 'ml.xlsx', activity)).status, 'Saved')
    const drbEvent = { site: '1518', date: '2026-11-25', ticket: '12345', product: 'Unl. Basic Sld',
      tier: 'basic', activity: 'new', identifier: '0123456789', legalName: 'Sample Name', expectedRevision: 0 }
    const sales = { system: 'DRB', sha: '1'.repeat(64), start: day, end: '2026-11-26',
      externallyValidated: true, events: [drbEvent], snapshots: [] }
    assert.equal((await save('drb-membership', 'sales.xlsx', sales)).status, 'Saved')
    const failed = { ...sales, sha: '2'.repeat(64), events: [{ ...drbEvent, date: '2026-11-24', expectedRevision: 9 }] }
    assert.equal((await save('drb-membership', 'sales-stale.xlsx', failed)).status, 'Import Failed')
    const report = await read()
    const rows = report.coverage
    assert.deepEqual(rows.find(row => row.kind === 'gsr' && row.location_id === drb).ranges,
      [{ start: day, end: day }, { start: '2026-11-25', end: '2026-11-25' }])
    assert.deepEqual(rows.find(row => row.kind === 'mla-commissions').ranges, [{ start: day, end: '2026-11-26' }])
    assert.deepEqual(rows.find(row => row.kind === 'mla-activity').ranges, [{ start: day, end: day }])
    assert.deepEqual(rows.find(row => row.kind === 'drb-membership').ranges, [{ start: '2026-11-25', end: '2026-11-25' }])
    assert.deepEqual(report.failures.filter(row => row.kind === 'drb-membership').map(row => row.start), ['2026-11-24'])
    assert.equal(report.history.find(row => row.file_name === 'commission.xlsx').state, 'Superseded')
    assert.equal(report.history.filter(row => row.file_name === 'first.xlsx').length, 1)
    assert.ok(report.failures.some(row => row.start === '2026-11-24' && row.locations.includes(drb)))
  } finally { await db.close() }
})
