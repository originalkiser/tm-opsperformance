import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { importCoverage, coverageRows, groupImportDates, importJobReady, inspectImportWorkbook, previewImportWorkbook, readDrbGsrZeroEvidence, saveImportWorkbook, supersededCommissionJobs } from '../src/utils/posImportCenter.js'

async function workbook(name, rows) {
  const book = new ExcelJS.Workbook()
  book.addWorksheet('Report').addRows(rows)
  const bytes = await book.xlsx.writeBuffer()
  return { name, size: bytes.byteLength, arrayBuffer: async () => bytes }
}

test('recognizes spreadsheet content and preserves the MLA printed business date', async () => {
  const file = await workbook('renamed.xlsx', [
    ['TRADEMARKCW'], ['Unlimited Detailed Report'], ['Nov 28, 2026 – Nov 28, 2026 · All Locations'],
    ['Generated · 1 records'], ['New Signups — 1 records'],
    ['Date', 'Store Number', 'Plan Type', 'Ticket Number', 'Cashier', 'Greeter', 'Barcode', 'Name'],
    ['Nov 27, 2026', 'TCWFM', 'Best Wash Unlimited', 'A100', 'cashier', 'greeter', 'private', 'private'],
  ])
  const inspected = await inspectImportWorkbook(file)
  assert.deepEqual(inspected.scope, { kind: 'mla-activity', start: '2026-11-28', end: '2026-11-28' })
  const preview = await previewImportWorkbook({ rpc() { assert.fail('out-of-scope rows must never reach the database') } }, file, [], inspected)
  assert.match(preview.blocked, /No membership activity/)
})

test('commission save retains the server replacement revision and requires explicit approval', async () => {
  const file = await workbook('renamed.xlsx', [
    ['TRADEMARKCW'], ['Sales Commissions'], ['Nov 1, 2026 – Nov 27, 2026 · TCWFM'],
    ['Generated · Type: Summary w. Details · All Goods/Services · Active users only · Pays: All'],
    ['Name', 'Qty (#)'], ['User: test'], ['Category: UNLIMITED SIGNUP'], ['Best Wash Unlimited Sign Up', '12'],
    ['Category Total: UNLIMITED SIGNUP', '12'], ['User Total', '12'], ['GRAND TOTALS:', '12'],
  ])
  const inspected = await inspectImportWorkbook(file)
  const calls = []
  const client = { async rpc(name, args) {
    calls.push({ name, args })
    return name === 'pos_membership_commissions'
      ? { data: { repeat: false, replaces: 'old', users: [{ reported: 12, eligible: 12, credited: 10, unknown_product: 0 }] } }
      : { data: { status: 'Saved' } }
  } }
  const preview = await previewImportWorkbook(client, file, [], inspected)
  const job = { id: 2, file, preview, status: 'Reviewed' }
  assert.equal(preview.request.site, '1512')
  assert.equal(preview.request.end, '2026-11-27')
  assert.equal(preview.replacement, true)
  assert.equal(importJobReady(job), false)
  const shorter = { ...job, id: 1, preview: { ...preview, end: '2026-11-26' } }
  assert.deepEqual([...supersededCommissionJobs([shorter, job])], [1])
  await saveImportWorkbook(client, { ...job, approveReplacement: true })
  assert.equal(calls.at(-1).args.p_payload.expectedReport, 'old')
})

test('coverage detects an interior gap even with a current latest date', () => {
  const start = '2026-11-23', end = '2026-11-27'
  const row = { location_id: 'a', kind: 'gsr', timezone: 'America/Chicago', latest: end,
    ranges: [{ start, end: start }, { start: '2026-11-26', end }] }
  const now = new Date('2026-11-29T00:00:00Z')
  const [behind] = coverageRows({ coverage: [row], failures: [] }, start, end, now)
  assert.equal(behind.status, 'Missing Report')
  assert.deepEqual(groupImportDates(behind.missing), [{ start: '2026-11-24', end: '2026-11-25' }])
  const failure = { kind: 'gsr', locations: ['a'], start: '2026-11-24', end: '2026-11-24' }
  assert.equal(coverageRows({ coverage: [row], failures: [failure] }, start, end, now)[0].status, 'Import Failed')
  assert.equal(coverageRows({ coverage: [{ ...row, ranges: [{ start, end }] }], failures: [failure] }, start, end, now)[0].status, 'Current')
})

