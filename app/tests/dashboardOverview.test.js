import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { kpiTableBindings } from './helpers/kpiTableBindings.js'
import { memoryStorage } from './helpers/kpiCustomizationHarness.js'
import * as dvt from '../src/utils/dvtMetricAuthority.js'
import * as helpers from '../src/utils/insightsHelpers.js'
import * as colors from '../src/utils/metricColors.js'
import { columnValue } from '../src/utils/performanceColumns.js'
import { validCount } from '../src/utils/dailyLogCounts.js'
import { pct1 } from '../src/utils/budgetMath.js'
import { displayMoney, displayCount } from '../src/utils/budgetDisplay.js'
import { fmtNum } from '../src/utils/format.js'

const dateRange = { start: '2026-12-01', end: '2026-12-02' }
const sites = ['East', 'West'].map(name => ({ id: name, name }))
const entry = (location_id, total_washes, opportunities, memberships_sold, best) => ({
  location_id, total_washes, opportunities, memberships_sold, best,
})

// Exercise the real table's date, aggregate, coverage, and storage-key selection.
function overviewElement(totals, { locations = sites, tableId = 'dashboard-today', account = 'gm', official, cutoff, companyOverview = false, reactivationRows, controls = false } = {}) {
  const DashboardOverview = () => null
  const table = locationHelpHarness('components/SiteMetricTable', {
    ...kpiTableBindings(), ...helpers, ...colors, ...dvt, pct1, displayMoney, displayCount, fmtNum,
    useAuth: () => ({ user: { id: account } }), DashboardOverview,
    KpiTableControls: () => null, BudgetSourceNote: () => null, ExportMenu: () => null,
    fmtDateRange: (start, end) => start + ' to ' + end,
  }, { locations, tableId, companyOverview, reactivationRows, daily: tableId === 'dashboard-today', dateRange,
    source: { totals, notes: [], dvt: official, cutoff } }, 'PerformanceTable')
  if (controls) return table.find(node => node.props?.columns)?.props.columns.map(c => c.key)
  return table.find(node => node.type === DashboardOverview)
}

function overview(element, localStorage = memoryStorage()) {
  const page = locationHelpHarness('components/DashboardOverview', { pct1, columnValue, validCount, localStorage }, element.props)
  const cards = () => page.find(node => node.props['aria-label'] === 'Chart metric').props.children
  const labels = () => cards().map(card => card.props.children[0].props.children)
  const button = label => page.find(node => node.type === 'button' &&
    (node.props.children === label || node.props['aria-label'] === label)).props
  const checkbox = label => page.find(node => node.type === 'label' &&
    node.props.children[1] === label).props.children[0].props
  // Render the child at the same hook position on every chart interaction.
  const chart = () => {
    const child = page.find(node => node.props.card && node.props.rows)
    return child.type(child.props)
  }
  const findChartButton = label => {
    const walk = node => !React.isValidElement(node) ? [] :
      [node, ...React.Children.toArray(node.props.children).flatMap(walk)]
    return walk(chart()).find(node => node.type === 'button' && node.props['aria-label'] === label)?.props
  }
  return { html: () => renderToStaticMarkup(page.render()), labels, cards, button, checkbox, findChartButton }
}

test('only Company overview replaces reviews and totals reported reactivations independently of imported sales', () => {
  const company = { companyOverview: true, controls: true }
  const columns = overviewElement([], company)
  assert.deepEqual(columns.slice(4, 7), ['opp', 'reactivations', 'p_mix'])
  assert.ok(!columns.includes('gr'))
  assert.ok(overviewElement([], { controls: true }).includes('gr'))
  const totals = [entry('East', 100, 30, 8, 4)]
  const reactivationRows = [{ location_id: 'East', reactivations: 3 }, { location_id: 'West', reactivations: 0 }]
  const data = overviewElement(totals, { companyOverview: true, reactivationRows }).props
  assert.deepEqual(data.rows.map(row => row.reactivations), [3, 0])
  assert.equal(data.totals.reactivations, 3)
  assert.equal(overviewElement([], { companyOverview: true }).props.totals.reactivations, null)
})

