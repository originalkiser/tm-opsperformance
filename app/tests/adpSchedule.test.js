import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { parseSchedule, buildShifts, matchRoster, suggestedPosition, remainingExceptions } from '../src/utils/adpSchedule.js'
import { analyzePlan, clock, days, defaults, leaders, recommendPlan } from '../src/utils/laborPlanner.js'

const site = { name: '1530 Batesville' }
const week = '2026-12-13'
const roster = [{ name: 'Alex Jordan Demo', id: '1' }, { name: 'First Example', id: '2' }]
const policy = { interim: '1', trainees: ['2'], vacant: ['AGM','TL 1','TL 2'] }
const inputs = { settings: defaults, budget: { method: 'hours', hourly: 190, combined: 240 },
  hours: { sun: { open:'08:00',close:'18:00' }, monSat: { open:'08:00',close:'19:00' } }, traffic:{} }
const cell = (str, x, y) => ({ str, width: 0, transform: [1,0,0,1,x,y] })
const cells = () => [
  cell('Employee Schedules from 12/13/2026 to 12/19/2026',10,580),cell('Employee',45,549),
  ...'Sun Mon Tue Wed Thu Fri Sat'.split(' ').map((day,i) => cell(day + ' 12/' + (13+i),150+100*i,549)),
  cell('Demo, Alex Jord',25,530),cell('an',25,519),cell('07:00 AM - 03:00 PM',250,530),
  cell('D: Batesville',250,519),cell('Example, First',25,496),cell('12:00 PM - 06:00 PM',150,496),
  cell('Total Hours: 14.00',35,470),
  ...[6,8,0,0,0,0,0].map((n,i) => cell(n.toFixed(2),150+i*100,470)),
]

test('wraps, empty days, noon, employee review and local dates', () => {
  const report = parseSchedule(cells(),site,week)
  assert.deepEqual(report.minutes,[360,480,0,0,0,0,0])
  assert.equal(report.totalsMismatch, false)
  assert.equal(report.rows[0].name,roster[0].name)
  assert.equal(matchRoster(report.rows[0].name,roster),'1')
  assert.equal(matchRoster('Alex Jordan Demo',[...roster,roster[0]]),'')
  assert.equal(matchRoster('Alex Demo',roster),'')
  const rows = report.rows.map(r => ({ ...r, employeeId:matchRoster(r.name,roster) }))
  const shifts = buildShifts(rows,roster,policy)
  const a = analyzePlan(shifts,inputs,roster,policy)
  assert.equal(a.interimPaid,480)
  assert.equal(a.combined,840)
  assert.equal(a.hourly,a.combined)
  assert.equal(shifts[0].adminStart,420)
  assert.ok(shifts.every(s=>s.breakStart==null))
  assert.ok(a.coverage.find(r => !r.day && r.hour===720).gap)
  assert.throws(() => buildShifts([rows[0],rows[0]],roster,policy))
  assert.throws(() => buildShifts(rows,[],policy))
  assert.throws(() => buildShifts(rows,roster,{}))
})
test('reject wrong site, week, missing shifts, time errors and malformed totals', () => {
  assert.throws(() => parseSchedule(cells(),{name:'Elsewhere'},week))
  assert.throws(() => parseSchedule(cells(),site,'2026-12-20'))
  const wrong = cells()
  wrong[12].str = 'D: 9999 Batesville'
  assert.throws(() => parseSchedule(wrong,site,week))
  for (const [index,text] of [[11,'07:00 PM - 03:00 PM'],[12,'D: Other'],[15,'Total Hours: --'],[17,'7h'],[5,'Wed 12/30']]) {
    const data = cells()
    data[index].str = text
    assert.throws(() => parseSchedule(data,site,week))
  }
  assert.throws(() => parseSchedule(cells().filter((_,i) => i!==14),site,week))
  assert.throws(() => parseSchedule(cells().slice(0, -1),site,week))
})

test('daily and weekly differences independently require review and leave the listed times intact', () => {
  for (const [weekly,sun,mon] of [['13.50','6.00','7.50'], ['15.00','6.00','8.00'], ['14.00','5.50','8.50']]) {
    const data = cells()
    data[15].str = 'Total Hours: ' + weekly
    data[16].str = sun
    data[17].str = mon
    const report = parseSchedule(data, site, week)
    assert.equal(report.totalsMismatch, true)
    assert.equal(report.adpTotal, weekly)
    assert.deepEqual(report.adpDaily, [sun,mon,...Array(5).fill('0.00')])
    assert.equal(report.sum, 840)
    assert.deepEqual(report.minutes, [360,480,0,0,0,0,0])
    assert.deepEqual(report.rows, parseSchedule(cells(),site,week).rows)
  }
})