test('closures and zero GSR counts preserve historical uncertainty', () => {
  const start = '2026-11-24', end = '2026-11-29'
  const observed = { start: '2026-11-27', end: '2026-11-27' }
  const types = ['gsr', 'drb-membership', 'mla-activity', 'mla-commissions']
  const report = {
    coverage: types.map(kind => ({ location_id: 'a', kind, timezone: 'America/Chicago', latest: observed.end, ranges: [observed] })),
    closures: [{ day: '2026-11-26', location_id: null }, { day: '2026-11-25', location_id: 'a' },
      { day: '2026-11-24', location_id: 'b' }],
    gsr_sales: [{ day: '2026-11-24', location_id: 'a', sales: 0 }, { day: '2026-11-27', location_id: 'a', sales: 4 }],
    drb_sales: [{ day: '2026-11-27', location_id: 'a', saved: 3 }],
    failures: [],
  }
  const rows = coverageRows(report, start, end, new Date('2026-11-30T12:00:00Z'))
  for (const row of rows) assert.deepEqual(row.closed, ['2026-11-25', '2026-11-26'])
  assert.deepEqual(rows[0].missing, ['2026-11-24', '2026-11-28', '2026-11-29'])
  assert.deepEqual(rows[1].missing, [])
  assert.deepEqual(rows[1].covered, ['2026-11-27'])
  assert.deepEqual(rows[1].unverified, ['2026-11-24', '2026-11-28', '2026-11-29'])
  assert.equal(rows[1].reconciliationStatus, null)
  assert.deepEqual(rows[1].differences, [])
  assert.deepEqual(rows[2].unverified, ['2026-11-24', '2026-11-28', '2026-11-29'])
  assert.equal(rows[2].status, 'Unverified')
  assert.deepEqual(rows[2].gsrZero, [start])
  assert.deepEqual(rows[3].missing, ['2026-11-28', '2026-11-29'])
})

test('batch screen saves valid workbooks after an isolated rejection and skips repeated bytes', async () => {
  const { locationHelpHarness } = await import('./helpers/locationHelpHarness.js')
  const { lastCompletedBusinessDate, shiftDate } = await import('../src/utils/budgetRevenue.js')
  const { importTypes } = await import('../src/utils/posImportCenter.js')
  const { currentProvisionalCheckpoints, readPosMtd } = await import('../src/utils/posMtd.js')
  const seen = [], saved = []
  const h = locationHelpHarness('pages/PosImportCenter', {
    useSitePerformanceDvt: () => ({}), DrbSoldEligibility: () => null,
    ReportInformation: ({ children }) => children,
    useAuth: () => ({ profile: { id: 'admin', role: 'admin', is_active: true }, locations: [] }),
    NavBar: () => null, Link: () => null, POS_START: '2026-11-01', lastCompletedBusinessDate, shiftDate,
    importCoverage, groupImportDates, importJobReady, importTypes, readDrbGsrZeroEvidence, supersededCommissionJobs, currentProvisionalCheckpoints, readPosMtd,
    supabase: { rpc: async () => ({ data: { coverage: [], failures: [], history: [], reviewer: true } }) },
    inspectImportWorkbook: async file => { seen.push(file.name); return { sha: file.digest } },
    previewImportWorkbook: async () => ({ kind: 'gsr', start: '2026-11-23', end: '2026-11-23', count: 1 }),
    saveImportWorkbook: async (_, job) => {
      saved.push(job.file.name)
      if (job.file.name === 'first.xlsx') throw new Error('Fixture rejection')
      return { status: 'Saved' }
    },
  })
  const target = { files: [
    { name: 'first.xlsx', digest: '1' }, { name: 'duplicate.xlsx', digest: '1' }, { name: 'valid.xlsx', digest: '2' },
  ], value: '' }
  h.find(n => n.type === 'input' && n.props.multiple).props.onChange({ currentTarget: target })
  await h.flush()
  assert.deepEqual(seen, ['first.xlsx', 'duplicate.xlsx', 'valid.xlsx'])
  const button = h.find(n => n.type === 'button' && n.props.children?.[0] === 'Save eligible workbooks (')
  assert.equal(button.props.children[1], 2)
  await button.props.onClick()
  await h.flush()
  assert.deepEqual(saved, ['first.xlsx', 'valid.xlsx'])
  assert.ok(h.find(n => n.props.job?.status === 'Import Failed' && n.props.job.error === 'Fixture rejection'))
  h.unmount()
})

