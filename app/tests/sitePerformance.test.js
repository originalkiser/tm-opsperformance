import { completedReportRange } from '../src/utils/completedReportRange.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSitePerformance, summarizeSitePerformance } from '../src/utils/sitePerformance.js'
import { SITE_PREFERENCE_COLUMNS, filterRows, compareRows } from '../src/utils/performanceColumns.js'

const start = '2026-11-29'
const end = '2026-11-30'
const locations = [{ id: 'a', name: 'East', market: 'East' }, { id: 'b', name: 'West', market: 'West' }]
const countFields = { washes: 10, redemptions: 4, basic: 0, good: 1, better: 1, best: 0 }
const budgetEntry = (id, date, dollars) => Object.fromEntries([
  ['location_id', id], ['entry_date', date], ['yesterday_total_revenue', dollars], ['current_reviews', 8],
  ...Object.entries(countFields).map(([key, value]) => ['yesterday_' + key, value]),
])
const pos = (id, business_date, overrides = {}, revenueStatus = 'supported') => ({
  location_id: id, business_date, validation: 'validated', financial_status: 'reconciled',
  document: { quality: { revenueStatus, nonTierSold: 1, nonTierRedeemed: 1 },
    metrics: { total: 20000, member: 15000, retail: 5000, washes: 20, redemptions: 10, opportunities: 8,
      memberships: 5, premiumSold: 3, premiumRetail: 4, eligibleRetail: 7, premiumRedeemed: 6, unclassifiedSold: 0,
      unclassifiedRedeemed: 0, ...overrides } },
})
const dailyLog = (id, log_date) => ({ location_id: id, log_date, time_slot: '23:59',
  total_washes: 99, member_washes: 33, memberships_sold: 4, opportunities: 66, google_reviews: 99, better: 1, best: 1 })

function fixture() {
  return {
    locations, range: { start, end }, budgetRows: [],
    records: [pos('a', start), pos('a', end, { washes: null, memberships: 0, premiumSold: 0 }, 'unsupported')],
    entries: [budgetEntry('a', '2026-11-30', 500), budgetEntry('a', '2026-12-01', 100),
      budgetEntry('a', '2026-12-02', 9000)],
    logs: [dailyLog('a', start), dailyLog('a', end), dailyLog('b', end)],
    goals: [start, end].map(business_date => ({ location_id: 'a', business_date, total: '125.00' })),
  }
}

test('selects supported POS values including zero, fills gaps once and includes the closing morning', () => {
  const [site, other] = buildSitePerformance(fixture())
  const actual = summarizeSitePerformance([site])
  assert.equal(actual.revenue, 300)
  assert.equal(actual.retailRevenue, 50)
  assert.equal(actual.memberRevenue, 150)
  assert.equal(actual.tw, 30)
  assert.equal(actual.mw, 20)
  assert.equal(actual.ms, 5)
  assert.equal(actual.opp, 16)
  assert.equal(actual.conversion, 5 / 16)
  assert.equal(actual.retailMix, 4 / 7)
  assert.equal(actual.redeemMix, 12 / 18)
  assert.equal(actual.gr, 198)
  assert.equal(actual.reviewSnapshot, 8)
  assert.equal(site.reviewThrough, end)
  assert.equal(actual.target, 250)
  assert.equal(actual.comparison, 0.2)
  assert.equal(actual.rpc, 10)
  assert.deepEqual(actual.coverage.revenue, { days: 2, expected: 2, sources: ['POS', 'Budget Tracker'] })
  assert.deepEqual(actual.coverage.memberRevenue, { days: 1, expected: 2, sources: ['POS'] })
  const network = summarizeSitePerformance([site, other])
  assert.equal(network.tw, 129)
  assert.equal(network.rpc, null)
  assert.equal(network.comparison, null)
})

