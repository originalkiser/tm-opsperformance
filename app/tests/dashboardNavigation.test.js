import test from 'node:test'
import assert from 'node:assert/strict'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { resourceAccess } from '../src/utils/resourceLibrary.js'

const Link = () => null
const BriefingBanner = () => null
function nav({ role = 'admin', id = 'a', pathname = '/insights', managerPreview = false, localStorage } = {}) {
  return locationHelpHarness('components/NavBar', {
    useAuth: () => ({ profile: { role, id, is_active: true }, managerPreview, maintenance: true }),
    useLocation: () => ({ pathname }), useDarkModeCtx: () => [false, () => {}],
    Link, BriefingBanner, TargetsBell: () => null, tmLogo: '', resourceAccess, localStorage,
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
  assert.equal(toggle(nav({ pathname: '/reports', localStorage })), undefined)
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
    assert.equal(paths.includes('/reports'), !managerPreview)
    for (const path of ['/admin', '/am-entry', '/pos-import-center']) assert.ok(!paths.includes(path))
  }
})
