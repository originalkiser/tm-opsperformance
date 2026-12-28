import test from 'node:test'
import assert from 'node:assert/strict'
import { recordPage, workspacePage } from '../src/utils/pageHistory.js'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const page = (pathname, key, search = '') => workspacePage({ pathname, key, search })
test('back consumes visits, skips duplicate renders and can branch again', () => {
  const history = { pages: [] }
  const a = page('/insights', 'a', '?view=company')
  const b = page('/insights', 'b', '?view=market')
  const c = page('/employees', 'c')
  assert.equal(recordPage(history, a), null)
  assert.equal(recordPage(history, b), a)
  assert.equal(recordPage(history, c), b)
  assert.equal(recordPage(history, c), b)
  history.returning = b
  assert.equal(recordPage(history, { ...b, key:'return' }), a)
  history.returning = a
  assert.equal(recordPage(history, { ...a, key:'first' }), null)
  assert.equal(recordPage(history, c).id, a.id)
  assert.equal(recordPage({ pages: [] }, c), null)
})

test('native Back reconciles earlier routes and ordinary repeat visits remain distinct', () => {
  const history = { pages: [] }
  const a = page('/insights', 'a')
  const b = page('/employees', 'b')
  recordPage(history, a)
  recordPage(history, b)
  assert.equal(recordPage(history, page('/insights', 'c')), b)
  assert.equal(recordPage(history, a), null)
})

test('waits for active controls and stores only navigation state', () => {
  assert.equal(workspacePage({ pathname:'/' }), null)
  const state = { openMeeting:'private', board:'Parts needed' }
  assert.deepEqual(workspacePage({ pathname:'/maintenance', state }).state, { board:'Parts needed' })
  assert.deepEqual(workspacePage({ pathname:'/am-entry/leadership', state }, null, null, { date:'2026-12-21' }).state,
    { weekDate:'2026-12-21' })
})

test('the header walks reports and Site Entry tabs without replaying a blocked link', () => {
  const history = { pages: [] }
  const Link = () => null
  let route = { pathname:'/', key:'a' }
  const h = locationHelpHarness('components/PreviousPage', {
    Link, workspacePage, recordPage, useLocation: () => route, useContext: () => history,
  })
  let chosen
  const choose = id => { chosen = id }
  const entry = tab => h.props({ entry:{ tab, choose } })
  const reports = selected => h.props({ reports:{ selected, choose } })
  assert.equal(entry('daily').props.disabled, true)
  entry('snapshot')
  route = { pathname:'/reports', key:'b' }
  reports('sites')
  reports('team').props.onClick()
  assert.equal(chosen, 'sites')
  const previous = reports('sites')
  assert.equal(previous.type, Link)
  assert.deepEqual(previous.props.state, { entryTab:'snapshot' })
  previous.props.onClick({ button:0, defaultPrevented:true })
  assert.equal(history.returning, null)
  previous.props.onClick({ button:0 })
  route = { pathname:'/', key:'c' }
  entry('snapshot').props.onClick()
  assert.equal(chosen,'daily')
  assert.equal(entry('daily').props.disabled,true)
})
