import test from 'node:test'
import assert from 'node:assert/strict'
import { compareDailyLog } from '../src/utils/dailyLogComparison.js'

const date = '2026-12-23'
const values = { H:'100', G:'60', CR:'6', CM:'1', CN:'2', CO:'1', CP:'2', CS:'0', BF:'37' }
const counts = { total_washes:100, member_washes:60, memberships_sold:6, basic:1, good:2, better:1, best:2, reactivations:0, opportunities:46 }
function check(log, period = {}, site = {}, includeReactivations = true) {
  const record = { date, grain:'daily', values, ...period }
  const byId = new Map([['A', { periods:[record], completed_through:date, ...site }]])
  return compareDailyLog({ enabled:true, byId }, 'A', date, log, includeReactivations)
}
test('only discrepancies in comparable counts appear and clear on correction', () => {
  assert.deepEqual(check({ ...counts, total_washes:92, best:3 }).rows, [
    { label:'Total washes', log:92, dvt:100, difference:-8 },
    { label:'Best', log:3, dvt:2, difference:1 },
  ])
  assert.deepEqual(check(counts), { rows:[], checked:8, partial:false })
  assert.deepEqual(check(counts, { values:{ ...values, CS:'1' } }, {}, false), { rows:[], checked:7, partial:false })
})
test('ignore other dates, provisional, monthly, unpublished and invalid counts', () => {
  for (const patch of [{ provisional:true }, { grain:'monthly' }, { date:'2026-12-22' }, { values:{} }])
    assert.equal(check(counts, patch), null)
  assert.equal(check(counts, {}, { completed_through:'2026-12-22' }), null)
  assert.deepEqual(check(counts, { invalid:['CR'], values:{ H:'100', CR:'8', G:'' } }), { rows:[], checked:1, partial:true })
})
test('missing logs flag positive DVT counts without inventing a zero', () => {
  assert.deepEqual(check(null, { values:{ H:'10', CR:'0' } }).rows,
    [{ label:'Total washes', log:null, dvt:10, difference:null }])
  assert.equal(check({total_washes:0}, { values:{ H:'10' } }).rows[0].difference, -10)
})
