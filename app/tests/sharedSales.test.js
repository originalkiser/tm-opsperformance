import test from 'node:test'
import assert from 'node:assert/strict'
import { allocateSharedSales, checkpointChanges, salesWithoutOpportunities } from '../src/utils/sharedSales.js'
import { buildTeamSalesPerformance } from '../src/utils/employeePerformance.js'
import { employeeDeltasByDay, shopTotals } from '../src/utils/logMath.js'
import { summarizeTraffic } from '../src/utils/laborPlanner.js'

const row = { location_id: 's', log_date: '2026-12-14', time_slot: '08:00:00', employee_name: 'Alex',
  split_index: 0, total_washes: 20, member_washes: 10, basic: 1, good: 0, better: 0, best: 2 }
const end = { ...row, time_slot: '08:15:00', split_index: 1, total_washes: 50, member_washes: 20, better: 2, best: 5 }
const period = { start: row.log_date, end: row.log_date }
const team = (data, formula) => buildTeamSalesPerformance(data, [{ id: 's', name: 'A', opportunities_formula: formula }], period, [], [], []).rows
const share = (final, formula, counts, extra) => allocateSharedSales(final, checkpointChanges([final, row]).get(final), formula, counts, extra)

for (const formula of ['simple', 'detailed']) test(formula + ' shared checkpoints reconcile tiers, opportunities, store totals and later traffic', () => {
  const allocation = share(end, formula, { better: 2 })
  const rows = [{ ...end, ...allocation.closing, split_index: 2, employee_name: 'Taylor' }, row, { ...end, ...allocation.first }]
  const delta = employeeDeltasByDay(rows)
  assert.equal(delta.Taylor.better, 2)
  assert.equal(delta.Taylor.best, 0)
  assert.equal(delta.Alex.best, 5)
  assert.equal(shopTotals(rows).total_washes, 50)
  const result = team(rows, formula)
  assert.equal(result.length, 2)
  assert.ok(result.every(r => r.qualified))
  assert.equal(result.find(r => r.name === 'Taylor').opp, formula === 'simple' ? 10 : 12)
  assert.equal(result.find(r => r.name === 'Alex').opp, formula === 'simple' ? 20 : 26)
  const next = { ...end, time_slot: '09:00:00', split_index: 0, employee_name: 'Lee', total_washes: 60 }
  assert.equal(employeeDeltasByDay([...rows, next]).Lee.total_washes, 10)
  const traffic = summarizeTraffic([...rows, next], '2026-12-15')
  assert.equal(traffic['1:480'].average, 50)
  assert.equal(traffic['1:540'].average, 10)
})
test('odd totals stay whole, each confirmed sale has an opportunity and bad allocations are rejected', () => {
  assert.equal(share(end, 'detailed', { better: 2 }, true).secondOpp, 13)
  assert.equal(share({ ...end, total_washes: 35 }, 'simple', { best: 3, better: 2 }).secondOpp, 5)
  for (const best of [4, -1, 0.5, '']) assert.ok(share(end, 'simple', { best }).error)
  assert.ok(share({ ...end, total_washes: 30 }, 'simple', {}).error)
  assert.ok(share({ ...end, best: 1 }, 'simple', {}).error)
})
test('a later valid sale cannot hide a zero-opportunity sale from Team Sales', () => {
  const sale = { ...row, split_index: 1, best: 3, employee_name: 'Lee' }
  const later = { ...end, employee_name: 'Lee' }
  const data = [later, row, sale]
  assert.deepEqual(salesWithoutOpportunities(data, 'simple'), [sale])
  assert.deepEqual(salesWithoutOpportunities(data, 'detailed'), [])
  const lee = team(data, 'simple').find(r => r.name === 'Lee')
  assert.equal(lee.rank, null)
  assert.equal(lee.score, null)
  assert.match(lee.issues.join(' '), /Sales without opportunities/)
  assert.ok(team(data, 'simple').find(r => r.name === 'Alex').qualified)
  assert.ok(team([row, { ...sale, best: 2 }, later], 'simple').every(r => r.qualified))
})

test('shared hour dialog requires a different seller and previews assigned tiers before applying', async () => {
  const { locationHelpHarness } = await import('./helpers/locationHelpHarness.js')
  const { membershipTiers } = await import('../src/utils/dailyLogCounts.js')
  let applied
  const h = locationHelpHarness('components/SharedHour', {
    useRef: () => ({ current: { showModal() {}, close() {} } }), allocateSharedSales, membershipTiers,
  }, {
    row: end, firstName: 'Alex', label: '8:15 AM', interval: checkpointChanges([row, end]).get(end),
    employees: [{ id:'a', name:'Alex' }, { id:'b', name:'Taylor' }], formula: 'simple',
    onApply: (name, result) => { applied = [name, result.secondSales, result.secondOpp] },
  })
  const apply = () => h.find(n => n.props.children === 'Apply split')
  assert.equal(apply().props.disabled, true)
  assert.equal(h.find(n => n.type === 'option' && n.props.value === 'Alex'), undefined)
  h.find(n => n.type === 'select').props.onChange({ target:{ value:'Taylor' } })
  const better = () => h.find(n => n.type === 'input' && n.props.max === 2)
  better().props.onChange({ target:{ value:'3' } })
  assert.equal(apply().props.disabled, true)
  better().props.onChange({ target:{ value:'2' } })
  assert.equal(apply().props.disabled, false)
  apply().props.onClick()
  assert.deepEqual(applied, ['Taylor', 2, 10])
  h.unmount()
})
