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
  closures: [],
})

test('Monday counts the three daily and two current-week checklists at every open site', () => {
  const data = sources([
    ...['opening', 'midday', 'closing'].map(key => submission(key, monday)),
    submission('weekly', '2026-12-08'), submission('weekly_pm', '2026-12-08'),
    submission('weekly', '2026-12-01', 'submitted', west.id),
  ])
  const [east, mountain] = dashboardComplianceRows([site, west], data, new Date('2026-12-15T01:00:00Z'))
  assert.deepEqual([east.completed, east.expected], [5, 5])
  assert.deepEqual([mountain.completed, mountain.expected], [0, 5])
  assert.deepEqual(east.tasks.map(task => task.task), ['opening', 'midday', 'closing', 'weekly', 'weekly_pm'])
  assert.equal(mountain.tasks.find(task => task.task === 'weekly').status, 'pending')
})

test('Tuesday through Sunday show submitted weeklies without changing the daily count', () => {
  const data = sources([submission('weekly', '2026-12-08'), submission('weekly_pm', '2026-12-08', 'draft')])
  for (let day = 8; day <= 13; day++) {
    const [row] = dashboardComplianceRows([site], data, new Date(Date.UTC(2026, 11, day, 17)))
    assert.deepEqual([row.completed, row.expected], [0, 3])
    assert.deepEqual(row.tasks.at(-1), { task: 'weekly', label: 'Weekly Administrative Checklist', status: 'complete', required: false })
    assert.equal(row.tasks.length, 4)
  }
})

test('local date rollover and closures preserve each site scope', () => {
  const now = new Date('2026-12-15T06:00:00Z')
  assert.deepEqual(complianceDateRange([site, west], now), { start: monday, end: '2026-12-15' })
  const data = sources([submission('opening', '2026-12-15', 'draft'), submission('opening', monday)])
  data.closures = [{ day: monday, location_id: west.id }]
  const [east, mountain] = dashboardComplianceRows([site, west], data, now)
  assert.deepEqual([east.completed, east.expected], [0, 3])
  assert.ok(east.tasks.every(task => task.status === 'pending'))
  assert.deepEqual([mountain.closed, mountain.expected, mountain.tasks.length], [true, 0, 0])
})

test('Monday weeklies use the existing deadline and exclude inaccessible sites', () => {
  const data = sources()
  data.checklist.locations = [site]
  data.checklist.weekly_periods = [{ location_id: site.id, period_date: '2026-12-08',
    weekly_timing: { due_at: '2026-12-14T17:00:00Z' } }]
  const [before] = dashboardComplianceRows([site], data, new Date('2026-12-14T16:59:00Z'))
  assert.equal(before.tasks.at(-1).status, 'pending')
  const [after, unavailable] = dashboardComplianceRows([site, west], data, new Date('2026-12-14T17:00:00Z'))
  assert.equal(after.tasks.at(-1).status, 'overdue')
  assert.deepEqual([unavailable.unavailable, unavailable.expected, unavailable.tasks.length], [true, 0, 0])
})

test('December 7 credits the transition period and December 8 drops the Monday requirements', () => {
  const data = sources([submission('weekly','2026-11-30'), submission('weekly_pm','2026-11-30')])
  const [closingWeek] = dashboardComplianceRows([site], data, new Date('2026-12-08T04:59:00Z'))
  const [newWeek] = dashboardComplianceRows([site], data, new Date('2026-12-08T05:00:00Z'))
  assert.deepEqual([closingWeek.date, closingWeek.completed, closingWeek.tasks.length], ['2026-12-07', 2, 5])
  assert.deepEqual([newWeek.date, newWeek.completed, newWeek.tasks.length], ['2026-12-08', 0, 3])
})

test('closed Monday keeps submitted weekly credit without counting the other obligations',()=>{
  const data=sources([submission('weekly_pm','2026-12-08'),submission('weekly','2026-12-08','draft')])
  data.closures=[{day:monday,location_id:site.id}]
  const [row,other]=dashboardComplianceRows([site,west],data,new Date('2026-12-14T15:00Z'))
  assert.deepEqual([row.closed,row.completed,row.expected,other.expected],[true,1,1,5])
  assert.deepEqual(row.tasks.map(task=>task.task),['weekly_pm'])
})

test('daily deadlines use the site clock and credit late completions at all three cutoffs', () => {
  for (const [key, hour] of [['opening', 9], ['midday', 15], ['closing', 21]]) {
    const date = '2026-07-15'
    const due = Date.UTC(2026, 6, 15, hour + 4)
    const task = (time, record, location = site) => dashboardComplianceRows([location],
      sources(record ? [record] : []), new Date(time))[0].tasks.find(item => item.task === key)
    assert.equal(task(due).status, 'pending')
    assert.equal(task(due + 1000).status, 'overdue')
    assert.equal(task(due + 1000, null, west).status, 'pending')
    const record = { ...submission(key, date), submitted_at: new Date(due).toISOString() }
    assert.equal(task(due + 1000, record).late, undefined)
    record.submitted_at = new Date(due + 60000).toISOString()
    const [row] = dashboardComplianceRows([site], sources([record]), new Date(due + 120000))
    const late = row.tasks.find(item => item.task === key)
    assert.equal(row.completed, 1)
    assert.equal(late.status, 'complete')
    assert.equal(late.late, true)
    assert.match(late.stamp, /:01 (AM|PM)$/)
  }
})

test('weeklies show the local submission day and drafts do not show a submission time', () => {
  const [row] = dashboardComplianceRows([site], sources([
    { ...submission('weekly', '2026-12-08'), submitted_at: '2026-12-13T03:10:00Z' },
    { ...submission('opening', monday, 'draft'), submitted_at: '2026-12-14T12:00:00Z' },
  ]), new Date('2026-12-14T15:00:00Z'))
  assert.equal(row.tasks[0].stamp, undefined)
  assert.equal(row.tasks[0].status, 'overdue')
  assert.equal(row.tasks[3].stamp, '12/12 · 10:10 PM')
})
