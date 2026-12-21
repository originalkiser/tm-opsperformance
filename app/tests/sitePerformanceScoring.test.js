import * as reportLayout from './helpers/reportTableLayoutBindings.js'
import { orderReportRows } from '../src/utils/reportLayoutSort.js'
import { kpiTableBindings } from './helpers/kpiTableBindings.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { buildBudgetReportRows, budgetReportPeriod, completedBudgetReportPeriod } from '../src/utils/budgetReportRows.js'
import { scoreBudgetLocations, SCORE_LABELS, SCORE_WEIGHTS } from '../src/utils/budgetScoring.js'
import * as helpers from '../src/utils/insightsHelpers.js'
import * as colors from '../src/utils/metricColors.js'
import * as display from '../src/utils/budgetDisplay.js'
import { shiftDate, budgetMonthStart } from '../src/utils/budgetRevenue.js'
import { pct1 } from '../src/utils/budgetMath.js'
import { fmtNum } from '../src/utils/format.js'
import { isDrbLocation } from '../src/utils/dailyPosImport.js'
import { budgetPerformanceRow } from '../src/utils/budgetPerformanceSource.js'
import { buildSitePerformance, selectedFinancialInputs, summarizeSitePerformance } from '../src/utils/sitePerformance.js'
import { topMembershipSeller, membershipCoverage } from '../src/utils/posMembership.js'
import * as dvt from '../src/utils/dvtMetricAuthority.js'
import { budgetFallbackInputs } from '../src/utils/reportReads.js'
import { buildPosPerformance } from '../src/utils/posPerformance.js'

const date = '2026-10-03', dateRange = { start: '2026-10-01', end: '2026-10-02' }
const Placeholder = () => null
function compile(name, globals, exportName = 'default', sourcePath = `components/${name}.jsx`) {
  const source = readFileSync(new URL(`../src/${sourcePath}`, import.meta.url), 'utf8').replace(/^import[\s\S]*?from ['"][^'"]+['"];?\n/gm, '')
  const mod = { exports: {} }, bindings = { React, useState: React.useState, useEffect: React.useEffect, useRef: React.useRef, ...globals }
  new Function('module', 'exports', ...Object.keys(bindings), transformSync(source, { loader: 'jsx', format: 'cjs' }).code)(mod, mod.exports, ...Object.values(bindings))
  return exportName === '*' ? mod.exports : mod.exports[exportName]
}
const ReportInformation = compile('ReportInformation', {})
const details = compile('BudgetScoreDetails', { SCORE_LABELS, SCORE_WEIGHTS }, '*')
const SourceNote = compile('BudgetSourceNote', { ReportInformation })
const Table = compile('SiteMetricTable', { ...dvt, summarizeSitePerformance, ...kpiTableBindings(), ...helpers, ...colors, ...display, pct1, fmtNum, BudgetScoreDetails: details.default, formatBudgetScore: details.formatBudgetScore, BudgetSourceNote: SourceNote, ExportMenu: Placeholder, fmtDateRange: () => 'October' }, 'PerformanceTable')
function fixture() {
  const ids = ['a', 'b', 'c', 'd']
  return {
    locations: ids.map(id => ({ id, name: `Site ${id}`, show_budget_tracking: true })),
    targets: ids.map(location_id => ({ location_id, target_month: '2026-10-01', revenue_goal: 3100, starting_members: 100, membership_daily_growth: 2, membership_goal: 162, desired_rating: 4.85 })),
    entries: ids.map((location_id, i) => ({ location_id, entry_date: date, yesterday_washes: 100, yesterday_redemptions: 80, yesterday_basic: 0, yesterday_good: 0, yesterday_better: 0, yesterday_best: 4, mtd_washes: 100 - i * 20, mtd_redemptions: 0, mtd_basic: 0, mtd_good: 0, mtd_better: 0, mtd_best: 10, mtd_membership_actual: 104 + i, current_reviews: 12, current_rating: 4.85, yesterday_total_revenue: 0, yesterday_cc_revenue: 0, yesterday_house_revenue: 0 })),
    balances: ids.map((location_id, i) => ({ location_id, revenue_month: '2026-10-01', amount: 600 - i * 100, cutoff_business_date: '2026-10-02' })),
  }
}
function reports(data, locations = data.locations, range = dateRange, logs = []) {
  const period = completedBudgetReportPeriod(range, data.locations)
  const rows = buildBudgetReportRows(data, period.reportingDate)
  let sitePool, budgetPool, siteSource
  const Budget = compile('BudgetTrackingReport', {
    ...reportLayout, orderReportRows,
    ReportInformation,
    useAuth: () => ({ profile: { role: 'area_manager' } }), completedBudgetReportPeriod,
    useBudgetReport(pool, day) { budgetPool = { pool, day }; return { rows, loading: false, error: '', refresh() {} } },
    displayMoney: display.displayMoney, displayCount: display.displayCount, pct1,
    REPORT_STATUS_CLS: colors.REPORT_STATUS_CLS, BudgetScoreDetails: details.default,
    BudgetCashCell: Placeholder, BudgetRevenueNotes: Placeholder, PaceBadge: Placeholder,
  })
  const useSitePerformanceReportData = compile('useSitePerformanceReportData', {
    completedBudgetReportPeriod, buildSitePerformance, useEffect: React.useEffect,
    useSitePerformanceSources: () => ({ records: data.records || [], logs, goals: data.dailyGoals || [], entries: data.entries, errors: [] }),
    useBudgetReport(pool, day) { sitePool = { pool, day }; return { rows: day ? rows : [], entries: data.entries, loading: false, error: '' } },
  }, 'default', 'hooks/useSitePerformanceReportData.js')
  // Exercise the shared legacy operational aggregation separately from the
  // published-only Site Performance report tested below.
  function LegacyTable() {
    const { sites, supported } = useSitePerformanceReportData(locations, data.locations, range, true)
    siteSource = { totals: [], notes: [], sites }
    return React.createElement(Table, { source: siteSource, locations, dateRange: range, budgetRows: supported ? rows : undefined })
  }
  return {
    rows,
    budget: renderToStaticMarkup(React.createElement(Budget, { locations: data.locations, dateRange: range })),
    site: renderToStaticMarkup(React.createElement(LegacyTable)),
    get pools() { return { sitePool, budgetPool } },
    get source() { return siteSource },
  }
}
const rowsOf = html => [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<t(?:d|h scope="row")[^>]*>([\s\S]*?)<\/t[dh]>/g)].map(c => c[1])).filter(r => r.length)
const plain = s => s.replace(/<[^>]*>/g, '')
function assertParity(result) {
  const budget = rowsOf(result.budget), site = rowsOf(result.site)
  for (const b of budget) {
    const s = site.find(s => plain(s[0]).startsWith(plain(b[1])))
    assert.ok(s, `site row for ${plain(b[1])}`)
    for (const [bi, si] of [[0,8],[9,12],[10,10],[13,15],[14,16]]) assert.equal(s[si], b[bi], `same KPI/score markup ${bi} for ${plain(b[1])}`)
  }
}

