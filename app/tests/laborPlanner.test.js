import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzePlan, currentStaffingSettings, defaults, recommendPlan, summarizeTraffic, sunday } from '../src/utils/laborPlanner.js'
import { getEffectiveSchedule } from '../src/utils/operatingHours.js'
import { isViewReadRequest } from '../src/utils/managerViewPolicy.js'

const inputs = {
  hours: getEffectiveSchedule({ active: 'standard' }),
  settings: defaults, budget: { method: 'hours', hourly: 205, combined: 250 }, traffic: {},
}
const shift = (overrides = {}) => ({ day: 1, role: 'TL 1', employeeId: 'one', start: 420, end: 780, breakStart: 660, ...overrides })

test('ignores legacy breaks and keeps GM admin off the floor', () => {
  const gm = shift({ role: 'GM', employeeId: 'gm', end: 1020, adminStart: 660, breakStart: null })
  const six = shift()
  const long = shift({ role: 'CWA 1', employeeId: 'two', end: 810, breakStart: 720 })
  const analysis = analyzePlan([gm, six, long], inputs, ['one', 'two', 'gm'].map(id => ({ id })))
  assert.deepEqual([analysis.gmMinutes, analysis.hourly, analysis.combined], [600, 750, 1350])
  assert.equal(analysis.coverage.find(row => row.day === 1 && row.hour === 660).minimum, 2)
  assert.ok(!analysis.warnings.some(w => w.includes('a break contributes')))
  assert.ok(analysis.warnings.some(w => w.includes('inadequate closing')))
})

test('weekly recommendation includes five GM days, 45 hours and the Monday admin block', () => {
  const plan = recommendPlan(inputs, 10)
  const gm = plan.filter(s => s.role === 'GM')
  assert.equal(gm.length, 5)
  assert.equal(gm.reduce((sum, s) => sum + s.end - s.start, 0), 2700)
  assert.ok([1, 5, 6].every(day => gm.some(s => s.day === day)))
  assert.ok(plan.every(s=>s.breakStart==null))
  assert.equal(gm.find(s => s.day === 1).breakStart, null)
  assert.ok(gm.find(s => s.day === 1).adminStart != null)
  const analysis = analyzePlan(plan, inputs, [])
  assert.ok(analysis.hourly <= 205 * 60)
  assert.ok(analysis.combined <= 250 * 60)
  assert.ok(analysis.warnings.some(w => w.includes('lack an active employee')))
})

test('shows both variances as warnings and rejects generation without an approved full-service cap', () => {
  const low = { ...inputs, budget: { method: 'hours', hourly: 1, combined: 1 } }
  const result = analyzePlan([shift()], low, [])
  assert.ok(result.warnings.includes('Hourly labor exceeds the target excluding GM.'))
  assert.ok(result.warnings.includes('Combined labor exceeds the target including GM.'))
  const percentage = { ...inputs, budget: { method: 'percentage', hourly: null, combined: null } }
  assert.deepEqual(recommendPlan(percentage, 10), [])
  assert.ok(analyzePlan([], percentage, []).warnings.includes('Missing approved full-service hours cap.'))
})

test('detects overlapping assignments across positions', () => {
  const result = analyzePlan([shift(), shift({ role: 'CWA 1', start: 600 })], inputs, [{ id: 'one' }])
  assert.ok(result.warnings.some(w => w.includes('overlapping shifts')))
  assert.equal(result.coverage.find(row => row.day === 1 && row.hour === 600).minimum, 1)
})

test('traffic consolidates splits and omits zero or missing readings', () => {
  const row = (time_slot, total_washes, split_index = 0, log_date = '2026-11-09') => ({ log_date, time_slot, split_index, total_washes })
  const traffic = summarizeTraffic([
    row('08:00:00', 0), row('08:15:00', 3), row('09:45:00', 15), row('09:00:00', 5), row('09:00:00', 8, 1), row('11:00:00', 20),
    row('08:00:00', 2, 0, '2026-11-16'), row('09:00:00', 11, 0, '2026-11-16'), row('10:00:00', 11, 0, '2026-11-16'),
    row('08:00:00', 100, 0, '2026-11-23'), row('08:00:00', 100, 0, '2026-10-19'),
  ], '2026-11-22')
  assert.deepEqual(traffic['1:420'], { average: 2, samples: 1 })
  assert.deepEqual(traffic['1:480'], { average: 8.5, samples: 2 })
  assert.deepEqual(traffic['1:540'], { average: 0, samples: 1 })
  assert.equal(traffic['1:600'], undefined)
  assert.equal(traffic['1:660'], undefined)
  const summer = summarizeTraffic([row('09:00:00', 12)], '2026-11-22', { monSat: { open: '07:00' } })
  assert.deepEqual(summer, {})
  assert.equal(sunday('2026-11-24'), '2026-11-22')
})

