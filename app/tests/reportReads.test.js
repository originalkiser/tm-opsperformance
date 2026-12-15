import test from 'node:test'
import assert from 'node:assert/strict'
import { budgetFallbackInputs, needsDailyLogs } from '../src/utils/reportReads.js'

test('reports with independent sources skip raw Daily Logs', () => {
  for (const report of ['online_cancellations','sites','revenue_impact','downtime','customer_reviews'])
    assert.equal(needsDailyLogs(report), false)
  for (const report of ['team','daily','dow']) assert.equal(needsDailyLogs(report), true)
})

test('official DVT, including incomplete coverage, and empty ranges make zero POS calls', async () => {
  let calls = 0
  const read = () => { calls++; return [1] }
  for (const [authority, dates] of [[{ enabled:true, byId:new Map() },true],[null,false]]) {
    const result = await budgetFallbackInputs(authority, dates, read, read)
    assert.deepEqual(result,[{ rows:[] },{ rows:[] }])
  }
  assert.equal(calls,0)
})

test('disabled DVT retains both fallback sources and zero values', async () => {
  assert.deepEqual(await budgetFallbackInputs({ enabled:false }, true, async () => [0], async () => [1]),
    [{ rows:[0] },{ rows:[1] }])
})

test('a fallback failure leaves the independent source and warning intact', async () => {
  const [a,b] = await budgetFallbackInputs({ enabled:false },true,async () => { throw Error() },async () => [2])
  assert.match(a.error,/checkpoints unavailable/)
  assert.deepEqual(b.rows,[2])
})