test('dashboard cards render weighted conversion and mix, preserving a reported zero and missing locations', () => {
  const summary = overview(overviewElement([entry('East', 100, 80, 8, 6), entry('West', 20, 10, 4, 2)]))
  assert.match(summary.html(), /Conversion<\/span><strong>13.3%/)
  assert.match(summary.html(), /P-Mix<\/span><strong>66.7%/)
  const zero = overview(overviewElement([entry('East', 0, 0, 0, 0)])).html()
  assert.match(zero, /Total Washes<\/span><strong>0</)
  assert.match(zero, /Conversion<\/span><strong>—</)
  assert.match(zero, /aria-label="East, 0"/)
  assert.match(zero, /aria-label="West, Unavailable"/)
  assert.match(zero, /1 of 2/)
  const empty = overview(overviewElement([])).html()
  assert.match(empty, /Total Washes<\/span><strong>—</)
  assert.match(empty, /No values available/)
  assert.match(empty, /0 of 2/)
})

test('sales-only checkpoints do not count as reported wash counts, even with another site reporting zero', () => {
  const sales = { location_id: 'East', memberships_sold: 8 }
  const page = overview(overviewElement([sales]))
  assert.match(page.html(), /Total Washes<\/span><strong>—</)
  assert.match(page.html(), /0 of 2/)
  assert.match(page.html(), /Memberships Sold<\/span><strong>8</)
  const mixed = overview(overviewElement([sales, { location_id: 'West', total_washes: 0 }]))
  assert.match(mixed.html(), /aria-label="East, Unavailable"/)
  assert.match(mixed.html(), /aria-label="West, 0"/)
  assert.match(mixed.html(), /1 of 2/)
})

test('MTD follows the completed date cutoff without DVT, including an empty month', () => {
  const period = cutoff => overviewElement([], { tableId: 'dashboard-mtd', cutoff }).props.period
  assert.match(period('2026-12-01'), /2026-12-01 to 2026-12-01/)
  assert.match(period('2026-11-30'), /No completed business dates/)
})

test('MTD cards use partial DVT coverage, BF opportunities and weighted published values instead of manual rows', () => {
  const site = periods => ({ takeover: dateRange.start, cutoff: dateRange.end, periods })
  const day = (date, BF, CR) => ({ grain: 'daily', date, values: { BF, CR, CS: '2', F: '999' } })
  const official = { completed_through: dateRange.end, byId: new Map([
    ['East', site([day(dateRange.start, '10', '1'), day(dateRange.end, '90', '9')])],
    ['West', site([day(dateRange.start, '5', '3')])],
  ]) }
  const company = overviewElement([{ location_id: 'East', reactivations: 95 }], { companyOverview: true, tableId: 'dashboard-mtd', official }).props
  assert.deepEqual(company.rows.map(row => row.reactivations), [4, 2])
  assert.equal(company.totals.reactivations, 6)
  const element = overviewElement([entry('West', 700, 600, 200, 30)], { tableId: 'dashboard-mtd', official })
  const storage = memoryStorage()
  storage.setItem(element.props.storageKey, JSON.stringify(['opp', 'conversion', 'ms', 'tw']))
  const page = overview(element, storage)
  assert.match(page.html(), /Opportunities<\/span><strong>105<\/strong><small>Partial coverage/)
  assert.match(page.html(), /Conversion<\/span><strong>12.4%/)
  assert.match(page.html(), /Memberships Sold<\/span><strong>13</)
  assert.match(page.html(), /Total Washes<\/span><strong>—</)
  assert.match(page.html(), /aria-label="West, 5, partial"/)
  assert.match(page.html(), /Of those, partial<\/dt><dd>1</)
  page.cards()[1].props.onClick()
  assert.match(page.html(), /aria-label="West, 60.0%, partial"/)
})

