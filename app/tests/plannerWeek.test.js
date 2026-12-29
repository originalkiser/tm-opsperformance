import assert from 'node:assert/strict'
import test from 'node:test'
import {locationHelpHarness as ui} from './helpers/locationHelpHarness.js'
import { clearSchedule, moveShift, copyWeek, pasteWeek, rosterWithNames, positionFor, scheduleMatch, importedNames, prefillSchedule, scheduledPayrollReview, fullName } from '../src/utils/plannerWeek.js'
const staff = [{ id:'a', name:'Pat' }, { id:'b', name:'Lee' }]
const policy = { assigned:{}, trainees:[], vacant:[] }
const original = { shifts:[{ employeeId:'a',day:1,role:'CWA 1' }, { employeeId:'b',day:2,role:'AGM' }], pto:[{employeeId:'b',day:0,minutes:240}] }
const target = { shifts:[{ employeeId:'a',day:4 },{employeeId:'b',day:5}], pto:[{employeeId:'a',day:2}], inputs:{budget:42} }
test('individual copy replaces one person and preserves destination settings and other leave', () => {
  const clip = copyWeek(original,'b','wash','2026-12-27','me')
  const next = pasteWeek(target,clip,'wash','2027-01-03','me',staff,policy)
  assert.deepEqual(next.shifts.map(s=>s.day),[4,2])
  assert.deepEqual(next.pto.map(s=>s.day),[2,0])
  assert.equal(next.inputs.budget,42)
  assert.equal(target.shifts[1].day,5)
})
test('whole week copy is limited to active staff, site, week and account', () => {
  const clip = copyWeek(original,'','wash','2026-12-27','me')
  const paste = (site='wash',week=clip.week,account='me',roster=staff) => pasteWeek(target,clip,site,week,account,roster,policy)
  assert.deepEqual(paste().shifts.map(s=>s.day),[1,2])
  assert.deepEqual(paste().pto,original.pto)
  assert.throws(()=>paste('elsewhere'))
  assert.throws(()=>paste(undefined,'2027-01-10'))
  assert.throws(()=>paste(undefined,undefined,'other'))
  assert.throws(()=>paste(undefined,undefined,undefined,[]))
})
test('confirmed PDF alias and payroll name resolve to the same employee on later imports', () => {
  const names = {links:{},payroll:['Lane, Pat']}
  const roster = rosterWithNames(staff,names)
  assert.equal(scheduleMatch('Pat J Lane',roster),'')
  const [row] = [{employeeId:'a',role:'CWA',name:'Pat J Lane'}]
  const changes = importedNames([row],roster,names)
  assert.equal(changes.a.payroll,undefined)
  const saved = rosterWithNames(staff,{links:{a:{...changes.a,payroll:'Lane, Pat'}}})
  assert.equal(saved[0].name,'Pat Lane')
  assert.equal(scheduleMatch('Pat J Lane',saved),'a')
  assert.equal(scheduleMatch('Pat Lane',saved),'a')
  assert.equal(scheduleMatch('Pat Lane',[...saved,{id:'c',name:'Pat Lane'}]),'')
  assert.equal(positionFor('a',policy,[],saved),'CWA')
  assert.equal(positionFor('a',{...policy,assigned:{AGM:'a'}},[],saved),'AGM')
  assert.equal(importedNames([{...row,name:'Pat Lane'}],roster,names).a.payroll,'Lane, Pat')
})

const timed = { ...original, shifts: original.shifts.map(s => ({ ...s, start:480, end:960, breakStart:720 })), inputs:target.inputs, nameChanges:{ a:{ alias:'Pat' } } }
const destination = { employeeId:'b', positions:new Set(['AGM']) }
test('clear resets just this draft’s shifts and leave and keeps the original available for undo', () => {
  assert.deepEqual(clearSchedule(timed), { ...timed, shifts:[], pto:[] })
  assert.equal(timed.shifts.length, 2)
  assert.equal(timed.pto.length, 1)
})
test('move one split shift between employees, preserving hours, break and other entries', () => {
  const plan = { ...timed, shifts:[...timed.shifts, { ...timed.shifts[0], start:960, end:1200 }] }
  const moved = moveShift(plan, 0, destination, 4, staff, policy)
  assert.deepEqual(moved.shifts[0], { ...timed.shifts[0], day:4, role:'AGM', employeeId:'b', trainee:false, interim:false })
  assert.deepEqual(moved.shifts.slice(1), plan.shifts.slice(1))
  assert.equal(moved.pto, plan.pto)
  assert.equal(plan.shifts[0].employeeId, 'a')
  assert.equal(moveShift(moved, 0, destination, 4, staff, policy), moved)
})
test('reject overlap, leave, inactive employee and restricted positions without deleting shifts', () => {
  const move = (day, overrides={}, who=staff) => moveShift(timed, 0, destination, day, who, { ...policy, ...overrides })
  assert.throws(() => move(2), /overlapping/)
  assert.throws(() => move(0), /leave/)
  assert.throws(() => move(3, {}, []), /active/)
  assert.throws(() => move(3, { trainees:['b'] }), /leadership/)
  assert.throws(() => move(3, { vacant:['AGM'] }), /leadership/)
  assert.throws(() => move(3, { interim:'b' }), /GM status/)
  assert.throws(() => move(7), /day/)
  assert.equal(timed.shifts.length, 2)
})

