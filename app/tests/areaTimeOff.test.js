import test from 'node:test'
import assert from 'node:assert/strict'
import { addScores, isRequiredPeriod } from '../src/leadership/areaManagerComplianceScoring.js'
import { reviewProgress } from '../src/utils/dashboardAreaCompliance.js'

const due = '2027-01-05T00:00:00Z'
const row = { id: 'a', cadence: 'daily', first_day: '2027-01-04', timezone: 'America/Chicago', as_of: '2027-01-05T02:00:00Z', pending: false,
  questions: [{ id: 1, text: 'Review' }], timing: { 1: { due_at: due } } }
const signed = { ...row, review_id: 'r', submitted_at: '2027-01-05T01:00:00Z', submission_timing: 'late',
  answers: { 1: { status: 'complete', timing_status: 'late', completed_at: '2027-01-05T01:00:00Z' } } }

test('PTO flagged by the server makes that period optional', () => {
  assert.equal(isRequiredPeriod('daily', row.first_day), true)
  assert.equal(isRequiredPeriod('daily', row.first_day, false), true)
  assert.equal(isRequiredPeriod('daily', row.first_day, true), false)
  assert.equal(isRequiredPeriod('weekly', row.first_day, false), true)
  assert.equal(isRequiredPeriod('weekly', row.first_day, true), false)
  assert.equal(addScores([{ ...row, cadence: 'weekly', time_off: true }]).expected, 0)
  assert.equal(reviewProgress({ ...row, cadence: 'weekly', time_off: true }).status, 'pto')
})

test('missed PTO reviews do not count, and a completed one is shown without affecting scores', () => {
  assert.equal(addScores([row]).expected, 1)
  const zero = { expected: 0, credited: 0, onTime: 0, late: 0 }
  for (const item of [row, signed]) assert.deepEqual(addScores([{ ...item, time_off: true }]), zero)
  assert.equal(reviewProgress(row).status, 'overdue')
  assert.deepEqual(reviewProgress({ ...row, time_off: true }), { required: false, status: 'pto', completed: 0, expected: 0, tasks: [] })
  assert.equal(reviewProgress({ ...row, review_id: 'r', time_off: true }).status, 'pto')
  const done = reviewProgress({ ...signed, time_off: true })
  assert.deepEqual([done.required, done.status, done.completed], [false, 'complete', 1])
})
