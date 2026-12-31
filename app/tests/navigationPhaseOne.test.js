import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { meetingSections, sectionPath } from '../src/leadership/amNavigation.js'
import { searchWorkspace, workspaceGroups } from '../src/utils/workspaceNavigation.js'
import { resourceAccess } from '../src/utils/resourceLibrary.js'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const Link = () => null
const Outlet = () => null
const NavBar = () => null
const active = { is_active: true, deleted_at: null }

function navigation(profile, pathname = '/', workspace) {
  return locationHelpHarness('components/NavBar', {
    Link, useAuth: () => ({ profile, signOut() {} }), useLocation: () => ({ pathname }),
    useDarkModeCtx: () => [false, () => {}], useChecklistAccess: () => profile.is_active && !profile.deleted_at, resourceAccess, tmLogo: '',
    SettingsModal: () => null, TargetsBell: () => null, BriefingBell: () => null, BriefingBanner: () => null, HelpPanel: () => null,
  }, { workspace })
}

function descendants(node) {
  return node?.props ? [node, ...React.Children.toArray(node.props.children).flatMap(descendants)] : []
}

test('primary sections follow the requested order and existing access rules', () => {
  const common = ['Home', 'Operations', 'Workforce', 'Performance']
  for (const [profile, expected, expectedMenu] of [
    [{ ...active, role: 'admin' }, [...common, 'Compliance', 'Leadership', 'Reports', 'Import Center', 'Administration', 'Resources'], ['/admin']],
    [{ ...active, role: 'store' }, [...common, 'Compliance', 'Leadership', 'Reports', 'Resources'], []],
    [{ ...active, role: 'store', deleted_at: '2026-12-01' }, common, []],
  ]) {
    const h = navigation(profile, '/insights')
    const primary = h.find(node => node.props['aria-label'] === 'Primary sections')
    assert.deepEqual(descendants(primary).filter(node => node.type === Link || node.type === 'button').map(node => node.props['aria-label']), expected)
    const menu = descendants(h.find(node => node.type === 'details'))
    assert.deepEqual(menu.filter(node => node.type === Link).map(node => node.props.to), expectedMenu)
    assert.deepEqual(menu.filter(node => node.type === 'button').map(node => node.props.children), ['Settings', 'Help', 'Sign Out'])
    h.unmount()
  }
})

test('operational direct links highlight their primary section', () => {
  for (const [pathname, label] of [
    ['/employees', 'Workforce'], ['/weekly-labor-planner', 'Workforce'], ['/checklists', 'Compliance'],
    ['/management-audits/quarterly-safety-audit', 'Compliance'], ['/management-audits/monthly-site-assessment', 'Compliance'],
    ['/import-center/official-dvt', 'Import Center'], ['/daily-pos-import', 'Import Center'],
    ['/import-center/weekly-payroll', 'Import Center'], ['/import-center/monthly-budget', 'Import Center'],
    ['/manager-performance', 'Performance'], ['/reports', 'Reports'], ['/am-entry', 'Leadership'], ['/admin', 'Administration'],
  ]) {
    const h = navigation({ ...active, role: 'admin' }, pathname)
    const parent = h.find(node => node.props['aria-current'] === 'location')
    assert.equal(parent.props['aria-label'], label)
    assert.equal(parent.props['aria-expanded'], true)
    h.unmount()
  }
})

test('workspace search respects report permissions, location flags, preview and import scope', () => {
  const access = { gm: true, active: true, preview: true, maintenance: true, reports: [], meetings: [] }
  const preview = workspaceGroups(access)
  for (const query of ['Import Center', 'Maintenance', 'Administration', 'Team Performance', 'Budget Tracking'])
    assert.equal(searchWorkspace(preview, query).length, 0)
  const admin = workspaceGroups({ ...access, manager: true, gm: false, preview: false,
    site: { show_budget_tracking: true }, reports: [{ id: 'team', label: 'Team Performance' }] })
  assert.deepEqual(searchWorkspace(admin, 'team perf').map(item => item.state), [{ report: 'team' }])
  assert.equal(searchWorkspace(admin, 'budget track')[0].tab, 'budget')
  assert.equal(searchWorkspace(admin, 'official dvt').length, 0)
  assert.equal(searchWorkspace(admin, 'weekly payroll').length, 0)
  assert.equal(searchWorkspace(admin, 'labor planner')[0].path, '/weekly-labor-planner')
})

