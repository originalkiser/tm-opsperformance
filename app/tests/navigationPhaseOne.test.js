import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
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
  const overview = ['Home', 'Company overview', 'Market dashboard', 'Location dashboard']
  const staff = ['Site Entry', 'Employees', 'Weekly Labor Planner']
  for (const [profile, expected, expectedMenu] of [
    [{ ...active, role: 'admin' }, [...overview, 'Performance ratings', ...staff, 'Manager Checklists', 'Resources', 'Reports', 'Leadership Workspace', 'Import Center', 'Administration'], ['/admin']],
    [{ ...active, role: 'store' }, [...overview, 'Performance ratings', ...staff, 'Manager Checklists', 'Leadership Briefings', 'Resources', 'Reports'], []],
    [{ ...active, role: 'admin', is_active: false }, [...overview, ...staff, 'Reports', 'Administration'], ['/admin']],
    [{ ...active, role: 'store', deleted_at: '2026-12-01' }, [...overview, ...staff], []],
  ]) {
    const h = navigation(profile)
    const primary = h.find(node => node.props['aria-label'] === 'Primary sections')
    assert.deepEqual(descendants(primary).filter(node => node.type === Link || node.type === 'button').map(node => node.props['aria-label']), expected)
    const menu = descendants(h.find(node => node.type === 'details'))
    assert.deepEqual(menu.filter(node => node.type === Link).map(node => node.props.to), expectedMenu)
    assert.deepEqual(menu.filter(node => node.type === 'button').map(node => node.props.children), ['Settings', 'Help', 'Sign Out'])
    h.unmount()
  }
})

test('operational direct links highlight their primary section', () => {
  for (const [pathname, destination, current] of [
    ['/insights', '/insights', 'page'],
    ['/employees', '/employees', 'page'],
    ['/checklists', '/checklists', 'page'],
    ['/pos-import-center', '/pos-import-center', 'page'],
    ['/management-audits/quarterly-safety-audit', '/checklists', 'location'],
    ['/management-audits/monthly-site-assessment', '/checklists', 'location'],
    ['/import-center/official-dvt', '/pos-import-center', 'location'],
    ['/import-center/weekly-payroll', '/pos-import-center', 'location'],
    ['/daily-pos-import', '/pos-import-center', 'location'],
    ['/import-center/monthly-budget', '/pos-import-center', 'location'],
  ]) {
    const h = navigation({ ...active, role: 'admin' }, pathname)
    assert.deepEqual(h.all(node => node.type === Link && node.props['aria-current']).map(node => [node.props.to, node.props['aria-current']]), [[destination, current]])
    h.unmount()
  }
})

test('Site Entry renders the shared navigation and current section exactly once', () => {
  const h = locationHelpHarness('components/SiteEntryLayout', { Outlet, NavBar })
  assert.equal(h.all(node => node.type === Outlet).length, 1)
  assert.equal(h.all(node => node.type === NavBar).length, 1)
  h.unmount()
})
