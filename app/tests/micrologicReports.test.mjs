import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { inspectImportWorkbook, previewImportWorkbook, saveImportWorkbook } from '../src/utils/posImportCenter.js'
import { classifyMembershipProducts, membershipEventKey, membershipTotals, parseMembershipSheet } from '../src/utils/posMembership.js'

// Original Dec 29, 2026 exports with every customer, plate, ticket and employee replaced.
const engine = process.env.PGLITE_MODULE
const day = '2026-12-29'
const commaUser = '999991001,avery1001'
const workbook = async name => {
  const bytes = await readFile(new URL(`./fixtures/micrologic/${name}.xlsx`, import.meta.url))
  return { name: `${name}.xlsx`, size: bytes.length,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
}
const rowsOf = async name => (await inspectImportWorkbook(await workbook(name))).rows
const cents = value => Math.round(Number(value.replace(/[$,]/g, '').replace(/^\((.*)\)$/, '-$1')) * 100)

test('Unlimited Detailed fixture reconciles every section to its printed count', async () => {
  const rows = await rowsOf('unlimited-detailed')
  const parsed = parseMembershipSheet(rows, day, day)
  const printed = Object.fromEntries(rows.map(row => /^(.*) — (\d+) records?$/.exec(row[0] ?? ''))
    .filter(Boolean).map(([, section, count]) => [section, Number(count)]))
  assert.deepEqual(printed, { 'New Signups': 32, Reactivations: 10, 'Grace Reactivations': 1, Cancellations: 20, Declines: 31 })
  const totals = membershipTotals(parsed.events, parsed.snapshots)
  assert.deepEqual([totals.new, totals.regular, totals.grace, totals.cancel, totals.decline, parsed.outside], [32, 10, 0, 20, 31, 1])

  // The grace row is dated the day before the printed period.
  const prior = parseMembershipSheet(rows, '2026-12-28', day)
  assert.equal(prior.outside, 0)
  assert.deepEqual(prior.events.filter(row => row.activity === 'grace').map(row => [row.site, row.date]), [['1528', '2026-12-28']])
  assert.equal(prior.events.length + prior.snapshots.reduce((sum, row) => sum + row.count, 0), 94)
  assert.deepEqual([...new Set([...prior.events, ...prior.snapshots].map(row => row.site))].sort(),
    ['1512', '1515', '1517', '1528', '1529', '1531', '1532'])
  assert.doesNotMatch(JSON.stringify(prior), /Sample Customer|FIX0|Not Using|AUTOCHARGE/)
})

test('Sales Commissions fixture reconciles 47 details to category, user and grand totals', async () => {
  const rows = await rowsOf('sales-commissions')
  const values = row => [Number(row[1]), Number(row[2]), ...[3, 4, 5, 6, 9].map(index => cents(row[index]))]
  const add = (sum, row) => values(row).map((value, index) => value + (sum[index] ?? 0))
  let category = [], user = [], grand = [], details = 0, signups = 0, name = ''
  for (const row of rows.slice(6)) {
    const label = row[0]
    if (label.startsWith('User:')) user = []
    else if (label.startsWith('Category:')) { category = []; name = label.slice(9).trim() }
    else if (label.startsWith('Category Total')) assert.deepEqual(category, values(row), label)
    else if (label.startsWith('User Total')) assert.deepEqual(user, values(row), label)
    else if (label.startsWith('GRAND TOTALS')) assert.deepEqual(grand, values(row), label)
    else {
      details++
      if (name === 'UNLIMITED SIGNUP') signups += Number(row[1])
      category = add(category, row); user = add(user, row); grand = add(grand, row)
    }
  }
  assert.equal(rows.length, 114)
  assert.equal(details, 47)
  assert.deepEqual(grand, [192, 97, 148254, 0, 0, 148254, 2300])

  const { commissions } = parseMembershipSheet(rows, day, day)
  assert.equal(commissions.site, '1515')
  assert.deepEqual(commissions.details.map(row => [row.username, row.product, row.quantity]), [
    [commaUser, 'Best Wash Unlimited Sign Up', 1],
    ['drew1004', 'Basic Wash Unlimited Sign Up', 1],
    ['kiosk1', 'Basic Wash Unlimited Sign Up', 1],
    ['kiosk1', 'Better Wash Unlimited Sign Up', 1],
    ['kiosk1', 'Good Wash Unlimited Sign Up', 1],
    ['kiosk2', 'Better Wash Unlimited Sign Up', 1],
  ])
  assert.equal(commissions.details.reduce((sum, row) => sum + row.quantity, 0), signups)
})

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
async function importerDatabase(t) {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  const migrate = async name => db.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'))
  const admin = id(1), avery = id(2), drew = id(3)
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create schema auth;
    create table auth.users(id uuid primary key);
    create schema configuration_private;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.locations(id uuid primary key,site_code text,exclude_from_reporting boolean,name text,timezone text);
    create table public.user_profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz,location_id uuid);
    create table public.employees(id uuid primary key,location_id uuid,name text,is_active boolean);
    create table public.manager_locations(manager_id uuid,location_id uuid);
    create function public.can_propose_employee_mapping(loc_id uuid) returns boolean language sql stable as $$select true$$;
    insert into auth.users values('${admin}');
    insert into public.user_profiles values('${admin}','admin',true,null,null);
  `)
  const sites = ['1512-Fort Mohave', '1515-Albuquerque', '1517-Forney', '1528-Dunedin', '1529-Largo', '1531-Cape Girardeau', '1532-Jackson']
  for (const [index, site] of sites.entries()) {
    await db.query("insert into public.locations values($1,$2,false,$2,'America/Chicago')", [id(100 + index), site])
  }
  const albuquerque = id(101)
  await db.query("insert into public.employees values($1,$3,'Avery Sample',true),($2,$3,'Drew Sample',true)", [avery, drew, albuquerque])
  for (const name of [
    '20261119162120_drb_sales_reconciliation', '20261125150136_daily_pos_import', '20261125201500_pos_v31_reprocessing',
    '20261126160000_pos_membership_v4', '20261126180000_micrologic_membership_identity',
    '20261128150724_micrologic_commission_coverage', '20261130153552_pos_import_center',
    '20261201134148_drb_three_month_membership_products', '20261201141912_pos_coverage_closures',
    '20261202170509_drb_gsr_automation', '20261203142058_pos_product_catalog', '20261204120000_pos_report_receipts',
    '20261204184000_micrologic_import_exceptions', '20261206183335_micrologic_financial_membership_rules',
    '20261220150000_drb_routine_reclassifications',
  ]) await migrate(name)
  await db.query('insert into reconciliation_private.reviewers(user_id) values($1)', [admin])
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin])

  const client = { rpc: async (name, args) => {
    const keys = Object.keys(args)
    try {
      const { rows } = await db.query(`select public.${name}(${keys.map((key, index) => `${key}=>$${index + 1}`).join(',')}) result`,
        keys.map(key => args[key] && typeof args[key] === 'object' && !Array.isArray(args[key]) ? JSON.stringify(args[key]) : args[key]))
      return { data: rows[0].result, error: null }
    } catch (error) { return { data: null, error } }
  } }
  return { db, client, migrate, avery, drew, albuquerque }
}

test('a comma in a Micrologic username no longer rejects either workbook', { skip: !engine }, async t => {
  const { db, client, migrate, avery, drew, albuquerque } = await importerDatabase(t)
  const preview = async name => {
    const file = await workbook(name)
    return { file, status: 'Reviewed', preview: await previewImportWorkbook(client, file, [], await inspectImportWorkbook(file)) }
  }
  const alias = (employee, identifier) => client.rpc('pos_membership_aliases', { p_location: albuquerque, p_action: 'add',
    p_payload: { employee, kind: 'username', identifier, starts: '2026-12-01', reason: 'Verified fixture' } })
  const stored = async () => (await db.query(`select
    (select count(*)::int from membership_private.batches) batches, (select count(*)::int from membership_private.events) events,
    (select count(*)::int from membership_private.revisions) revisions, (select sum(quantity)::int from membership_private.snapshots) snapshots,
    (select count(*)::int from membership_private.commission_reports) reports,
    (select sum(quantity)::int from membership_private.commission_signups) signups`)).rows[0]

  assert.equal((await alias(drew, 'drew1004')).error, null)
  // The exact production failures, before the repair.
  await assert.rejects(preview('unlimited-detailed'), /Invalid sanitized membership event/)
  await assert.rejects(preview('sales-commissions'), /Invalid or duplicate commission detail/)
  assert.match((await alias(avery, commaUser)).error.message, /Invalid employee alias/)

  await migrate('20261230120000_micrologic_comma_usernames')
  await assert.rejects(migrate('20261230120000_micrologic_comma_usernames'), /Review installed/)
  await db.exec('rollback')

  const activity = await preview('unlimited-detailed')
  assert.equal(activity.preview.request.events.length, 42)
  assert.equal(activity.preview.request.snapshots.reduce((sum, row) => sum + row.count, 0), 51)
  assert.equal((await saveImportWorkbook(client, activity)).status, 'Saved')
  const commission = await preview('sales-commissions')
  assert.equal(commission.preview.count, 6)
  assert.match(commission.preview.notes[1], /^1 credited employee sales · 1 unresolved eligible units/)
  assert.equal((await saveImportWorkbook(client, commission)).status, 'Saved')
  const first = await stored()
  assert.deepEqual(first, { batches: 1, events: 42, revisions: 42, snapshots: 51, reports: 1, signups: 6 })

  // The same workbooks are recognized in review, and a forced save writes nothing.
  assert.equal((await preview('unlimited-detailed')).preview.repeat, true)
  assert.equal((await preview('sales-commissions')).preview.repeat, true)
  assert.equal((await saveImportWorkbook(client, activity)).status, 'Already imported')
  assert.equal((await saveImportWorkbook(client, commission)).status, 'Already imported')
  assert.deepEqual(await stored(), first)

  // A later export of the same day has a new checksum but the same tickets.
  const resent = structuredClone(activity.preview.request)
  Object.assign(resent, { sha: 'a'.repeat(64) })
  const reviewed = (await client.rpc('pos_membership_import', { p_action: 'preview', p_payload: resent })).data
  assert.ok(reviewed.rows.every(row => row.action === 'duplicate'))
  assert.ok(reviewed.snapshots.every(row => !row.correction))

  // The login can now be mapped. Matching stays exact and needs that mapping.
  assert.equal((await alias(avery, commaUser)).error, null)
  const users = (await client.rpc('pos_membership_commissions', { p_action: 'preview',
    p_payload: Object.fromEntries(Object.entries(commission.preview.request).filter(([key]) => key !== 'expectedReport')) })).data.users
  assert.deepEqual(users.map(row => [row.username, row.eligible, row.credited, row.excluded]),
    [[commaUser, 1, 1, 0], ['drew1004', 1, 1, 0], ['kiosk1', 0, 0, 3], ['kiosk2', 0, 0, 1]])
  const mapped = (await preview('unlimited-detailed')).preview
  assert.equal(mapped.correction, true)
  assert.equal(mapped.changes.length, 1)
  assert.match(mapped.changes[0], /^1515 .* Employee attribution resolved$/)

  for (const bad of ['avery;1001', 'avery<b>', ',avery', "avery'1001"]) {
    assert.match((await alias(avery, bad)).error.message, /Invalid employee alias/)
  }
  const event = activity.preview.request.events[0]
  const unsafe = { ...activity.preview.request, sha: 'b'.repeat(64), snapshots: [], events: [{ ...event, greeter: 'avery;1001' }] }
  assert.match((await client.rpc('pos_membership_import', { p_action: 'preview', p_payload: unsafe })).error.message, /Invalid sanitized/)
})

const reactivationSheet = (...rows) => [['ORG'], ['Unlimited Detailed Report'], [`Reactivations — ${rows.length} records`],
  ['Date', 'Barcode', 'Store Number', 'Name', 'Plan Type', 'Ticket Number', 'Cashier', 'Greeter'],
  ...rows.map(([date, site, product, customer, ticket = 'WAReActive']) => [date, `FIX-${customer}`, site, customer, product, ticket, 'Deryk.T', ''])]

test('generic reactivation labels are saved separately and earlier merged rows are restored', { skip: !engine }, async t => {
  const { db, client, migrate } = await importerDatabase(t)
  await migrate('20261230120000_micrologic_comma_usernames')
  let files = 0
  const request = async (rows, start, end = start) => {
    const { events, snapshots, system } = (await classifyMembershipProducts(client, parseMembershipSheet(rows, start, end))).parsed
    return { system, events, snapshots, start, end, sha: String(++files).padStart(64, '0'), externallyValidated: false }
  }
  const run = async (action, payload) => {
    const { data, error } = await client.rpc('pos_membership_import', { p_action: action, p_payload: payload })
    if (error) throw error
    return data
  }
  const commit = async (payload, reason = null) => {
    const { rows } = await run('preview', payload)
    // The importer before this migration returned no plan or occurrence, so match its rows by order.
    const revisions = new Map(rows.map(row => [membershipEventKey('Micrologic', row), row.expectedRevision]))
    return run('commit', { ...payload, reason, events: payload.events.map((row, index) => ({ ...row,
      expectedRevision: rows[index].occurrence ? revisions.get(membershipEventKey('Micrologic', row)) : rows[index].expectedRevision })) })
  }
  const legacy = payload => ({ ...payload, events: payload.events.map(({ occurrence: _, ...row }) => row) })
  const saved = async () => (await db.query(`select e.id::int event, l.site_code site, e.identity_date::text identity, r.revision, r.business_date::text as day,
      r.source->>'product' product, r.reason, b.sha, o.batch_id is not null observed
    from membership_private.events e join membership_private.revisions r on r.event_id=e.id
    join membership_private.batches b on b.id=r.batch_id join public.locations l on l.id=e.location_id
    left join membership_private.observations o on o.batch_id=r.batch_id and o.event_id=r.event_id and o.revision=r.revision
    where lower(e.ticket)='wareactive' order by l.site_code,r.business_date,e.id`)).rows

  // Production's saved history: three Jackson reactivations became revisions of one record.
  await commit(legacy(await request(reactivationSheet(['2026-11-28', 'TCWEJB', 'Good Wash Unlimited', 'one']), '2026-11-28')))
  await commit(legacy(await request(reactivationSheet(['2026-12-15', 'TCWEJB', 'Prepaid Good Wash 12 Month', 'two']), '2026-12-15')), 'Reviewed')
  await commit(legacy(await request(reactivationSheet(['2026-12-21', 'TCWEJB', 'Prepaid Better Wash 3 Month', 'three'],
    ['2026-12-21', 'TCWBR', 'Employee Best UWC', 'four']), '2026-12-21')), 'Reviewed')
  const before = await saved()
  assert.deepEqual(before.map(row => row.revision), [1, 1, 2, 3])
  const pair = await request(reactivationSheet(['2026-12-30', 'TCWEJB', 'Prepaid Basic Wash 3 Month', 'five'],
    ['2026-12-30', 'TCWEJB', 'Fam Best Wash Unlimited 22', 'six']), '2026-12-30')
  await assert.rejects(run('preview', legacy(pair)), /Duplicate membership ticket conflict/)

  await migrate('20261231120000_micrologic_reactivation_labels')
  const facts = rows => rows.map(({ site, day, product, reason, sha, observed }) => ({ site, day, product, reason, sha, observed }))
  const after = await saved()
  assert.deepEqual(facts(after), facts(before))
  assert.ok(after.every(row => row.revision === 1 && row.identity === row.day && row.observed))
  assert.equal(new Set(after.map(row => row.event)).size, 4)
  await assert.rejects(migrate('20261231120000_micrologic_reactivation_labels'), /already exists/)
  await db.exec('rollback')

  // The reported failure: two different plans at one site on one day.
  assert.deepEqual((await commit(pair)).rows.map(row => [row.action, row.product, row.occurrence]),
    [['new', 'Prepaid Basic Wash 3 Month', 1], ['new', 'Fam Best Wash Unlimited 22', 1]])
  assert.equal((await saved()).length, 6)

  // A later export repeats those rows and adds a second customer on one of the plans.
  const wider = await request(reactivationSheet(['2026-12-30', 'TCWEJB', 'Prepaid Basic Wash 3 Month', 'five'],
    ['2026-12-30', 'TCWEJB', 'Fam Best Wash Unlimited 22', 'six'], ['2026-12-30', 'TCWEJB', 'Fam Best Wash Unlimited 22', 'seven']), '2026-12-30')
  assert.deepEqual((await commit(wider)).rows.map(row => [row.action, row.occurrence]), [['duplicate', 1], ['duplicate', 1], ['new', 2]])
  assert.equal((await saved()).length, 7)

  // Re-reviewing an old day matches its restored record. The previous app version still works for single rows.
  const old = await request(reactivationSheet(['2026-11-28', 'TCWEJB', 'Good Wash Unlimited', 'one']), '2026-11-28')
  assert.deepEqual((await run('preview', old)).rows.map(row => row.action), ['duplicate'])
  assert.deepEqual((await run('preview', legacy(old))).rows.map(row => row.action), ['duplicate'])

  // Real tickets and WASignup keep their rules, and occurrence cannot be used to bypass them.
  const [event] = pair.events
  const preview = events => run('preview', { ...pair, events })
  await assert.rejects(preview([event, event]), /Duplicate membership ticket conflict/)
  await assert.rejects(preview([{ ...event, ticket: 'A10' }]), /Invalid sanitized membership event/)
  for (const occurrence of [0, 1.5, '2', -1, null]) await assert.rejects(preview([{ ...event, occurrence }]), /Invalid sanitized membership event/)
  const { occurrence: _, ...plain } = event
  await assert.rejects(preview([{ ...plain, ticket: 'A10' }, { ...plain, ticket: 'A10', product: 'Good Wash Unlimited' }]), /Duplicate membership ticket conflict/)
  await assert.rejects(preview([{ ...plain, ticket: 'WASignup' }, { ...plain, ticket: 'wasignup' }]), /Duplicate membership ticket conflict/)
})