test('both reports render identical scores, ranks and Budget-only metrics', () => {
  const result = reports(fixture())
  assertParity(result)
  assert.deepEqual(result.pools.sitePool, result.pools.budgetPool)
  assert.equal(result.rows[0].score, 100)
  for (const label of ['Total Revenue','Total Members','Membership Growth','Expected Growth','Rating','Score','Rank']) assert.ok(result.site.includes(label))
})

test('missing, stale, provisional and invalid Budget records have numeric scores and ranks in both reports', () => {
  const data = fixture()
  data.entries[1].mtd_membership_actual = null
  data.entries[2].entry_date = '2026-10-02'
  data.entries[3].yesterday_total_revenue = null
  data.balances[3].cutoff_business_date = '2026-10-01'
  const result = reports(data)
  assertParity(result)
  assert.ok(result.rows.every(r => Number.isInteger(r.rank) && Number.isFinite(r.score)))
  // Table cells no longer carry a status label; the issues stay in the expandable score details.
  for (const html of [result.budget, result.site]) assert.doesNotMatch(html, /Incomplete reporting/)
  assert.match(result.site, /missing reporting date/)
  assert.doesNotMatch(result.site, /Provisional preview|Unranked|no official score/)
})

test('ties and genuine zero values preserve the Budget score/rank model and formatting', () => {
  const data = fixture()
  data.entries = data.entries.map(e => ({ ...data.entries[0], location_id: e.location_id, mtd_membership_actual: 0, current_rating: 0 }))
  data.balances = data.balances.map(b => ({ ...data.balances[0], location_id: b.location_id, amount: 0 }))
  const result = reports(data)
  assertParity(result)
  assert.ok(result.rows.every(r => r.rank === 1))
  assert.equal(result.rows[0].scoringResult.components.growth, 0)
  assert.match(result.site, /\$0\.00/)
})

test('site/market display filtering never changes the competitive pool or an existing site rank', () => {
  const data = fixture(), all = reports(data), selected = reports(data, [data.locations[3]])
  const b = rowsOf(all.budget).find(r => plain(r[1]) === 'Site d')
  const s = rowsOf(selected.site)[0]
  assert.equal(s[8], b[0]); assert.equal(s[16], b[14])
  assert.equal(plain(s[8]), '4')
  assert.deepEqual(selected.pools.sitePool.pool, data.locations)
})

test('periods align on morning entry date; non-MTD ranges cannot fabricate Budget scores', () => {
  assert.deepEqual(budgetReportPeriod(dateRange, date), { reportingDate: date, businessDate: '2026-10-02', supported: true })
  for (const range of [{ start: '2026-10-02', end: date }, { start: '2026-09-01', end: date }]) assert.equal(budgetReportPeriod(range, date).supported, false)
  const result = reports(fixture(), undefined, { start: '2026-10-02', end: date })
  assert.doesNotMatch(result.site, /aria-label="Score"/)
  assert.match(result.budget, /Budget scoring requires a completed business-date range/)
  assert.equal(result.pools.sitePool.day, null)
  assert.equal(result.pools.budgetPool.day, null)
})