test('Mesquite and Allen regular rows establish coverage independently of GSR reconciliation', () => {
  const cases = [
    ['1508', '2026-11-17', 4, 3], ['1508', '2026-11-23', 1, 1], ['1508', '2026-11-24', 2, 2],
    ['1511', '2026-11-16', 5, 4], ['1511', '2026-11-22', 5, 3], ['1511', '2026-11-23', 4, 3],
  ]
  for (const [location_id, day, expected, saved] of cases) {
    const [row] = coverageRows({
      coverage: [{ location_id, kind: 'drb-membership', timezone: 'America/Chicago', ranges: [{ start: day, end: day }] }],
      gsr_sales: [{ location_id, day, sales: expected }],
      drb_sales: [{ location_id, day, saved }],
    }, day, day, new Date('2026-12-04T12:00:00Z'))
    assert.equal(row.status, 'Current')
    assert.deepEqual(row.covered, [day])
    assert.equal(row.reconciliationStatus, null)
  }
})

test('Plano historical omissions stay unverified and attested zero days establish receipt', () => {
  const location_id = '1516', start = '2026-12-01', end = '2026-12-02'
  const report = {
    coverage: [{ location_id, kind: 'drb-membership', timezone: 'America/Chicago', ranges: [] }],
    history: [{ locations: ['1508', '1511'], starts: '2026-11-29', ends: end, state: 'Saved' }],
    gsr_sales: [start, end].map(day => ({ location_id, day, sales: 2 })),
  }
  const now = new Date('2026-12-04T12:00:00Z')
  assert.equal(coverageRows(report, start, end, now)[0].status, 'Attribution coverage not verified')
  assert.equal(coverageRows({ ...report, drb_tracked_from: { [location_id]: start } }, start, end, now)[0].status, 'Attribution coverage not verified')
  const [confirmed] = coverageRows({
    ...report, drb_receipts: [{ location_id, day: start, source_rows: 0 }],
  }, start, start, now)
  assert.equal(confirmed.status, 'Confirmed Zero Activity')
  assert.equal(confirmed.reconciliationStatus, null)
})

test('DRB review identifies omitted Plano and sends only explicitly confirmed coverage locations', async () => {
  const file = await workbook('validated.xlsx', [
    ['SITENUMBER', 'LOGDATE', 'SALEID', 'ITEM_NAME', 'CUST_ALTPHONE', 'COMMISSION', 'Legal Name'],
    ['1508', '2026-12-01', '100', 'Unl. Best Sld', '1234', '0', ''],
  ])
  const calls = []
  const client = { async rpc(name, args) {
    calls.push({ name, args })
    if (name === 'pos_membership_product_tiers') return { data: { 'unl. best sld': 'best' } }
    if (name === 'pos_membership_import') return { data: { rows: [{ site: '1508', ticket: '100', expectedRevision: 0 }], snapshots: [] } }
    if (name === 'pos_import_center_seen') return { data: false }
    return { data: { status: 'Saved' } }
  } }
  const locations = ['1508-Mesquite', '1516-Plano', '1512-Fort Mohave'].map(site_code => ({ site_code }))
  const inspected = await inspectImportWorkbook(file)
  const preview = await previewImportWorkbook(client, file, locations, inspected, { end: '2026-12-02' })
  assert.equal(preview.request.externallyValidated, false)
  assert.deepEqual(preview.availableSites, ['1508', '1516'])
  assert.deepEqual(preview.sites, ['1508'])
  const job = { file, preview, status: 'Reviewed' }
  assert.equal(importJobReady(job), false)
  assert.equal(importJobReady({ ...job, confirmCoverage: true, selectedSites: ['1516'] }), false)
  await saveImportWorkbook(client, { ...job, confirmCoverage: true })
  assert.equal(calls.at(-1).name, 'pos_import_center_save_drb')
  assert.deepEqual(calls.at(-1).args.p_sites, ['1508'])
  assert.equal(calls.at(-1).args.p_payload.end, '2026-12-02')
  assert.equal(calls.at(-1).args.p_payload.externallyValidated, true)
})

