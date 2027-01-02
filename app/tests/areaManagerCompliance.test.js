import test from 'node:test'
import assert from 'node:assert/strict'
import { addScores, canSubmit, isRequiredPeriod, onTimePercent, percent, responsibilityTiming, score } from '../src/leadership/areaManagerComplianceScoring.js'

const questions = [{ id: 1 }, { id: 2 }, { id: 3 }]
const action = { details: 'Reviewed photographs with the site', location_id: 'fixture-site', follow_up_on: '2026-12-15' }
const answers = {
  1: { status: 'complete' },
  2: { status: 'action_required', actions: [action] },
  3: { status: 'na', details: 'Tool disabled for the site' },
}

test('submission readiness requires explanations and every corrective action field', () => {
  assert.equal(canSubmit(questions, answers), true)
  assert.equal(canSubmit(questions, { ...answers, 3: { status: 'na', details: ' ' } }), false)
  assert.equal(canSubmit(questions, { ...answers, 2: { status: 'action_required', actions: [] } }), false)
  assert.equal(canSubmit(questions, { ...answers, 2: { status: 'action_required', actions: [action, {}] } }), false)
})

test('only damage claim questions accept N/A without an explanation', () => {
  const claims = [{ id: 1, text: 'Review new damage claims and contact the applicable sites promptly.' },
    { id: 2, text: 'Verify damage claim compliance with established webinar standards.' }]
  const na = { 1: { status: 'na' }, 2: { status: 'na', details: '' } }
  assert.equal(canSubmit(claims, na), true)
  assert.equal(canSubmit(claims, { 1: { status: 'na' } }), false)
  assert.equal(canSubmit([...claims, { id: 3, text: 'Verify schedule adherence.' }], { ...na, 3: { status: 'na' } }), false)
})

test('late signed corrective actions earn review credit without on-time credit, and signed N/A is excluded', () => {
  const signed = { questions, answers: {
    ...answers,
    1: { ...answers[1], timing_status: 'on_time' },
    2: { ...answers[2], timing_status: 'late' },
  }, submitted_at: '2026-12-07T15:00:00Z', submission_timing: 'on_time' }
  const pending = { questions, answers, pending: true }
  const overdue = { questions, answers }
  assert.deepEqual(score(signed), { credited: 2, expected: 2, onTime: 1, late: 1 })
  assert.deepEqual(score(pending), { credited: 0, expected: 0, onTime: 0, late: 0 })
  assert.deepEqual(score(overdue), { credited: 0, expected: 3, onTime: 0, late: 0 })
  const total = addScores([signed, pending, overdue])
  assert.equal(percent(total), '40.0%')
  assert.equal(onTimePercent(total), '20.0%')
  assert.equal(percent(addScores([pending])), '—')
})

test('an individual review can be overdue before the checklist signature deadline', () => {
  const weekly = {
    questions, answers, pending: true, as_of: '2026-12-08T05:00:00Z',
    timing: {
      1: { opens_at: '2026-12-06T05:00:00Z', due_at: '2026-12-08T05:00:00Z' },
      2: { opens_at: '2026-12-08T05:00:00Z', due_at: '2026-12-09T05:00:00Z' },
      3: { opens_at: '2026-12-09T05:00:00Z', due_at: '2026-12-13T05:00:00Z' },
    },
  }
  assert.deepEqual(questions.map(question => responsibilityTiming(weekly, question)), ['overdue', 'pending', 'upcoming'])
  assert.deepEqual(score(weekly), { credited: 0, expected: 1, onTime: 0, late: 0 })
})

test('Daily counts Monday through Friday only, including across a month boundary', () => {
  const dates = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']
  const week = dates.map(first_day => ({ cadence: 'daily', first_day, questions }))
  assert.deepEqual(week.filter(row => isRequiredPeriod(row.cadence, row.first_day)).map(row => row.first_day), dates.slice(1, 6))
  assert.equal(addScores(week).expected, 15)
  const signedSaturday = { ...week[6], submitted_at: '2026-12-05T20:00:00Z', answers: { 1: { timing_status: 'late' } } }
  assert.deepEqual(addScores([week[0], signedSaturday]), { expected: 0, credited: 0, late: 0, onTime: 0 })
  assert.equal(score({ ...week[0], cadence: 'weekly' }).expected, 3)
  assert.equal(score({ cadence: 'monthly', first_day: '2026-11-01', questions }).expected, 3)
})
