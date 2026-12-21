import test from 'node:test'
import assert from 'node:assert/strict'
import { gmLaborRows, parsePayroll, payrollWeek, fileWeek, productivity } from '../src/utils/weeklyPayroll.js'

const header = 'Last Name,First Name,Worked Department,Pay Code,Description,Hours,Pay Rate,Dollars'
const line = '"Example, Jr.",Sam,1521-2,REGULAR,Regular,30,12,360'
test('reads a quoted employee and preserves department', () => {
  assert.deepEqual(parsePayroll(header + '\r\n' + line), [
    { employee:'Example, Jr., Sam', department:'1521-2', description:'Regular', hours:30, rate:12, dollars:360 },
  ])
})
test('rejects ambiguous rows and unknown earnings', () => {
  for (const part of ['REGULAR','1521-2','360']) assert.throws(() => parsePayroll(header + '\n' + line.replace(part,'?')))
})
test('uses the same Sunday through Saturday for each meeting day', () => {
  for (const day of [13,14,15,16,17,18,19]) {
    assert.deepEqual(payrollWeek('2026-12-' + day), { start:'2026-12-06', end:'2026-12-12' })
  }
  assert.equal(fileWeek('Payroll - 12.06-12.2026 .csv'),'2026-12-12')
  assert.equal(fileWeek('Payroll - 12.07-12.2026.csv'),'')
})
test('requires all seven completed wash dates and positive worked hours', () => {
  const metric = { status:'complete', coveredDays:7, value:125 }
  assert.equal(productivity(metric,10),12.5)
  assert.equal(productivity(metric,0),null)
  assert.equal(productivity({ ...metric, coveredDays:6 },10),null)
  assert.equal(productivity({ ...metric, status:'partial' },10),null)
})

test('GM site totals use separate denominators, preserve overages and omit payroll details', () => {
  const rows = gmLaborRows({ hourlyHours: 168, hours: 205, hourlyBudget: 160, combinedBudget: 205,
    employee: 'Private', dollars: 500, rate: 10 })
  assert.deepEqual(rows, [
    { label: 'Without salary', actual: 168, budget: 160, used: 105 },
    { label: 'With salary', actual: 205, budget: 205, used: 100 },
  ])
})

test('missing hours and zero budgets differ from zero hours worked', () => {
  assert.deepEqual(gmLaborRows({hours:0, hourlyHours:0, hourlyBudget:0, combinedBudget:250}).map(r=>r.used), [null,0])
  assert.deepEqual(gmLaborRows({hours:null, hourlyBudget:160, combinedBudget:205}).map(r=>r.used), [null,null])
})
