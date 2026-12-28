import { renderToStaticMarkup } from 'react-dom/server'
import { gmTeamSalesRange, meetingRanges } from '../src/leadership/meetingModel.js'
import { pct1 } from '../src/utils/budgetMath.js'
import { formatGmKpi, gmKpiChange, gmKpiRanges, gmKpiReadRange, gmKpiPeriod } from '../src/leadership/gmPerformance.js'
import { budgetUsed } from '../src/leadership/meetingAgendaTools.js'
import { laborLimits, marketBand, marketTargets, performanceBand } from '../src/leadership/marketTargets.js'
import { marketColumns } from '../src/leadership/marketSnapshot.js'
import { activeFilter, filterRows, visibleColumns } from '../src/utils/performanceColumns.js'
import { orderReportRows } from '../src/utils/reportLayoutSort.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

import { hourlyDeltasByDay, employeeDeltasByDay } from '../src/utils/logMath.js'
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

test('market tables score the full per-site average once and preserve historical units', () => {
  const stub = () => null
  const site = (label, netDaily) => ({ label, values: { netDaily } })
  const render = (total, legacy = false, filters = {}) => {
    const period = { label: 'MTD', warnings: [], rows: [site('A', 3), site('B', 1),
      { label: 'Subtotal', total: true, ...total }] }
    const props = locationHelpHarness('leadership/MarketSnapshotTables', { marketColumns, MarketKpis: stub },
      { period, legacy }, 'MarketPerformance').find(node => node.type === stub).props
    return renderToStaticMarkup(locationHelpHarness('leadership/MarketKpis', {
      marketColumns, laborLimits, marketBand, marketTargets, activeFilter, filterRows, visibleColumns, orderReportRows,
      useDisplayAuth: () => ({}), useLayoutEffect: stub, KpiTableControls: stub,
      ReportLayoutColumns: stub, ReportLayoutHeader: stub,
      useReportTableLayout: () => ({ config: { order: ['name','netDaily'], hidden: [], filters },
        sort: { col: 'name', dir: 'asc' }, width: c => c.width }),
    }, props).render())
  }
  const current = { netDailyBasis: 'per-site', values: { netDaily: 2 } }
  const html = render(current, false, { netDaily: { op: 'eq', value: '3' } })
  assert.match(html, />3\.00</)
  assert.doesNotMatch(html, />1\.00</)
  assert.match(html, /Subtotal \(all sites\).*data-band="4"[^>]*>2\.00<span[^>]*>per site/)
  assert.match(render({ ...current, values: { netDaily: -3.125 } }), />-3\.13<span/)
  assert.match(render({ ...current, partial: ['netDaily'] }), /Subtotal.*<td data-report-number="true">2\.00 \*/)
  assert.match(render({ values: { netDaily: 2 } }), /Subtotal.*data-band="2"[^>]*>2\.00<\/td>/)
  assert.match(render({ values: { netDaily: 2 } }, true), /Subtotal.*data-band="4"[^>]*>2\.00<\/td>/)
})

test('market tables color labor without salary only where the column exists', () => {
  const stub = () => null
  const render = laborWeek => renderToStaticMarkup(locationHelpHarness('leadership/MarketKpis', {
    marketColumns, laborLimits, marketBand, marketTargets, activeFilter, filterRows, visibleColumns, orderReportRows,
    useDisplayAuth: () => ({}), useLayoutEffect: stub, KpiTableControls: stub,
    ReportLayoutColumns: stub, ReportLayoutHeader: stub,
    useReportTableLayout: () => ({ config: { order: ['name', 'laborUsed', 'hourlyUsed'], hidden: [], filters: {} },
      sort: { col: 'name', dir: 'asc' }, width: c => c.width }),
  }, { display: value => String(value), period: { label: 'Last Week', laborWeek, warnings: [],
    rows: [.97, 1.01, 1.03].map((hourlyUsed, i) => ({ label: 'Site ' + i, values: { laborUsed: 1.3, hourlyUsed } })) } }).render())
  const html = render({ start: '2026-12-20', end: '2026-12-26' })
  for (const [value, band] of [[.97, 4], [1.01, 2], [1.03, 0]]) assert.match(html, new RegExp(`data-band="${band}"[^>]*>${value}<`))
  assert.doesNotMatch(html, /data-band[^>]*>1\.3</)
  assert.match(html, /Labor % without salary<\/th><td[^>]*>&gt; 102%/)
  assert.doesNotMatch(render(null), /Labor % without salary/)
})

