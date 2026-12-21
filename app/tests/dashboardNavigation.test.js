import { sectionsFor, orderedReports, moveReport } from '../src/utils/reportNavigation.js'
const ReportLinks = () => null
import * as amNavigation from '../src/leadership/amNavigation.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { resourceAccess } from '../src/utils/resourceLibrary.js'

const AmEntryLinks = () => null
const Link = () => null
const BriefingBanner = () => null
function nav({ role = 'admin', id = 'a', pathname = '/insights', search = '', managerPreview = false, localStorage, window } = {}) {
  return locationHelpHarness('components/NavBar', {
    useAuth: () => ({ profile: { role, id, is_active: true }, managerPreview, maintenance: true }),
    useLocation: () => ({ pathname, search }), useChecklistAccess: () => true, useDarkModeCtx: () => [false, () => {}],
    Link, ReportLinks, AmEntryLinks, BriefingBanner, TargetsBell: () => null, tmLogo: '', resourceAccess, localStorage, window,
  })
}
const toggle = h => h.find(n => n.props['aria-controls'] === 'tm-dashboard-links')
const destinations = h => h.all(n => n.type === Link).map(n => n.props.to)

test('dashboard navigation keeps the same links when collapsed and stores the width per account', () => {
  const values = new Map()
  const localStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }
  const h = nav({ localStorage })
  const initial = destinations(h)
  assert.equal(toggle(h).props['aria-expanded'], true)
  toggle(h).props.onClick()
  assert.deepEqual(destinations(h), initial)
  assert.equal(toggle(h).props['aria-label'], 'Expand navigation')
  assert.equal(toggle(nav({ localStorage })).props['aria-expanded'], false)
  assert.equal(toggle(nav({ id: 'b', localStorage })).props['aria-expanded'], true)
  assert.equal(toggle(nav({ pathname: '/reports', localStorage })).props['aria-expanded'], false)
  toggle(h).props.onClick()
  assert.equal(toggle(nav({ localStorage })).props['aria-expanded'], true)
})

test('GM and preview rail retain their existing access with storage disabled', () => {
  for (const managerPreview of [true, false]) {
    const h = nav({ role: 'store', managerPreview, localStorage: {
      getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') },
    } })
    toggle(h).props.onClick()
    assert.equal(toggle(h).props['aria-expanded'], false)
    assert.ok(h.find(n => n.type === BriefingBanner))
    const paths = destinations(h)
    assert.ok(paths.includes('/resources'))
    assert.equal(paths.includes('/maintenance'), !managerPreview)
    assert.equal(!!h.find(n => n.props['aria-label'] === 'Reports'), !managerPreview)
    assert.equal(paths.includes('/insights?view=ratings'), !managerPreview)
    for (const path of ['/admin', '/am-entry', '/pos-import-center']) assert.ok(!paths.includes(path))
  }
})

test('each authorized overview link has a unique active state for its view', () => {
  for (const role of ['admin', 'store']) {
    for (const view of ['home', 'company', 'market', 'location', 'ratings', 'unknown']) {
      const h = nav({ role, search: '?scope=visible&view=' + view })
      const target = ['home', 'unknown'].includes(view) ? '/insights' : '/insights?view=' + view
      assert.deepEqual(h.all(n => n.type === Link && n.props['aria-current']).map(n => n.props.to), [target])
      h.unmount()
    }
  }
})

test('mobile navigation opens as a modal and closes on link selection and desktop resize', () => {
  let resize, opened = false
  const media = {
    matches: true,
    addEventListener(event, callback) { resize = callback },
    removeEventListener(event, callback) { if (resize === callback) resize = null },
  }
  const h = nav({ window: { matchMedia: () => media } })
  const drawer = h.find(n => n.type === 'dialog')
  drawer.ref.current = {
    showModal() { opened = true },
    close() { opened = false; drawer.props.onClose() },
  }
  assert.equal(toggle(h).props['aria-expanded'], false)
  toggle(h).props.onClick()
  assert.equal(opened, true)
  assert.equal(toggle(h).props['aria-expanded'], true)
  h.find(n => n.type === Link && n.props.to === '/employees').props.onClick()
  assert.equal(opened, false)
  assert.equal(toggle(h).props['aria-expanded'], false)
  toggle(h).props.onClick()
  media.matches = false
  resize()
  assert.equal(opened, false)
  assert.ok(h.find(n => n.type === 'aside'))
  h.unmount()
  assert.equal(resize, null)
})

test('AM shortcuts expand on demand and automatically on leadership routes for active admins', () => {
  const h = nav()
  const toggleAm = () => h.find(n => n.props['aria-label'] === 'Leadership Workspace')
  assert.equal(toggleAm().props['aria-expanded'], false)
  toggleAm().props.onClick()
  assert.ok(h.find(n => n.type === AmEntryLinks))
  toggleAm().props.onClick()
  assert.equal(h.find(n => n.type === AmEntryLinks), undefined)
  for (const pathname of ['/am-entry', amNavigation.workspacePath, amNavigation.reviewPath]) {
    assert.ok(nav({ pathname }).find(n => n.type === AmEntryLinks))
    for (const options of [{ role: 'store' }, { managerPreview: true }]) {
      assert.equal(nav({ pathname, ...options }).find(n => n.type === AmEntryLinks), undefined)
    }
  }
})