test('Manager View allows loading only, not draft saves or cap approval', async () => {
  const route = name => 'https://example.test/rest/v1/rpc/' + name
  assert.equal(await isViewReadRequest(route('weekly_labor_planner'), { method: 'POST' }), true)
  assert.equal(await isViewReadRequest(route('planner_names'), { method: 'POST' }), true)
  for (const method of ['save_weekly_labor_plan', 'approve_weekly_labor_cap']) {
    assert.equal(await isViewReadRequest(route(method), { method: 'POST' }), false)
  }
})

test('fills traffic-driven peak coverage only after mandatory coverage fits', () => {
  const winter = { ...inputs, hours: getEffectiveSchedule({ active: 'winter' }),
    budget: { method: 'hours', hourly: 250, combined: 295 }, traffic: { '2:720': { average: 100, samples: 4 } } }
  const generated = analyzePlan(recommendPlan(winter, 12), winter, [])
  assert.ok(generated.coverage.every(row => !row.gap))
  const peak = generated.coverage.find(row => row.day === 2 && row.hour === 720)
  assert.deepEqual([peak.required, peak.recommended, peak.minimum], [3, 6, 6])
  const constrained = { ...winter, budget: { method: 'hours', hourly: 95, combined: 140 } }
  const result = analyzePlan(recommendPlan(constrained, 12), constrained, [])
  assert.ok(result.coverage.some(row => row.gap))
  assert.ok(result.hourly <= 95 * 60)
  const withoutPeaks = recommendPlan({ ...constrained, settings: { ...constrained.settings, peak: 1000 } }, 12)
  assert.deepEqual(recommendPlan(constrained, 12), withoutPeaks)
  const monday = recommendPlan(winter, 12).find(s => s.role === 'GM' && s.day === 1)
  const mondayBreaks = generated.coverage.filter(row => row.day === 1 &&
    row.hour < monday.adminStart + 210 && row.hour + 60 > monday.adminStart)
  assert.ok(mondayBreaks.length > 0 && mondayBreaks.every(row => !row.gap))
})

test('AGM and TL shifts share the tighter of both Express labor limits', () => {
  for (const budget of [
    { method: 'hours', hourly: 28, combined: 200 },
    { method: 'hours', hourly: 200, combined: 73 },
  ]) {
    const constrained = { ...inputs, budget }
    const plan = recommendPlan(constrained, 10)
    const analysis = analyzePlan(plan, constrained, [])
    assert.equal(analysis.gmMinutes, 45 * 60)
    assert.ok(plan.some(s => ['AGM', 'TL 1', 'TL 2'].includes(s.role)))
    assert.ok(analysis.hourly > 0 && analysis.hourly <= 28 * 60)
    assert.equal(analysis.combined, analysis.hourly + 45 * 60)
    assert.ok(analysis.warnings.some(w => /Budget conflict.*28.00 hourly hours/.test(w)))
    assert.ok(analysis.warnings.some(w => /falls short of both mandatory coverage and AGM\/TL hour targets/.test(w)))
  }
  const gm = shift({ role: 'GM', end: 1020, adminStart: 660, breakStart: null })
  const edited = analyzePlan([gm], { ...inputs, budget: { method: 'hours', hourly: 200, combined: 9 } }, [])
  assert.equal(edited.combined, 600)
  assert.ok(edited.warnings.includes('Combined labor exceeds the target including GM.'))
})

test('opening prep defaults to 60 minutes and existing 30-minute drafts keep their settings', () => {
  assert.equal(defaults.prep, 60)
  const winter = { ...inputs, hours: getEffectiveSchedule({ active: 'winter' }) }
  const early = analyzePlan([], winter, []).coverage.find(row => row.day === 1)
  assert.equal(early.hour, 420)
  const changed = { ...winter, settings: { ...defaults, prep: 0 } }
  assert.equal(analyzePlan([], changed, []).coverage.find(row => row.day === 1).hour, 480)
  const legacy = { ...winter, settings: { prep: 30, middayStart: 660, middayEnd: 900, peak: 40 } }
  assert.deepEqual(analyzePlan([], legacy, []).coverage.find(row => row.day === 1 && row.hour === 420).required, 1)
  assert.equal(legacy.settings.prep, 30)
})

