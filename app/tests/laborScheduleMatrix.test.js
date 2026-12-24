import { InteractiveReportTable } from './helpers/reportTableLayoutBindings.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as planner from '../src/utils/laborPlanner.js'

const source = readFileSync(new URL('../src/components/LaborScheduleMatrix.jsx', import.meta.url), 'utf8')
  .replace(/^import .*\n/gm, '')
const module = { exports: {} }
new Function('module', 'exports', 'React', 'useState', 'useRef', 'InteractiveReportTable', ...Object.keys(planner),
  transformSync(source, { loader: 'jsx', format: 'cjs' }).code)(module, module.exports, React, React.useState, React.useRef, InteractiveReportTable, ...Object.values(planner))
const { default: Matrix, scheduleRows } = module.exports
const roster = [{ id: 'a', name: 'Fixture Employee' }]
const shifts = [
  { day: 1, role: 'AGM', employeeId: 'a', start: 420, end: 780, breakStart: 600 },
  { day: 2, role: 'TL 1', employeeId: 'a', start: 750, end: 1140, breakStart: 900 },
  { day: 2, role: 'GM', employeeId: '', start: 480, end: 1020 },
]
const props = { roster, shifts, roles: ['GM', 'AGM', 'TL 1', 'TL 2'], week: '2026-11-22', combined: 1260 }

test('weekly matrix combines an employee’s positions into one row and uses paid hours for totals', () => {
  const row = scheduleRows(shifts, roster, props.roles).find(row => row.employeeId === 'a')
  assert.equal(row.total, 720)
  assert.deepEqual([...row.positions], ['AGM', 'TL 1'])
  const screen = renderToStaticMarkup(React.createElement(Matrix, props))
  const headers = [...screen.matchAll(/<th[^>]*scope="col"[^>]*>.*?<button[^>]*>([^<]+)/g)].map(match => match[1])
  assert.deepEqual(headers, ['Employee / Position', ...planner.days])
  assert.match(screen, /<small>2026-11-22<\/small>/)
  assert.match(screen, /7:00 AM–1:00 PM/)
  assert.match(screen, /12.00 h weekly/)
  assert.match(screen, /<tfoot>.*21.00 h.*<td>0.00 h<\/td><td>6.00 h<\/td><td>15.00 h<\/td>/)
  assert.match(screen, /labor-matrix-scroll/)
})

test('print keeps the eight columns and totals, omitting editing controls and person totals', () => {
  const print = renderToStaticMarkup(React.createElement(Matrix, { ...props, print: true }))
  assert.equal((print.match(/scope="col"/g) || []).length, 8)
  assert.match(print, /Fixture Employee/)
  assert.match(print, /Weekly total<small>21.50 h/)
  assert.doesNotMatch(print, /Employee \/ Position|AGM|labor-person-total|<button|labor-matrix-scroll/)
  const css = readFileSync(new URL('../src/pages/weeklyLaborPlanner.css', import.meta.url), 'utf8')
  assert.match(css, /@page labor-weekly\s*{\s*size: letter landscape/)
  assert.match(css, /display: table-header-group/)
})


test('a read-only matrix shows the full week and paid hours without shift controls', () => {
  const html = renderToStaticMarkup(React.createElement(Matrix, { ...props, disabled: true }))
  assert.equal((html.match(/scope="col"/g) || []).length, 8)
  assert.match(html, /AGM \/ TL 1/)
  assert.match(html, /7:00 AM–1:00 PM/)
  assert.match(html, /12.00 h weekly/)
  assert.doesNotMatch(html, /labor-cell-button/)
  assert.match(html, /Reset Layout/)
})

test('leave-only staff appear in print and listed totals include leave and full spans', () => {
  const print = renderToStaticMarkup(React.createElement(Matrix, { ...props, print:true,
    roster:[...roster,{id:'b',name:'Leave Only'}], leave:[{employeeId:'b',day:0,minutes:480,start:480,end:960}] }))
  assert.match(print,/Leave Only/)
  assert.match(print,/Paid Time Off/)
  assert.match(print,/Weekly total<small>29.50 h.*<td>8.00 h<\/td>/)
})

test('each shift has a move handle only in an editable schedule and unscheduled staff are available', () => {
  const options = { ...props, onMove: () => {}, roster:[...roster, {id:'b', name:'Available'}] }
  const html = renderToStaticMarkup(React.createElement(Matrix, options))
  assert.equal(html.match(/draggable="true"/g).length, shifts.length)
  assert.equal(html.match(/aria-label="Move shift /g).length, shifts.length)
  assert.match(html, /Available, CWA 1, Sunday, add shift/)
  for (const flag of ['print', 'disabled']) {
    assert.doesNotMatch(renderToStaticMarkup(React.createElement(Matrix, { ...options, [flag]:true })), /draggable="true"|Move shift/)
  }
})

test('time off appears in day cells without creating shift handles or adding coverage hours', () => {
  const leave = [
    { employeeId: 'b', day: 1, minutes: 480 },
    { employeeId: 'a', day: 2, minutes: 150, sick: true },
  ]
  for (const disabled of [false, true]) {
    const html = renderToStaticMarkup(React.createElement(Matrix, { ...props, leave, disabled,
      roster: [...roster, { id: 'b', name: 'Leave Only' }], onMove: () => {} }))
    assert.match(html, /Leave Only/)
    assert.match(html, /PTO · 8 h/)
    assert.match(html, /Sick · 2.5 h/)
    assert.equal(html.match(/Check shift/g)?.length, 1)
    assert.equal((html.match(/draggable="true"/g) || []).length, disabled ? 0 : shifts.length)
    assert.match(html, /<tfoot>.*21.00 h.*<td>0.00 h<\/td><td>6.00 h<\/td><td>15.00 h<\/td>/)
  }
})

test('home employees stay visible and visitors need a local shift that week', () => {
  const people = [...roster, {id:'b',name:'Visitor [1531]',home:'1531'}]
  const grid = items => scheduleRows(items, people, [], {}, true).map(row => row.employeeId)
  assert.deepEqual(grid([]), ['a'])
  assert.deepEqual(grid([{...shifts[0],employeeId:'b'}]).sort(), ['a','b'])
  assert.equal(people.length, 2)
  const html = renderToStaticMarkup(React.createElement(Matrix, {...props, roster:people,
    leave:[{employeeId:'b',day:2,minutes:120}],onMove:()=>{}}))
  assert.doesNotMatch(html, /Visitor/)
})

test('scheduled hours flag only values above each applicable target', () => {
  for (const [target, over] of [[151,true], [196,false], [180.5,false], [0,true], [null,false]]) {
    const html = renderToStaticMarkup(React.createElement(module.exports.ScheduledHours, {minutes:10830,target}))
    assert.match(html, /180\.50 h/)
    assert.equal(html.includes('text-red-600 dark:text-red-400'), over)
    assert.equal(html.includes('over target'), over)
  }
})
