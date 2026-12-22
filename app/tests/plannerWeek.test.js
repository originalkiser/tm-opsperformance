import assert from 'node:assert/strict'
import test from 'node:test'
import { clearSchedule, moveShift, copyWeek, pasteWeek, rosterWithNames, positionFor, scheduleMatch, importedNames } from '../src/utils/plannerWeek.js'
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