test('the meeting Day of Week view renders all seven existing hourly chart cards without inventing data', () => {
  const HourlyStackedChart = () => null
  const globals = {
    HourlyStackedChart,
    useDisplayAuth: () => ({ profile: { id: 'reviewer' } }),
    useSitePerformanceDvt: () => ({ data: { enabled: false } }),
    useBudgetPerformance: () => ({ daily: [] }),
    useMemo: compute => compute(),
    fmtDateRange: () => '',
    BudgetSourceNote: () => null,
    hourlyDeltasByDay, employeeDeltasByDay,
    TIME_SLOTS: ['08','09','10','12','20'].map(hour => ({ value: hour + ':00:00' })),
  }
  const props = { logs: [], locations: [{ id: 'site-a' }], dateRange: { start: '2026-11-08', end: '2026-12-05' } }
  const meeting = locationHelpHarness('components/DayOfWeekSection', globals, { ...props, showAllHourlyDays: true })
  const cards = meeting.all(node => node.type === HourlyStackedChart)
  assert.deepEqual(cards.map(card => card.props.title), weekdays.map(day => day + ' — Avg'))
  assert.ok(cards.every(card => card.props.data.every(row => row.tw === 0)))
  const logs = [['08:15', 4], ['09:00', 12], ['09:30', 16], ['10:00', 22], ['20:00', 24]]
    .map(([time, total_washes]) => ({ location_id: 'site-a', log_date: '2026-11-09', time_slot: time + ':00', total_washes }))
  const history = locationHelpHarness('components/DayOfWeekSection', globals, { ...props, logs, showAllHourlyDays: true })
  const monday = history.find(node => node.type === HourlyStackedChart && node.props.title === 'Monday — Avg')
  assert.deepEqual(monday.props.data.map(r => [r.label, r.tw]), [
    ['7 AM–8 AM', 0], ['8 AM–9 AM', 12], ['9 AM–10 AM', 10], ['11 AM–12 PM', 0], ['7 PM–8 PM', 2],
  ])
  const report = locationHelpHarness('components/DayOfWeekSection', globals, props)
  assert.equal(report.all(node => node.type === HourlyStackedChart).length, 0)
})


test('weekly GM snapshot groups the shared metric values and keeps historical snapshots readable', () => {
  const period = { label: 'MTD', start: '2026-12-01', end: '2026-12-08', warnings: [], rows: [{
    label: 'Allen', values: { tw: 2563, opp: 744, retailMix: .638, mw: 1819, p_mix: .915, conversion: .083,
      revenue: 63358.73, target: 86115.37, comparison: -.264, members: 4615, memberGrowthPct: -.01 },
  }] }
  const globals = { pct1, performanceBand }
  const render = snapshot => renderToStaticMarkup(locationHelpHarness(
    'leadership/MeetingSnapshot', globals, { snapshot }, 'SnapshotView',
  ).render())
  const current = render({ layout: 'gm-performance-v1', periods: [period] })
  for (const label of ['Wash Volume &amp; Product Mix', 'Revenue Performance', 'Membership Health',
    'Retail P-Mix', 'Membership Sold P-Mix', 'Revenue vs. Goal (%)', 'Current Active Members']) {
    assert.ok(current.includes(label), label)
  }
  assert.match(current, /2026-12-01 through 2026-12-08/)
  assert.match(current, /\$86,115\.37/)
  assert.match(current, /data-band="0"[^>]+>-26\.4%/)
  const varianceMarkup = value => render({ layout: 'gm-performance-v1', periods: [{
    ...period, rows: [{ ...period.rows[0], values: { ...period.rows[0].values, comparison: value } }],
  }] }).match(/Revenue vs\. Goal \(%\)<\/dt><dd([^>]*)>([^<]*)/).slice(1)
  assert.match(varianceMarkup(.125)[0], /data-band="4"/)
  assert.equal(varianceMarkup(.125)[1], '12.5%')
  assert.match(varianceMarkup(0)[0], /data-band="3"/)
  assert.doesNotMatch(varianceMarkup(null)[0], /data-band/)
  assert.equal(varianceMarkup(null)[1], '—')
  assert.match(current, /data-band="2"[^>]+>8\.3%/)
  assert.match(current, /data-band="4"[^>]+>63\.8%/)
  assert.match(current, /data-band="2"[^>]+>-1\.0%/)
  const historical = render({ periods: [period] })
  assert.match(historical, /Coverage/)
  assert.match(historical, /\$63,358\.73/)
  assert.doesNotMatch(historical, /Revenue Performance/)
  const MarketPerformance = ({ period }) => period.label
  const MarketReportInformation = () => 'Market report information'
  const recap = locationHelpHarness('leadership/MeetingSnapshot',
    { ...globals, MarketPerformance, MarketReportInformation },
    { snapshot: { layout: 'market-v2', periods: [{ ...period, label: 'Last Week' }, period] } }, 'SnapshotView')
  assert.deepEqual(recap.all(node => node.type === MarketPerformance).map(node => node.props.period.label), ['Last Week', 'MTD'])
})

