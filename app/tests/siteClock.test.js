import test from 'node:test'
import assert from 'node:assert/strict'
import { siteStamp, siteInstant, siteInRange } from '../src/utils/siteClock.js'
import { transformSync } from 'esbuild'
import { readFileSync } from 'node:fs'
import { payrollWeek } from '../src/utils/weeklyPayroll.js'
import { budgetUsed } from '../src/leadership/meetingAgendaTools.js'
const zone='America/Chicago'
test('7 PM remains site local through daylight time and midnight UTC',()=>{
  assert.equal(siteInstant('2026-12-19T19:00',zone),'2026-12-20T01:00:00.000Z')
  assert.equal(siteInstant('2026-06-19T19:00',zone),'2026-06-20T00:00:00.000Z')
  assert.equal(siteInstant('2026-06-19T19:00','America/Phoenix'),'2026-06-20T02:00:00.000Z')
  const row={location_id:'a',started_at:'2026-12-20T05:30Z'}
  assert.equal(siteStamp(row.started_at,zone),'2026-12-19T23:30')
  const inWeek=timezone=>siteInRange(row,[{id:'a',timezone}],{start:'2026-12-13',end:'2026-12-19'})
  assert.ok(inWeek(zone))
  assert.ok(!inWeek('America/New_York'))
})
test('reject invalid and ambiguous times and preserve existing instants when editing notes',()=>{
  assert.throws(()=>siteInstant('2026-03-08T02:15',zone))
  assert.throws(()=>siteInstant('2026-11-01T01:15',zone))
  const original='2026-11-01T07:15:41Z'
  assert.equal(siteInstant('2026-11-01T01:15',zone,original),original)
  assert.throws(()=>siteInstant('2026-12-19T19:00',null))
})
test('reports and payroll roll forward on Sunday across year boundaries',()=>{
  const source=readFileSync(new URL('../src/components/DateSelector.jsx',import.meta.url),'utf8').replace(/^import .*$/gm,'')
  const mod={exports:{}}
  new Function('module','exports',transformSync(source,{loader:'jsx',format:'cjs'}).code)(mod,mod.exports)
  for(let day=3;day<=9;day++){
    const range=key=>mod.exports.computeDateRange(key,new Date(2027,0,day,12))
    assert.deepEqual(range('last_week'),{preset:'last_week',start:'2026-12-27',end:'2027-01-02'})
    assert.equal(range('current_week').start,'2027-01-03')
    assert.equal(range('two_weeks_ago').end,'2026-12-26')
    assert.equal(payrollWeek('2027-01-0'+day).end,'2027-01-02')
  }
})
test('salary and hourly ratios use separate summed budgets and never invent a missing budget',()=>{
  const sites=[{hours:120,budget:100,hourlyHours:80,hourlyBudget:75},{hours:150,budget:200,hourlyHours:120,hourlyBudget:125}]
  assert.equal(budgetUsed(sites),.9)
  assert.equal(budgetUsed(sites,true),1)
  sites[1].hourlyBudget=null
  assert.equal(budgetUsed(sites,true),null)
  assert.equal(budgetUsed(sites),.9)
})
