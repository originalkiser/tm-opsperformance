import test from 'node:test'
import assert from 'node:assert/strict'
import { addScores, canSubmit, percent, score } from '../src/leadership/areaManagerComplianceScoring.js'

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

test('signed corrective actions earn credit and N/A is excluded from expected responsibilities', () => {
  const signed = { questions, answers, submitted_at: '2026-12-07T15:00:00Z' }
  const pending = { questions, answers, pending: true }
  const overdue = { questions, answers }
  assert.deepEqual(score(signed), { credited: 2, expected: 2 })
  assert.deepEqual(score(pending), { credited: 0, expected: 0 })
  assert.deepEqual(score(overdue), { credited: 0, expected: 3 })
  assert.equal(percent(addScores([signed, pending, overdue])), '40.0%')
  assert.equal(percent(addScores([pending])), '—')
})
