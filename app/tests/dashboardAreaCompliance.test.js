import test from 'node:test'
import assert from 'node:assert/strict'
import { areaRows, loadAreaRows } from '../src/utils/dashboardAreaCompliance.js'

const owner = { id: 'manager', reviewer: false }
const reviewer = { id: 'reviewer', reviewer: true }
const daily = {
  id: 'assignment', account_id: owner.id, market: 'Central', timezone: 'America/Chicago', name: 'Morgan',
  cadence: 'daily', first_day: '2026-12-17', as_of: '2026-12-17T15:59:00Z', pending: true,
  questions: [{ id: 1, text: 'Review entries' }, { id: 2, text: 'Check prior-day checklists' }],
  timing: { 1: { due_at: '2026-12-17T16:00:00Z' }, 2: { due_at: '2026-12-18T05:59:59Z' } },
}
const signed = {
  ...daily, pending: false, review_id: 'review', submitted_at: '2026-12-17T15:30:00Z', submission_timing: 'on_time',
  answers: {
    1: { status: 'complete', timing_status: 'on_time' },
    2: { status: 'na', details: 'private explanation' },
  },
  actions: [{ details: 'private follow-up' }],
}

test('one account-scoped read returns only today in each market using server time across midnight', async () => {
  const as_of = '2026-12-18T05:25:00Z'
  const calls = []
  const client = { rpc(name, args) {
    calls.push({ name, ...args })
    const east = { ...daily, as_of, id: 'east', market: 'East', timezone: 'America/New_York' }
    return { data: [{ ...daily, as_of }, east, { ...east, first_day: '2026-12-18' }] }
  } }
  const rows = await loadAreaRows(client, { ...owner, now: new Date('2026-12-18T06:01:00Z') })
  assert.deepEqual(calls, [{ name: 'read_area_manager_compliance', payload: {
    mode: 'report', cadence: 'daily', account: owner.id, from: '2026-12-17', through: '2026-12-18',
  } }])
  assert.deepEqual(rows.map(row => [row.market, row.date]), [['Central', '2026-12-17'], ['East', '2026-12-18']])
})

test('super reviewers see different accounts while filters exclude known ended or non-daily rows', async () => {
  const other = { ...signed, id: 'second', account_id: 'other' }
  const rows = await loadAreaRows({ rpc(_, { payload }) {
    assert.equal(Object.hasOwn(payload, 'account'), false)
    if (payload.mode === 'directory') {
      return { data: { assignments: [daily, other].map(({ id }) => ({ id, ends_before: null })) } }
    }
    assert.equal(payload.from, payload.through)
    return { data: [daily, other, { ...other, id: 'ended', ends_before: daily.first_day }, { ...other, cadence: 'weekly' }] }
  } }, { ...reviewer, now: new Date(daily.as_of) })
  assert.deepEqual(rows.map(row => row.accountId), ['manager', 'other'])
  const activeAssignmentIds = new Set(['second'])
  assert.deepEqual(areaRows([daily, other], { ...reviewer, activeAssignmentIds }), rows.slice(1))
})

test('Home counts only current assignments after a saved review and same-day reassignment', async () => {
  const replacement = { ...daily, id: 'new', account_id: 'other', name: 'Taylor' }
  const history = [signed, replacement]
  const load = directory => loadAreaRows({ rpc(_, { payload }) {
    return payload.mode === 'directory' ? directory : { data: history }
  } }, { ...reviewer, now: new Date(daily.as_of) })
  const rows = await load({ data: { assignments: [
    { id: signed.id, ends_before: daily.first_day }, { id: replacement.id, ends_before: null },
  ] } })
  assert.deepEqual(rows.map(row => [row.assignmentId, row.status]), [['new', 'pending']])
  assert.equal(areaRows(history, reviewer).length, 2)
  await assert.rejects(load({ error: { message: 'private' } }), /could not be verified/)
  await assert.rejects(load({ data: { assignments: [{ id: signed.id }] } }), /could not be verified/)
})

test('unsigned answers, including N/A, never complete responsibilities and morning cutoff is independent of signing', () => {
  const draft = { ...daily, answers: signed.answers, review_id: 'draft' }
  for (const [row, status] of [[daily, 'pending'], [draft, 'draft']]) {
    const [result] = areaRows([row], owner)
    assert.deepEqual([result.status, result.completed, result.expected], [status, 0, 2])
    assert.deepEqual(result.tasks.map(task => task.status), ['pending', 'pending'])
  }
  const [afterCutoff] = areaRows([{ ...draft, as_of: daily.timing[1].due_at }], owner)
  assert.equal(afterCutoff.status, 'overdue')
  assert.deepEqual(afterCutoff.tasks.map(task => task.status), ['overdue', 'pending'])
})