test('GM scorecards use exact adjacent months with all ten categories, zeros and missing scores', async () => {
  const scoring = await import('../src/utils/scorecard.js')
  const months = scoring.scorecardMonths('2027-01-01')
  assert.deepEqual(months,['2027-01-01','2026-12-01'])
  assert.deepEqual(scoring.scorecardMonths('2026-03-31'),['2026-03-01','2026-02-01'])
  const render = rows => renderToStaticMarkup(locationHelpHarness('leadership/MeetingSupport',
    scoring,{site:{name:'Test'},months,rows},'ScorecardComparison').render())
  const jan = {score_month:months[0],problem_solving:0,communication:8}
  const dec = {score_month:months[1],problem_solving:9,communication:7}
  const html=render([dec,jan])
  assert.equal(scoring.CATEGORIES.length,10)
  for(const label of Object.values(scoring.CATEGORY_LABEL)) assert.ok(html.includes(label))
  assert.match(html,/Jan 2027.*Dec 2026.*Problem Solving.*>0<.*>9<.*Total out of 100.*>8<.*>16</)
  const missing=render([dec,{...jan,score_month:'2026-11-01'}])
  assert.match(missing,/No scorecard saved for Jan 2027.*Problem Solving.*>—<.*>9</)
})

test('new weekly KPI comparison includes all four columns, both counts, responsive wrapping, and unchanged labor', () => {
  const render = snapshot => renderToStaticMarkup(locationHelpHarness('leadership/MeetingSnapshot',
    { pct1, performanceBand, formatGmKpi, gmKpiChange, budgetUsed }, { snapshot }, 'SnapshotView').render())
  const period = (label, start, end, values, overrides = {}) => ({
    label, start, end, officialSourceAt: 'same-publication', warnings: [],
    rows: [{ label: 'Synthetic', values, coverage: { ...Object.fromEntries(Object.keys(values).map(key => [key, 'complete'])), ...overrides } }],
  })
  const last = period('Last Week', '2026-12-07', '2026-12-13', { opp: 110, opportunities: 100, ms: 2, conversion: .02, revenue: 8529.98 })
  const prior = period('Prior Week', '2026-11-30', '2026-12-06', { opp: 98, opportunities: 90, ms: 9, conversion: .1, revenue: 8400 })
  const mtd = period('MTD', '2026-12-01', '2026-12-14', { opportunities: 180, ms: 0, conversion: 0, revenue: 16033.34 }, { opportunities: 'partial' })
  const labor = { start: '2026-12-06', end: '2026-12-12', hours: 184.15, overtime: 0, carsPerHour: 3.31, budget: 210 }
  const compliance = [{ cadence: 'daily', submitted: 7, expected: 7 }]
  const saved = render({ layout: 'gm-performance-v1', periods: [last, mtd], labor, compliance })
  const current = render({ layout: 'gm-performance-v2', periods: [last, mtd, prior], labor, compliance })
  assert.equal(current.match(/<section class="rounded-lg border p-3">.*?<\/section>/)[0],
    saved.match(/<section class="rounded-lg border p-3">.*?<\/section>/)[0])
  for (const label of ['Total Opportunities', 'Total Memberships Sold', 'Retail Washes', 'Prior Week', 'Change', 'MTD', '2026-11-30 through 2026-12-06', 'Partial', 'Daily checklist']) {
    assert.ok(current.includes(label), label)
  }
  assert.match(current, /−8\.0 pp/)
  assert.match(current, /\+\$129\.98/)
  assert.match(current, /−7/)
  assert.match(current, />0<\/span>/)
  assert.match(current, /grid-cols-2.*sm:grid-cols-4/)
  assert.doesNotMatch(current, /overflow-x-auto|min-w-\[|whitespace-nowrap/)
  assert.doesNotMatch(saved, /Prior Week|Total Opportunities|Total Memberships Sold/)
})

test('GM capture uses one scoped DVT publication and waits for all three goal periods', () => {
  const loc = { id: 'a', name: 'Synthetic' }
  const ranges = [{ label: 'Last Week', start: '2026-12-07', end: '2026-12-13' }, { label: 'MTD', start: '2026-12-01', end: '2026-12-14' }]
  const authority = { data: { source_at: 'one-source', completed_through: '2026-12-14', byId: new Map() } }
  const reads = []
  let captured = null, waiting = true
  const globals = { gmKpiRanges, gmKpiReadRange, gmKpiPeriod, useMemo: calculate => calculate(),
    useAuth: () => ({ profile: { id: 'reviewer' } }),
    useSitePerformanceDvt: (locations, range, reviewer) => { reads.push({ locations, range, reviewer }); return authority },
    completedDvtRange: range => range,
    useSitePerformanceReportData: (locations, _scoring, range) => ({
      sites: waiting && range.label === 'Prior Week' ? null : [{ targetComplete: false }],
      sources: { errors: [] },
    }),
  }
  const capture = update => { captured = typeof update === 'function' ? update(captured) : update }
  const harness = locationHelpHarness('leadership/MeetingSnapshot', globals, { locations: [loc], ranges, capture }, 'CaptureGmPeriods')
  harness.render()
  assert.equal(captured, null)
  assert.equal(reads.length, 1)
  assert.deepEqual(reads[0], { locations: [loc], range: { start: '2026-11-30', end: '2026-12-14' }, reviewer: 'reviewer' })
  waiting = false
  harness.render()
  assert.equal(reads.length, 2)
  assert.deepEqual(captured.map(period => period.label), ['Last Week', 'MTD', 'Prior Week'])
  assert.ok(captured.every(period => period.officialSourceAt === 'one-source' && period.rows[0].label === 'Synthetic'))
})


test('GM Team Member Sales loads only the selected site and passes the identical rolling dates to attribution and table', async () => {
  const site = {id:'site-a', name:'Synthetic', timezone:'America/Chicago'}
  const TeamSalesTable = () => null
  const logs = [{ id:'synthetic-log' }]
  const supabase = {}
  let request
  const expected = {start:'2026-12-03',end:'2026-12-16'}
  const globals = { meetingRanges, gmTeamSalesRange: timezone => gmTeamSalesRange(timezone, new Date('2026-12-17T15:00:00Z')),
    supabase, TeamSalesTable,
    fetchEmployeeLogs: async (client, ids, range) => { request = { client, ids, range }; return logs } }
  const evidence = locationHelpHarness('leadership/MeetingSupport', globals,
    { kind:'sales', sites:[site], date:'2026-12-14', viewer:{id:'reviewer'} }, 'Evidence')
  const panel = evidence.find(node => typeof node.props?.load === 'function')
  assert.ok(panel)
  assert.deepEqual(await panel.props.load(), logs)
  assert.deepEqual(request, {client:supabase, ids:[site.id], range:expected})
  const table = panel.props.children(logs)
  assert.equal(table.type, TeamSalesTable)
  assert.deepEqual(table.props, {data:logs, locations:[site], dateRange:expected})
  assert.equal(evidence.find(node => node.type === 'p').props.children.join(''), 'Synthetic · 2026-12-03 through 2026-12-16')
})

test('GM goals reads ongoing Ownership Log goals only for the meeting site',async()=>{
  const site={id:'site-a',name:'Synthetic',timezone:'America/Chicago'}
  const goals={goal_1:'Train team',goal_2:'',goal_3:'Pump PM'}
  const calls=[]
  const query={select(fields){calls.push(fields);return this},eq(key,id){calls.push([key,id]);return this},maybeSingle:async()=>({data:goals})}
  const supabase={from(name){calls.push(name);return query}}
  const h=locationHelpHarness('leadership/MeetingSupport',{meetingRanges,supabase},
    {kind:'goals',sites:[site],date:'2026-12-14',viewer:{id:'reviewer'}},'Evidence')
  const panel=h.find(n=>typeof n.props?.load==='function')
  const html=renderToStaticMarkup(panel.props.children(await panel.props.load()))
  assert.deepEqual(calls,['ownership_wash_goals','goal_1,goal_2,goal_3',['location_id',site.id]])
  assert.match(html,/Train team.*Goal 3.*Pump PM/)
  assert.doesNotMatch(html,/Goal 2/)
  assert.match(renderToStaticMarkup(panel.props.children(null)),/No site goals/)
})

test('GM focused snapshot keeps non-salary actuals, both budgets, all KPIs and partial labels',()=>{
  const snapshot={layout:'gm-focus-v1',periods:[{label:'WTD',start:'2026-12-13',end:'2026-12-14',warnings:[],
    rows:[{values:{ms:13},coverage:{ms:'partial'}}]}],
    labor:{start:'2026-12-06',end:'2026-12-12',hourlyHours:168.09,hourlyBudget:185,hours:212.09,budget:230}}
  const render=()=>renderToStaticMarkup(locationHelpHarness('leadership/MeetingSnapshot',
    {pct1,performanceBand,formatGmKpi,gmKpiChange,budgetUsed},{snapshot},'SnapshotView').render())
  const html=render()
  assert.match(html,/Hours without salary.*168.09.*185.00 budgeted hours.*90.9%.*212.09.*230.00 budgeted hours.*92.2%/)
  assert.match(html,/Total Opportunities.*Total Memberships Sold.*13 · Partial/)
  assert.doesNotMatch(html,/Weekly KPI Comparison/)
  snapshot.labor.hourlyBudget=null
  assert.match(render(),/168.09.*Budget used · N\/A/)
})
