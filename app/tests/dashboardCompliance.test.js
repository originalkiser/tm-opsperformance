import test from 'node:test'
import assert from 'node:assert/strict'
import { dashboardComplianceRows, complianceDateRange } from '../src/utils/dashboardCompliance.js'
import { ALL_DAILY_FIELDS } from '../src/utils/budgetDailyFields.js'

const site = { id: 'a', name: 'East', timezone: 'America/New_York', show_budget_tracking: true, show_ownership_tools: true }
const west = { ...site, id: 'b', name: 'West', timezone: 'America/Phoenix' }
const monday = '2026-12-14'
const submission = (template_key, period_date, status = 'submitted', location_id = site.id) =>
  ({ template_key, period_date, status, location_id })
const sources = (submissions = []) => ({
  checklist: { locations: [site, west], weekly_cycle_start: '2026-12-08', submissions },
  budgets: [], ownership: [], closures: [],
})

test('Monday credits saved submissions from the applicable Tuesday-start reporting week and completed morning records', () => {
  const data = sources([
    ...['opening', 'midday', 'closing'].map(key => submission(key, monday)),
    submission('weekly', '2026-12-08'), submission('weekly_pm', '2026-12-08'),
    submission('weekly', '2026-12-01', 'submitted', west.id),
  ])
  data.budgets = [{ ...Object.fromEntries(ALL_DAILY_FIELDS.map(field => [field.key, 0])), location_id: site.id, entry_date: monday }]
  data.ownership = [{ location_id: site.id, log_date: monday, submitted_at: '2026-12-14T13:00:00Z' }]
  const [east, mountain] = dashboardComplianceRows([site, west], data, new Date('2026-12-15T01:00:00Z'))
  assert.deepEqual([east.completed, east.tasks.length], [7, 7])
  assert.deepEqual([mountain.completed, mountain.tasks.length], [0, 7])
  assert.equal(mountain.tasks.find(task => task.task === 'weekly').status, 'pending')
})

test('different site-local dates, closures and morning or daily overdue states do not cross sites', () => {
  const now = new Date('2026-12-15T06:00:00Z')
  assert.deepEqual(complianceDateRange([site, west], now), { start: monday, end: '2026-12-15' })
  const data = sources([submission('opening', '2026-12-15', 'draft'), submission('opening', monday)])
  data.closures = [{ day: monday, location_id: west.id }]
  const [east, mountain] = dashboardComplianceRows([site, west], data, now)
  assert.equal(east.completed, 0)
  assert.equal(east.tasks.length, 5)
  assert.deepEqual(east.tasks.map(task => task.status), ['pending', 'none', 'none', 'pending', 'pending'])
  assert.equal(mountain.closed, true)
  assert.equal(mountain.tasks.length, 0)
  const [later] = dashboardComplianceRows([site], data, new Date('2026-12-15T15:00:00Z'))
  assert.deepEqual(later.tasks.map(task => task.status), ['pending', 'overdue', 'overdue', 'pending', 'pending'])
})

test('uses the saved entry for the current site-local morning and excludes disabled tasks', () => {
  const disabled = { ...west, show_budget_tracking: false, show_ownership_tools: false }
  const data = sources()
  const complete = Object.fromEntries(ALL_DAILY_FIELDS.map(field => [field.key, 0]))
  data.budgets = [
    { ...complete, location_id: site.id, entry_date: '2026-12-13' },
    { ...complete, location_id: disabled.id, entry_date: monday },
  ]
  data.ownership = [{ location_id: disabled.id, log_date: monday, submitted_at: '2026-12-14T13:00:00Z' }]
  const [east, mountain] = dashboardComplianceRows([site, disabled], data, new Date('2026-12-14T14:00:00Z'))
  assert.deepEqual([east.completed, east.tasks.length, east.tasks[1].status], [0, 7, 'pending'])
  assert.deepEqual([mountain.completed, mountain.tasks.length], [0, 5])
})

test('December 7 credits the transition period and December 8 drops the Monday requirements', () => {
  const data = sources([submission('weekly','2026-11-30'), submission('weekly_pm','2026-11-30')])
  const [closingWeek] = dashboardComplianceRows([site], data, new Date('2026-12-08T04:59:00Z'))
  const [newWeek] = dashboardComplianceRows([site], data, new Date('2026-12-08T05:00:00Z'))
  assert.deepEqual([closingWeek.date, closingWeek.completed, closingWeek.tasks.length], ['2026-12-07', 2, 7])
  assert.deepEqual([newWeek.date, newWeek.completed, newWeek.tasks.length], ['2026-12-08', 0, 5])
})