test('Site Performance and Budget Tracking use the final morning entry, business-month goals and original scoring', () => {
  const data = fixture()
  const range = { preset: 'last_month', start: '2026-11-01', end: '2026-11-30' }
  for (const target of data.targets) target.target_month = range.start
  data.entries = data.entries.flatMap(e => [
    { ...e, entry_date: '2026-11-30', mtd_membership_actual: 130, mtd_revenue_actual: 2700 },
    { ...e, entry_date: '2026-12-01', mtd_membership_actual: 160, mtd_revenue_actual: 3100 },
    { ...e, entry_date: '2026-12-02', mtd_membership_actual: 900, mtd_revenue_actual: 9999 },
  ])
  data.dailyGoals = data.locations.flatMap(loc => Array.from({ length: 30 }, (_, i) => ({
    location_id: loc.id, business_date: shiftDate(range.start, i), total: '100', recurring: '80', retail: '20',
  })))
  const result = reports(data, undefined, range, [{ location_id: 'a', log_date: range.end, time_slot: '23:59', total_washes: 999 }])
  assert.equal(result.pools.sitePool.day, '2026-12-01')
  assert.equal(result.pools.budgetPool.day, '2026-12-01')
  assert.match(result.budget, /Morning reporting entry: 2026-12-01. MTD covers through 2026-11-30/)
  assert.equal(result.source.sites[0].expected, 30)
  assert.equal(summarizeSitePerformance(result.source.sites.filter(site => site.location.id === 'a')).tw, 100)
  assert.equal(result.rows[0].rev.reported.amount, 3100)
  assert.equal(result.rows[0].scoringResult.expectedRevenue, 3000)
  assert.equal(result.rows[0].scoringResult.expectedGrowth, 60)
  assert.equal(result.rows[0].scoringResult.growth, 60)
  assert.equal(result.rows[0].rank, 1)
  assertParity(result)
})

test('MTD ends at the last completed business date and daily/custom dates stay literal', () => {
  const mtd = { preset: 'month_to_date', start: '2026-12-01', end: '2026-12-02' }
  assert.deepEqual(budgetReportPeriod(mtd, '2026-12-02'), {
    reportingDate: '2026-12-02', businessDate: '2026-12-01', supported: true,
  })
  assert.equal(budgetReportPeriod({ ...mtd, end: '2026-12-01' }, '2026-12-01').supported, false)
  for (const preset of ['yesterday', 'custom']) {
    const range = { preset, start: '2026-12-01', end: '2026-12-01' }
    assert.deepEqual(budgetReportPeriod(range, '2026-12-02'), {
      reportingDate: '2026-12-02', businessDate: '2026-12-01', supported: false,
    })
    const result = reports(fixture(), undefined, range, ['2026-11-30', '2026-12-01', '2026-12-02'].map(log_date => ({
      log_date, location_id: 'a', time_slot: '23:59', total_washes: 10,
    })))
    assert.equal(result.pools.sitePool.day, null)
    assert.deepEqual(result.source.sites[0].parts.tw, [])
  }
})

test('shared row selector ignores other months/future snapshots and uses exactly the existing scoring function', () => {
  const data = fixture(), before = buildBudgetReportRows(data, date)
  data.entries.unshift({ ...data.entries[0], entry_date: '2026-11-01', mtd_membership_actual: 99999 })
  data.targets.unshift({ ...data.targets[0], target_month: '2026-11-01', revenue_goal: 1 })
  data.balances.unshift({ ...data.balances[0], revenue_month: '2026-11-01', amount: 99999 })
  assert.deepEqual(buildBudgetReportRows(data, date), before)
  assert.deepEqual(before.map(r => r.scoringResult), scoreBudgetLocations(data, date).rows)
})

test('non-Budget/excluded locations retain existing metrics but never receive a second score', () => {
  const data = fixture()
  data.locations[2].show_budget_tracking = false
  data.locations[3].exclude_from_reporting = true
  const result = reports(data)
  assert.equal(result.rows.length, 2)
  for (const name of ['Site c','Site d']) {
    const r = rowsOf(result.site).find(r => plain(r[0]).startsWith(name))
    assert.equal(plain(r[8]), 'Unranked'); assert.equal(plain(r[16]), '—')
  }
})

