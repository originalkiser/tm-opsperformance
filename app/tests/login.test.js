import test from 'node:test'
import assert from 'node:assert/strict'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { managementAudits } from '../src/utils/managementAudits.js'

function login({ authConfigured = true, signIn = async () => ({ error: null }), auditReturn, preview } = {}) {
  const requests = [], redirects = []
  const ui = locationHelpHarness('pages/Login', {
    authConfigured, managementAudits, TrademarkLogo: () => null,
    useNavigate: () => (...args) => redirects.push(args),
    useLocation: () => ({ state: { auditReturn } }),
    supabase: { auth: { signInWithPassword: credentials => {
      requests.push(credentials)
      return signIn()
    } } },
  }, { preview })
  const field = id => ui.find(node => node.props.id === id)?.props
  const submit = () => ui.find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  const alert = () => ui.find(node => node.props.role === 'alert')?.props.children
  return { ui, requests, redirects, field, submit, alert }
}

test('ordinary sign-in opens Home, preserving only recognized audit destinations', async () => {
  for (const auditReturn of [undefined, 'https://example.invalid', '/admin', ...managementAudits.map(a => a.path)]) {
    const { ui, field, submit, requests, redirects } = login({ auditReturn, preview: 'sample account' })
    assert.equal(ui.find(node => node.type === 'main').props['data-update-safe-view'], true)
    assert.equal(ui.find(node => node.props.className === 'tm-signin-preview'), undefined)
    assert.equal(field('login-email').type, 'email')
    assert.equal(field('login-password').autoComplete, 'current-password')
    assert.equal(field('login-password').type, 'password')
    field('login-email').onChange({ target: { value: 'sample@example.invalid' } })
    field('login-password').onChange({ target: { value: 'test value' } })
    assert.equal(ui.find(node => node.type === 'main').props['data-update-safe-view'], undefined)
    ui.find(node => node.props['aria-label'] === 'Show password').props.onClick()
    assert.equal(field('login-password').type, 'text')
    ui.find(node => node.props['aria-label'] === 'Hide password').props.onClick()
    assert.equal(field('login-password').type, 'password')
    await submit()
    assert.deepEqual(requests, [{ email: 'sample@example.invalid', password: 'test value' }])
    const destination = managementAudits.some(audit => audit.path === auditReturn) ? auditReturn : '/insights'
    assert.deepEqual(redirects, [[destination, { replace: true }]])
  }
})

test('network errors leave sign-in recoverable without navigation or duplicate requests', async () => {
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  let attempt = 0
  const { ui, submit, requests, redirects, alert } = login({ signIn: async () => {
    if (++attempt === 1) return pending
    if (attempt === 2) throw new TypeError('Load failed')
    return { error: { message: 'Invalid login credentials' } }
  } })
  const first = submit()
  assert.equal(ui.find(node => node.type === 'main').props['data-update-block'], true)
  await submit()
  assert.equal(requests.length, 1)
  finish({ error: { message: 'Failed to fetch' } })
  await first
  assert.match(alert(), /could not reach the sign-in service/)
  assert.equal(ui.find(node => node.props.type === 'submit').props.disabled, false)
  await submit()
  assert.match(alert(), /could not reach the sign-in service/)
  await submit()
  assert.equal(alert(), 'Invalid login credentials')
  assert.deepEqual(redirects, [])
})

test('unconfigured builds have no sign-in form and only offer demo controls when supplied', () => {
  for (const preview of [undefined, 'sample account']) {
    const { ui, requests } = login({ authConfigured: false, preview })
    assert.equal(ui.find(node => node.type === 'form' || node.type === 'input'), undefined)
    assert.equal(ui.find(node => node.type === 'a').props.href, 'https://ops.tmcw.app/')
    assert.equal(ui.find(node => node.props.role === 'status') !== undefined, !preview)
    assert.deepEqual(requests, [])
  }
})

test('isolated preview offers three sample roles without collecting credentials', () => {
  const roles = []
  const ui = locationHelpHarness('../preview/LoginPreview', {}, { onPreview: role => roles.push(role) })
  const click = () => ui.find(node => node.type === 'button').props.onClick()
  assert.equal(ui.find(node => node.type === 'input'), undefined)
  click()
  assert.deepEqual(ui.all(node => node.type === 'option').map(node => node.props.value), ['admin', 'area', 'store'])
  ui.find(node => node.type === 'select').props.onChange({ target: { value: 'area' } })
  click()
  ui.find(node => node.type === 'select').props.onChange({ target: { value: 'store' } })
  click()
  assert.deepEqual(roles, ['admin', 'area', 'store'])
})
