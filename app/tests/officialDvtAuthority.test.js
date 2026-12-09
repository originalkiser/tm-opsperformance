import test from 'node:test'
import assert from 'node:assert/strict'
import { combineSitePerformanceDvtMetrics, completedDvtRange, readSitePerformanceDvt, selectReportingMetric, sitePerformanceDvtGoal, sitePerformanceDvtMetrics, sitePerformanceDvtRatios, summarizeDvtMetric } from '../src/utils/dvtMetricAuthority.js'

const daily = (date, value, extras) => ({ date, grain: 'daily', values: { T: value }, ...extras })
const monthly = (date, value) => ({ date, grain: 'monthly', values: { T: value } })
const range = (start, end = start) => ({ start, end })
const site = periods => ({ takeover: '2024-01-01', cutoff: '2024-12-30', periods })
const total = (source, dates) => summarizeDvtMetric(source, dates, 'revenue')

test('monthly totals replace overlapping daily slices only for complete months in scope', () => {
  const source = site([monthly('2024-02-29', '90.30'), daily('2024-02-28', '2.10'), daily('2024-03-01', '3.20')])
  const combined = total(source, range('2024-02-01', '2024-03-01'))
  assert.equal(combined.value,93.5)
  assert.equal(combined.monthlyDays,29)
  assert.equal(combined.status,'complete')
  const partial = total(source, range('2024-02-15','2024-03-01'))
  assert.equal(partial.value,5.3)
  assert.equal(partial.coveredDays,2)
  assert.equal(partial.status,'partial')
  assert.equal(partial.monthOnlyDays,14)
  assert.equal(total(source,range('2024-02-17')).status,'unavailable')
  assert.equal(total({...source,takeover:'2024-02-03'},range('2024-02-01','2024-02-29')).value,2.1)
})

test('fully covered daily records take precedence over overlapping month totals', () => {
  const days = Array.from({length:29},(_,i)=>daily('2024-02-'+String(i+1).padStart(2,'0'),'1.10'))
  assert.equal(total(site([...days,monthly('2024-02-29','500')]),range('2024-02-01','2024-02-29')).value,31.9)
})

test('zero, blank, invalid and provisional values retain distinct coverage', () => {
  const source = site([
    daily('2024-12-28','0.00'), daily('2024-12-29',null,{invalid:['T']}),
    daily('2024-12-30',null), daily('2024-12-31','-0.45',{provisional:true}),
  ])
  assert.equal(total(source,range('2024-12-28')).value,0)
  assert.equal(total(source,range('2024-12-29')).status,'unavailable')
  assert.equal(total(source,range('2024-12-30')).status,'missing')
  const pending=total(source,range('2024-12-31'))
  assert.equal(pending.status,'provisional')
  assert.equal(pending.value,null)
  assert.equal(pending.provisionalValue,-0.45)
  const full=total(source,range('2024-12-28','2024-12-31'))
  assert.equal(full.status,'partial')
  assert.equal(full.missingDays,1)
  assert.equal(full.unavailableDays,1)
  assert.equal(full.provisionalDays,1)
  assert.equal(total({...source,closed:true},range('2024-12-31')).status,'unavailable')
})

test('authority is per metric and can return to legacy without filling official gaps', () => {
  const args={metric:'revenue',legacy:{value:200},site:site([]),range:range('2024-01-01')}
  assert.deepEqual(selectReportingMetric(args),{value:200,source:'legacy'})
  assert.equal(selectReportingMetric({...args,authority:'dvt'}).value,null)
  assert.deepEqual(selectReportingMetric({...args,metric:'employeeSales',authority:'dvt'}),{value:200,source:'legacy'})
})

test('Site Performance totals retain zero, report gaps and separate provisional values', () => {
  const day = '2024-06-01'
  const rows = [
    site([daily(day, '0.00', { values: { T: '0.00', H: '10', F: '3', G: '7', R: '12.00' } })]),
    site([daily(day, '2.50', { provisional: true })]),
    undefined,
  ].map(source => sitePerformanceDvtMetrics(source, range(day)))
  const summary = combineSitePerformanceDvtMetrics(rows)
  assert.equal(summary.opp.value, 3)
  assert.equal(summary.revenue.value, 0)
  assert.equal(summary.revenue.status, 'partial')
  assert.equal(summary.revenue.expectedDays, 3)
  assert.equal(summary.revenue.provisionalValue, 2.5)
  assert.equal(summary.retailRevenue.value, null)
  assert.equal(summary.memberRevenue.value, 12)
})

