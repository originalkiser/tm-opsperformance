import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { timingLabels } from '../src/leadership/areaManagerComplianceScoring.js'

const sites = [{ id: 'own' }, { id: 'other' }]
const gm = { id: 'gm', is_active: true, role: 'store', location_id: 'own' }
const am = { id: 'am', is_active: true, role: 'admin' }
const reviewer = { ...am, id: 'super' }

function home(profile, access, { managerPreview = false, hidden = false, fail = false } = {}) {
  const auth = { profile, locations: sites, managerPreview }
  const calls = []
  const document = { visibilityState: hidden ? 'hidden' : 'visible' }
  const DashboardCompliance = () => null
  let refresh
  const h = locationHelpHarness('components/HomeCompliance', {
    useDisplayAuth: () => auth, document, DashboardCompliance, timingLabels,
    supabase: { rpc(name, { payload }) {
      assert.equal(name, 'read_area_manager_compliance')
      assert.deepEqual(payload, { mode: 'access' })
      calls.push('access')
      return access()
    } },
    loadAreaRows: async (_, actor) => {
      calls.push(actor)
      if (fail) throw Error('unavailable')
      return [actor.id]
    },
    watchBudgetReport(fn) { refresh = fn; return () => { refresh = null } },
  }, { filteredLocations: [sites[1]] })
  return {
    h, auth, calls, document, refresh: () => refresh(),
    site: () => h.find(node => node.type === DashboardCompliance)?.props.locations,
    area: () => h.find(node => node.type?.name === 'AreaPanel')?.props,
  }
}

test('the GM card uses the assigned site even when Home KPIs select a different site', async () => {
  for (const managerPreview of [false, true]) {
    const page = home(gm, () => ({ data: { assigned: false, reviewer: false } }), { managerPreview })
    await page.h.flush()
    assert.deepEqual(page.site(), [sites[0]])
    assert.equal(page.area(), undefined)
    assert.deepEqual(page.calls, managerPreview ? [] : ['access'])
    page.auth.profile = { ...gm, location_id: null }
    assert.equal(page.site(), undefined)
    page.h.unmount()
  }
})

test('AM sees personal reviews only, ordinary unassigned Admin sees neither compliance card', async () => {
  for (const assigned of [true, false]) {
    const page = home(am, () => ({ data: { assigned, reviewer: false } }))
    await page.h.flush()
    assert.equal(page.site(), undefined)
    assert.deepEqual(page.area()?.rows, assigned ? ['am'] : undefined)
    assert.deepEqual(page.calls, assigned ? ['access', { id: 'am', reviewer: false }] : ['access'])
    page.h.unmount()
  }
})

test('only a verified Super Admin sees the network, with no cross-account data during role changes', async () => {
  let access = { assigned: true, reviewer: true }
  const page = home(reviewer, () => ({ data: access }))
  assert.equal(page.site(), undefined)
  await page.h.flush()
  assert.deepEqual(page.site(), [sites[1]])
  assert.equal(page.area().reviewer, true)
  assert.deepEqual(page.calls[1], { id: 'super', reviewer: true })
  access = { assigned: true, reviewer: false }
  page.auth.profile = am
  assert.equal(page.site(), undefined)
  assert.equal(page.area(), undefined)
  await page.h.flush()
  assert.deepEqual(page.area().rows, ['am'])
  assert.equal(page.site(), undefined)
  page.h.unmount()
})

test('stale reviewer response, access failure, hidden tab and inactive profiles withhold network results', async () => {
  let resolve
  const page = home(reviewer, () => new Promise(done => { resolve = done }), { hidden: true })
  await page.h.flush()
  assert.equal(page.calls.length, 0)
  page.document.visibilityState = 'visible'
  const request = page.refresh()
  const complete = resolve
  page.auth.profile = am
  page.h.render()
  complete({ data: { assigned: true, reviewer: true } })
  await request
  resolve({ error: true })
  await page.h.flush()
  assert.equal(page.site(), undefined)
  assert.equal(page.area(), undefined)
  assert.ok(page.h.find(node => node.props.role === 'alert'))
  for (const profile of [{ ...am, is_active: false }, { ...am, deleted_at: 'now' }, null]) {
    page.auth.profile = profile
    assert.equal(page.h.render(), null)
  }
  assert.deepEqual(page.calls, ['access', 'access'])
  page.h.unmount()
})

test('AM status failure does not invent a zero or suppress independently verified site results', async () => {
  const page = home(reviewer, () => ({ data: { reviewer: true, assigned: true } }), { fail: true })
  await page.h.flush()
  assert.deepEqual(page.site(), [sites[1]])
  assert.equal(page.area().rows, null)
  page.h.unmount()
})

test('AM card totals, market switch and checklist links use review date and assignment', () => {
  const links = []
  const row = { accountId: 'super', assignmentId: 'mine', name: 'Test', market: 'MS/MO', date: '2026-12-17', required: true,
    status: 'complete', completed: 1, expected: 1, tasks: [{ id: 1, label: 'Verify entries', status: 'on_time' }] }
  const peer = { ...row, accountId: 'am', name: 'Peer', market: 'East', assignmentId: 'peer', status: 'overdue', completed: 0 }
  const plain = ({ children }) => React.createElement('div', null, children)
  const page = locationHelpHarness('components/HomeCompliance', {
    timingLabels, DashboardSiteCard: ({ name, children }) => React.createElement('div', null, name, children),
    DashboardSiteGrid: plain, CompliancePanel: ({ summary, children }) => React.createElement('div', null, summary, children),
    Link: ({ to, state, children }) => { links.push({ to, state }); return React.createElement('a', { href: to }, children) },
  }, { rows: [row, peer], account: 'super', reviewer: true }, 'AreaPanel')
  const html = renderToStaticMarkup(page.render())
  assert.match(html, /1\/2 reviews signed · 1 overdue/)
  assert.match(html, /Test \(you\)/)
  assert.match(html, /Open my checklist/)
  assert.match(html, /View checklist/)
  assert.deepEqual(links[1], { to: '/am-entry/leadership/compliance',
    state: { complianceAssignment: 'peer', complianceDate: '2026-12-17' } })
  page.find(node => node.type === 'select').props.onChange({ target: { value: 'MS/MO' } })
  assert.doesNotMatch(renderToStaticMarkup(page.render()), /Peer|overdue/)
  const weekend = page.props({ rows: [{ ...peer, required: false, status: 'weekend', tasks: [] }], account: 'am', reviewer: false })
  assert.match(renderToStaticMarkup(weekend), /No daily review required/)
  assert.doesNotMatch(renderToStaticMarkup(weekend), /select|0\/0/)
  page.unmount()
})