test('preview requires independent site and hours confirmation, applies listed shifts and preserves leave', () => {
  const data = cells()
  data[12].str = 'Sick'
  data[15].str = 'Total Hours: 13.50'
  data[16].str = '5.50'
  const parsed = parseSchedule(data, site, week)
  let report = { ...parsed, rows: parsed.rows.map((row,i) => ({ ...row, employeeId: roster[i].id, role: 'CWA' })) }
  const applied = []
  const preview = locationHelpHarness('components/AdpSchedule', {
    analyzePlan, buildShifts, clock, days, leaders, suggestedPosition,
    useState: initial => initial === null ? [report, value => { report = value }] : [initial, () => {}],
  }, { location: site, week, roster, inputs, policy, shifts: [], onOpen: () => {},
    apply: (shifts, leave) => applied.push({ shifts, leave }) }, 'AdpSchedule')
  const button = () => preview.find(node => node.props?.children === 'Apply to draft')
  const check = (index, checked) => preview.all(node => node.props?.type === 'checkbox')[index].props.onChange({ target: { checked } })
  assert.match(renderToStaticMarkup(preview.render()), /Week<\/th><td>14\.00<\/td><td>13\.50<\/td><td[^>]*>\+0\.50/)
  assert.ok(button().props.disabled)
  check(1, true)
  assert.ok(button().props.disabled)
  check(0, true)
  check(1, false)
  assert.ok(button().props.disabled)
  check(1, true)
  assert.equal(button().props.disabled, false)
  assert.deepEqual(applied, [])
  button().props.onClick()
  assert.equal(applied.length, 1)
  assert.deepEqual(applied[0].shifts.map(({day,start,end}) => [day,start,end]), [[0,720,1080]])
  assert.deepEqual(applied[0].leave, [{ employeeId: '1', day: 1, start: 420, end: 900, minutes: 480, sick: true }])
  assert.equal(report, null)
})
test('hourly interim GM counts once, limit is inclusive, ordinary GM unaffected', () => {
  const shifts = [0,1,2,5,6].map(day => ({ day, role:'GM', employeeId:'1', start:420, end:960, breakStart:660, adminStart:420 }))
  const a = analyzePlan(shifts,inputs,roster,policy)
  assert.equal(a.interimSpan,2700)
  assert.equal(a.hourly,2700)
  assert.equal(a.combined,2700)
  assert.ok(!a.warnings.some(w => w.includes('45') || w.includes('AGM')))
  shifts[0].end += 15
  assert.ok(analyzePlan(shifts,inputs,roster,policy).warnings.some(w => w.includes('45 scheduled')))
  assert.equal(analyzePlan(shifts,inputs,roster).hourly,0)
})
test('recommendations respect vacancies and the interim assignment', () => {
  const shifts = recommendPlan({ ...inputs, leadership:policy },8)
  assert.ok(shifts.every(s => !policy.vacant.includes(s.role)))
  assert.equal(shifts.filter(s => s.employeeId==='1').length,5)
  const a = analyzePlan(shifts,inputs,roster,policy)
  assert.equal(a.combined,a.hourly)
  assert.ok(a.hourly<=190*60)
})

test('portrait surname before comma and no department require site confirmation', () => {
  const data = cells()
  data[9].str = 'Exampleton'
  data[10].str = 'Jr., Alex'
  data.splice(12, 1)
  const result = parseSchedule(data,site,week)
  assert.equal(result.needsSiteConfirmation,true)
  assert.equal(result.rows[0].name,'Alex Exampleton Jr.')
  assert.equal(parseSchedule(cells(),site,week).needsSiteConfirmation,false)
})

test('PTO reconciles to ADP but never creates coverage or a shift', () => {
  const data = cells()
  data[12].str = 'Paid Time Off'
  const report = parseSchedule(data,site,week)
  assert.equal(report.sum,840)
  assert.equal(report.ptoMinutes,480)
  const shifts = buildShifts(report.rows.map((r,i) => ({...r, employeeId:roster[i].id,role:'AGM'})),roster,{})
  assert.deepEqual(shifts.map(s=>s.day), [0])
  data[12].transform[4] = 150
  assert.throws(() => parseSchedule(data,site,week))
  data[12].str = 'Unknown code'
  assert.throws(() => parseSchedule(data,site,week))
})