test('sorting and exports retain scoring columns and sort official incomplete scores numerically', () => {
  const data = fixture(); data.entries[3].current_rating = null
  const budgetRows = buildBudgetReportRows(data, date)
  let spec
  const globals = { ...kpiTableBindings(), ...helpers, ...colors, ...display, pct1, fmtNum, BudgetScoreDetails: details.default, formatBudgetScore: details.formatBudgetScore, BudgetSourceNote: Placeholder,
    ExportMenu: Placeholder, fmtDateRange: () => 'October', exportCsv: value => { spec = value } }
  const source = { totals: budgetRows.map(r => budgetPerformanceRow(r.entry, 'mtd', '2026-10-02')).filter(Boolean), notes: [] }
  const h = locationHelpHarness('components/SiteMetricTable', globals, { source, locations: data.locations, dateRange, budgetRows }, 'PerformanceTable')
  const csv = () => h.find(n => n.type === Placeholder && n.props.items).props.items[2].run()
  csv(); assert.equal(spec.columns.length, 17)
  assert.ok(spec.rows.every(r => r.length === 17)); assert.equal(spec.totalsRow.length, 17)
  assert.match(spec.rows.at(-1)[0], /Site d/)
  h.find(n => n.type === 'button' && n.props.children?.[0] === 'Score').props.onClick()
  csv(); assert.match(spec.rows.at(-1)[0], /Site a/)
  h.find(n => n.type === 'button' && n.props.children?.[0] === 'Total Members').props.onClick()
  csv(); assert.equal(spec.rows[0][10], '107')
  h.unmount()
})


function reportHook(client, locations, day = date) {
  const hooks = []; let cursor, queue, dirty, output, currentLocations = locations, currentDay = day, live = true
  const useState = initial => {
    const i = cursor++; if (!(i in hooks)) hooks[i] = initial
    return [hooks[i], value => { if (live) { hooks[i] = value; dirty = true } }]
  }
  const useRef = initial => hooks[cursor++] ||= { current: initial }
  const useEffect = (fn, deps) => {
    const i = cursor++, old = hooks[i]
    if (!old || deps.some((value, j) => !Object.is(value, old.deps[j]))) queue.push(() => { old?.stop?.(); hooks[i] = { deps, stop: fn() } })
  }
  const source = readFileSync(new URL('../src/hooks/useBudgetReport.js', import.meta.url), 'utf8').replace(/^import .*\n/gm, '')
  const mod = { exports: {} }
  const bindings = { useState, useEffect, useRef, ...dvt, budgetFallbackInputs, readSitePerformanceDvt: async () => ({ enabled: false }), buildBudgetReportRows, budgetMonthStart, readPosMtd: async () => [], readDailyPosMetrics: async () => [], buildSitePerformance, selectedFinancialInputs, shiftDate, ...client }
  new Function('module','exports', ...Object.keys(bindings), transformSync(source, { format: 'cjs' }).code)(mod, mod.exports, ...Object.values(bindings))
  const render = () => { do { dirty = false; cursor = 0; queue = []; output = mod.exports.default(currentLocations, currentDay); queue.forEach(fn => fn()) } while (dirty); return output }
  return { render, props(locations, day) { currentLocations = locations; currentDay = day; return render() },
    async flush() { for (let i=0; i<12; i++) { await Promise.resolve(); render() } return output },
    unmount() { hooks.forEach(h => h?.stop?.()); live = false },
  }
}
function deferred() { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b }); return { promise, resolve, reject } }
function reads() {
  const requests = [], watches = []
  return {
    requests, watches,
    supabase: { from(table) { assert.equal(table, 'budget_targets'); return { select() { return this }, in(field, ids) { assert.equal(field, 'location_id'); this.ids = ids; return this }, eq(field, month) { const d=deferred(); requests.push({ ...d, ids: this.ids, field, month }); return d.promise } } } },
    fetchRevenueEntries(_client, ids, day) { requests.at(-1).entryScope = { ids, day }; return Promise.resolve(fixture().entries.filter(e => ids.includes(e.location_id))) },
    fetchDailyRevenueGoals: async () => [],
    fetchStartingBalances(_client, ids, day) { requests.at(-1).balanceScope = { ids, day }; return Promise.resolve(fixture().balances.filter(e => ids.includes(e.location_id))) },
    watchBudgetReport(load) { const watcher={load,stopped:false}; watches.push(watcher); return () => { watcher.stopped=true } },
  }
}

test('shared loader reads identical month, entry and balance scopes, preserves peers, and ignores late prior-scope responses', async () => {
  const client = reads(), data=fixture(), h=reportHook(client,data.locations)
  assert.equal(h.render().loading,true)
  assert.deepEqual(client.requests[0].entryScope,{ids:['a','b','c','d'],day:date})
  assert.deepEqual(client.requests[0].balanceScope,client.requests[0].entryScope)
  assert.equal(client.requests[0].month,'2026-10-01')
  h.props([data.locations[1]],date)
  assert.equal(client.watches[0].stopped,true)
  client.requests[1].resolve({data:data.targets});await h.flush()
  assert.equal(h.render().rows[0].loc.id,'b')
  client.requests[0].reject(new Error('late prior scope'));await h.flush()
  assert.equal(h.render().error,'');assert.equal(h.render().rows[0].loc.id,'b')
  h.unmount();assert.equal(client.watches.at(-1).stopped,true)
})

