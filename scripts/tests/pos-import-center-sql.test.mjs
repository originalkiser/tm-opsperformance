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
      create schema configuration_private;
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
      '20261130153552_pos_import_center.sql', '20261201134148_drb_three_month_membership_products.sql',
      '20261201141912_pos_coverage_closures.sql',
      '20261202170509_drb_gsr_automation.sql',
    ]) await db.exec(await migration(file))
    await db.query('insert into reconciliation_private.reviewers(user_id) values($1)', [admin])
    const login = async id => {
      await db.exec('reset role; set role authenticated')
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
    }
    const read = async () => (await db.query("select public.pos_import_center_coverage_report('2026-11-23','2026-11-26') j")).rows[0].j
    const save = async (kind, name, request) => (await db.query('select public.pos_import_center_save($1,$2,$3) j',
      [kind, name, JSON.stringify(request)])).rows[0].j
    const setClosure = (date, site, reason) => db.query('select public.pos_import_center_set_closure($1,$2,$3)',
      [date, site, reason])
    await db.exec('set role anon')
    await assert.rejects(read(), { code: '42501' })
    await login(store)
    await assert.rejects(read(), { code: '42501' })
    await assert.rejects(setClosure(day, drb, 'Closed'), { code: '42501' })
    await login(admin)
    await assert.rejects(db.query('select * from configuration_private.operating_closures'), { code: '42501' })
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
    const threeMonthSales = { ...sales, sha: '3'.repeat(64), events: [
      { ...drbEvent, ticket: '12346', product: 'Unl Best 3MO Sld', tier: 'best' },
      { ...drbEvent, ticket: '12347', product: 'Unl Better 3MO Sld', tier: 'better',
        activity: 'regular', identifier: '6789', legalName: null },
    ] }
    const previewThreeMonths = async request => (await db.query(
      "select public.pos_membership_import('preview',$1) as j", [JSON.stringify(request)])).rows[0].j
    const threeMonthReview = await previewThreeMonths(threeMonthSales)
    assert.deepEqual(threeMonthReview.rows.map(event => event.activity), ['new','regular'])
    await assert.rejects(previewThreeMonths({ ...threeMonthSales, events: [{ ...threeMonthSales.events[0], tier: 'better' }] }),
      /Invalid sanitized membership event/)
    const report = await read()
    assert.deepEqual(report.closures, [{ day: '2026-11-26', location_id: null, reason: 'Thanksgiving' }])
    assert.deepEqual(report.new_sales, [{ day: '2026-11-25', location_id: drb }])
    assert.equal(report.gsr_sales.find(row => row.day === day && row.location_id === drb).sales, 5)
    await setClosure(day, drb, '  Site closure  ')
    assert.deepEqual((await read()).closures[0], { day, location_id: drb, reason: 'Site closure' })
    await setClosure(day, drb, null)
    assert.deepEqual((await read()).closures, report.closures)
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
    if (process.env.DRB_PREVIEW_WORKBOOK) {
      await db.exec('reset role')
      for (const [i, code] of ['1508','1511','1516','1519','1520','1521','1522','1524','1525','1526','1527','1530'].entries()) {
        await db.query("insert into public.locations values($1,$2,false,$2,'America/Chicago')",
          ['00000000-0000-4000-8000-'+String(i+100).padStart(12,'0'),code])
      }
      await login(admin)
      const { inspectImportWorkbook, previewImportWorkbook } = await import('../../app/src/utils/posImportCenter.js')
      const bytes = await readFile(process.env.DRB_PREVIEW_WORKBOOK)
      const file = { name: 'DRB membership.xlsx', size: bytes.length, arrayBuffer: async () => bytes }
      const client = { rpc: async (name, args) => {
        if (name === 'pos_membership_import') return { data: await previewThreeMonths(args.p_payload) }
        if (name === 'pos_import_center_seen') return { data: false }
        assert.fail('Unexpected workbook RPC: '+name)
      } }
      const inspected = await inspectImportWorkbook(file)
      const result = await previewImportWorkbook(client,file,[],inspected,{externallyValidated:true})
      assert.equal(result.count,85)
      const promos = result.request.events.filter(event => event.site==='1511' && event.product.includes('3MO'))
      assert.equal(promos.filter(event=>event.tier==='best').length,6)
      assert.equal(promos.filter(event=>event.tier==='better').length,1)
      console.log('Private workbook preview: 85 transactions, including all seven Allen three-month products.')
    }
    await db.exec('reset role')
    const sites = ['1508-Mesquite','1511-Allen','1516-Plano','1518-Greenwood','1519-Greenville',
      '1520-Cleveland','1521-Port Arthur','1522-Groves','1524-Beaumont','1525-Breaux Bridge',
      '1526-Mansura','1527-Carencro','1530-Batesville']
    for (const [i, site] of sites.entries()) {
      if (site.startsWith('1518')) continue
      await db.query("insert into public.locations select $1::uuid,$2::text,false,$2::text,'America/Chicago' where not exists(select 1 from public.locations where split_part(site_code,'-',1)=split_part($2,'-',1))",
        ['00000000-0000-4000-8000-'+String(i+200).padStart(12,'0'),site])
    }
    // Fixture coverage for the focused automation checks uses a completed date.
    const date = '2026-11-22'
    const token = 'a1'.repeat(32)
    await db.query("insert into pos_import_private.drb_automation_credentials(token_digest,actor) values(sha256(convert_to($1,'UTF8')),$2)", [token,admin])
    const autoDoc = structuredClone(payload.p_rows[0].document)
    autoDoc.quality = { revenueStatus: 'supported', tenderStatus: 'reconciled', employeeWashes: 0,
      nonTierSold: 0, nonTierRedeemed: 0 }
    const autoRows = sites.map(sourceId => ({ sourceId, document: autoDoc }))
    await db.exec("set role anon; select set_config('request.jwt.claim.sub','',false)")
    const automate = (hash, rows=autoRows, supplied=token) => db.query('select public.pos_drb_automation_save($1,$2,$3,$4,$5) j',
      [supplied, 'automation.xlsx', hash.repeat(64), date, JSON.stringify(rows)]).then(r=>r.rows[0].j)
    await assert.rejects(automate('b',autoRows,'b1'.repeat(32)), {code:'42501'})
    await assert.rejects(read(), {code:'42501'})
    await assert.rejects(save('gsr','forbidden.xlsx',first), {code:'42501'})
    await assert.rejects(db.query('select * from pos_import_private.drb_automation_credentials'), {code:'42501'})
    const invalidSite = autoRows.map((row,i)=>i===0 ? {...row,sourceId:'TCWFM'} : row)
    assert.equal((await automate('6',invalidSite)).status,'Import Failed')
    const firstRun = await automate('7')
    assert.equal(firstRun.status,'Saved')
    assert.equal(firstRun.results.imported,13)
    assert.deepEqual(await automate('7'),firstRun)
    assert.equal((await db.query("select nullif(current_setting('request.jwt.claim.sub',true),'') actor")).rows[0].actor,null)
    const duplicate = await automate('8')
    assert.equal(duplicate.status,'Already imported')
    assert.equal(duplicate.results.identical,13)
    const changed = autoRows.map((row,i)=>i===0
      ? {...row,document:{...row.document,warnings:['Different source details']}} : row)
    await assert.rejects(automate('7',changed),{code:'PT409'})
    const conflict = await automate('9',changed)
    assert.equal(conflict.status,'Needs Admin Review')
    assert.deepEqual(conflict.results,{ source:'DRB automation', imported:0, identical:12, conflicts:1, 'sites for review':'1508-Mesquite' })
    await login(admin)
    const history = (await db.query("select public.pos_import_center_report('2026-11-22','2026-11-22')->'history' j")).rows[0].j
    assert.equal(history.length,4)
    assert.equal(history.filter(entry=>entry.state==='Saved').length,1)
    assert.ok(history.every(entry=>entry.results.source==='DRB automation'))
    await db.exec('reset role')
    const counts = await db.query("select count(*)::int n,max(revision) revision from pos_import_private.current_records where business_date='2026-11-22'")
    assert.deepEqual(counts.rows[0],{n:13,revision:1})
    await login(admin)
    const mixedDate = '2026-11-21'
    const old = { ...payload, p_day:mixedDate, p_sha:'a3'.repeat(32) }
    assert.equal((await save('gsr','manual.xlsx',old)).status,'Saved')
    await assert.rejects(automate('5'),{code:'42501'})
    await db.exec("reset role; set role anon; select set_config('request.jwt.claim.sub','',false)")
    const mixed = (await db.query('select public.pos_drb_automation_save($1,$2,$3,$4,$5) j',
      [token, 'mixed.xlsx', 'b3'.repeat(32), mixedDate, JSON.stringify(autoRows)])).rows[0].j
    assert.equal(mixed.status,'Needs Admin Review')
    assert.equal(mixed.results.imported,12)
    assert.equal(mixed.results.conflicts,1)
    await db.exec('reset role')
    assert.equal((await db.query("select max(revision) n from pos_import_private.current_records where business_date='2026-11-21'")).rows[0].n,1)
    await db.exec("update pos_import_private.drb_automation_credentials set revoked_at=now(); set role anon")
    await assert.rejects(automate('7'),{code:'42501'})

    // Reproduce each original rejection independently before installing the catalog.
    const forney = '00000000-0000-4000-8000-000000000031'
    const jackson = '00000000-0000-4000-8000-000000000032'
    const newDate = '2026-12-01'
    await db.exec('reset role')
    await db.query("insert into public.locations values ($1,'1517-Forney',false,'Forney','America/Chicago'),($2,'1532-Jackson',false,'Jackson','America/Chicago')", [forney,jackson])
    const seller = '00000000-0000-4000-8000-000000000033'
    await db.query("insert into public.employees values ($1,$2,'Sample Seller',true)",[seller,jackson])
    await db.query("insert into membership_private.aliases(location_id,employee_id,kind,identifier,starts,actor) values ($1,$2,'username','employee','2026-11-01',$3)",[jackson,seller,admin])
    await login(admin)
    const mixedActivity = { system: 'Micrologic', start: newDate, end: newDate, sha: '61'.repeat(32),
      events: [{ site:'1532',date:newDate,ticket:'JACK1',activity:'new',product:'Fam Best Wash Unlimited 22',tier:null,greeter:'employee' }],
      snapshots: [{ site:'1517',date:newDate,activity:'decline',product:'zGood Unlimited',count:1 }] }
    await assert.rejects(previewThreeMonths({ ...mixedActivity, events: [] }), /Invalid membership activity snapshot/)
    await assert.rejects(previewThreeMonths({ ...mixedActivity, snapshots: [] }), /Invalid sanitized membership event/)

    await db.exec('reset role')
    await db.exec(await migration('20261203142058_pos_product_catalog.sql'))
    assert.deepEqual((await db.query(`select count(*)::int as count, bool_and(c.tier=membership_private.tier(c.system,c.product)) as matches
      from membership_private.product_catalog c`)).rows[0], { count:34, matches:true })
    const setTier = (system, product, tier) => db.query('select public.pos_membership_set_product_tier($1,$2,$3)', [system,product,tier])
    const lookup = (system, products) => db.query('select public.pos_membership_product_tiers($1,$2) j',[system,products]).then(r=>r.rows[0].j)
    await login(store)
    await assert.rejects(setTier('Micrologic','Unknown','best'), { code:'42501' })
    await assert.rejects(lookup('DRB',['unl police special']), { code:'42501' })
    await login(admin)
    const unclassified = await previewThreeMonths(mixedActivity)
    assert.equal(unclassified.rows[0].activity,'new')
    assert.equal(unclassified.rows[0].attribution,'no-credit')
    assert.equal(unclassified.snapshots[0].quantity,1)
    const reviewed = { ...mixedActivity,
      events:mixedActivity.events.map((row,i)=>({...row,expectedRevision:unclassified.rows[i].expectedRevision})),
      snapshots:mixedActivity.snapshots.map((row,i)=>({...row,expectedBatch:unclassified.snapshots[i].expectedBatch})) }
    assert.equal((await save('mla-activity','review.xlsx',reviewed)).status,'Saved')
    assert.equal((await save('mla-activity','review.xlsx',reviewed)).status,'Already imported')
    await setTier('Micrologic',' Fam Best Wash Unlimited 22 ','best')
    await setTier('DRB','New Wash Product','non-tier')
    assert.deepEqual(await lookup('Micrologic',['fam best wash unlimited 22','zGood Unlimited']), {'fam best wash unlimited 22':'best'})
    assert.deepEqual(await lookup('DRB',['NEW WASH PRODUCT','Unl Police Special']), {'new wash product':'non-tier','unl police special':'non-tier'})
    await assert.rejects(previewThreeMonths(mixedActivity), /Invalid sanitized membership event/)
    const classified = await previewThreeMonths({ ...mixedActivity, events:[{ ...mixedActivity.events[0],tier:'best' }] })
    assert.equal(classified.rows[0].action,'correction')
    assert.equal(classified.rows[0].activity,'new')
    assert.equal(classified.rows[0].attribution,'matched')
    const grace = { ...mixedActivity, events:[{ ...mixedActivity.events[0],ticket:'JACK2',activity:'grace',tier:'best' }] }
    assert.equal((await previewThreeMonths(grace)).rows[0].attribution,'no-credit')
    await db.exec('reset role')
    const frozen = (await db.query(`select r.source->>'tier' tier,r.attribution from membership_private.revisions r
      join membership_private.events e on e.id=r.event_id where e.ticket='JACK1'`)).rows
    assert.deepEqual(frozen,[{tier:null,attribution:'no-credit'}])
    await db.exec(`alter table public.locations add column market text;
      create function configuration_private.is_super_admin(uuid) returns boolean language sql stable as $$select false$$;`)
    await db.exec(await migration('20261203232239_leadership_workspace.sql'))
    await db.exec(await migration('20261204120000_pos_report_receipts.sql'))
    assert.equal((await db.query('select count(*)::int n from leadership_private.entries')).rows[0].n, 0)
    const saveDrb = (request, sites) => db.query('select public.pos_import_center_save_drb($1,$2,$3) j',
      ['attested.xlsx', JSON.stringify(request), sites]).then(r => r.rows[0].j)
    const received = { ...sales, end: '2026-11-25', sha: '9'.repeat(64), events: [{
      ...drbEvent, ticket: '12348', activity: 'regular', identifier: '6789', legalName: null,
    }] }
    await login(otherAdmin)
    assert.deepEqual((await read()).drb_receipts, [])
    await assert.rejects(saveDrb(received, ['1518']), { code: '42501' })
    await login(admin)
    assert.deepEqual((await read()).drb_receipts, [])
    await assert.rejects(saveDrb(received, ['1516']), { code: '22023' })
    await assert.rejects(saveDrb(received, ['1518','1518']), { code: '22023' })
    await assert.rejects(saveDrb(received, ['1518','1512']), { code: '22023' })
    const stale = { ...received, sha: '8'.repeat(64), events: [{ ...received.events[0], expectedRevision: 9 }] }
    assert.equal((await saveDrb(stale, ['1518'])).status, 'Import Failed')
    assert.deepEqual((await read()).drb_receipts, [])
    assert.deepEqual(await saveDrb(received, ['1518']), {
      status: 'Saved', conflict: false, results: { transactions: 1, 'site-days confirmed': 3 },
    })
    assert.equal((await saveDrb(received, ['1518','1516'])).status, 'Already imported')
    const afterReceipt = await read()
    assert.deepEqual(afterReceipt.drb_receipts.map(row => [row.location_id, row.day, row.source_rows]), [
      [drb, day, 0], [drb, '2026-11-24', 0], [drb, '2026-11-25', 1],
    ])
    assert.deepEqual(afterReceipt.drb_sales, [{ location_id: drb, day: '2026-11-25', saved: 2 }])
    assert.ok(afterReceipt.history.some(row => row.file_name === 'attested.xlsx' && row.state === 'Saved'))
    await assert.rejects(db.query('select * from pos_import_private.drb_report_receipts'), { code: '42501' })

    const zeroDrb = { ...received, start: '2026-11-27', end: '2026-11-27', sha: 'a1'.repeat(32), events: [] }
    assert.equal((await saveDrb(zeroDrb, ['1516'])).status, 'Saved')
    const zeroCommission = { ...commission, start: '2026-11-27', end: '2026-11-27', sha: 'a0'.repeat(32), details: [] }
    assert.deepEqual(await save('mla-commissions', 'zero-units.xlsx', zeroCommission), {
      status: 'Saved', conflict: false, results: { 'signup units': 0, credited: 0, 'superseded prior report': false },
    })
    const zeroReport = (await db.query("select public.pos_import_center_coverage_report('2026-11-27','2026-11-27') j")).rows[0].j
    assert.equal(zeroReport.commission_periods[0].units, 0)
    assert.deepEqual(zeroReport.drb_receipts.map(row => [row.day, row.source_rows]), [['2026-11-27', 0]])
    assert.deepEqual(zeroReport.drb_sales, [])
    assert.deepEqual(zeroReport.coverage.find(row => row.kind === 'mla-commissions' && row.location_id === mla).ranges,
      [{ start: '2026-11-27', end: '2026-11-27' }])
    await db.exec('reset role')
    assert.equal((await db.query(`select count(*)::int n from membership_private.commission_signups d
      join membership_private.commission_reports r on r.id=d.report_id where r.sha=$1`, [zeroCommission.sha])).rows[0].n, 0)

    await db.exec(await migration('20261204184000_micrologic_import_exceptions.sql'))
    const confirmZero = (site, date, reason) => db.query(
      'select public.pos_import_center_confirm_mla_zero($1,$2,$3) confirmed', [site, date, reason],
    ).then(result => result.rows[0].confirmed)
    for (const id of [store, otherAdmin]) {
      await login(id)
      await assert.rejects(confirmZero(mla, day, 'Checked source'), { code: '42501' })
    }
    await login(admin)
    await assert.rejects(confirmZero(drb, day, 'Checked source'), { code: '22023' })
    await assert.rejects(confirmZero(mla, '2099-01-01', 'Checked source'), { code: '22023' })
    await assert.rejects(confirmZero(mla, day, '   '), { code: '22023' })
    await assert.rejects(confirmZero(mla, day, 'Checked source'), /Saved Unlimited Detailed activity/)
    const zeroDay = '2026-11-26'
    assert.equal(await confirmZero(mla, zeroDay, 'Checked source'), true)
    assert.equal(await confirmZero(mla, zeroDay, 'Changed evidence'), false)
    assert.deepEqual((await read()).mla_zero.map(row => [row.location_id, row.day, row.evidence, row.superseded]),
      [[mla, zeroDay, 'Checked source', false]])
    await assert.rejects(db.query('select * from pos_import_private.mla_zero_activity'), { code: '42501' })
    assert.equal((await save('mla-commissions', 'retry.xlsx', zeroCommission)).status, 'Already imported')

    const laterActivity = { ...activity, sha: 'a4'.repeat(32), start: zeroDay, end: zeroDay,
      events: [{ ...resolved, date: zeroDay, ticket: 'AFTER-ZERO' }] }
    assert.equal((await save('mla-activity', 'later-activity.xlsx', laterActivity)).status, 'Saved')
    assert.equal((await read()).mla_zero[0].superseded, true)

    const signed = { ...commission, site: '1532', start: '2026-11-28', end: '2026-11-29', sha: 'a2'.repeat(32), details: [
      { username: 'kiosk1', product: '', quantity: 1 },
      { username: 'kiosk2', product: 'Better Wash Unlimited Sign Up', quantity: 18, refund_quantity: 1 },
      { username: 'employee', product: 'Best Wash Unlimited Sign Up', quantity: 51 },
      { username: 'employee', product: '', quantity: 1 },
    ] }
    const signedPreview = (await db.query("select public.pos_membership_commissions('preview',$1) j",
      [JSON.stringify(signed)])).rows[0].j
    assert.equal(signedPreview.users.reduce((sum, row) => sum + row.gross, 0), 71)
    assert.equal(signedPreview.users.reduce((sum, row) => sum + row.refunds, 0), 1)
    assert.equal(signedPreview.users.reduce((sum, row) => sum + row.reported, 0), 70)
    assert.equal(signedPreview.users.filter(row => row.username.startsWith('kiosk')).reduce((sum, row) => sum + row.reported, 0), 18)
    assert.deepEqual(signedPreview.users.map(row => [row.username, row.eligible, row.credited, row.unknown_product]),
      [['employee', 51, 51, 1], ['kiosk1', 0, 0, 0], ['kiosk2', 0, 0, 0]])
    const refundOnly = { ...signed, sha: 'a5'.repeat(32), details: [
      { username: 'employee', product: 'Best Wash Unlimited Sign Up', quantity: 0, refund_quantity: 1 },
    ] }
    const refundPreview = (await db.query("select public.pos_membership_commissions('preview',$1) j",
      [JSON.stringify(refundOnly)])).rows[0].j
    assert.deepEqual(refundPreview.users.map(row => [row.reported, row.eligible, row.credited]), [[-1, 0, 0]])
    assert.equal((await save('mla-commissions', 'signed.xlsx', signed)).status, 'Saved')
    assert.equal((await save('mla-commissions', 'signed.xlsx', signed)).status, 'Already imported')
    await db.exec('reset role')
    assert.deepEqual((await db.query(`select sum(d.quantity)::int gross, sum(d.refund_quantity)::int refunds
      from membership_private.commission_signups d join membership_private.commission_reports r on r.id=d.report_id
      where r.sha=$1`, [signed.sha])).rows, [{ gross: 71, refunds: 1 }])
    assert.deepEqual((await db.query('select actor,evidence from pos_import_private.mla_zero_activity')).rows,
      [{ actor: admin, evidence: 'Checked source' }])
  } finally { await db.close() }
})