test('workspace sections round trip, retain the week and restrict the review shortcut', () => {
  const { sectionFor, sectionPath, workspacePath, reviewPath } = amNavigation
  for (const invalid of ['', '?section=other', '?section=constructor']) assert.equal(sectionFor(invalid), 'accountability')
  for (const visible of [false, true]) {
    const workspace = { date: '2026-12-09', tab: 'friday' }
    const h = locationHelpHarness('components/AmEntryLinks', {
      ...amNavigation, Link, useComplianceAccess: () => ({ visible }),
      useLocation: () => ({ pathname: workspacePath }),
    }, { workspace })
    const links = h.all(n => n.type === Link)
    assert.deepEqual(links.map(n => n.props.children), ['AM Entry', 'Accountability', 'Weekly GM 1:1',
      'Monday Market Recap', 'Friday Weekend Push', ...(visible ? ['Area Manager Daily Market Review'] : [])])
    assert.deepEqual(links.filter(n => n.props['aria-current']).map(n => n.props.to), [sectionPath('friday')])
    assert.ok(links.every(n => n.props.state.weekDate === workspace.date))
    assert.equal(links[0].props.to, '/am-entry')
    assert.deepEqual(links.slice(1, 5).map(n => sectionFor(n.props.to.split('?')[1])), ['accountability', 'one_on_one', 'monday', 'friday'])
    if (visible) assert.equal(links.at(-1).props.to, reviewPath)
    h.props({ workspace: { ...workspace, locked: true } })
    assert.equal(h.all(n => n.type === Link).length, 0)
  }
})

test('Reports opens inline, switches from Leadership and expands a compact rail', () => {
  const h = nav()
  const parent = () => h.find(n => n.props['aria-label'] === 'Reports')
  assert.equal(parent().props['aria-expanded'], false)
  h.find(n => n.props['aria-label'] === 'Leadership Workspace').props.onClick()
  parent().props.onClick()
  assert.equal(parent().props['aria-controls'], 'report-sections')
  assert.ok(h.find(n => n.type === ReportLinks))
  assert.ok(!h.find(n => n.type === AmEntryLinks))
  parent().props.onClick()
  assert.equal(parent().props['aria-expanded'], false)
  toggle(h).props.onClick()
  parent().props.onClick()
  assert.equal(toggle(h).props['aria-expanded'], true)
  assert.ok(nav({ pathname: '/reports' }).find(n => n.type === ReportLinks))
})

test('report links respect role, enabled locations and payroll scope, and close after selection', () => {
  let closed = 0, picked
  const menu = (role, maintenance, payroll, reports) => {
    const wrapper = locationHelpHarness('components/ReportLinks', {
    Link, sectionsFor, useLocation: () => ({ pathname: '/insights' }), usePayrollAccess: () => payroll,
    useDisplayAuth: () => ({ profile: { role, location_id: 'site' }, maintenance,
      locations: [{ show_ownership_tools: true, exclude_from_reporting: true }] }),
  }, { reports, close: () => closed++ })
    return locationHelpHarness('components/ReportLinks', { Link, orderedReports, moveReport },
      wrapper.find(n => n.props.sections).props, 'ReportMenu')
  }
  const ids = h => h.all(n => n.type === Link).map(n => n.props.state.report)
  const gm = menu('store', false, true)
  assert.deepEqual(ids(gm), ['sites', 'comparison', 'customer_reviews', 'weekly_payroll', 'online_cancellations'])
  assert.deepEqual(ids(menu('store', true, true)), ['sites', 'comparison', 'revenue_impact', 'customer_reviews', 'online_cancellations'])
  assert.ok(!ids(menu('admin', false, false)).includes('ownership_scorecard'))
  const link = gm.find(n => n.type === Link)
  assert.equal(link.props.to, '/reports')
  link.props.onClick()
  const active = menu('admin', false, false, { sections: sectionsFor({ profile: { role: 'admin' }, locations: [] }),
    selected: 'daily', choose: id => { picked = id } })
  assert.equal(active.find(n => n.props['aria-current'] === 'page').props.children, 'Performance Trends')
  active.find(n => n.props.children === 'Compliance').props.onClick()
  assert.equal(picked, 'checklist_compliance')
  assert.equal(closed, 2)
})

test('saved report order is account-specific, reversible and never grants report access', () => {
  const values = new Map()
  const localStorage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) }
  const sections = sectionsFor({ profile:{ role:'store' }, locations:[] })
  const menu = account => locationHelpHarness('components/ReportLinks', { Link, orderedReports, moveReport, localStorage },
    { account, sections }, 'ReportMenu')
  const ids = h => h.all(n => n.type === Link).map(n => n.props.state.report)
  const h = menu('a')
  h.find(n => n.props.children === 'Reorder reports').props.onClick()
  h.find(n => n.props['aria-label'] === 'Move Performance Comparison up').props.onClick()
  assert.equal(h.find(n => n.props['aria-label'] === 'Move Performance Comparison up').props.disabled, true)
  assert.deepEqual(ids(menu('a')), ['comparison', 'sites', 'customer_reviews', 'online_cancellations'])
  assert.equal(ids(menu('b'))[0], 'sites')
  h.find(n => n.props.children === 'Reset order').props.onClick()
  assert.equal(ids(menu('a'))[0], 'sites')
  values.set('tm_report_order:a', '["team","customer_reviews","customer_reviews","unknown"]')
  assert.deepEqual(ids(menu('a')), ['customer_reviews', 'sites', 'comparison', 'online_cancellations'])
  values.set('tm_report_order:a', 'bad json')
  assert.equal(ids(menu('a'))[0], 'sites')
})