test('configurable traffic thresholds scale above four and distinguish zero, sparse and missing data', () => {
  const traffic = {
    '1:480': { average: 0, samples: 4 },
    '1:540': { average: 90, samples: 1 },
    '1:660': { average: 90, samples: 4 },
  }
  const configured = { ...inputs, settings: { ...defaults, peak: 50, peakStep: 20 }, traffic }
  const rows = analyzePlan([], configured, []).coverage.filter(row => row.day === 1)
  assert.deepEqual([480, 540, 600, 660].map(hour => rows.find(row => row.hour === hour).recommended), [2, 2, 2, 6])
  assert.equal(rows.find(row => row.hour === 480).traffic.average, 0)
  assert.equal(rows.find(row => row.hour === 600).traffic, null)
  const { peakStep, ...legacy } = configured.settings
  const saved = analyzePlan([], { ...configured, settings: legacy }, [])
  assert.equal(saved.coverage.find(row => row.day === 1 && row.hour === 660).recommended, 4)
})

test('generated shifts are at least four hours and prefer six where coverage permits', () => {
  const winter = { ...inputs, hours: getEffectiveSchedule({ active: 'winter' }),
    budget: { method: 'hours', hourly: 250, combined: 295 } }
  const shifts = recommendPlan(winter, 12)
  assert.ok(shifts.length > 0)
  assert.ok(shifts.every(s => s.end - s.start >= 240))
  const hourly = shifts.filter(s => s.role !== 'GM')
  assert.ok(hourly.some(s => s.end - s.start === 360))
  assert.ok(hourly.some(s => s.end - s.start > 360))
  assert.ok(analyzePlan([shift({ end: 600 })], winter, []).warnings.some(w => /shorter than four hours/.test(w)))
})

test('winter and standard opening have one leader, then a second employee at an allowed offset', () => {
  for (const active of ['winter', 'standard']) {
    const scenario = { ...inputs, hours: getEffectiveSchedule({ active }), budget: { method: 'hours', hourly: 250, combined: 295 } }
    const plan = recommendPlan(scenario, 12)
    for (let day = 0; day < 7; day++) {
      const open = day === 0 || active === 'winter' ? 480 : 420
      const first = plan.filter(s => s.day === day).sort((a, b) => a.start - b.start)
      assert.equal(first[0].start, open - 60)
      assert.ok(['GM', 'AGM', 'TL 1', 'TL 2'].includes(first[0].role))
      assert.ok([open - 30, open].includes(first[1].start))
    }
    assert.ok(!plan.some(s => s.role === 'GM' && s.day === 0))
    assert.ok(analyzePlan([shift({ role: 'GM', day: 0 })], scenario, []).warnings.some(w => /exception to the default day off/.test(w)))
  }
})

test('observed busy days get distributed leadership and the GM works busy optional days', () => {
  const scenario = { ...inputs, hours: getEffectiveSchedule({ active: 'winter' }),
    budget: { method: 'hours', hourly: 250, combined: 295 },
    traffic: { '2:720': { average: 100, samples: 4 }, '5:720': { average: 90, samples: 4 } } }
  const plan = recommendPlan(scenario, 12)
  assert.ok(plan.some(s => s.day === 2 && s.role === 'GM'))
  for (const day of [2, 5]) {
    const onDuty = plan.filter(s => s.day === day && ['GM', 'AGM', 'TL 1', 'TL 2'].includes(s.role))
    assert.ok(new Set(onDuty.map(s => s.role)).size >= 3)
    assert.ok(new Set(onDuty.map(s => s.start)).size >= 2)
  }
  assert.ok(analyzePlan(plan, scenario, []).coverage.every(row => !row.gap))
})


test('quiet Sunday targets two until noon, three noon to five, then two through the full closing hour', () => {
  const washes = [6.8, 3.8, 12.8, 6.8, 13.8, 16.5, 12.3, 12.5, 13.5, 4]
  const traffic = Object.fromEntries(washes.map((average, hour) => ['0:' + (480 + 60 * hour), { average, samples: 4 }]))
  const scenario = { ...inputs, hours: getEffectiveSchedule({ active: 'winter' }), traffic }
  const rows = analyzePlan([], scenario, []).coverage.filter(row => row.day === 0)
  assert.deepEqual(rows.map(row => row.hour), [420,480,540,600,660,720,780,840,900,960,1020,1080])
  assert.deepEqual(rows.map(row => row.recommended), [1,2,2,2,2,3,3,3,3,3,2,2])
  assert.deepEqual(rows.map(row => row.required), rows.map(row => row.recommended))
})