test('Site Performance reads reject batches from different publication states', async () => {
  let response = 0
  const client = { rpc: async () => ({ data: {
    enabled: true, snapshot: 'same', published_at: String(response++), sites: [],
  } }) }
  await assert.rejects(readSitePerformanceDvt(client, Array.from({ length: 7 }, (_, index) => String(index)),
    range('2024-06-01')), /changed while loading/)
})


test('DVT ratios use completed matching periods and a goal for the same month', () => {
  const period = range('2024-06-01','2024-06-02')
  const complete = sitePerformanceDvtMetrics(site([
    daily('2024-06-01','25',{ values: {T:'25',H:'5'} }),
    daily('2024-06-02','35',{ values: {T:'35',H:'5'} }),
  ]), period)
  const target = { target_month:'2024-06-01', revenue_goal: '100' }
  const goal = sitePerformanceDvtGoal(complete, target, period)
  const ratios = sitePerformanceDvtRatios(complete, goal)
  assert.equal(ratios.rpc.value,6)
  assert.equal(ratios.revenuePct.value,0.6)
  assert.equal(sitePerformanceDvtGoal(complete,{...target,target_month:'2024-07-01'},period),null)
  const missingWash = {...complete,tw:{...complete.tw,status:'partial',coveredDays:1}}
  assert.equal(sitePerformanceDvtRatios(missingWash,goal).rpc.value,null)
  const partialRevenue = {...complete,revenue:{...complete.revenue,status:'partial',coveredDays:1}}
  assert.equal(sitePerformanceDvtGoal(partialRevenue,target,period),null)
  assert.equal(sitePerformanceDvtRatios(partialRevenue,goal).revenuePct.value,null)
})


test('conversion uses published daily values and matched period counts; membership uses exact balances', () => {
  const source = site([
    daily('2024-05-31', '0', { values: { CX: '100' } }),
    daily('2024-06-01', '0', { values: { CR: '2', BF: '4', CV: '5E-1', CO: '0', CP: '1', CX: '101' } }),
    daily('2024-06-02', '0', { values: { CR: '5', BF: '20', CV: '0.25', CO: '2', CP: '0', CX: '104' } }),
  ])
  const day = sitePerformanceDvtMetrics(source, range('2024-06-01'))
  const period = sitePerformanceDvtMetrics(source, range('2024-06-01', '2024-06-02'))
  assert.equal(day.conversion.value, 0.5)
  assert.equal(period.conversion.value, 7 / 24)
  assert.equal(period.members.value, 104)
  assert.equal(period.nm.value, 4)
  assert.equal(period.p_mix.value, 3 / 7)
  assert.equal(combineSitePerformanceDvtMetrics([day, period]).p_mix.value, 4 / 9)
  assert.equal(period.netNewDaily.value, 2)
  assert.equal(period.memberGrowthPct.value, 0.04)
  assert.equal(combineSitePerformanceDvtMetrics([day, period]).conversion.value, 9 / 28)
})


test('review counts are zero only inside the retained period and ratings weight every review', () => {
  const feed = (days) => ({ start: '2024-06-01', end: '2024-06-02', days })
  const a = { ...site([]), reviews: feed({ '2024-06-01': [1, 0, 0, 0, 2] }) }
  const b = { ...site([]), reviews: feed({ '2024-06-02': [0, 0, 0, 0, 1] }) }
  const period = range('2024-06-01', '2024-06-02')
  const stats = combineSitePerformanceDvtMetrics([a,b].map(s => sitePerformanceDvtMetrics(s, period)))
  assert.equal(stats.gr.value, 4)
  assert.equal(stats.rating.value, 4)
  const lagged = sitePerformanceDvtMetrics(a, range('2024-06-01', '2024-06-08'))
  assert.equal(lagged.rating.status, 'complete')
  assert.equal(lagged.rating.through, '2024-06-02')
  assert.equal(lagged.gr.value, 3)
  assert.equal(sitePerformanceDvtMetrics(a, range('2024-06-02')).gr.value, 0)
  assert.equal(sitePerformanceDvtMetrics(a, range('2024-06-02')).rating.value, null)
  assert.equal(sitePerformanceDvtMetrics(a, range('2024-05-31')).gr.value, null)
})