test('Dunedin and Cape Girardeau zero-unit commissions keep the printed period and require replacement approval', async () => {
  for (const [store, site, gsr] of [['TCWBR', '1528', 5], ['TCWBLO', '1531', 0]]) {
    const day = '2026-11-28'
    const file = await workbook('downloaded December 3.xlsx', [
      ['TRADEMARKCW'], ['Sales Commissions'], [`Nov 28, 2026 – Nov 28, 2026 · ${store}`],
      ['Generated Dec 03, 2026 · Type: Summary w. Details · All Goods/Services · Active users only · Pays: All'],
      ['Name', 'Qty (#)'], ['User: test'], ['Category: UNGROUPED'], ['Basic', '2'], ['User Total', '2'], ['GRAND TOTALS:', '2'],
    ])
    const calls = []
    const client = { async rpc(name, args) {
      calls.push({ name, args })
      return { data: name === 'pos_membership_commissions'
        ? { repeat: false, replaces: 'prior', users: [] } : { status: 'Saved' } }
    } }
    const inspected = await inspectImportWorkbook(file)
    const preview = await previewImportWorkbook(client, file, [], inspected, { start: '2026-12-03', end: '2026-12-03' })
    const job = { file, preview, status: 'Reviewed' }
    assert.equal(preview.count, 0)
    assert.equal(importJobReady(job), false)
    await saveImportWorkbook(client, { ...job, approveReplacement: true })
    const payload = calls.at(-1).args.p_payload
    assert.deepEqual([payload.site, payload.start, payload.end, payload.details, payload.expectedReport], [site, day, day, [], 'prior'])

    const row = { location_id: site, kind: 'mla-commissions', timezone: 'America/Chicago', ranges: [] }
    const gsr_sales = [{ location_id: site, day, sales: gsr }]
    const now = new Date('2026-12-04T12:00:00Z')
    const [unreceived] = coverageRows({ coverage: [row], gsr_sales }, day, day, now)
    assert.equal(unreceived.status, gsr ? 'Missing Report' : 'Unverified')
    const [received] = coverageRows({
      coverage: [{ ...row, ranges: [{ start: day, end: day }] }], gsr_sales,
      commission_periods: [{ location_id: site, starts: day, ends: day, units: 0 }],
    }, day, day, now)
    assert.equal(received.status, 'Confirmed Zero Activity')
    assert.equal(received.reconciliationStatus, gsr ? 'Needs Reconciliation' : null)
  }
})

test('Unlimited Detailed confirmation applies only to its exact site and day', () => {
  const jackson = '1532', cape = '1531', day = '2026-11-29'
  const now = new Date('2026-12-04T12:00:00Z')
  const activity = location_id => ({ location_id, kind: 'mla-activity', timezone: 'America/Chicago', ranges: [] })
  const report = {
    coverage: [activity(jackson), activity(cape), { ...activity(cape), kind: 'mla-commissions' }],
    mla_zero: [{ location_id: cape, day, superseded: false }],
    gsr_sales: [{ location_id: cape, day, sales: 1 }],
  }
  const [unverified, confirmed, commissions] = coverageRows(report, day, day, now)
  assert.equal(unverified.status, 'Unverified')
  assert.equal(confirmed.status, 'Confirmed Zero Activity')
  assert.equal(confirmed.reconciliationStatus, 'Needs Reconciliation')
  assert.equal(commissions.status, 'Missing Report')
  const [offset] = coverageRows({
    coverage: [{ ...activity(cape), kind: 'mla-commissions', ranges: [{ start: day, end: day }] }],
    commission_periods: [{ location_id: cape, starts: day, ends: day, units: 0, gross: 1, refunds: 1 }],
  }, day, day, now)
  assert.equal(offset.status, 'Current')
})


