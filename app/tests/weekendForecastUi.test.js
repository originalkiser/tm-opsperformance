import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'

const source = readFileSync(new URL('../src/leadership/WeekendForecast.jsx', import.meta.url), 'utf8')
  .replace(/^import .*\n/gm, '')
const mod = { exports: {} }
const render = (props, Table) => {
  const code = transformSync(source, { loader: 'jsx', format: 'cjs' }).code
  new Function('module', 'exports', 'React', 'InteractiveReportTable', code)(mod, mod.exports, React, Table)
  return renderToStaticMarkup(React.createElement(mod.exports.WeekendForecast, props))
}

const day = (date, options) => ({ date, high: 63, low: 40, conditions: ['Sunny'], rain: 0, alerts: [], ...options })
const forecast = { sites: [
  { locationId: 'one', name: 'Site one', updated: '2026-12-11T12:00:00Z', days: [
    day('2026-12-11'), day('2026-12-12', { conditions: ['Thunderstorms'], rain: 70, alerts: ['Flood Watch'] }),
    day('2026-12-13', { high: null, alerts: null, rain: null }),
  ] },
  { locationId: 'two', name: 'Site two', updated: '2026-12-11T13:00:00Z', days: [
    day('2026-12-11'), day('2026-12-12'), day('2026-12-13'),
  ] },
] }

test('saved forecast renders in two site rows with three cards and a single latest update', () => {
  const initial = JSON.stringify(forecast)
  const html = render({ forecast, historical: true })
  assert.equal((html.match(/scope="row"/g) || []).length, 2)
  assert.match(html, /Fri.*Sat.*Sun/)
  assert.equal(html.match(/text-3xl/g).length, 6)
  assert.match(html, /2026-12-11T13:00:00\.000Z/)
  assert.doesNotMatch(html, /2026-12-11T12:00:00/)
  assert.match(html, /High 63°, low 40°/)
  assert.match(html, /High —, low 40°/)
  assert.match(html, /title="Thunderstorms · Flood Watch"/)
  assert.doesNotMatch(html, /Open-hours rain|Rain chance|>Sunny<|>Thunderstorms<|>Flood Watch<|Alerts unavailable/)
  assert.match(html, /report-table-scroll/)
  assert.equal(JSON.stringify(forecast), initial)
})

test('draft forecast uses the shared report layout with day columns sorted by numeric high', () => {
  const html = render({ forecast }, ({ columns, rows, renderRow }) => {
    assert.deepEqual(columns.map(col => col.label), ['Location', 'Fri', 'Sat', 'Sun'])
    assert.equal(columns[1].width, 96)
    assert.equal(columns[1].type, 'number')
    assert.equal(columns[1].value(rows[0]), 63)
    return React.createElement('table', null, React.createElement('tbody', null, rows.map(renderRow)))
  })
  assert.equal(html.match(/text-3xl/g).length, 6)
  assert.doesNotMatch(html, /Open-hours rain|Rain chance|>Sunny</)
  assert.equal((html.match(/scope="row"/g) || []).length, 2)
})

test('Monday cards use five large icons and high/low pairs without forecast paragraphs', () => {
  const days = ['07','08','09','10','11'].map(d => day('2026-12-' + d))
  const html = render({ monday:true, historical:true, forecast:{sites:[{locationId:'one',name:'North',days}]} })
  assert.match(html,/Mon.*Tue.*Wed.*Thu.*Fri/)
  assert.equal(html.match(/text-3xl/g).length,5)
  assert.equal(html.match(/High 63°, low 40°/g).length,5)
  assert.doesNotMatch(html,/Open-hours rain|>Sunny</)
})