test('a cumulative fallback never overlaps a supported POS metric', () => {
  const entry = { ...budgetEntry('a', '2026-12-01', 100),
    ...Object.fromEntries(Object.entries(countFields).map(([key, value]) => ['mtd_' + key, value * 10])) }
  const data = fixture()
  data.locations = [locations[0]]
  data.range = { start: '2026-11-01', end }
  data.records = [pos('a', end, { redemptions: null })]
  data.entries = [entry]
  data.budgetRows = [{ loc: locations[0], entry, rev: { reported: { amount: 1000, throughDate: end } } }]
  const [site] = buildSitePerformance(data)
  const result = summarizeSitePerformance([site])
  assert.equal(result.tw, 119)
  assert.equal(result.mw, 40)
  assert.equal(result.revenue, 200)
  assert.equal(result.rpc, null)
  assert.equal(result.coverage.mw.days, 30)
  assert.equal(result.coverage.tw.days, 2)
})

test('market scope and numeric/text sorting and filters use the displayed metric values', () => {
  const data = fixture()
  const market = buildSitePerformance({ ...data, locations: locations.filter(location => location.market === 'East') })
  assert.deepEqual(market.map(site => site.location.id), ['a'])
  const rows = buildSitePerformance(data).map((site, i) => ({
    name: site.location.name, seller: i ? 'Zoe' : 'Alex', ...summarizeSitePerformance([site]),
  }))
  const columns = SITE_PREFERENCE_COLUMNS.filter(column => ['rpc', 'seller'].includes(column.key))
  for (const dir of ['asc', 'desc']) assert.deepEqual([...rows].sort((a, b) => compareRows(a, b, columns[0], dir)).map(row => row.name), ['East', 'West'])
  assert.deepEqual([...rows].sort((a, b) => compareRows(a, b, columns[1], 'desc')).map(row => row.name), ['West', 'East'])
  assert.deepEqual(filterRows(rows, columns, { rpc: { op: 'gte', value: '10' }, seller: { op: 'contains', value: 'alex' } }), [rows[0]])
  assert.equal(summarizeSitePerformance(market).tw, 30)
})

test('network RPC divides matched revenue and wash totals and selects the newest import once', () => {
  const data = fixture()
  data.range = { start, end: start }
  data.records = [{ ...pos('a', start, { washes: 500, total: 90000 }), revision: 1 },
    { ...pos('a', start), revision: 2 }, pos('b', start, { washes: 30, total: 10000 })]
  const sites = buildSitePerformance(data)
  assert.equal(sites[0].imported, 1)
  const result = summarizeSitePerformance(sites)
  assert.equal(result.revenue, 300)
  assert.equal(result.tw, 50)
  assert.equal(result.rpc, 6)
})

test('blank Daily Log fields stay missing, even when another field was recorded', () => {
  const data = fixture()
  data.locations = [locations[1]]
  data.logs = [{ location_id: 'b', log_date: end, time_slot: '23:59', google_reviews: 1 }]
  const actual = summarizeSitePerformance(buildSitePerformance(data))
  assert.equal(actual.gr, 1)
  assert.equal(actual.tw, null)
  assert.equal(actual.coverage.tw.days, 0)
})

