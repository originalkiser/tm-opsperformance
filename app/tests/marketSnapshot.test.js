import assert from 'node:assert/strict'
import test from 'node:test'
import { marketChecklistTables, marketColumns, marketPerformanceRows } from '../src/leadership/marketSnapshot.js'
import { buildSitePerformance } from '../src/utils/sitePerformance.js'

const friday = { label: 'WTD', start: '2026-12-08', end: '2026-12-09' }
const dates = ['2026-12-08', '2026-12-09']
const locations = ['A', 'B'].map((name, i) => ({
  id: name, name, site_code: `170${i + 1}-${name}`, local_today: '2026-12-11', opportunities_formula: 'simple',
}))

test('Friday market performance weights matched data, preserves missing metrics and ends with a subtotal', () => {
  const records = locations.flatMap(site => dates.map(business_date => ({
    location_id: site.id, business_date, financial_status: 'reconciled', revision: 1, validation: 'validated',
    document: { metrics: { total: 10000, member: 7000, retail: 3000, washes: site.id === 'A' ? 100 : 50,
      redemptions: site.id === 'A' ? 75 : 25, opportunities: 25, memberships: 5,
      premiumRetail: 10, eligibleRetail: 25, premiumRedeemed: 20, unclassifiedRedeemed: 0,
      premiumSold: 3, unclassifiedSold: 0 } },
  })))
  const logs = locations.flatMap((site, i) => dates.map((log_date, j) => ({
    location_id: site.id, log_date, time_slot: '18:00', net_members: i + j + 1, net_members_legacy: true,
  })))
  const sites = buildSitePerformance({ locations, range: friday, records, goals: [], entries: [], logs, budgetRows: [] })
  const [a,b,total] = marketPerformanceRows(sites, friday, logs, [])
  assert.deepEqual([a.label,b.label,total.label], ['1701 - A', '1702 - B', 'Market subtotal'])
  assert.deepEqual(Object.keys(a.values).sort(), marketColumns.map(([key]) => key).sort())
  assert.equal(total.values.retailWashes, 100)
  assert.equal(total.values.penetration, 200 / 300)
  assert.equal(total.values.washRevenue, 400)
  assert.equal(total.values.conversion, .2)
  assert.equal(total.values.netDaily, 2)
  assert.equal(total.values.members, null)
  assert.equal(total.values.growth, null)
  assert.equal(total.values.comparison, null)
  assert.equal(marketPerformanceRows(sites, friday, logs.slice(1), []).at(-1).values.netDaily, null)
  const partial = buildSitePerformance({ locations, range: friday, records: records.slice(1), goals: [], entries: [], logs, budgetRows: [] })
  const missing = marketPerformanceRows(partial, friday, logs, []).at(-1)
  assert.equal(missing.values.washRevenue, null)
  assert.ok(missing.partial.includes('retailRevenue'))
})

test('market checklist tables exclude other sites and pending weeks and show unavailable locations', () => {
  const date = friday.start
  const timing = { phase: 'pending' }
  const data = {
    weekly_cycle_start: '2026-12-08',
    locations: [...locations, { ...locations[0], id: 'out' }],
    submissions: [...['opening', 'midday', 'closing'].map(template_key => ({
      location_id: 'A', period_date: date, template_key, status: 'submitted', is_pilot: false,
    })), { location_id: 'out', period_date: date, template_key: 'opening', status: 'submitted', is_pilot: false }],
    weekly_periods: locations.map(site => ({ location_id: site.id, period_date: date, score: null, weekly_timing: timing })),
  }
  const [daily,weekly] = marketChecklistTables(data, locations, friday)
  assert.equal(daily.rows.length, 3)
  assert.deepEqual(daily.rows.at(-1).values, { total: 4, complete: 1, incomplete: 3, missing: 9, counts: [1,1,1], percent: .25 })
  assert.equal(weekly.pending, 2)
  assert.equal(weekly.rows.at(-1).values.total, 0)
  assert.equal(weekly.rows.at(-1).values.percent, null)
  assert.equal(marketChecklistTables({ ...data, locations: [locations[0]] }, locations, friday)[0].rows.at(-1).values, null)
})
