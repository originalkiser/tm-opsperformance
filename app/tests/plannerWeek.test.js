import assert from 'node:assert/strict'
import test from 'node:test'
import { copyWeek, pasteWeek, rosterWithNames, positionFor, scheduleMatch, importedNames } from '../src/utils/plannerWeek.js'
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