test('bulk reconciliation accepts explicit validated ARM zeros independently of attribution totals and without inferring receipts', async () => {
  const day = '2026-12-01'
  const sites = ['explicit-a', 'explicit-b', 'no-arm-section', 'conflict', 'net-zero', 'incomplete']
  const coverage = sites.map(location_id => ({ location_id, kind: 'drb-membership', timezone: 'America/Chicago', ranges: [] }))
  const report = { reviewer: true, coverage, gsr_sales: sites.map(location_id => ({ location_id, day, sales: 0 })),
    drb_sales: [{ location_id: 'conflict', day, saved: 2 }] }
  const saved = (location_id, quantities, validation = 'validated') => ({ location_id, business_date: day, system: 'DRB',
    validation, document: { metrics: { memberships: 0 }, sources: { memberships: quantities.map(quantity => ({ quantity })) } } })
  const calls = []
  const client = { async rpc(name, args) {
    calls.push([name, args])
    return { data: [saved('explicit-a', [0]), saved('explicit-b', [0]), saved('no-arm-section', []),
      saved('conflict', [0]), saved('net-zero', [1, -1]), saved('incomplete', [0], 'incomplete')] }
  } }
  const drb_gsr_zero = await readDrbGsrZeroEvidence(client, report, day, day)
  const rows = coverageRows({ ...report, drb_gsr_zero }, day, day, new Date('2026-12-04T12:00:00Z'))
  assert.deepEqual(calls, [['pos_daily_report', { p_start: day, p_end: day, p_offset: 0 }]])
  assert.deepEqual(rows.map(row => row.reconciledZeros.length), [1, 1, 0, 1, 0, 0])
  assert.deepEqual(rows.slice(0, 2).map(row => row.status), ['No sales per GSR', 'No sales per GSR'])
  assert.deepEqual(rows.slice(2).map(row => row.status), ['Attribution coverage not verified', 'No sales per GSR', 'Attribution coverage not verified', 'Attribution coverage not verified'])
  assert.deepEqual(rows[3].differences, [])
  const [receiptConflict] = coverageRows({ ...report, coverage: [coverage[3]], drb_gsr_zero,
    drb_receipts: [{ location_id: 'conflict', day, source_rows: 1 }] }, day, day, new Date('2026-12-04T12:00:00Z'))
  assert.equal(receiptConflict.status, 'Current')
  assert.deepEqual(receiptConflict.workbookCovered, [day])
  assert.deepEqual(rows[3].workbookCovered, [])
  const [failed] = coverageRows({ ...report, coverage: [coverage[0]], drb_gsr_zero,
    failures: [{ kind: 'drb-membership', locations: ['explicit-a'], start: day, end: day }] },
  day, day, new Date('2026-12-04T12:00:00Z'))
  assert.equal(failed.status, 'Import Failed')
  assert.deepEqual(failed.reconciledZeros, [day])
  assert.deepEqual(receiptConflict.differences, [{ start: day, end: day, saved: 2, receiptRows: 1 }])
  assert.equal(report.drb_receipts, undefined)
  assert.deepEqual(await readDrbGsrZeroEvidence(client, { ...report, reviewer: false }, day, day), [])
  assert.equal(calls.length, 1)
})

