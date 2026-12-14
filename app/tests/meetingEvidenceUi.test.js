import { renderToStaticMarkup } from 'react-dom/server'
import { pct1 } from '../src/utils/budgetMath.js'
import { performanceBand } from '../src/leadership/marketTargets.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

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
    TIME_SLOTS: [{ value: '0800', label: '8 AM' }],
  }
  const props = { logs: [], locations: [{ id: 'site-a' }], dateRange: { start: '2026-11-08', end: '2026-12-05' } }
  const meeting = locationHelpHarness('components/DayOfWeekSection', globals, { ...props, showAllHourlyDays: true })
  const cards = meeting.all(node => node.type === HourlyStackedChart)
  assert.deepEqual(cards.map(card => card.props.title), weekdays.map(day => day + ' — Avg'))
  assert.ok(cards.every(card => card.props.data.every(row => row.tw === 0)))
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
