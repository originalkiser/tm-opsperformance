import { siteStamp,siteInstant } from '../src/utils/siteClock.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

test('downtime notes recover without resolving the incident and survive a failed save', async t => {
  const copies = new Map()
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => copies.get(key), setItem: (key, value) => copies.set(key, value), removeItem: key => copies.delete(key),
  } })
  t.after(() => { delete globalThis.sessionStorage })
  const calls = []
  const open = id => {
    const h = locationHelpHarness('components/DowntimeModal', {siteStamp,siteInstant}, {siteZone:'America/Chicago',
      mode: 'end', account: 'one', site: 'a', activeDowntime: { id, started_at: '2020-12-12T10:00:00Z' },
      onEnd: async values => { calls.push(values); return calls.length > 1 },
    })
    h.render()
    return h
  }
  const notes = h => h.find(node => node.type === 'textarea')
  const save = h => h.find(node => node.type === 'button' && node.props.children === 'Save Downtime').props.onClick()
  const first = open('incident')
  notes(first).props.onChange({ target: { value: 'Recovery test' } })
  first.unmount()
  const other = open('different')
  assert.equal(notes(other).props.value, '')
  other.unmount()
  const recovered = open('incident')
  assert.equal(notes(recovered).props.value, 'Recovery test')
  assert.equal(calls.length, 0)
  await save(recovered)
  assert.equal(copies.size, 1)
  assert.equal(calls[0].resolution_notes, 'Recovery test')
  await save(recovered)
  assert.equal(copies.size, 0)
  recovered.unmount()
})
