import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { searchWorkspace, workspaceGroups } from '../src/utils/workspaceNavigation.js'
import { resourceAccess } from '../src/utils/resourceLibrary.js'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const Link = () => null
const Outlet = () => null
const NavBar = () => null
const active = { is_active: true, deleted_at: null }

function navigation(profile, pathname = '/') {
  return locationHelpHarness('components/NavBar', {
    Link, useAuth: () => ({ profile, signOut() {} }), useLocation: () => ({ pathname }),
    useDarkModeCtx: () => [false, () => {}], useChecklistAccess: () => profile.is_active && !profile.deleted_at, resourceAccess, tmLogo: '',
    SettingsModal: () => null, TargetsBell: () => null, BriefingBell: () => null, BriefingBanner: () => null, HelpPanel: () => null,
  })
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
    ['/reports', 'Reports'], ['/am-entry', 'Leadership'], ['/admin', 'Administration'],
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
