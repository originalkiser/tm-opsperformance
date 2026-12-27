import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tunnelCleaning } from '../src/utils/tunnelCleaning.js'

test('the six guide bands follow the site calendar through a year boundary', () => {
  const dates = ['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02']
  const bounds = ['Entrance to A','A to B','B to C','C to D','D to E','E to exit']
  dates.forEach((date, i) => {
    const section = tunnelCleaning(date)
    assert.equal(section.number, i + 1)
    assert.equal(section.bounds, bounds[i])
    assert.ok(section.title && section.task)
  })
})

test('Sunday is free and Monday restarts at entry, including daylight saving changes', () => {
  assert.equal(tunnelCleaning('2026-12-27'), null)
  assert.equal(tunnelCleaning('2027-03-14'), null)
  assert.equal(tunnelCleaning('2027-03-15').title, 'Entry & loading')
  assert.equal(tunnelCleaning('2027-11-07'), null)
  assert.equal(tunnelCleaning('2027-11-08').number, 1)
})