test('December 1 uses December 2 daily Budget fields even when the MTD preset spans one completed day', () => {
  const rows = [
    ['Jackson', 3235, 210, 5, 4, 26, 3235, 6503, 66],
    ['Largo', 3928, 84, 1, 1, 10, 7125, 84, 0],
    ['Dunedin', 3533, 128, 2, 0, 28, 6171, 128, 2],
    ['Albuquerque', 2057, 94, 3, 3, 26, 3577, 94, 3],
  ]
  const date = '2026-12-01'
  const sites = rows.map(([id]) => ({ id, name: id, opportunities_formula: 'detailed' }))
  const entries = rows.map(([id, revenue, washes, sold, premium, opp, , mtdWashes, mtdSold]) => ({
    ...budgetEntry(id, '2026-12-02', revenue),
    yesterday_washes: washes, yesterday_redemptions: washes - opp,
    yesterday_good: sold - premium, yesterday_better: premium,
    mtd_washes: mtdWashes, mtd_redemptions: 0, mtd_basic: 0, mtd_good: mtdSold, mtd_better: 0, mtd_best: 0,
  }))
  const budgetRows = sites.map((loc, i) => ({ loc, entry: entries[i], rev: { reported: { amount: rows[i][6], throughDate: date } } }))
  const remainder = { id: 'other', name: 'Other locations' }
  const records = [pos('other', date, { total: 6378262, washes: 2480 })]
  const report = buildSitePerformance({ locations: [...sites, remainder], entries, records, budgetRows, goals: [], logs: [],
    range: { preset: 'month_to_date', start: date, end: date } })
  report.slice(0, 4).forEach((site, i) => {
    const [, revenue, washes, sold, premium, opp] = rows[i]
    const actual = summarizeSitePerformance([site])
    assert.deepEqual([actual.revenue, actual.tw, actual.ms, actual.p_mix, actual.conversion, actual.rpc],
      [revenue, washes, sold, premium / sold, sold / opp, revenue / washes])
  })
  assert.equal(summarizeSitePerformance(report).rpc.toFixed(2), '25.55')
})

test('a custom month-prefix range uses dated daily fallback without its cumulative snapshot', () => {
  const data = fixture()
  const date = '2026-11-01'
  const entry = { ...budgetEntry('a', '2026-11-03', 100),
    mtd_washes: 999, mtd_redemptions: 0, mtd_basic: 0, mtd_good: 0, mtd_better: 0, mtd_best: 0 }
  const sites = buildSitePerformance({ ...data, locations: [locations[0]], records: [], logs: [],
    range: { preset: 'custom', start: date, end: '2026-11-02' },
    entries: [budgetEntry('a', '2026-11-02', 200), entry],
    budgetRows: [{ loc: locations[0], entry, rev: { reported: { amount: 9999, throughDate: '2026-11-02' } } }],
  })
  const actual = summarizeSitePerformance(sites)
  assert.equal(actual.tw, 20)
  assert.equal(actual.revenue, 300)
  assert.equal(actual.rpc, 15)
})


test('completed financial dates use the earliest site-local cutoff across a month boundary', () => {
  const range = { start: '2026-11-29', end: '2026-12-02', preset: 'custom' }
  const now = new Date('2026-12-02T05:30:00Z')
  const eastern = { timezone: 'America/New_York' }
  const pacific = { timezone: 'America/Los_Angeles' }
  assert.equal(completedReportRange(range, [eastern], now).end, '2026-12-01')
  assert.deepEqual(completedReportRange(range, [eastern, pacific], now), { ...range, end: '2026-11-30' })
  assert.deepEqual(completedReportRange({ ...range, end: '2026-11-29' }, [eastern, pacific], now), { ...range, end: '2026-11-29' })
})

test('closed DRB washes and redemptions do not supply a conversion denominator', () => {
  const input = fixture()
  input.locations = [{ ...locations[0], site_code: '1511-Allen', opportunities_formula: 'simple' },
    { ...locations[1], site_code: '1532-Jackson', opportunities_formula: 'detailed' }]
  input.records = [pos('a', start, { washes: 16, redemptions: 13, opportunities: 16, eligibleRetail: 16, memberships: 0 }),
    pos('b', start), pos('b', end, { opportunities: null, memberships: null })]
  const [drb, mic] = buildSitePerformance(input)
  const a = summarizeSitePerformance([drb])
  assert.deepEqual([a.tw, a.mw, a.retailWashes, a.opp, a.conversion, a.rpc], [16, 13, 3, null, null, null])
  const b = summarizeSitePerformance([mic])
  assert.equal(b.opp, 8)
  assert.equal(b.coverage.opp.days, 1)
  assert.equal(summarizeSitePerformance([drb, mic]).conversion, null)
  assert.equal(summarizeSitePerformance([drb, mic]).reviewSnapshot, null)
})