test('DVT cutover removes routine GSR requirements and retains source-specific coverage', () => {
  const day = '2026-12-02'
  const scope = { location_id: 'site', timezone: 'America/Chicago', ranges: [] }
  const report = {
    coverage: ['gsr', 'drb-membership', 'mla-commissions', 'mla-activity'].map(kind => ({ ...scope, kind })),
    gsr_sales: [{ location_id: 'site', day, sales: 0 }],
    drb_gsr_zero: [{ location_id: 'site', day }],
    drb_receipts: [{ location_id: 'site', day, source_rows: 2 }],
    drb_sales: [{ location_id: 'site', day, saved: 1 }],
  }
  const now = new Date('2026-12-04T12:00:00Z')
  const [gsr, drb, commissions, activity] = coverageRows(report, day, day, now, { dvtCutover: day })
  assert.equal(gsr.status, 'Historical Import Only')
  assert.deepEqual(gsr.missing, [])
  assert.equal(drb.reconciliationStatus, 'Needs Reconciliation')
  assert.deepEqual(drb.zeroActivity, [])
  assert.equal(commissions.status, 'Missing Report')
  assert.equal(activity.status, 'Unverified')
  assert.equal(coverageRows(report, day, day, now)[0].status, 'Missing Report')
})

test('default coverage omits retired Daily GSR for all sites without masking active gaps or changing history', () => {
  const now = new Date('2026-12-16T13:00:00Z')
  const start = '2026-12-09', end = '2026-12-15'
  const report = {
    coverage: ['gsr', 'gsr', 'mla-activity', 'mla-commissions', 'drb-membership'].map((kind, i) => ({
      kind, location_id: i === 0 || i === 4 ? '1511' : '1512', timezone: 'America/Chicago', ranges: [],
    })),
    history: [{ kind: 'gsr', locations: ['1511'] }],
  }
  const original = structuredClone(report)
  for (const options of [{}, { cutover: '2026-12-10', dvtCutover: null },
    { cutover: '2026-12-10', dvtCutover: '2026-12-10' }]) {
    const rows = importCoverage(report, start, end, now, options)
    assert.deepEqual(rows.map(row => row.kind), ['mla-activity', 'mla-commissions', 'drb-membership'])
    assert.ok(rows[0].unverified.includes('2026-12-11'))
    assert.ok(rows[1].missing.includes(end))
    assert.ok(rows[2].unverified.includes(end))
    const history = { ...options, type: 'gsr', site: '1512' }
    const prior = importCoverage(report, start, end, now, history)
    assert.equal(prior.length, 1)
    assert.equal(prior[0].location_id, '1512')
    assert.deepEqual(prior[0].missing, [start])
    assert.deepEqual(importCoverage(report, '2026-12-10', end, now, history), [])
  }
  assert.deepEqual(report, original)
})

test('automatic DRB changes need one confirmation and never clear a separate manual review', async () => {
  const file = await workbook('daily.xlsx', [
    ['SITENUMBER','LOGDATE','SALEID','ITEM_NAME','CUST_ALTPHONE','COMMISSION','Legal Name'],
    ...['100','101'].map(ticket => ['1508','2026-12-18',ticket,'Unl. Best Sld','1234','5','']),
  ])
  const inspected = await inspectImportWorkbook(file)
  for (const mixed of [false,true]) {
    const client = { async rpc(name, args) {
      if (name === 'pos_membership_product_tiers') return { data: { 'unl. best sld': 'best' } }
      if (name === 'pos_import_center_seen') return { data: false }
      assert.equal(args.p_action, 'preview')
      assert.equal(args.p_payload.externallyValidated, false)
      return { data: { snapshots: [], rows: args.p_payload.events.map((event, i) => ({
        ...event, previousActivity: 'new', action: 'correction', expectedRevision: 1, routineDrb: event.blankDrbName && !(mixed && i),
      })) } }
    } }
    const preview = await previewImportWorkbook(client, file, [{ site_code: '1508' }], inspected)
    assert.equal(preview.routineChanges.length, mixed ? 1 : 2)
    assert.equal(preview.changes.length, mixed ? 1 : 0)
    const job = { file, preview, status: 'Reviewed', confirmCoverage: true }
    assert.equal(importJobReady(job), !mixed)
    assert.equal(importJobReady({ ...job, reason: 'Source amount corrected' }), true)
  }
})
