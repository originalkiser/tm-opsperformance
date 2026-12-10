import assert from 'node:assert/strict'
import test from 'node:test'
import { orderReportRows } from '../src/utils/reportLayoutSort.js'

test('orders numeric values naturally without moving missing values first or modifying source order', () => {
  const rows = [{ id: 1, value: '12' }, { id: 2, value: 0 }, { id: 3, value: null }, { id: 4, value: 2 }]
  const columns = [{ key: 'value', type: 'number', value: row => row.value }]
  assert.deepEqual(orderReportRows(rows, columns, { col: 'value', dir: 'asc' }).map(row => row.id), [2, 4, 1, 3])
  assert.deepEqual(orderReportRows(rows, columns, { col: 'value', dir: 'desc' }).map(row => row.id), [1, 4, 2, 3])
  assert.deepEqual(rows.map(row => row.id), [1, 2, 3, 4])
})

test('keeps grouped details attached when sorting location summaries', () => {
  const first = { site: 'Site 2', details: ['first'] }
  const second = { site: 'Site 10', details: ['second'] }
  const columns = [{ key: 'name', type: 'text', value: row => row.site }]
  assert.deepEqual(orderReportRows([first, second], columns, { col: 'name', dir: 'desc' }), [second, first])
  assert.equal(orderReportRows([first, second], columns, { col: 'name', dir: 'asc' })[0], first)
})