test('a selected range ending in the future uses completed official dates only', () => {
  const source = { ...site([
    daily('2024-05-31', '0', { values: { CX: '100' } }),
    daily('2024-06-01', '25', { values: { T: '25', H: '5', CX: '101' } }),
    daily('2024-06-02', '35', { values: { T: '35', H: '5', CX: '103' } }),
  ]), completed_through: '2024-06-02' }
  const authority = { completed_through: '2024-06-02' }
  const month = completedDvtRange(range('2024-06-01', '2024-06-30'), authority)
  assert.deepEqual(month, range('2024-06-01', '2024-06-02'))
  const metrics = sitePerformanceDvtMetrics(source, month)
  assert.equal(metrics.revenue.status, 'complete')
  assert.equal(metrics.revenue.value, 60)
  assert.equal(metrics.revenue.missingDays, 0)
  const goal = sitePerformanceDvtGoal(metrics, { target_month: '2024-06-01', revenue_goal: '300' }, month)
  assert.equal(goal, 300) // full-month goal is preserved
  const ratios = sitePerformanceDvtRatios(metrics, goal)
  assert.equal(ratios.rpc.value, 6)
  assert.equal(ratios.revenuePct.value, 0.2)
  assert.equal(metrics.nm.value, 3)
  assert.equal(metrics.nm.status, 'complete')
  assert.equal(metrics.memberGrowthPct.value, 0.03)
  // A future-only window contains no completed dates.
  const future = completedDvtRange(range('2024-06-05', '2024-06-30'), authority)
  assert.deepEqual(future, range('2024-06-05', '2024-06-02'))
  assert.equal(sitePerformanceDvtMetrics(source, future).revenue.expectedDays, 0)
  assert.deepEqual(completedDvtRange(range('2024-06-01', '2024-06-30'), {}), range('2024-06-01', '2024-06-30'))
  // Past ranges are unchanged.
  assert.deepEqual(completedDvtRange(range('2024-06-01'), authority), range('2024-06-01'))
})

test('a genuine gap is reported as missing, never as zero', () => {
  const source = site([daily('2024-06-01', '25'), daily('2024-06-03', '35')])
  const result = summarizeDvtMetric(source, completedDvtRange(range('2024-06-01', '2024-06-30'), { completed_through: '2024-06-03' }), 'revenue')
  assert.equal(result.status, 'partial')
  assert.equal(result.missingDays, 1)
  assert.equal(result.value, 60)
})

test('Site Performance read reports the latest completed official date', async () => {
  const client = { rpc: async () => ({ data: { enabled: true, snapshot: 1, published_at: 'x',
    sites: [{ location_id: 'a', completed_through: '2024-06-05' }, { location_id: 'b', completed_through: '2024-06-06' }, { location_id: 'c', completed_through: null }] } }) }
  const result = await readSitePerformanceDvt(client, ['a', 'b', 'c'], range('2024-06-01', '2024-06-30'))
  assert.equal(result.completed_through, '2024-06-06')
})


test('official retail and redeemed P-Mix use their respective wash denominators', () => {
  const day = '2024-06-01'
  const a = site([daily(day, '0', { values: { BU: '2', BV: '1', BW: '10', DN: '4', DO: '3', BX: '8' } })])
  const b = site([daily(day, '0', { values: { BU: '1', BV: '0', BW: '2', DN: '0', DO: '0', BX: '2' } })])
  const combined = combineSitePerformanceDvtMetrics([a,b].map(source => sitePerformanceDvtMetrics(source, range(day))))
  assert.equal(combined.retailMix.value, 4 / 12)
  assert.equal(combined.redeemMix.value, 7 / 10)
})