test('Manager Performance is a direct Performance destination for active accounts outside preview', () => {
  const account = { active: true, reports: [] }
  for (const role of [{ manager: true }, { gm: true }]) {
    const find = options => searchWorkspace(workspaceGroups({ ...account, ...role, ...options }), 'manager performance')
    assert.deepEqual(find({}).map(item => [item.group, item.path]), [['Performance', '/manager-performance']])
    assert.equal(find({ locked: true })[0].disabled, true)
    for (const options of [{ preview: true }, { impersonating: true }, { active: false }]) {
      assert.equal(find(options).length, 0)
    }
  }
  const h = navigation({ ...active, role: 'admin' }, '/manager-performance')
  assert.equal(h.find(node => node.props.to === '/manager-performance').props['aria-current'], 'page')
  h.unmount()
})

test('Meeting Space groups the meeting links and schedule, retaining the selected week and lock', () => {
  const profile = { ...active, role: 'admin' }
  const workspace = { date: '2026-12-30', tab: 'friday' }
  const h = navigation(profile, '/am-entry/leadership', workspace)
  const group = () => h.find(node => node.props['aria-label'] === 'Meeting Space')
  const toggle = () => h.find(node => node.props['aria-controls'] === 'meeting-space-links')
  const links = descendants(group()).filter(node => node.type === Link)
  assert.equal(toggle().props['aria-expanded'], true)
  assert.deepEqual(links.map(node => node.props.to), Object.keys(meetingSections).map(sectionPath))
  assert.ok(links.every(node => node.props.state.weekDate === workspace.date))
  assert.equal(links.find(node => node.props['aria-current']).props.to, sectionPath('friday'))
  toggle().props.onClick()
  assert.equal(group().props.hidden, true)
  toggle().props.onClick()
  h.props({ workspace: { ...workspace, locked: true } })
  assert.equal(descendants(group()).filter(node => node.props['aria-disabled']).length, 4)
  h.unmount()
})

test('Meeting Space search finds only the destinations available to each role', () => {
  const admin = workspaceGroups({ manager: true, active: true, reports: [] })
  const store = workspaceGroups({ gm: true, active: true, reports: [] })
  assert.deepEqual(searchWorkspace(admin, 'meeting space').map(item => item.label), Object.values(meetingSections))
  assert.deepEqual(searchWorkspace(store, 'meeting space').map(item => item.label), ['Leadership Briefings'])
  assert.equal(searchWorkspace(store, 'meeting schedule').length, 0)
  assert.equal(searchWorkspace(admin, 'leadership recap')[0].path, sectionPath('monday'))
})

test('expanding a group closes the previous one', () => {
  const h = navigation({ ...active, role: 'admin' })
  const button = label => h.find(node => node.type === 'button' && node.props['aria-label'] === label)
  button('Workforce').props.onClick()
  assert.equal(button('Operations').props['aria-expanded'], false)
  assert.equal(button('Workforce').props['aria-expanded'], true)
  assert.ok(h.find(node => node.props.to === '/employees'))
  h.unmount()
})

test('Site Entry renders the shared navigation and current section exactly once', () => {
  const h = locationHelpHarness('components/SiteEntryLayout', { Outlet, NavBar })
  assert.equal(h.all(node => node.type === Outlet).length, 1)
  assert.equal(h.all(node => node.type === NavBar).length, 1)
  h.unmount()
})
