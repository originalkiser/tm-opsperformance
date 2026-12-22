import test from 'node:test'
import assert from 'node:assert/strict'
import { activeSite, downtimeBySlot } from '../src/utils/siteDowntime.js'

const event = { status: 'resolved', scope: 'Site', started_at: '2026-12-18T15:15Z', ended_at: '2026-12-18T16:00Z' }
const slots = ['08:00:00', '09:00:00', '09:15:00', '09:15:00', '10:00:00', '11:00:00', '20:00:00']
const read = (events, zone = 'America/Chicago') => downtimeBySlot(events, '2026-12-18', zone, slots, Date.parse('2026-12-18T16:20Z'))

test('handoffs, shared rows, exact end and site local time', () => {
  assert.deepEqual([...read([event])], [['10:00:00', '9:15 AM – 10:00 AM']])
  assert.deepEqual([...read([event], 'America/New_York').keys()], ['11:00:00'])
  assert.deepEqual([...read([event], 'America/Phoenix').keys()], ['09:00:00'])
})
test('ongoing outages cover elapsed slots only and retain prior-day history', () => {
  const ongoing = { ...event, scope: null, status: 'active', ended_at: null }
  assert.ok(activeSite(ongoing))
  assert.deepEqual([...read([ongoing]).keys()], ['10:00:00', '11:00:00'])
  const overnight = { ...event, started_at: '2026-12-18T02:00Z', ended_at: '2026-12-18T14:05Z' }
  assert.deepEqual([...read([overnight]).keys()], ['08:00:00', '09:00:00'])
  assert.deepEqual([...read([{ ...event, started_at: '2026-12-19T01:30Z', ended_at: '2026-12-19T15:00Z' }]).keys()], ['20:00:00'])
})
test('partial equipment, cancelled and invalid events cannot mark a site down', () => {
  for (const row of [{ ...event, status: 'cancelled' }, { ...event, ended_at: null },
    ...['Lane', 'Vacuum'].map(scope => ({ ...event, scope, status: 'active', ended_at: null }))]) {
    assert.equal(activeSite(row), false)
    assert.equal(read([row]).size, 0)
  }
})