test('shared refresh updates scores from corrections, ignores overlapping older reads, and fails closed on read errors', async () => {
  const client=reads(),data=fixture(),h=reportHook(client,data.locations)
  h.render();client.requests[0].resolve({data:data.targets});await h.flush()
  const before=h.render().rows.find(r=>r.loc.id==='a').score
  const first=client.watches[0].load(),second=h.render().refresh()
  const corrected=data.targets.map(t=>({...t,desired_rating: t.location_id==='a'?5:t.desired_rating}))
  client.requests[2].resolve({data:corrected});await second;await h.flush()
  const after=h.render().rows.find(r=>r.loc.id==='a').score
  assert.notEqual(after,before)
  client.requests[1].resolve({data:data.targets});await first;await h.flush()
  assert.equal(h.render().rows.find(r=>r.loc.id==='a').score,after)
  const failed=h.render().refresh();client.requests[3].resolve({error:new Error('denied')});await failed;await h.flush()
  assert.equal(h.render().rows.length,0);assert.match(h.render().error,/Unable to load/)
  h.unmount()
})

test('unsupported period and empty location scopes issue no Budget queries and cannot reuse previous rows', async () => {
  const client=reads(),h=reportHook(client,fixture().locations,null)
  h.render();await h.flush();assert.equal(client.requests.length,0);assert.deepEqual(h.render().rows,[])
  h.props([],date);await h.flush();assert.equal(client.requests.length,0);assert.deepEqual(h.render().rows,[])
  h.unmount()
})

test('zero-data eligible locations display official 0.0 and a numeric rank in both scored Reports views',()=>{
 const data=fixture();data.entries=[];data.balances=[]
 const result=reports(data)
 assert.ok(result.rows.every(r=>r.score===0 && r.rank===1))
 for(const row of rowsOf(result.budget)){assert.equal(plain(row[0]),'1');assert.match(plain(row[14]),/^0.0/)}
 for(const html of [result.budget,result.site]){
  assert.doesNotMatch(html,/Unranked|Provisional preview|no official score/)
  assert.match(html,/Last entry: None this month/)
  assert.match(html,/Official score: 0.0 \/ 100 · Rank: 1/)
 }
 const siteRows=rowsOf(result.site).filter(row=>plain(row[0]).startsWith('Site '))
 for(const row of siteRows){assert.equal(plain(row[8]),'1');assert.match(plain(row[16]),/^0.0/)}
})

test('shared KPI table retains supported stale score/rank, reporting dates and provisional revenue labels in exports',()=>{
 const data=fixture();data.entries[0].entry_date='2026-10-02';data.balances[0].cutoff_business_date='2026-10-01'
 const budgetRows=buildBudgetReportRows(data,date),row=budgetRows.find(r=>r.loc.id==='a')
 let spec
 const globals={...kpiTableBindings(),...helpers,...colors,...display,pct1,fmtNum,BudgetScoreDetails:details.default,formatBudgetScore:details.formatBudgetScore,BudgetSourceNote:Placeholder,
  ExportMenu:Placeholder,fmtDateRange:()=> 'October',exportCsv:value=>{spec=value}}
 const source={notes:[],totals:budgetRows.map(r=>budgetPerformanceRow(r.entry,'mtd',r.scoringResult.businessDate)).filter(Boolean)}
 const h=locationHelpHarness('components/SiteMetricTable',globals,{source,locations:data.locations,dateRange,budgetRows,title:'MTD Performance'},'PerformanceTable')
 h.find(n=>n.type===Placeholder&&n.props.items).props.items[2].run()
 const exported=spec.rows.find(r=>r[0]==='Site a')
 assert.equal(exported[8],row.rank);assert.equal(exported[16],row.score.toFixed(1))
 const html=renderToStaticMarkup(h.render())
 assert.match(html,/Last entry: 2026-10-02/)
 assert.match(html,/Provisional source; not complete verified MTD actual revenue/)
 assert.match(html,/Stale entry/)
 assert.doesNotMatch(html,/no official score|Provisional preview/)
})

// Synthetic fixtures based on the reported discrepancy, not live source records.
function overlapFixture() {
  const data = fixture()
  data.locations = data.locations.slice(0, 3)
  data.locations[0].name = '1520-Cleveland'
  data.locations[1].name = '1519-Greenville'
  data.locations[2].show_budget_tracking = false
  data.entries = data.entries.slice(0, 2).map((entry, i) => ({ ...entry,
    entry_date: '2026-10-31', mtd_washes: i ? 10114 : 10096,
    mtd_redemptions: 7000, mtd_basic: 20, mtd_good: 30,
    mtd_better: 40, mtd_best: 50, current_reviews: 12,
  }))
  const log = (location_id, total_washes, extra = {}) => ({ location_id,
    log_date: '2026-10-30', time_slot: '20:00', split_index: 0,
    total_washes, member_washes: 6000, memberships_sold: 100,
    opportunities: 2000, better: 30, best: 40, google_reviews: 8, ...extra })
  return { data, range: { start: '2026-10-01', end: '2026-10-30' }, logs: [
    log('a', 9390), log('b', 9036),
    log('c', 50, { member_washes: 30, memberships_sold: 4,
      opportunities: 24, better: 1, best: 2, google_reviews: 3 }),
  ] }
}
test('Cleveland and Greenville contribute one Budget snapshot despite overlapping Daily Logs', () => {
  const { data, range, logs } = overlapFixture()
  const before = structuredClone({ data, logs })
  const baseline = reports(data, data.locations, range)
  const result = reports(data, data.locations, range, logs)
  for (const [id, tw] of [['a', 10096], ['b', 10114]]) {
    const site = result.source.sites.find(row => row.location.id === id)
    assert.deepEqual(site.parts.tw, [{ start: range.start, end: range.end, value: tw, source: 'Budget Tracker' }])
  }
  assert.equal(summarizeSitePerformance(result.source.sites).tw, 20260)
  assert.deepEqual(result.rows, baseline.rows)
  const filtered = reports(data, [data.locations[0]], range, logs)
  assert.deepEqual(filtered.source.sites, result.source.sites.slice(0, 1))
  assert.deepEqual(filtered.rows, result.rows)
  assert.deepEqual({ data, logs }, before)
})