test('signed tasks exclude N/A and retain timing, but no answer details or corrective actions', () => {
  assert.deepEqual(areaRows([signed], owner), [{
    assignmentId: daily.id, accountId: owner.id, name: 'Morgan', market: 'Central',
    date: daily.first_day, required: true, status: 'complete', submitted: 'Dec 17, 2026, 9:30:00 AM CST', completed: 1, expected: 1,
    tasks: [{ id: 1, label: 'Review entries', status: 'on_time' }, { id: 2, label: 'Check prior-day checklists', status: 'na' }],
  }])
  const [lateTask] = areaRows([{ ...signed, answers: { ...signed.answers,
    2: { status: 'action_required', timing_status: 'late', actions: signed.actions },
  } }], owner)
  assert.deepEqual([lateTask.status, lateTask.completed, lateTask.expected], ['late', 2, 2])
  assert.equal(lateTask.tasks[1].status, 'late')
  assert.equal(JSON.stringify(lateTask).includes('private'), false)
  assert.equal(areaRows([{ ...signed, submission_timing: 'late' }], owner)[0].status, 'late')
})

test('Saturday and Sunday show signatures without penalties for late, draft or missing reviews', () => {
  for (const day of ['2026-12-19', '2026-12-20']) {
    const period = { first_day: day, as_of: day + 'T18:00:00Z', pending: false }
    for (const timing of ['on_time', 'late']) {
      const [row] = areaRows([{ ...signed, ...period, submitted_at: day + 'T17:00:00Z', submission_timing: timing,
        answers: { ...signed.answers, 1: { status: 'complete', timing_status: timing } },
      }], owner)
      assert.deepEqual([row.required, row.status, row.completed, row.expected], [false, 'complete', 1, 1])
      assert.equal(row.tasks[1].status, 'na')
      assert.equal(JSON.stringify(row).includes('private'), false)
    }
    for (const source of [daily, { ...signed, submitted_at: null, review_id: null }]) {
      const [row] = areaRows([{ ...source, ...period }], owner)
      assert.deepEqual([row.required, row.status, row.completed, row.expected, row.tasks], [false, 'weekend', 0, 0, []])
    }
  }
})

test('unauthorized, incomplete, duplicate or failed reads never display false results', async () => {
  const foreign = { ...daily, account_id: 'different' }
  for (const value of [null, [foreign], [daily, daily], [{ ...signed, answers: {} }], [{ ...daily, questions: [] }]]) {
    assert.throws(() => areaRows(value, owner), /could not be verified/)
  }
  assert.throws(() => areaRows([foreign], { ...owner, reviewer: 'true' }))
  await assert.rejects(loadAreaRows({}, { id: null, reviewer: true }), /could not be verified/)
  await assert.rejects(loadAreaRows({ rpc: () => ({ data: [], error: { message: 'private' } }) }, owner), /could not be verified/)
})

test('six valid saved answers show progress without signing or exposing notes', () => {
  const questions = Array.from({length: 7}, (_, i) => ({id: i+1, text: 'Check '+i}))
  const answers = Object.fromEntries(questions.map(({id}) => [id, {
    status: id < 6 ? 'complete' : 'action_required', details: 'private',
    completed_at: id < 7 ? daily.as_of : null,
  }]))
  const draft = {...daily, questions, answers, review_id:'draft', timing:{}}
  const [row] = areaRows([draft], owner)
  assert.deepEqual([row.status, row.completed, row.expected], ['draft',6,7])
  assert.equal(row.tasks[5].status, 'saved')
  assert.equal(JSON.stringify(row).includes('private'), false)
  assert.equal(areaRows([{...draft,pending:false}], owner)[0].status,'overdue')
  const [weekend] = areaRows([{...draft,first_day:'2026-12-19',as_of:'2026-12-19T23:00:00Z',pending:false}],owner)
  assert.deepEqual([weekend.status,weekend.completed],['weekend',6])
  answers[7] = {status:'na', completed_at:daily.as_of}
  const [all] = areaRows([draft],owner)
  assert.deepEqual([all.status,all.completed,all.expected],['draft',6,6])
})
