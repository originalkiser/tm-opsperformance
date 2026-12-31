import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clearNotifications,
  loadClearedNotifications,
  notificationKey,
  loadActionCenterPrefs,
  saveActionCenterPrefs,
} from '../src/utils/notificationState.js'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

function mockStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  }
}

test('notification clear state persists per signed-in user and surfaces new notifications', t => {
  const prev = globalThis.localStorage
  t.after(() => { globalThis.localStorage = prev })
  globalThis.localStorage = mockStorage()

  const k1 = notificationKey('meeting', { id: 'm1', state: 'Overdue', date: '2026-12-30' })
  const k2 = notificationKey('comment', { id: 'c1', message_version: 1 })
  const k3 = notificationKey('wash', { id: 'w1' })

  assert.equal(loadClearedNotifications('user-a').size, 0)
  clearNotifications('user-a', [k1, k2, k3])

  // Persists for user-a, isolated from user-b.
  const clearedA = loadClearedNotifications('user-a')
  assert.equal(clearedA.has(k1), true)
  assert.equal(clearedA.has(k2), true)
  assert.equal(clearedA.has(k3), true)
  assert.equal(loadClearedNotifications('user-b').size, 0)

  // A new notification or edited comment version is not in the cleared set.
  const kNew = notificationKey('comment', { id: 'c1', message_version: 2 })
  assert.equal(clearedA.has(kNew), false)
})

test('Action Center preferences persist market/area, tab, and scroll position per user', t => {
  const prev = globalThis.localStorage
  t.after(() => { globalThis.localStorage = prev })
  globalThis.localStorage = mockStorage()

  assert.deepEqual(loadActionCenterPrefs('user-a'), { area: '', view: 'all', scrollY: 0 })
  saveActionCenterPrefs('user-a', { area: 'manager:chris', view: 'approvals', scrollY: 420 })
  assert.deepEqual(loadActionCenterPrefs('user-a'), { area: 'manager:chris', view: 'approvals', scrollY: 420 })
  assert.deepEqual(loadActionCenterPrefs('user-b'), { area: '', view: 'all', scrollY: 0 })
})

test('ReturnToActionCenter renders only when navigated from Action Center and navigates back with return state', async () => {
  const navCalls = []
  const direct = locationHelpHarness('components/ReturnToActionCenter', {
    useLocation: () => ({ pathname: '/checklists/review/123', state: null }),
    useNavigate: () => (...args) => navCalls.push(args),
  })
  await direct.flush()
  assert.equal(direct.find(n => n.type === 'button'), undefined)
  direct.unmount()

  const fromAc = locationHelpHarness('components/ReturnToActionCenter', {
    useLocation: () => ({ pathname: '/checklists/review/123', state: { fromActionCenter: true } }),
    useNavigate: () => (...args) => navCalls.push(args),
  })
  await fromAc.flush()
  const btn = fromAc.find(n => n.type === 'button')
  assert.ok(btn)
  btn.props.onClick()
  assert.deepEqual(navCalls, [['/action-center', { state: { fromActionCenterReturn: true } }]])
  fromAc.unmount()
})
