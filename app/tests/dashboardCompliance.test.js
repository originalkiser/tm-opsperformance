import test from 'node:test'
import assert from 'node:assert/strict'
import { dashboardComplianceRows, complianceDateRange } from '../src/utils/dashboardCompliance.js'

const site = { id: 'a', name: 'East', timezone: 'America/New_York', show_budget_tracking: true, show_ownership_tools: true }
const west = { ...site, id: 'b', name: 'West', timezone: 'America/Phoenix' }
const monday = '2026-12-14'
const submission = (template_key, period_date, status = 'submitted', location_id = site.id) =>
  ({ template_key, period_date, status, location_id })
const sources = (submissions = []) => ({
  checklist: { locations: [site, west], weekly_cycle_start: '2026-12-08', submissions },
  templateKeys: ['opening', 'midday', 'closing', 'weekly', 'weekly_pm'], closures: [],
})

test('cards contain only checklists and prioritize locations with outstanding work', () => {
  const data = sources([
    ...['opening', 'midday', 'closing'].map(key => submission(key, monday)),
    submission('weekly', '2026-12-08'), submission('weekly_pm', '2026-12-08'),
  ])
  const [mountain, east] = dashboardComplianceRows([site, west], data, new Date('2026-12-15T01:00:00Z'))
  assert.equal(mountain.site.id, west.id)
  assert.deepEqual([east.completed, east.tasks.length], [5, 5])
  assert.deepEqual(east.tasks.map(task => task.task), data.templateKeys)
})

test('site-local dates and closures stay scoped and absent PM templates are excluded', () => {
  const now = new Date('2026-12-15T06:00:00Z')
  assert.deepEqual(complianceDateRange([site, west], now), { start: monday, end: '2026-12-15' })
  const data = sources([submission('opening', '2026-12-15', 'draft')])
  data.closures = [{ day: monday, location_id: west.id }]
  data.templateKeys.pop()
  const [east, mountain] = dashboardComplianceRows([site, west], data, now)
  assert.deepEqual(east.tasks.map(task => task.status), Array(4).fill('pending'))
  assert.equal(mountain.closed, true)
  assert.equal(mountain.tasks.length, 0)
})

test('a missed weekly deadline remains visible when the next cycle opens', () => {
  const data = sources([submission('weekly_pm','2026-11-30')])
  data.checklist.weekly_periods = [{ location_id: site.id, period_date: '2026-11-30',
    weekly_timing: { due_at: '2026-12-08T05:00:00Z' } }]
  const [before] = dashboardComplianceRows([site], data, new Date('2026-12-08T04:59:00Z'))
  const [after] = dashboardComplianceRows([site], data, new Date('2026-12-08T05:00:00Z'))
  assert.equal(before.tasks.find(task => task.task === 'weekly').status, 'pending')
  assert.deepEqual(after.tasks.slice(-2).map(task => [task.status, task.period]), [['overdue', '2026-11-30'], ['pending', undefined]])
})