test('previously reviewed ADP spelling and position prefill even on a blank future week', () => {
  const names = { payroll:['Lane, Pat'], links:{a:{payroll:'Lane, Pat',alias:'Pat Lane',aliases:['Pat J. Lane','Pat Lane'],role:'CWA',revision:4}} }
  const roster = rosterWithNames(staff,names)
  const rows = [{name:' PAT J LANE ',slots:[{day:1,start:480,end:960}]}]
  const [result] = prefillSchedule(rows,roster,names,policy,[])
  assert.equal(result.employeeId,'a')
  assert.equal(result.role,'CWA')
  assert.equal(result.remembered,true)
  assert.equal(prefillSchedule(rows,roster,names,{...policy,assigned:{AGM:'a'}},[])[0].role,'AGM')
  const changed=importedNames([{...result,employeeId:'b',role:'CWA'}],roster,names)
  assert.equal(changed.b.aliasOwner,'a')
  assert.equal(changed.b.alias,' PAT J LANE ')
  assert.equal(changed.b.payroll,undefined)
})
test('inactive or ambiguous saved identities and duplicate PDF rows require review', () => {
  const names={payroll:[],links:{a:{alias:'Pat J. Lane',aliases:['Pat J Lane'],role:'CWA'}}}
  const row={name:'Pat J Lane',slots:[{day:1,start:480,end:960}]}
  const roster=rosterWithNames(staff,names)
  assert.equal(prefillSchedule([row],roster.filter(r=>r.id==='b'),names,policy,[])[0].employeeId,'')
  assert.deepEqual(prefillSchedule([row,row],roster,names,policy,[]).map(r=>r.employeeId),['',''])
  const changes=importedNames([{...row,employeeId:'a',role:'CWA'},{...row,employeeId:'b',role:'CWA'}],roster,names)
  assert.equal(changes.a.alias,undefined)
  assert.equal(changes.b.alias,undefined)
  assert.equal(changes.a.role,'CWA')
  assert.equal(scheduleMatch('Pat',roster,names),'a')
  assert.equal(scheduleMatch('P Lane',roster,names),'')
})


test('a returning roster employee missing from payroll remains assigned and pending', () => {
  const names={payroll:['Lane, Pat'],links:{
    a:{payroll:'Lane, Pat',first:'2026-12-06'},
    b:{alias:'Lee Middle West',first:'2026-12-06',role:'CWA',revision:3}
  }}
  const roster=rosterWithNames([...staff,{id:'c',name:'Visiting',home:'partner'},{id:'d',name:'Unscheduled'}],names)
  const plan={shifts:[{employeeId:'a'},{employeeId:'b'},{employeeId:'c'}],pto:[{employeeId:'b'}]}
  const {scheduled,missing}=scheduledPayrollReview(roster,plan)
  assert.deepEqual(scheduled.map(e=>e.id),['a','b'])
  assert.deepEqual(missing.map(e=>e.id),['b'])
  const team=ui('components/PlannerTeam',{fullName,scheduledPayrollReview},{site:'wash',roster,names,plan,week:'2027-01-10'},'PlannerTeam')
  const selects=team.all(n=>n.type==='select')
  assert.equal(selects.length,2)
  assert.equal(selects[1].props.value,'')
  const pending=team.all(n=>n.type==='option'&&n.props.value==='')[1]
  assert.equal(pending.props.disabled,false)
  assert.equal(pending.props.children,'Awaiting payroll')
  assert.equal(team.all(n=>n.props.role==='alert').length,0)
  const checked=importedNames([{employeeId:'b',name:'Lee Middle West',role:'CWA'}],roster,names)
  assert.equal(checked.b.payroll,undefined)
  assert.equal(checked.b.alias,'Lee Middle West')
  assert.deepEqual(scheduledPayrollReview(roster.slice(0,2),{shifts:[],pto:[{employeeId:'b'}]}).missing.map(e=>e.id),['b'])
})
