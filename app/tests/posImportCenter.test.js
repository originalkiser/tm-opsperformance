import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { coverageRows, groupImportDates, importJobReady, inspectImportWorkbook, previewImportWorkbook, saveImportWorkbook, supersededCommissionJobs } from '../src/utils/posImportCenter.js'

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
  assert.equal(behind.status, 'Behind')
  assert.deepEqual(groupImportDates(behind.missing), [{ start: '2026-11-24', end: '2026-11-25' }])
  const failure = { kind: 'gsr', locations: ['a'], start: '2026-11-24', end: '2026-11-24' }
  assert.equal(coverageRows({ coverage: [row], failures: [failure] }, start, end, now)[0].status, 'Import Failed')
  assert.equal(coverageRows({ coverage: [{ ...row, ranges: [{ start, end }] }], failures: [failure] }, start, end, now)[0].status, 'Current')
})

test('closures and GSR zero sales waive expected reports without certifying MLA activity', () => {
  const start = '2026-11-24', end = '2026-11-29'
  const observed = { start: '2026-11-27', end: '2026-11-27' }
  const types = ['gsr', 'drb-membership', 'mla-activity', 'mla-commissions']
  const report = {
    coverage: types.map(kind => ({ location_id: 'a', kind, timezone: 'America/Chicago', latest: observed.end, ranges: [observed] })),
    closures: [{ day: '2026-11-26', location_id: null }, { day: '2026-11-25', location_id: 'a' },
      { day: '2026-11-24', location_id: 'b' }],
    gsr_sales: [{ day: '2026-11-24', location_id: 'a', sales: 0 }, { day: '2026-11-27', location_id: 'a', sales: 4 }],
    new_sales: [{ day: '2026-11-28', location_id: 'a' }],
    failures: [],
  }
  const rows = coverageRows(report, start, end, new Date('2026-11-30T12:00:00Z'))
  for (const row of rows) assert.deepEqual(row.closed, ['2026-11-25', '2026-11-26'])
  assert.deepEqual(rows[0].missing, ['2026-11-24', '2026-11-28', '2026-11-29'])
  assert.deepEqual(rows[1].missing, ['2026-11-27']) // Existing reactivation/activity is not a new sale.
  assert.deepEqual(rows[1].unverified, ['2026-11-29'])
  assert.deepEqual(rows[2].unverified, ['2026-11-24', '2026-11-28', '2026-11-29'])
  assert.equal(rows[2].status, 'Unverified')
  assert.deepEqual(rows[2].zeroSales, [start])
  assert.deepEqual(rows[3].missing, ['2026-11-28', '2026-11-29'])
})

test('batch screen saves valid workbooks after an isolated rejection and skips repeated bytes', async () => {
  const { locationHelpHarness } = await import('./helpers/locationHelpHarness.js')
  const { lastCompletedBusinessDate, shiftDate } = await import('../src/utils/budgetRevenue.js')
  const { importTypes } = await import('../src/utils/posImportCenter.js')
  const seen = [], saved = []
  const h = locationHelpHarness('pages/PosImportCenter', {
    useAuth: () => ({ profile: { id: 'admin', role: 'admin', is_active: true }, locations: [] }),
    NavBar: () => null, Link: () => null, POS_START: '2026-11-01', lastCompletedBusinessDate, shiftDate,
    coverageRows, groupImportDates, importJobReady, importTypes, supersededCommissionJobs,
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
