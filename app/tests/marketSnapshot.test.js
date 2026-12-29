import assert from 'node:assert/strict'
import test from 'node:test'
import { weeklyCoverage, marketChecklistTables, marketColumns, marketPerformanceRows } from '../src/leadership/marketSnapshot.js'
import { meetingRanges } from '../src/leadership/meetingModel.js'
import { buildSitePerformance, summarizeSitePerformance } from '../src/utils/sitePerformance.js'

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
  const logs = []
  const membershipEntries = [
    { location_id: 'A', entry_date: '2026-12-08', mtd_membership_actual: 100 },
    { location_id: 'A', entry_date: '2026-12-10', mtd_membership_actual: 104 },
  ]
  const sites = buildSitePerformance({ locations, range: friday, records, goals: [], entries: [], logs, budgetRows: [], membershipEntries })
  const [a,b,total] = marketPerformanceRows(sites, friday)
  assert.deepEqual([a.label,b.label,total.label], ['1701 - A', '1702 - B', 'Market subtotal'])
  assert.deepEqual(Object.keys(a.values).sort(), marketColumns.map(([key]) => key).sort())
  assert.equal(total.values.retailWashes, 100)
  assert.equal(total.values.penetration, 200 / 300)
  assert.equal(total.values.washRevenue, 400)
  assert.equal(total.values.conversion, .2)
  assert.equal(total.values.netDaily, 2)
  assert.ok(total.partial.includes('netDaily'))
  assert.equal(total.values.members, null)
  assert.equal(total.values.growth, .04)
  assert.ok(total.partial.includes('growth'))
  assert.equal(total.values.comparison, null)
  const partial = buildSitePerformance({ locations, range: friday, records: records.slice(1), goals: [], entries: [], logs, budgetRows: [] })
  const missing = marketPerformanceRows(partial, friday).at(-1)
  assert.equal(missing.values.washRevenue, 300)
  assert.equal(missing.values.retailWashes, 75)
  assert.ok(missing.partial.includes('retailWashes'))
  assert.ok(missing.partial.includes('retailRevenue'))
})

test('market net daily averages unrounded site rates while growth and conversion pool their denominators', () => {
  const [range] = meetingRanges('friday', '2026-12-11', locations)
  assert.deepEqual(range, { label: 'WTD', start: '2026-12-06', end: '2026-12-10' })
  const sites = buildSitePerformance({ locations, range, records: [], goals: [], entries: [], logs: [], budgetRows: [] })
  const byId = new Map(locations.map(({ id }, i) => [id, { takeover: '2026-01-01', cutoff: range.end, periods: [
    { date: '2026-12-05', grain: 'daily', values: { CX: i ? '400' : '100', CR: '50', BF: '50' } },
    ...['06','07','08','09','10'].map(day => ({ date: '2026-12-' + day, grain: 'daily',
      values: { CX: i ? '375' : '100', CR: i ? '2' : '1', BF: i ? '30' : '5' } })),
  ] }]))
  const read = (selected = sites) => marketPerformanceRows(selected, range, { byId })
  const [a,b,total] = read()
  assert.equal(a.values.netDaily, 0)
  assert.equal(b.values.netDaily, -5)
  assert.equal(total.netDailyBasis, 'per-site')
  assert.equal(total.values.netDaily, -2.5)
  assert.equal(total.values.growth, -25 / 500)
  assert.equal(total.values.conversion, 15 / 175)
  assert.equal(read([sites[1]]).at(-1).values.netDaily, -5)
  byId.get('A').periods[0].values.CX = null
  assert.equal(read().at(-1).values.netDaily, null)
  assert.ok(read().at(-1).partial.includes('netDaily'))
  byId.get('A').cutoff = '2026-12-09'
  byId.get('A').periods[0].values.CX = '100'
  assert.equal(read().at(-1).values.netDaily, null)
})

