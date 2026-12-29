import assert from 'node:assert/strict'
import test from 'node:test'
import { availableAdminTools, findAdminTools } from '../src/utils/administration.js'
import { getEffectiveSchedule, isCurrentlyOpen, operatingDowntimeMinutes, scheduleOn } from '../src/utils/operatingHours.js'
import { buildComplianceRows, checklistComplianceTotals, complianceTemplates, fetchChecklistCompliance } from '../src/utils/checklistCompliance.js'
import { dashboardComplianceRows } from '../src/utils/dashboardCompliance.js'
import { analyzePlan, defaults, recommendPlan } from '../src/utils/laborPlanner.js'

const date = '2026-12-24'
const site = { id: 'a', site_code: '1520', timezone: 'America/Chicago', local_today: date }
const short = { open: '10:00', close: '14:30' }
const closed = { open: '00:00', close: '00:00', closed: true }
const settings = { specialHours: { a: { [date]: short }, '*': { '2026-12-25': closed } } }

test('admin search can find holiday hours under Locations & Cash Management', () => {
  for (const term of ['closed days', 'holiday', 'early close', 'closure dates']) {
    assert.ok(findAdminTools(availableAdminTools(false), term).some(t => t.id === 'holiday-hours' && t.category === 'locations'))
  }
})

test('site-local hours override only the selected date, then regular hours resume', () => {
  const hours = getEffectiveSchedule(settings, site)
  assert.deepEqual(scheduleOn(hours, date), short)
  assert.equal(scheduleOn(hours, '2026-12-26').open, '07:00')
  assert.equal(scheduleOn(getEffectiveSchedule(settings, { id: 'b' }), date).open, '07:00')
  assert.equal(isCurrentlyOpen(site, settings, new Date(date + 'T15:59Z')), false)
  assert.equal(isCurrentlyOpen(site, settings, new Date(date + 'T16:00Z')), true)
  assert.equal(isCurrentlyOpen(site, settings, new Date(date + 'T20:30Z')), false)
  assert.equal(isCurrentlyOpen(site, settings, new Date('2026-12-25T16:00Z')), false)
  assert.equal(operatingDowntimeMinutes({ started_at: date + 'T13:00Z', ended_at: '2026-12-26T14:00Z' }, site, settings), 330)
  assert.equal(operatingDowntimeMinutes({ started_at: '2026-03-08T13:00Z', ended_at: '2026-03-08T14:00Z' }, site, settings), 60)
})

test('early close excuses Mid-Day only, preserving all-or-nothing credit and site scope', async () => {
  const range = { start: date, end: date }
  const other = { ...site, id: 'b', site_code: '1519' }
  const generated_at = date + 'T22:00:00Z'
  const data = { generated_at, range_start: date, range_end: date, weekly_cycle_start: '2026-12-08',
    locations: [site, other], closures: [], midday_excused: [{ location_id: site.id, day: date }],
    submissions: ['opening','closing'].map(template_key => ({ template_key, location_id: site.id, period_date: date, status: 'submitted', submitted_at: generated_at, is_pilot: false })) }
  const checklist = await fetchChecklistCompliance({ rpc: async () => ({ data }) }, range)
  const rows = buildComplianceRows(checklist, 'daily', range)
  const row = rows.find(r => r.site.id === site.id)
  assert.equal(row.score, 100)
  assert.equal(row.cells[1].displayStatus, 'early_close')
  assert.deepEqual(checklistComplianceTotals(rows, complianceTemplates.daily).applicable, [2,1,1])
  const home = dashboardComplianceRows([site,other], { checklist, closures: [] }, new Date(generated_at))
  assert.deepEqual(home.map(r => [r.completed, r.expected]), [[2,2],[0,3]])
  for (const submission of checklist.submissions) {
    const partial = buildComplianceRows({ ...checklist, submissions: [submission] }, 'daily', range)
    assert.equal(partial.find(r => r.site.id === site.id).score, submission.template_key === 'opening' ? null : 0)
  }
})

test('planner omits a closed day and uses local special hours for coverage', () => {
  const hours = { ...getEffectiveSchedule(settings, site), weekDays: Array(7).fill(closed) }
  hours.weekDays[4] = short
  const inputs = { hours, settings: defaults, budget: { method: 'hours', hourly: 40, combined: 60 }, traffic: {} }
  const shifts = recommendPlan(inputs, 6)
  assert.ok(shifts.length)
  assert.ok(shifts.every(s => s.day === 4 && s.start >= 540 && s.end <= 930))
  const report = analyzePlan([], inputs, [])
  assert.deepEqual(report.coverage.map(r => r.hour), [540,600,660,720,780,840,900])
})

test('market preview validates every site before a single confirmed save', async () => {
  const { locationHelpHarness } = await import('./helpers/locationHelpHarness.js')
  const calls = []
  const supabase = {
    rpc: async (name, args) => {
      if (name === 'holiday_hours') return { data: [] }
      calls.push({ name, args })
      return { data: true }
    },
    from: () => ({ select() { return this }, eq() { return this }, single: async () => ({ data: { value: {} } }) }),
  }
  const locations = [{ id: 'a', market: 'North' }, { id: 'b', market: 'North' }, { id: 'c', market: 'South' }]
  const harness = locationHelpHarness('components/HolidayHours', {
    supabase, scheduleOn, getEffectiveSchedule, window: { confirm: () => true },
  }, { locations })
  await harness.flush()
  const choose = (type, index, value) => harness.all(n => n.type === type)[index].props.onChange({ target: { value } })
  choose('select', 0, 'market')
  choose('select', 1, 'North')
  choose('select', 2, 'early')
  choose('input', 1, '22:00')
  choose('input', 2, 'Early close')
  const button = () => harness.find(n => n.type === 'button' && n.props.children === 'Save special hours')
  assert.equal(button().props.disabled, true)
  choose('input', 1, '14:00')
  assert.equal(button().props.disabled, false)
  harness.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  await harness.flush()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'save_holiday_hours')
  assert.deepEqual(calls[0].args.p_sites, ['a','b'])
  assert.equal(calls[0].args.p_network, false)
  assert.equal(calls[0].args.p_close, '14:00')
  harness.unmount()
})