test('saved salaried GM and AGM prefill before prior draft roles', () => {
  const regular = { assigned:{ GM:'1', AGM:'2' }, interim:'', trainees:[], vacant:[] }
  const previous = [{employeeId:'1',role:'CWA 1'},{employeeId:'3',role:'AGM'}]
  assert.equal(suggestedPosition('1',regular,previous),'GM')
  assert.equal(suggestedPosition('2',regular,previous),'AGM')
  assert.equal(suggestedPosition('3',regular,previous),'')
  const shifts = buildShifts(parseSchedule(cells(),site,week).rows.map((r,i) => ({
    ...r, employeeId:roster[i].id,role:suggestedPosition(roster[i].id,regular,previous),
  })),roster,regular)
  const analysis = analyzePlan(shifts,inputs,roster,regular)
  assert.deepEqual([analysis.gmMinutes,analysis.hourly,analysis.combined],[480,360,840])
})

test('regular leaders replace only conflicting saved exceptions', () => {
  const old = { interim: '1', trainees: ['2', '3'] }
  assert.deepEqual(remainingExceptions(old, {}), old)
  assert.deepEqual(remainingExceptions(old, { AGM: '2' }), { interim: '1', trainees: ['3'] })
  assert.deepEqual(remainingExceptions(old, { 'TL 1': '1' }), { interim: '', trainees: ['2', '3'] })
  assert.deepEqual(remainingExceptions(old, { GM: '4', AGM: '5', 'TL 1': '3', 'TL 2': '2' }),
    { interim: '', trainees: [] })
  assert.deepEqual(remainingExceptions(old, {}, ['1','3']), { interim: '', trainees: ['2'] })
  assert.deepEqual(remainingExceptions({}, {}), { interim: '', trainees: [] })
})

test('split name tokens, blank employee and sick leave reconcile without adding coverage', () => {
  const data = cells()
  data[12].str = 'Sick'
  data.splice(9,2,cell('Unused,',15,540),cell('Person',45,540),
    cell('Demo,',20,525),cell('Alex',50,525),cell('J',70,525))
  const report = parseSchedule(data,site,week)
  assert.deepEqual(report.rows.map(r=>r.name), ['Alex J Demo','First Example'])
  assert.equal(report.needsSiteConfirmation,true)
  assert.equal(report.sickMinutes,480)
  assert.equal(report.sum - report.ptoMinutes,360)
  const shifts = buildShifts(report.rows.map((r,i) => ({...r,employeeId:roster[i].id,role:i?'CWA':''})),roster,{})
  assert.deepEqual(shifts.map(s=>s.day),[0])
  data[15].transform[4] = 150
  assert.throws(() => parseSchedule(data,site,week))
})

test('only sick time cannot replace a draft and a missing first name stays invalid', () => {
  const data = cells()
  data[12].str = 'Sick'
  data.splice(15,0,cell('Sick',150,491))
  assert.throws(() => parseSchedule(data,site,week),/only contains leave/)
  const missing = cells()
  missing[13].str = 'Example,'
  assert.throws(() => parseSchedule(missing,site,week))
})

test('saved import assignments are collapsed but editable; a rejected apply stays open', () => {
  const parsed = parseSchedule(cells(),site,week)
  let report={...parsed, rows:parsed.rows.map((row,i)=>({...row,employeeId:roster[i].id,role:'CWA',remembered:i===0}))}
  const preview=locationHelpHarness('components/AdpSchedule',{
    analyzePlan,buildShifts,clock,days,leaders,
    useState: initial=>initial===null?[report,value=>{report=value}]:[initial,()=>{}],
  },{ location:site,week,roster,inputs,policy,shifts:[],onOpen:()=>{},apply:()=>false },'AdpSchedule')
  const markup=renderToStaticMarkup(preview.render())
  assert.match(markup,/1 of 2 saved assignments/)
  assert.match(markup,/<details[^>]*><summary[^>]*>Review or edit 1 saved assignment/)
  assert.match(markup,/aria-label="Match Alex Jordan Demo"/)
  const apply=preview.find(node=>node.props?.children==='Apply to draft')
  assert.equal(apply.props.disabled,false)
  apply.props.onClick()
  assert.notEqual(report,null)
})