test('card choices persist per account and dashboard, enforce one visible card and support reset', () => {
  const storage = memoryStorage()
  const element = overviewElement([])
  const mtd = overviewElement([], { tableId: 'dashboard-mtd' })
  const secondUser = overviewElement([], { account: 'second' })
  const page = overview(element, storage)
  const defaults = page.labels()
  page.button('Edit cards').onClick()
  page.checkbox('Opportunities').onChange({ target: { checked: true } })
  page.button('Move Opportunities earlier').onClick()
  assert.deepEqual(page.labels(), [...defaults.slice(0, 3), 'Opportunities', defaults[3]])
  for (const label of defaults) page.checkbox(label).onChange({ target: { checked: false } })
  assert.equal(page.checkbox('Opportunities').disabled, true)
  assert.equal(page.cards()[0].props['aria-pressed'], true)
  assert.match(page.html(), /Opportunities by location/)
  page.button('Done').onClick()
  assert.deepEqual(overview(element, storage).labels(), ['Opportunities'])
  for (const other of [mtd, secondUser]) {
    assert.notEqual(other.key, element.key)
    assert.deepEqual(overview(other, storage).labels(), defaults)
  }
  page.button('Edit cards').onClick()
  page.button('Reset cards').onClick()
  assert.deepEqual(overview(element, storage).labels(), defaults)
})

test('chart pages maintain descending order, selected location details and clear selection on navigation', () => {
  const locations = Array.from({ length: 6 }, (_, i) => ({ id: String(i), name: 'Site ' + i }))
  const page = overview(overviewElement(locations.map(l => entry(l.id, Number(l.id), 1, 1, 1)), { locations }))
  assert.equal(page.findChartButton('Previous locations').disabled, true)
  assert.equal(page.findChartButton('Site 0, 0'), undefined)
  page.findChartButton('Site 5, 5').onClick()
  assert.equal(page.findChartButton('Site 5, 5')['aria-pressed'], true)
  assert.match(page.html(), /Site 5<\/strong> · Total Washes 5/)
  assert.match(page.html(), /Memberships Sold 1 · Conversion 100.0% · P-Mix 100.0%/)
  page.findChartButton('Next locations').onClick()
  assert.equal(page.findChartButton('Next locations').disabled, true)
  assert.equal(page.findChartButton('Site 0, 0')['aria-pressed'], false)
  page.findChartButton('Previous locations').onClick()
  assert.equal(page.findChartButton('Site 5, 5')['aria-pressed'], false)
})

test('unavailable storage leaves card controls usable and invalid stored card keys cannot hide all choices', () => {
  const element = overviewElement([])
  const blocked = () => { throw new Error('storage blocked') }
  const page = overview(element, { getItem: blocked, setItem: blocked })
  const defaults = page.labels()
  page.button('Edit cards').onClick()
  page.checkbox('Member Washes').onChange({ target: { checked: true } })
  assert.deepEqual(page.labels(), [...defaults, 'Member Washes'])
  assert.match(page.html(), /Browser storage is unavailable/)
  const storage = memoryStorage()
  storage.setItem(element.props.storageKey, '["bad"]')
  assert.deepEqual(overview(element, storage).labels(), defaults)
  storage.setItem(element.props.storageKey, '["ms","bad","ms"]')
  assert.deepEqual(overview(element, storage).labels(), ['Memberships Sold'])
})

test('one selected location shows actual volumes and weighted rates instead of comparing a site to itself', () => {
  const single = overview(overviewElement([entry('East', 100, 80, 8, 6)], { locations: sites.slice(0, 1) }))
  assert.match(single.html(), /Location activity/)
  assert.match(single.html(), /Member Washes<\/dt><dd>—/)
  assert.match(single.html(), /<strong>10.0%<\/strong><span>Conversion/)
  single.cards()[3].props.onClick()
  assert.match(single.html(), /<strong>75.0%<\/strong><span>P-Mix/)
  assert.doesNotMatch(single.html(), /Location coverage/)
})
