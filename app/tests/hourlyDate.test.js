import test from 'node:test'
import assert from 'node:assert/strict'
import { dateAction, siteDay, watchHourlyDate } from '../src/utils/hourlyDate.js'
import { watchBudgetReport } from '../src/utils/budgetReportRefresh.js'

test('uses the site calendar across midnight, year end and DST', () => {
  const instant = new Date('2027-01-01T05:30:00Z')
  assert.equal(siteDay('America/Chicago', instant), '2026-12-31')
  assert.equal(siteDay('America/New_York', instant), '2027-01-01')
  assert.equal(siteDay('America/Chicago', new Date('2026-07-04T05:01:00Z')), '2026-07-04')
})

test('only advance a clean current day and expire historical approvals overnight', () => {
  const state = { previous: '2026-12-15', selected: '2026-12-15', today: '2026-12-16' }
  assert.equal(dateAction(state), 'advance')
  assert.equal(dateAction({ ...state, busy: true }), 'locked')
  assert.equal(dateAction({ ...state, selected: '2026-12-14', approved: state.previous }), 'locked')
  assert.equal(dateAction({ ...state, previous: state.today, approved: state.today }), 'confirmed')
  assert.equal(dateAction({ ...state, selected: state.today }), 'current')
})

test('first input after sleep is intercepted even before timers resume', () => {
  const root = new EventTarget(), page = new EventTarget(), win = new EventTarget()
  let tick, allowed = true, checks = 0
  win.setInterval = fn => { tick = fn; return 7 }
  win.clearInterval = id => assert.equal(id, 7)
  const stop = watchHourlyDate(root, () => { checks++; return allowed }, page, win)
  assert.equal(root.dispatchEvent(new Event('keydown', { cancelable: true })), true)
  allowed = false
  for (const type of ['beforeinput', 'paste', 'keydown', 'click', 'drop', 'cut']) {
    assert.equal(root.dispatchEvent(new Event(type, { cancelable: true })), false)
  }
  const before = checks
  tick()
  win.dispatchEvent(new Event('focus'))
  win.dispatchEvent(new Event('pageshow'))
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(checks, before + 4)
  stop()
  win.dispatchEvent(new Event('focus'))
  assert.equal(checks, before + 4)
})

test('idle reports resume once on activity and stay quiet in hidden tabs', async () => {
  const page = new EventTarget()
  page.defaultView = new EventTarget()
  let time = 0, tick, requests = 0
  const stop = watchBudgetReport(() => { requests++ }, {
    page, now: () => time, schedule(fn) { tick = fn }, cancel() {},
  })
  time = 899999
  await tick()
  time++
  await tick()
  assert.equal(requests, 1)
  page.defaultView.dispatchEvent(new Event('keydown'))
  page.defaultView.dispatchEvent(new Event('pointerdown'))
  assert.equal(requests, 2)
  await Promise.resolve()
  page.visibilityState = 'hidden'
  time *= 2
  page.defaultView.dispatchEvent(new Event('focus'))
  await tick()
  assert.equal(requests, 2)
  page.visibilityState = 'visible'
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(requests, 3)
  stop()
})