test('non-Budget logs retain latest split selection through the selected business date', () => {
  const { data, range, logs } = overlapFixture()
  logs.push({ ...logs[2], time_slot: '09:00', total_washes: 20 },
    { ...logs[2], split_index: 1, total_washes: 60 },
    { ...logs[2], log_date: '2026-10-29', total_washes: 40 },
    { ...logs[2], log_date: '2026-10-31', total_washes: 999 })
  const result = reports(data, data.locations, range, logs)
  const site = result.source.sites.find(site => site.location.id === 'c')
  assert.equal(summarizeSitePerformance([site]).tw, 100)
  assert.equal(site.parts.tw.at(-1).end, '2026-10-30')
})

test('missing or invalid Budget MTD counts stay unavailable rather than changing source', () => {
  const { data, range, logs } = overlapFixture()
  data.entries = data.entries.filter(e => e.location_id !== 'a')
  data.entries[0].mtd_redemptions = null
  const result = reports(data, data.locations, range, logs)
  for (const site of result.source.sites.slice(0, 2)) {
    const metrics = summarizeSitePerformance([site])
    assert.equal(metrics.tw, null)
    assert.equal(metrics.conversion, null)
    assert.deepEqual(site.parts.tw, [])
  }
})

test('December 1 loader requests November targets and includes the closing morning', () => {
  const client = reads(), data = fixture(), h = reportHook(client, data.locations)
  h.props(data.locations, '2026-12-01')
  assert.equal(client.requests.at(-1).month, '2026-11-01')
  assert.equal(client.requests.at(-1).entryScope.day, '2026-12-01')
  h.unmount()
})

test('November reported revenue is dated consistently in both report layouts', () => {
  const data = fixture()
  data.targets = data.targets.map(t => ({ ...t, target_month: '2026-11-01' }))
  data.entries = data.entries.map(e => ({ ...e, entry_date: '2026-11-03', mtd_revenue_actual: 123.45 }))
  data.balances = []
  const result = reports(data, data.locations, { start: '2026-11-01', end: '2026-11-02' })
  assertParity(result)
  assert.match(result.site, /\$123\.45/)
  assert.match(result.budget, /reported MTD · through 2026-11-02/)
})

test('a daily-budget read failure leaves reported revenue and other KPIs visible', async () => {
  const client = reads(), data = fixture()
  client.fetchDailyRevenueGoals = async () => { throw new Error('denied') }
  client.fetchStartingBalances = async () => []
  client.fetchRevenueEntries = async () => data.entries.map(e => ({ ...e, entry_date: '2026-11-02', mtd_revenue_actual: 123.45 }))
  const h = reportHook(client, data.locations, '2026-11-03')
  h.render()
  client.requests[0].resolve({ data: data.targets.map(t => ({ ...t, target_month: '2026-11-01' })) })
  await h.flush()
  const result = h.render()
  assert.equal(result.error, '')
  assert.match(result.goalError, /Daily revenue goals unavailable/)
  assert.equal(result.rows[0].rev.reported.amount, 123.45)
  assert.equal(result.rows[0].plan.expected, null)
  assert.equal(result.rows[0].scoringResult.washes, 100)
  h.unmount()
})

test('Budget reporting uses completed Official DVT with empty legacy financial feeds', async () => {
  const client = reads(), data = fixture()
  const loc = data.locations[0]
  client.readSitePerformanceDvt = async (_client, ids, range) => {
    assert.deepEqual(ids, [loc.id])
    assert.deepEqual(range, dateRange)
    return {
      enabled: true,
      completed_through: dateRange.end,
      byId: new Map([[loc.id, {
        takeover: dateRange.start,
        cutoff: dateRange.end,
        completed_through: dateRange.end,
        periods: [
          { grain: 'daily', date: dateRange.start, values: { T: '0', H: '40', CR: '2' } },
          { grain: 'daily', date: dateRange.end, values: { H: '60', CR: '3' } },
        ],
      }]]),
    }
  }
  const h = reportHook(client, [loc])
  h.render()
  client.requests[0].resolve({ data: data.targets })
  const result = await h.flush()
  assert.equal(result.error, '')
  const [row] = result.rows
  assert.equal(row.official.tw.value, 100)
  assert.equal(row.mtd.plansSold, 5)
  assert.equal(row.official.revenue.value, 0, 'the published zero survives')
  assert.equal(row.official.revenue.status, 'partial', 'the missing date is never inferred as zero')
  assert.equal(row.entry.location_id, loc.id, 'the manual Budget entry remains available')
  h.unmount()
})

