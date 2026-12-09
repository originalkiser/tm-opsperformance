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
