import test from 'node:test'
import assert from 'node:assert/strict'
import { afterDailyDeadline, dailyDueLabel, delayedOpeningDue } from '../src/utils/checklistDeadlines.js'
import { buildComplianceRows, fetchChecklistCompliance } from '../src/utils/checklistCompliance.js'
import { dashboardComplianceRows } from '../src/utils/dashboardCompliance.js'

const date = '2027-01-01', zone = 'America/Chicago'

test('a delayed opening extends only the Opening deadline by the same amount', () => {
  assert.equal(delayedOpeningDue('10:00', '08:00'), '11:00')
  assert.equal(delayedOpeningDue('08:30', '07:00'), '10:30')
  assert.equal(delayedOpeningDue('08:00', '08:00'), null)
  assert.equal(delayedOpeningDue('23:00', '07:00'), '21:00')
  assert.deepEqual(['opening','midday','closing'].map(key => dailyDueLabel(key, '11:00')), ['11:00 AM','3:00 PM','9:00 PM'])
  assert.equal(dailyDueLabel('opening'), '9:00 AM')
  assert.equal(dailyDueLabel('opening', '12:30'), '12:30 PM')
  const late = (time, due, key = 'opening') => afterDailyDeadline(key, date, zone, date + 'T' + time + 'Z', due)
  assert.equal(late('15:30:00'), true)
  assert.equal(late('15:30:00', '11:00'), false)
  assert.equal(late('17:00:00.000', '11:00'), false)
  assert.equal(late('17:00:00.001', '11:00'), true)
  assert.equal(late('21:00:01', '11:00', 'midday'), true)
  // A malformed value never removes the deadline.
  assert.equal(late('15:30:00', 'bad'), true)
})

test('reports and Home use the delayed deadline for that site and day only', async () => {
  const sites = ['a','b'].map(id => ({ id, site_code: id, name: id, market: 'M', timezone: zone, local_today: date }))
  const load = (generated_at, submissions = [], opening_due = [{ location_id: 'a', day: date, due: '11:00' }]) =>
    fetchChecklistCompliance({ rpc: async () => ({ data: { generated_at, range_start: date, range_end: date, weekly_cycle_start: '2026-12-08',
      locations: sites, closures: [], submissions, ...(opening_due && { opening_due }) } }) }, { start: date, end: date })
  const range = { start: date, end: date }
  const statuses = data => buildComplianceRows(data, 'daily', range).map(row => row.cells[0].displayStatus)
  const home = (data, now) => dashboardComplianceRows(sites, { checklist: data, closures: [] }, new Date(now))
    .map(({ tasks: [task] }) => [task.status, task.due, !!task.late])

  let now = date + 'T16:30:00Z', data = await load(now)
  assert.deepEqual(statuses(data), ['pending','overdue'])
  assert.deepEqual(home(data, now), [['pending','11:00 AM',false],['overdue','9:00 AM',false]])
  now = date + 'T17:01:00Z'; data = await load(now)
  assert.deepEqual(statuses(data), ['overdue','overdue'])

  const submitted = sites.map(site => ({ location_id: site.id, template_key: 'opening', period_date: date, status: 'submitted', is_pilot: false, submitted_at: date + 'T16:30:00Z' }))
  data = await load(now, submitted)
  assert.deepEqual(statuses(data), ['submitted','submitted_late'])
  assert.deepEqual(home(data, now).map(row => row[2]), [false,true])
  // Before the database update, every site keeps 9:00 AM.
  assert.deepEqual(statuses(await load(now, submitted, null)), ['submitted_late','submitted_late'])
  await assert.rejects(load(now, [], [{ location_id: 'x', day: date, due: '11:00' }]), /outside report scope/)
})
