import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { flagGroups, orderedActions } from '../src/leadership/actionCenter.js'
import { currentGroup } from '../src/utils/workspaceNavigation.js'

const today = '2026-12-16'
const action = (id, due_date, extra) => ({ id, action: 'Action ' + id, due_date, today, disposition: null, completed_at: null, ...extra })
const photo = (location_id, period_date) => ({ location_id, location_name: 'Site ' + location_id, market: 'North', period_date })

test('overdue actions come first and flagged photos group by site, oldest first', () => {
  const items = [action('later', '2026-12-30'), action('due', today), action('old', '2026-12-10')]
  assert.deepEqual(orderedActions(items).map(item => item.id), ['old', 'due', 'later'])
  assert.deepEqual(items.map(item => item.id), ['later', 'due', 'old'])
  assert.deepEqual(flagGroups([photo('a', '2026-12-12'), photo('b', '2026-12-09'), photo('a', '2026-12-14')])
    .map(({ id, count, oldest }) => [id, count, oldest]), [['b', 1, '2026-12-09'], ['a', 2, '2026-12-12']])
})

const component = name => ({ children, ...props }) => React.createElement(name, props.to ? { href: props.to } : null, children)
const inbox = { account: 'me', admin: true, wash: [], pending: [], meetings: [], comments: [], items: [], reload() {} }
const responses = { outstanding_photos: [photo('a', '2026-12-12'), photo('a', '2026-12-14')],
  pending_market_audits: [{ id: 'audit', name: 'Site b', template_key: 'monthly_site_assessment', period_date: '2026-12-01' }] }

function center({ box, fail = [], access = { visible: true, reviewer: true }, items = [action('open', today), action('done', today, { completed_at: 'x' })] } = {}) {
  const calls = []
  const h = locationHelpHarness('pages/ActionCenter', {
    useAuth: () => ({ profile: { role: 'admin' } }), useComplianceAccess: () => access,
    useMeetingActions: () => ({ items, error: '', refresh() {} }), useMissingTargets: () => ({ missing: [], loading: false }),
    isOpenAction: item => !item.disposition && !item.completed_at, actionStatus: item => item.completed_at ? 'Completed' : 'Upcoming',
    Assignment: ({ item }) => React.createElement('b', null, item.action), ZeroWashNotices: () => React.createElement('i', null, 'wash'),
    supabase: { rpc: async name => { calls.push(name); return fail.includes(name) ? { error: Error('no') } : { data: responses[name] } } },
    readCompliance: async payload => { calls.push(payload.mode); return [
      { id: 'f1', details: 'Fix banner', location: 'Site a', name: 'Avery', follow_up_on: today, status: 'open' },
      { id: 'f2', details: 'Closed item', location: 'Site a', name: 'Avery', follow_up_on: today, status: 'resolved' }] },
    today: () => today, sectionPath: id => '/leadership/' + id, meetingTypes: { friday: 'Friday Weekend Push' }, managementAudits: [],
    orderedActions, flagGroups, Link: component('a'), SetTargetsModal: () => null,
  }, { inbox: { ...inbox, ...box } }, 'Center')
  return { h, calls, html: () => renderToStaticMarkup(h.render()),
    tile: name => h.all(node => node.type === 'button' && 'aria-pressed' in node.props).find(node => renderToStaticMarkup(node).includes('<span>' + name)) }
}

test('an admin sees every source once, counted by type, and can narrow the page', async () => {
  const page = center({ box: { meetings: [{ id: 'm', kind: 'friday', name: 'North', date: today, state: 'Overdue' }, { id: 'n', kind: 'friday', name: 'South', date: today, state: 'Completed' }] } })
  await page.h.flush()
  assert.deepEqual(page.calls.sort(), ['action_report', 'outstanding_photos', 'pending_market_audits'])
  const counts = ['Actions', 'Flags', 'Approvals', 'Messages', 'Meetings'].map(name => renderToStaticMarkup(page.tile(name)).match(/>(\d+|!)</)[1])
  assert.deepEqual(counts, ['2', '2', '1', '0', '1'])
  assert.match(page.html(), /Fix banner/)
  assert.doesNotMatch(page.html(), /Closed item|South/)
  assert.match(page.html(), /Completed and closed \(1\)/)
  page.tile('Approvals').props.onClick()
  assert.match(page.html(), /href="\/checklists\/review\/audit"/)
  assert.doesNotMatch(page.html(), /Fix banner|Flagged photos/)
  page.h.unmount()
})

test('a store account never requests or sees leadership sources', async () => {
  const page = center({ box: { admin: false, pending: [{ id: 'p', kind: 'friday', meeting_date: today }] } })
  await page.h.flush()
  assert.deepEqual(page.calls, [])
  assert.equal(page.tile('Approvals'), undefined)
  assert.match(page.html(), /Meetings to acknowledge/)
  assert.doesNotMatch(page.html(), /Flagged photos|Market review follow-ups|Audits awaiting|Meeting Schedule/)
  page.h.unmount()
})

test('a failed source is marked unavailable instead of looking empty', async () => {
  const page = center({ fail: ['outstanding_photos'], box: { failed: true } })
  await page.h.flush()
  assert.match(renderToStaticMarkup(page.tile('Flags')), /aria-label="Unavailable">!</)
  assert.match(renderToStaticMarkup(page.tile('Meetings')), />!</)
  assert.doesNotMatch(page.html(), /No flagged photos|No meetings waiting/)
  assert.equal(page.html().match(/Unable to load/g).length, 2)
  page.h.unmount()
})

test('the sidebar links to the Action Center but keeps the bell while a meeting is open', () => {
  assert.equal(currentGroup('/action-center', new URLSearchParams()), '')
  const Link = component('a'), TargetsBell = () => null
  for (const locked of [false, true]) {
    const h = locationHelpHarness('components/NavBar', {
      useAuth: () => ({ profile: { role: 'admin', id: 'a', is_active: true }, maintenance: true }),
      useLocation: () => ({ pathname: '/action-center', search: '' }), useChecklistAccess: () => true, useDarkModeCtx: () => [false, () => {}],
      Link, TargetsBell, ReportLinks: () => null, AmEntryLinks: () => null, BriefingBanner: () => null, tmLogo: '',
      resourceAccess: () => ({}), createPortal: node => node, DashboardIcon: () => null,
    }, { workspace: { locked } })
    h.all(node => node.type === 'div').find(node => node.ref && !node.props.className).ref({})
    let opened = 0
    const item = h.find(node => node.type === TargetsBell).props.actionLink(3, () => opened++)
    assert.equal(item.props['aria-label'], 'Action Center, 3 notifications')
    assert.equal(item.type === Link, !locked)
    if (locked) item.props.onClick()
    else assert.deepEqual([item.props.to, item.props['aria-current']], ['/action-center', 'page'])
    assert.equal(opened, locked ? 1 : 0)
  }
})
