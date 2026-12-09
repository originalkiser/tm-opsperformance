import { renderToStaticMarkup } from 'react-dom/server'
import { pct1 } from '../src/utils/budgetMath.js'
import { convTextCls, pmixTextCls } from '../src/utils/metricColors.js'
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
  const globals = { pct1, convTextCls, pmixTextCls }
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
  assert.match(current, /-26\.4%/)
  assert.match(current, /text-yellow-600[^>]+>8\.3%/)
  const historical = render({ periods: [period] })
  assert.match(historical, /Coverage/)
  assert.match(historical, /\$63,358\.73/)
  assert.doesNotMatch(historical, /Revenue Performance/)
})