test('consolidated table exports one total revenue column and recalculates the visible filtered RPC', () => {
  const locations = fixture().locations.slice(0, 2)
  const range = { start: '2026-11-30', end: '2026-11-30' }
  const records = locations.map((location, i) => ({
    location_id: location.id, business_date: range.start, validation: 'validated', financial_status: 'reconciled',
    document: { metrics: { total: 10000, washes: i ? 100 : 50 } },
  }))
  const sites = buildSitePerformance({ locations, range, records, goals: [], entries: [], logs: [], budgetRows: [] })
  let spec
  const bindings = kpiTableBindings()
  const h = locationHelpHarness('components/SiteMetricTable', { ...bindings, ...helpers, ...display, ...colors,
    pct1, fmtNum, summarizeSitePerformance, BudgetSourceNote: Placeholder, ExportMenu: Placeholder,
    fmtDateRange: () => 'November', exportCsv: value => { spec = value },
  }, { source: { sites, totals: [], notes: [] }, locations, dateRange: range }, 'PerformanceTable')
  const csv = action => h.find(n => n.type === Placeholder && n.props.items).props.items[action].run()
  h.find(n => n.type === 'button' && n.props.children?.[0] === 'RPC').props.onClick()
  csv(2)
  const rpc = spec.columns.findIndex(c => c.label === 'RPC')
  assert.equal(spec.columns.filter(c => c.label === 'Total Revenue').length, 1)
  assert.deepEqual(spec.rows.map(row => row[rpc]), [2, 1])
  assert.equal(spec.totalsRow[rpc], 1.33)
  h.find(n => n.type === bindings.KpiTableControls).props.update(previous => ({
    ...previous, filters: { rpc: { op: 'gte', value: '2' } },
  }))
  csv(5)
  assert.equal(spec.rows.length, 1)
  assert.equal(spec.totalsRow[rpc], 2)
  assert.match(spec.filename, /2026-11-30_to_2026-11-30_visible$/)
  h.unmount()
})

test('Site Performance uses available POS measures with compatible manual fallbacks, without changing scoring rules', () => {
  const data = fixture()
  const range = { preset: 'month_to_date', start: '2026-12-01', end: '2026-12-02' }
  data.locations[1].opportunities_formula = 'detailed'
  data.targets = data.targets.map(target => ({ ...target, target_month: range.start }))
  data.entries = data.entries.map(entry => ({ ...entry, entry_date: '2026-12-02', mtd_revenue_actual: 843,
    mtd_washes: 92, mtd_redemptions: 69, mtd_wash_overrides: 3, mtd_membership_actual: 105 }))
  data.records = data.locations.map(location => ({
    location_id: location.id, business_date: range.start, validation: 'validated',
    document: { quality: { revenueStatus: 'supported' }, metrics: {
      total: 15000, retail: 10000, washes: 900, redemptions: 300, memberships: 80, opportunities: 600,
    } },
  }))
  const result = reports(data, undefined, range, [
    { location_id: 'a', log_date: range.end, time_slot: '23:59', total_washes: 1000 },
  ])
  const [simple, detailed] = result.source.sites.map(site => summarizeSitePerformance([site]))
  assertParity(result)
  for (const [i, displayed] of [simple, detailed].entries()) {
    const budget = result.rows[i]
    assert.equal(displayed.tw, 900)
    assert.equal(displayed.mw, 300)
    assert.equal(displayed.ms, 80)
    assert.equal(displayed.opp, 600)
    assert.equal(displayed.conversion, 80 / 600)
    assert.equal(displayed.p_mix, budget.mtd.pmix)
    assert.equal(displayed.revenue, 150)
    assert.equal(budget.rev.reported.amount, 843)
    assert.equal(displayed.retailRevenue, 100)
    assert.deepEqual(displayed.coverage.tw.sources, ['POS'])
    assert.deepEqual(displayed.coverage.retailRevenue.sources, ['POS'])
  }
  assert.deepEqual([simple.opp, detailed.opp], [600, 600])
  assert.equal(summarizeSitePerformance(result.source.sites.slice(0, 2)).conversion, 160 / 1200)
})

test('both report tabs use the same completed business date at a timezone and month boundary', () => {
  const range = { preset: 'custom', start: '2026-11-29', end: '2026-12-01' }
  const sites = [{ timezone: 'America/New_York' }, { timezone: 'America/Phoenix' }]
  assert.deepEqual(completedBudgetReportPeriod(range, sites, new Date('2026-12-01T05:30:00Z')),
    { reportingDate: '2026-11-30', businessDate: '2026-11-29', supported: false })
})