test('a site with zero growth counts in the market average even without Official DVT', () => {
  const sites = buildSitePerformance({ locations, range: friday, records: [], goals: [], entries: [], logs: [], budgetRows: [] })
  sites.forEach((site, i) => { site.membershipGrowth = { start: friday.start, through: friday.end, net: i ? 8 : 0, startingMembers: 100 } })
  assert.equal(marketPerformanceRows(sites, friday).at(-1).values.netDaily, 2)
  assert.equal(summarizeSitePerformance(sites).netNewDaily, 4)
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

test('synthetic weekly retail includes valid zero and retains available totals across unmatched intervals', () => {
  const range = { start: '2026-11-29', end: '2026-12-05' }
  const make = (start, end, value) => ({ start, end, value, source: 'Micrologic financial' })
  const site = buildSitePerformance({ locations: [locations[0]], range, records: [], goals: [], entries: [], logs: [], budgetRows: [] })[0]
  Object.assign(site.parts, {
    tw: [make('2026-12-01', '2026-12-05', 1018), make('2026-11-29', '2026-11-29', 0)],
    mw: [make('2026-11-29', '2026-11-29', 0), make('2026-12-01', '2026-12-05', 869)],
  })
  const [row, total] = marketPerformanceRows([site], range)
  assert.equal(row.values.retailWashes, 149)
  assert.equal(total.values.retailWashes, 149)
  assert.ok(total.partial.includes('retailWashes'))
  site.parts.tw = [make('2026-11-29', '2026-11-29', 0)]
  assert.equal(marketPerformanceRows([site], range)[0].values.retailWashes, 0)
})

test('market compliance details reuse the checklist cycle and morning completion statuses', () => {
  const site = { ...locations[0], timezone: 'America/Chicago', show_ownership_tools: true }
  const data = { locations: [site], submissions: [
    { location_id: site.id, period_date: friday.start, template_key: 'opening', status: 'submitted' },
    { location_id: site.id, period_date: friday.start, template_key: 'weekly', status: 'submitted' },
  ], weekly_cycle_start: '2026-12-08' }
  const [daily, weekly] = marketChecklistTables(data, [site], friday, {
    locations: [site], budget: [], ownership: [{ location_id: site.id, log_date: friday.start, submitted_at: '2026-12-08T13:00:00Z' }],
    generated_at: '2026-12-11T17:00:00Z',
  })
  assert.deepEqual(daily.rows[0].details[0].cells.map(cell => [cell.key, cell.status]), [
    ['opening', 'submitted'], ['midday', 'missing'], ['closing', 'missing'],
    ['budget', 'not_applicable'], ['ownership', 'submitted'],
  ])
  assert.deepEqual(weekly.rows[0].details[0].cells.map(cell => cell.status), ['submitted', 'missing'])
})

test('a provisional Friday report contributes without filling unavailable days', () => {
  const range = { start: '2026-12-06', end: '2026-12-11' }
  const site = locations[0]
  const [report] = buildSitePerformance({
    locations: [site], range, records: [], goals: [], entries: [], logs: [], budgetRows: [], includeProvisional: true,
    checkpoints: [{
      location_id: site.id, system: 'Micrologic', month_start: '2026-12-01', period_end: range.end,
      period_kind: 'daily', status: 'provisional', batch_id: 1,
      document: { metrics: { washes: 55, redemptions: 47, opportunities: 7, memberships: 2 } },
    }],
  })
  const [row] = marketPerformanceRows([report], range)
  assert.equal(row.values.retailWashes, 8)
  assert.equal(row.values.conversion, 2 / 7)
  assert.ok(row.provisional)
  assert.ok(row.partial.includes('retailWashes'))
})

test('Jackson saved November 29–December 5 Budget Tracker wash counts show 151, including its zero day', () => {
  const range = { start: '2026-11-29', end: '2026-12-05' }
  const location = { id: 'jackson', name: 'Jackson', show_budget_tracking: true, opportunities_formula: 'detailed' }
  const [site] = buildSitePerformance({ locations: [location], range, records: [], logs: [], goals: [], budgetRows: [], budgetMode: 'daily',
    entries: [
      ['2026-11-30', 13, 13], ['2026-12-01', 210, 189], ['2026-12-02', 210, 184],
      ['2026-12-03', 215, 195], ['2026-12-04', 138, 119], ['2026-12-05', 201, 175],
      ['2026-12-06', 230, 191],
    ].map(([entry_date, yesterday_washes, yesterday_redemptions]) => ({
      entry_date, yesterday_washes, yesterday_redemptions, location_id: location.id,
    })),
  })
  const [row] = marketPerformanceRows([site], range)
  assert.equal(row.values.retailWashes, 151)
  assert.ok(!row.partial.includes('retailWashes'))
  assert.equal(row.values.conversion, null)
})

test('Leadership plan variance uses the same unrounded daily goals as Site Performance', () => {
  const [location] = locations
  const goals = dates.map(business_date => ({
    location_id: location.id, business_date, total: '3045.7303575060005',
  }))
  const records = dates.map(business_date => ({
    location_id: location.id, business_date, financial_status: 'reconciled', revision: 1, validation: 'validated',
    document: { metrics: { total: 250000 } },
  }))
  const [site] = buildSitePerformance({ locations: [location], range: friday, records, goals, entries: [], logs: [], budgetRows: [] })
  const [row] = marketPerformanceRows([site], friday)
  assert.equal(row.values.comparison, summarizeSitePerformance([site]).comparison)
  assert.ok(row.values.comparison < 0)
  site.parts.revenue.pop()
  const [partial] = marketPerformanceRows([site], friday)
  assert.equal(partial.values.comparison, (2500 - Number(goals[0].total)) / Number(goals[0].total))
  assert.ok(partial.partial.includes('comparison'))
})

test('Friday current weekly progress reconciles submitted, pending and overdue details without changing prior scoring', () => {
  const site = { id: 'CLE', name: 'Cleveland', site_code: '1520', local_today: '2026-12-11' }
  const previous = { start: '2026-11-29', end: '2026-12-05' }
  const current = { start: '2026-12-06', end: '2026-12-10' }
  const timing = (phase, due_date = '2026-12-14') => ({ phase, due_date })
  const data = {
    weekly_cycle_start: '2026-12-08',
    locations: [site],
    submissions: [
      { location_id: site.id, period_date: '2026-11-30', template_key: 'weekly', status: 'submitted',
        weekly_timing: timing('completed_late', '2026-12-07') },
      { location_id: site.id, period_date: '2026-12-08', template_key: 'weekly', status: 'submitted',
        weekly_timing: timing('submitted_on_time') },
    ],
    weekly_periods: [
      { location_id: site.id, period_date: '2026-11-30', score: 0, weekly_timing: timing('overdue', '2026-12-07') },
      { location_id: site.id, period_date: '2026-12-08', score: null, weekly_timing: timing('not_started') },
    ],
  }
  const table = () => marketChecklistTables(data, [site], current, null, ['weekly'], 'progress')[0]
  const progress = table()
  assert.deepEqual(progress.range, { start: '2026-12-08', end: '2026-12-14' })
  assert.deepEqual(progress.rows[0].values, { expected: 2, counts: [1, 0], completed: 1, pending: 1, overdue: 0 })
  assert.deepEqual(progress.rows.at(-1).values, progress.rows[0].values)
  assert.deepEqual(progress.rows[0].details[0].cells.map(cell => cell.displayStatus), ['submitted_on_time', 'pending'])

  data.weekly_periods[1].score = 0
  data.weekly_periods[1].weekly_timing = timing('overdue')
  assert.deepEqual(table().rows[0].values, { expected: 2, counts: [1, 0], completed: 1, pending: 0, overdue: 1 })
  data.submissions.push({ location_id: site.id, period_date: '2026-12-08', template_key: 'weekly_pm',
    status: 'submitted', weekly_timing: timing('completed_late') })
  assert.deepEqual(table().rows[0].values, { expected: 2, counts: [1, 1], completed: 2, pending: 0, overdue: 0 })
  const [prior] = marketChecklistTables(data, [site], previous, null, ['weekly'], 'prior')
  assert.equal(prior.rows[0].values.percent, 0)
  assert.deepEqual(prior.rows[0].values.counts, [0, 0])
})

test('official market penetration pairs DVT washes and ignores unrelated POS gaps and provisional flags', () => {
  const sites = buildSitePerformance({locations, range:friday, records:[], goals:[], entries:[], logs:[], budgetRows:[]})
  const byId = new Map(locations.map(({id},i) => [id, {takeover:'2026-01-01',cutoff:friday.end,
    periods:dates.map(date=>({date,grain:'daily',values:i ? {G:'20',H:'40'} : {G:'279',H:'384'}}))}]))
  sites[0].provisionalFinancial = true
  const read = () => marketPerformanceRows(sites, friday, {byId})
  const [a,b,total] = read()
  assert.equal(a.values.penetration,558/768)
  assert.equal(b.values.penetration,0.5)
  assert.equal(total.values.penetration,598/848)
  assert.ok(!total.partial.includes('penetration'))
  assert.equal(a.provisional,false)
  delete byId.get('A').periods[0].values.G
  assert.ok(read()[0].partial.includes('penetration'))
  assert.equal(read()[2].values.penetration,319/464)
})

test('confirmed zero sales preserve opportunities without inventing a rate or overwriting invalid cells', () => {
  const sites = buildSitePerformance({locations:locations.slice(0,1),range:friday,records:[],goals:[],entries:[],logs:[],budgetRows:[]})
  const periods = [{date:dates[0],grain:'daily',values:{BF:'20',CV:'0'}},
    {date:dates[1],grain:'daily',values:{CR:'2',BF:'5',CO:'1',CP:'0'}}]
  const read = () => marketPerformanceRows(sites,friday,{byId:new Map([['A',{takeover:friday.start,cutoff:friday.end,periods}]])})[0]
  assert.equal(read().values.conversion,2/25)
  assert.equal(read().values.p_mix,0.5)
  assert.ok(!read().partial.includes('p_mix'))
  assert.equal(periods[0].values.CR,undefined)
  periods[0].invalid=['CR']
  assert.ok(read().partial.includes('conversion'))
  periods[0].invalid=[]
  delete periods[0].values.CV
  assert.ok(read().partial.includes('conversion'))
  periods[0].values.CR='0'
  periods[1].values={CR:'0',BF:'5'}
  assert.equal(read().values.conversion,0)
  assert.equal(read().values.p_mix,null)
  assert.ok(!read().partial.includes('p_mix'))
  periods.pop()
  assert.ok(read().partial.includes('p_mix'))
})

test('the Monday recap distinguishes scored and pending cycles during the December cutover', () => {
  const data = {locations, submissions:[], weekly_cycle_start:'2026-12-08',
    weekly_periods:locations.flatMap(site => ['2026-11-30','2026-12-08'].map((period_date,i)=>({
      location_id:site.id, period_date, score:i && site.id==='B'?null:100,
      weekly_timing:{due_date:i?'2026-12-14':'2026-12-07',phase:'pending'},
    })))}
  const [,table] = marketChecklistTables(data,locations,{start:'2026-12-06',end:'2026-12-12'},null)
  assert.deepEqual(weeklyCoverage(table),[
    {start:'2026-11-30',end:'2026-12-07',pending:[]},
    {start:'2026-12-08',end:'2026-12-14',pending:['1702 - B']},
  ])
  assert.deepEqual(table.rows.map(row=>row.values.total),[2,1,3])
})

test('official plan variance marks gaps in DVT revenue, not blank Budget Tracker mornings', () => {
  const range = { ...friday }
  const goals = locations.flatMap(({ id }) => dates.map(business_date => ({ location_id: id, business_date, total: '100' })))
  // Site A has no Budget Tracker entry for the second day's revenue.
  const entries = [['A', '2026-12-09'], ['B', '2026-12-09'], ['B', '2026-12-10']]
    .map(([location_id, entry_date]) => ({ location_id, entry_date, yesterday_total_revenue: '90' }))
  const sites = buildSitePerformance({ locations, range, records: [], goals, entries, logs: [], budgetRows: [] })
  assert.ok(marketPerformanceRows(sites, range)[0].partial.includes('comparison'))
  const byId = new Map(locations.map(({ id }) => [id, { takeover: '2026-01-01', cutoff: range.end,
    periods: dates.map(date => ({ date, grain: 'daily', values: { T: '110' } })) }]))
  const read = () => marketPerformanceRows(sites, range, { byId })
  for (const row of read()) {
    assert.ok(Math.abs(row.values.comparison - .1) < 1e-9)
    assert.ok(!row.partial.includes('comparison'))
  }
  byId.get('A').periods.pop()
  const [a, b, total] = read()
  for (const row of [a, total]) {
    assert.equal(row.values.comparison, null)
    assert.ok(row.partial.includes('comparison'))
  }
  assert.ok(!b.partial.includes('comparison'))
})
