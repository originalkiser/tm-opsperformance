import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { resourceAccess } from '../src/utils/resourceLibrary.js'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const Link = () => null
const NavLink = () => null
const Outlet = () => null
const NavBar = () => null
const active = { is_active: true, deleted_at: null }

function navigation(profile, pathname = '/') {
  return locationHelpHarness('components/NavBar', {
    Link, useAuth: () => ({ profile, signOut() {} }), useLocation: () => ({ pathname }),
    useDarkModeCtx: () => [false, () => {}], resourceAccess, tmLogo: '',
    SettingsModal: () => null, TargetsBell: () => null, BriefingBell: () => null, BriefingBanner: () => null, HelpPanel: () => null,
  })
}

function descendants(node) {
  return node?.props ? [node, ...React.Children.toArray(node.props.children).flatMap(descendants)] : []
}

test('primary sections follow the requested order and existing access rules', () => {
  for (const [profile, expected, expectedMenu] of [
    [{ ...active, role: 'admin' }, ['Dashboard', 'Site Entry', 'Resources', 'Reports', 'AM Entry', 'Import Center'], ['/admin']],
    [{ ...active, role: 'store' }, ['Dashboard', 'Site Entry', 'Resources', 'Reports'], []],
    [{ ...active, role: 'admin', is_active: false }, ['Dashboard', 'Site Entry', 'Reports', 'AM Entry'], ['/admin']],
    [{ ...active, role: 'store', deleted_at: '2026-12-01' }, ['Dashboard', 'Site Entry'], []],
  ]) {
    const h = navigation(profile)
    const primary = h.find(node => node.props['aria-label'] === 'Primary sections')
    assert.deepEqual(descendants(primary).filter(node => node.type === Link).map(node => node.props.children), expected)
    const menu = descendants(h.find(node => node.type === 'details'))
    assert.deepEqual(menu.filter(node => node.type === Link).map(node => node.props.to), expectedMenu)
    assert.deepEqual(menu.filter(node => node.type === 'button').map(node => node.props.children), ['Settings', 'Help', 'Sign Out'])
    h.unmount()
  }
})

test('operational direct links highlight their primary section', () => {
  for (const [pathname, destination, current] of [
    ['/insights', '/insights', 'page'],
    ['/employees', '/', 'location'],
    ['/checklists', '/', 'location'],
    ['/pos-import-center', '/pos-import-center', 'page'],
    ['/daily-pos-import', '/pos-import-center', 'location'],
    ['/import-center/monthly-budget', '/pos-import-center', 'location'],
  ]) {
    const h = navigation({ ...active, role: 'admin' }, pathname)
    assert.deepEqual(h.all(node => node.type === Link && node.props['aria-current']).map(node => [node.props.to, node.props['aria-current']]), [[destination, current]])
    h.unmount()
  }
})

test('the Site Entry sidebar orders staff links and renders the current section in its outlet', () => {
  const h = locationHelpHarness('components/SiteEntryLayout', {
    NavLink, Outlet, NavBar, useAuth: () => ({ profile: { ...active, role: 'store' } }),
    useChecklistAccess: () => true,
  })
  assert.deepEqual(h.all(node => node.type === NavLink).map(node => [node.props.children, node.props.to]), [
    ['Daily Entry', '/'],
    ['Employees', '/employees'],
    ['Weekly Labor Planner', '/weekly-labor-planner'],
    ['Manager Checklists', '/checklists'],
    ['Leadership Briefings', '/am-entry/leadership'],
  ])
  assert.ok(h.all(node => node.type === NavLink).every(node => node.props.end))
  assert.equal(h.all(node => node.type === Outlet).length, 1)
  assert.equal(h.all(node => node.type === NavBar).length, 1)
  h.unmount()
})
