import assert from 'node:assert/strict'
import test from 'node:test'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { plannerBudget, read } from '../src/utils/weeklyLaborPlannerData.js'

const site = { id: 'a', name: 'One' }, week = '2026-12-27'
function mount(props, rpc = async () => ({ data: true })) {
  const calls = []
  const harness = locationHelpHarness('components/LaborOverage', {
    read, supabase: { rpc: (name, args) => { calls.push({ name, args }); return rpc() } }, window: { confirm: () => true },
  }, { site, week, budget: { hourly: 225 }, canApprove: true, onSaved: async () => { calls.push('reload') }, ...props })
  return { harness, calls }
}

test('planner budget keeps hours and full-service caps separate', () => {
  assert.deepEqual(plannerBudget({ target: { labor_hours_non_salary: '225.00', labor_hours_with_salary: 230 }, cap: 9 }),
    { method: 'hours', hourly: 225, combined: 230, percentage: null })
  assert.equal(plannerBudget({ target: { full_service_labor_percentage: 0.3 }, cap: 300 }).combined, 300)
  assert.equal(plannerBudget({ target: null }).hourly, null)
})

test('an Admin approves hours with a reason, then budgets reload', async () => {
  const { harness, calls } = mount({ budget: { hourly: 185 } })
  const inputs = () => harness.all(n => n.type === 'input')
  inputs()[0].props.onChange({ target: { value: '40' } })
  inputs()[1].props.onChange({ target: { value: 'GM PTO ' } })
  harness.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  await harness.flush()
  assert.deepEqual(calls, [{ name: 'approve_weekly_labor_overage', args: { p_location: 'a', p_week: week, p_hours: 40, p_reason: 'GM PTO' } }, 'reload'])
  harness.unmount()
})

test('a failed approval keeps the entry and does not reload', async () => {
  const { harness, calls } = mount({}, async () => ({ error: Error('Denied') }))
  harness.all(n => n.type === 'input')[0].props.onChange({ target: { value: '40' } })
  harness.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  await harness.flush()
  assert.equal(calls.length, 1)
  assert.equal(harness.all(n => n.type === 'input')[0].props.value, '40')
  assert.equal(harness.find(n => n.props?.role === 'status').props.children, 'Denied')
  harness.unmount()
})

test('the site sees an approval but cannot change it', () => {
  const { harness } = mount({ canApprove: false, overage: { hours: 40, reason: 'GM PTO', by: 'Admin' } })
  assert.equal(harness.all(n => n.type === 'form').length, 0)
  assert.equal(harness.all(n => n.type === 'section').length, 1)
  harness.unmount()
})