test('opening caps and closing warnings include partial-hour excess and gaps', () => {
  const scenario = { ...inputs, hours: getEffectiveSchedule({ active: 'winter' }) }
  const plan = [
    shift({ day: 0, role: 'AGM', start: 420, end: 960, employeeId: 'one' }),
    shift({ day: 0, role: 'CWA 1', start: 450, end: 780, employeeId: 'two' }),
    shift({ day: 0, role: 'CWA 2', start: 510, end: 840, employeeId: 'three' }),
    shift({ day: 0, role: 'TL 1', start: 780, end: 1140, employeeId: 'four' }),
    shift({ day: 0, role: 'CWA 3', start: 840, end: 1110, employeeId: 'five' }),
    shift({ day: 0, role: 'CWA 4', start: 900, end: 1095, employeeId: 'six' }),
  ]
  const result = analyzePlan(plan, scenario, [])
  const opening = result.coverage.find(row => row.day === 0 && row.hour === 480)
  assert.deepEqual([opening.minimum, opening.maximum, opening.extra], [2,3,true])
  const closing = result.coverage.find(row => row.day === 0 && row.hour === 1080)
  assert.deepEqual([closing.minimum, closing.maximum, closing.required, closing.gap, closing.extra], [1,3,2,true,true])
  assert.ok(result.warnings.some(w => /no more than two employees/.test(w)))
  assert.ok(result.warnings.some(w => /exactly two closers/.test(w)))
  assert.ok(result.warnings.some(w => /inadequate closing/.test(w)))
})

test('Saturday may bring peak staff in early but never during opening; other days wait until 9 or later', () => {
  const traffic = Object.fromEntries([0,6].flatMap(day => [480,540].map(hour => [day + ':' + hour, { average: 100, samples: 4 }])))
  const scenario = { ...inputs, traffic, hours: getEffectiveSchedule({ active: 'winter' }) }
  const rows = analyzePlan([], scenario, []).coverage
  assert.equal(rows.find(row => row.day === 0 && row.hour === 480).recommended, 2)
  assert.equal(rows.find(row => row.day === 0 && row.hour === 540).recommended, 6)
  const saturday = rows.find(row => row.day === 6 && row.hour === 480)
  assert.deepEqual([saturday.minimumRecommended, saturday.recommended], [2,6])
})

test('generation respects opening limits and keeps exactly two closers with the full hour when enough labor is available', () => {
  const scenario = { ...inputs, hours: getEffectiveSchedule({ active: 'winter' }),
    budget: { method: 'hours', hourly: 185, combined: 230 } }
  const plan = recommendPlan(scenario, 12)
  const analysis = analyzePlan(plan, scenario, [])
  assert.ok(analysis.coverage.every(row => !row.gap))
  assert.ok(analysis.hourly <= 185 * 60)
  for (let day = 0; day < 7; day++) {
    const present = time => plan.filter(s => s.day === day && s.start <= time && s.end > time).length
    const close = day === 0 ? 1080 : 1140
    for (let time = 420; time < 450; time++) assert.equal(present(time), 1)
    for (let time = 450; time < (day === 6 ? 510 : 540); time++) assert.ok(present(time) <= 2)
    for (let time = close; time < close + 60; time++) assert.equal(present(time), 2)
    assert.ok(plan.filter(s => s.day === day).every(s => s.end <= close + 60))
  }
  const sunday = analysis.coverage.filter(row => row.day === 0)
  for (const row of sunday.filter(row => row.hour >= 720 && row.hour < 1020)) assert.equal(row.minimum, 3)
  assert.ok(sunday.filter(row => row.hour >= 480 && row.hour < 660).every(row => row.maximum === 2))
})

test('saved default windows adopt noon through five but customized or newly saved settings remain intact', () => {
  const old = { prep: 30, middayStart: 660, middayEnd: 900, peak: 45 }
  assert.deepEqual(currentStaffingSettings(old), { ...old, middayStart: 720, middayEnd: 1020, coveragePolicy: 2 })
  assert.equal(old.middayStart, 660)
  assert.deepEqual(currentStaffingSettings({ ...old, middayStart: 600 }), { ...old, middayStart: 600, coveragePolicy: 2 })
  assert.deepEqual(currentStaffingSettings({ ...old, coveragePolicy: 2 }), { ...old, coveragePolicy: 2 })
})

test('shortened days retain two closers for the full hour and closed days remain empty', () => {
  const hours = { ...inputs.hours, weekDays: [ { open: '09:00', close: '14:00' }, { closed: true }, ...Array(5).fill(inputs.hours.monSat) ] }
  const coverage = analyzePlan([], { ...inputs, hours }, []).coverage
  assert.ok(!coverage.some(row => row.day === 1))
  const closing = coverage.find(row => row.day === 0 && row.hour === 840)
  assert.equal(closing.required, 2)
  assert.ok(!coverage.some(row => row.day === 0 && row.hour >= 900))
})
