import test from 'node:test'
import assert from 'node:assert/strict'
import { financialCutoff, provisionalPerformanceRows } from '../src/utils/posMtd.js'
import { applyDashboardCheckpoints, buildSitePerformance, checkpointInputs, summarizeSitePerformance } from '../src/utils/sitePerformance.js'
import { scoreBudgetLocations } from '../src/utils/budgetScoring.js'
import { agg } from '../src/utils/insightsHelpers.js'

const date = '2026-12-01'
const site = { id:'site', name:'Fixture', site_code:'1520-Fixture', show_budget_tracking:true, opportunities_formula:'simple',
  metric_thresholds:{conv_yellow:50,pmix_green:80} }
function report(end, sales, washes, redemptions, extra = {}) {
  return { location_id: site.id, system:'DRB', month_start:date, period_end:end, batch_id:1, period_kind:'mtd', status:'completed',
    document:{ quality:{revenueStatus:'supported',nonTierSold:0}, metrics:{ washes, redemptions, memberships:sales,
      opportunities:washes, premiumSold:sales, unclassifiedSold:0, total:washes*100 } }, ...extra }
}

test('cutoffs use each site’s local date and keep source-evidenced partial exports provisional', () => {
  const locations = [{ id:'east', timezone:'America/New_York' },{ id:'west', timezone:'America/Los_Angeles' }]
  const now = new Date('2026-12-07T05:30:00Z')
  const period = { start:date,end:'2026-12-06', requestedStart:'12/01/2026 12:00 AM',requestedEnd:'12/06/2026 11:59 PM' }
  assert.deepEqual(financialCutoff('DRB',period,locations,now).provisional.map(row=>row.id),['west'])
  assert.equal(financialCutoff('DRB',{...period,requestedEnd:'12/06/2026 11:00 AM'},locations,now).provisional.length,2)
  assert.equal(financialCutoff('Micrologic',{...period,generatedDate:'2026-12-06'},locations,now).provisional.length,2)
  assert.equal(financialCutoff('Micrologic',{...period,generatedDate:'2026-12-07'},locations,now).provisional.length,1)
})

test('newer provisional MTD is visible without affecting official results and overlapping daily records count once', () => {
  const end = '2026-12-05'
  const base = report('2026-12-04',8,249,201)
  const overlap = report('2026-12-03',999,999,0,{status:'daily',period_kind:'daily'})
  const suffix = report(end,5,107,87,{status:'daily',period_kind:'daily'})
  const provisional = report(end,22,423,300,{status:'provisional',batch_id:2})
  const checkpoints = [base,overlap,suffix,provisional]
  const input = checkpointInputs(checkpoints,[site],date,end)
  assert.deepEqual(input.get(site.id).conversion.value,[13,68])
  const scores = scoreBudgetLocations({ locations:[site], financialMtd:input },'2026-12-06')
  assert.equal(scores.rows[0].scoringRevenue,356)
  assert.equal(scores.rows[0].washes,356)
  assert.ok(Math.abs(scores.rows[0].components.conversion-20*(13/68)/0.5)<1e-9)
  const dashboard = applyDashboardCheckpoints([{ location_id:site.id, total_washes:400, member_washes:0,
    memberships_sold:100, opportunities:400, google_reviews:5 }], input)
  assert.equal(agg(dashboard).conversion,'19.1%')
  assert.equal(agg(dashboard).ms,13)
  assert.equal(agg(dashboard).gr,5)
  const [row] = buildSitePerformance({ locations:[site],range:{start:date,end}, records:[], goals:[], entries:[],logs:[],
    budgetRows:[],checkpoints })
  const official = summarizeSitePerformance([row])
  assert.equal(official.conversion,13/68)
  assert.deepEqual(official.coverage.conversion,{days:5,expected:5,sources:['DRB financial MTD','DRB daily financial']})
  assert.deepEqual(provisionalPerformanceRows(checkpoints),[provisional])
  const none = checkpointInputs([provisional],[site],date,end)
  assert.equal(none.size,0)
})

test('a later partial daily adds to a compatible MLA MTD only when the preceding source days are covered', () => {
  const base = report('2026-12-04',8,249,201,{system:'Micrologic'})
  base.document.metrics.opportunities = 42
  const partial = report('2026-12-05',5,107,87,{status:'provisional',period_kind:'daily',system:'Micrologic',batch_id:2})
  partial.document.metrics.opportunities = 17
  const [mtd] = provisionalPerformanceRows([base,partial])
  assert.equal(mtd.period_kind,'mtd')
  assert.equal(mtd.summary.conversion,13/59)
  assert.equal(mtd.summary.revenue,35600)
  assert.deepEqual(provisionalPerformanceRows([partial]),[partial])
})

test('Site Performance can display the latest in-range provisional checkpoint without changing official inputs', () => {
  const end = '2026-12-06'
  const base = report('2026-12-05',8,249,201)
  const latest = report(end,10,300,230,{ status:'provisional', batch_id:2 })
  const checkpoints = [base,latest]
  const input = { locations:[site], range:{start:date,end}, records:[], goals:[], entries:[], logs:[],
    budgetRows:[], checkpoints }
  const [current] = buildSitePerformance({ ...input, includeProvisional:true })
  assert.equal(current.financialThrough,end)
  assert.equal(current.provisionalFinancial,true)
  assert.equal(summarizeSitePerformance([current]).conversion,10/70)
  assert.deepEqual(checkpointInputs(checkpoints,[site],date,end).get(site.id).conversion.value,[8,48])
  latest.document.metrics.unclassifiedSold = 1
  assert.equal(summarizeSitePerformance(buildSitePerformance({ ...input, includeProvisional:true })).p_mix,null)
})