test('a range ending in the future is scored through the last completed business date', () => {
  const expected = { reportingDate: '2026-12-07', businessDate: '2026-12-06', supported: true }
  for (const preset of ['custom', 'month_to_date', undefined]) {
    assert.deepEqual(budgetReportPeriod({ preset, start: '2026-12-01', end: '2026-12-31' }, '2026-12-07'), expected)
  }
  // Past custom ranges stay literal and unscored.
  assert.equal(budgetReportPeriod({ preset: 'custom', start: '2026-12-01', end: '2026-12-03' }, '2026-12-07').supported, false)
  // Official DVT completed through Dec 6 while the calendar says Dec 7: score through Dec 6.
  const now = new Date('2026-12-08T18:00:00Z')
  const locations = [{ timezone: 'America/New_York' }]
  assert.equal(completedBudgetReportPeriod({ preset: 'custom', start: '2026-12-01', end: '2026-12-31' }, locations, now).businessDate, '2026-12-07')
  assert.deepEqual(completedBudgetReportPeriod({ preset: 'custom', start: '2026-12-01', end: '2026-12-31' }, locations, now, '2026-12-06'), expected)
  // A later DVT date never extends past the calendar's completed date.
  assert.equal(completedBudgetReportPeriod({ preset: 'month_to_date', start: '2026-12-01', end: '2026-12-08' }, locations, now, '2026-12-09').businessDate, '2026-12-07')
})


test('published Site Performance renders completed dates, configured targets and a single review date', () => {
  const loc = { id: 'a', name: 'Site A' }
  const range = { start: '2026-12-01', end: '2026-12-03', preset: 'month_to_date' }
  const values = { T: '90', H: '10', F: '5', G: '5', CR: '2', BF: '5', CV: '0.4', CO: '1', CP: '0' }
  const periods = [
    { date: '2026-11-30', grain: 'daily', values: { CX: '100' } },
    { date: '2026-12-01', grain: 'daily', values: { ...values, CX: '101' } },
    { date: '2026-12-02', grain: 'daily', values: { ...values, CX: '102' } },
    { date: '2026-12-03', grain: 'daily', provisional: true, values: { T: '9999' } },
  ]
  const authority = { enabled: true, source_at: '2026-12-03T12:00:00Z', review_through: '2026-12-01',
    completed_through: '2026-12-02', byId: new Map([['a', {
      takeover: '2026-11-30', cutoff: '2026-12-03', completed_through: '2026-12-02', periods,
      reviews: { start: '2026-12-01', end: '2026-12-01', days: { '2026-12-01': [0,0,0,0,3] } },
    }]]) }
  let reportRange
  const Site = compile('SitePerformanceReport', {
    ...dvt, useCompanySiteLayout: () => ({}), useAuth: () => ({ profile: { id: 'p' } }),
    useSitePerformanceDvt: () => ({ data: authority }), fmtDateRange: (start, end) => `${start} – ${end}`,
    POS_START: '2026-11-01', usePosMembershipReport: () => null, topMembershipSeller, membershipCoverage, isDrbLocation,
    useSitePerformanceReportData(locations, _scoring, effective) {
      reportRange = effective
      const targets = ['2026-12-01', '2026-12-02'].map(business_date => ({ business_date, location_id: 'a', total: '100' }))
      return { report: {}, sites: buildPosPerformance(locations, [], targets, effective.start, effective.end).rows,
        sources: { errors: [] } }
    },
    PerformanceTable: Table,
  })
  const html = renderToStaticMarkup(React.createElement(Site, { locations: [loc], scoringLocations: [], dateRange: range }))
  assert.equal(reportRange.end, '2026-12-02')
  assert.match(html, /2026-12-01 – 2026-12-02/)
  assert.equal(html.match(/Latest completed DVT business date/g).length, 1)
  assert.equal(html.match(/Latest review/g).length, 1)
  assert.match(html, /\$180\.00/)
  assert.match(html, /\$200\.00/)
  assert.match(html, /-10\.0%/)
  assert.match(html, /data-column="startingMembers"[^>]*>100<\/td><td[^>]*data-column="members"[^>]*>102<\/td>/)
  assert.match(html, /aria-label="Resize Total Revenue"/)
  assert.match(html, /data-band="4" data-column="conversion"/)
  assert.match(html, /data-band="2" data-column="p_mix"/)
  assert.match(html, /data-band="4" data-column="memberGrowthPct"/)
  assert.match(html, /data-band="2" data-column="netNewDaily"/)
  assert.doesNotMatch(html, /data-band="." data-column="retailMix"/)
  assert.match(html, /class="market-total font-bold"/)
  assert.doesNotMatch(html.split('class="market-total font-bold"').at(-1), /data-band=/)
  assert.doesNotMatch(html, /Partial official coverage|DVT completed through|\(legacy\)|<details open/)
})
