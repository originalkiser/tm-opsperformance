import assert from 'node:assert/strict'
import test from 'node:test'
import { selectFinancialRevenue, summarizeFinancialRevenue } from '../src/utils/financialRevenue.js'
import { buildSitePerformance, summarizeSitePerformance } from '../src/utils/sitePerformance.js'
import { marketPerformanceRows } from '../src/leadership/marketSnapshot.js'

const range = { start: '2026-12-01', end: '2026-12-06' }
const site = { id: 'a', site_code: '1517-Forney', show_budget_tracking: true }
const daily = (day, total_cents, revision = 1) => ({ location_id: 'a', business_date: '2026-12-0' + day, total_cents, revision })
const checkpoint = (end, total, status = 'completed', period_kind = 'mtd', batch_id = end) => ({
  location_id: 'a', month_start: range.start, period_end: '2026-12-0' + end,
  period_kind, status, batch_id, system: 'Micrologic',
  document: { quality: { revenueStatus: 'supported' }, metrics: { total } },
})
const manual = (day, amount, mtd_revenue_actual) => ({
  location_id: 'a', entry_date: '2026-12-0' + (day + 1), yesterday_total_revenue: amount, mtd_revenue_actual,
})

test('compatible financial checkpoints and supported daily rows win over manual revenue without overlap', () => {
  const options = { location: site, range, useBudgetMtd: true,
    checkpoints: [checkpoint(3, 90000), checkpoint(6, 130000, 'provisional'), checkpoint(5, 22000, 'daily', 'daily', 5)],
    records: [daily(1, 70000), daily(3, 50000), daily(4, 0), daily(5, 10000)],
    entries: [manual(1, 0), manual(4, 300), manual(6, 12, 10000)],
  }
  const completed = selectFinancialRevenue(options)
  assert.equal(summarizeFinancialRevenue(completed, 6).revenue, 1132)
  assert.deepEqual(completed.map(part => part.value), [90000, 0, 22000, 1200])
  assert.equal(summarizeFinancialRevenue(completed, 6).coverage.days, 6)
  assert.deepEqual(selectFinancialRevenue({ ...options, includeProvisional: true }).map(part => part.value), [130000])
  const custom = selectFinancialRevenue({ ...options, range: { start: '2026-12-03', end: range.end } })
  assert.deepEqual(custom.map(part => part.value), [50000, 0, 22000, 1200])
})

test('uses newest daily revision, recognizes valid zero and rejects unsupported financial revenue', () => {
  const bad = { ...daily(5, 99999), document: { quality: { revenueStatus: 'unsupported' }, metrics: { total: 99999 } } }
  const parts = selectFinancialRevenue({ location: site, range, records: [daily(4, 5000), daily(4, 0, 2), bad],
    entries: [manual(4, 200), manual(5, 125)] })
  assert.deepEqual(parts.map(part => part.value), [0, 12500])
  const fallback = selectFinancialRevenue({ location: site, range, useBudgetMtd: true, entries: [manual(4, 200, 2500)] })
  assert.equal(summarizeFinancialRevenue(fallback, 6).revenue, 2500)
  assert.equal(summarizeFinancialRevenue(fallback, 6).coverage.days, 4)
})

test('Site Performance and Leadership use the shared selected total rather than manual zeros', () => {
  const goals = ['2026-12-01', '2026-12-02'].map(business_date => ({ location_id: site.id, business_date, total: '500.25' }))
  const payload = { locations: [site], range: { start: range.start, end: '2026-12-02' }, budgetMode: 'daily',
    revenueRecords: [daily(1, 387200), daily(2, 368700)], records: [],
    entries: [manual(2, 0)], logs: [], goals, budgetRows: [] }
  const sites = buildSitePerformance(payload)
  const report = summarizeSitePerformance(sites)
  assert.equal(report.revenue, 7559)
  assert.equal(report.coverage.revenue.days, 2)
  const [meeting] = marketPerformanceRows(sites, payload.range)
  assert.equal(meeting.values.washRevenue, report.revenue)
  assert.equal(meeting.values.comparison, report.comparison)
})
