import test from 'node:test'
import assert from 'node:assert/strict'
import { checklistGuestUrl } from '../src/utils/checklistAccess.js'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

function page(result, props = {}) {
  const calls = [], urls = []
  const h = locationHelpHarness('components/StoreQrCode', {
    supabase: { rpc: async (...args) => { calls.push(args); return result } }, checklistGuestUrl,
    window: { location: { href: 'https://app.invalid/#/checklists' } },
    QRCode: { toDataURL: async url => { urls.push(url); return 'data:image/png;base64,x' } },
  }, { location: { id: 'site', site_code: '1508' }, ...props })
  return { ...h, calls, urls, button: () => h.find(n => n.type === 'button') }
}
test('a manager can show and hide the selected store code without creating it on page load', async () => {
  const token = 'a'.repeat(64), h = page({ data: { active: true, token } })
  await h.flush(); assert.deepEqual(h.calls, [])
  await h.button().props.onClick(); await h.flush()
  assert.deepEqual(h.calls, [['store_checklist_qr', { p_location: 'site' }]])
  assert.deepEqual(h.urls, [`https://app.invalid/#/guest-checklists?token=${token}`])
  assert.ok(h.find(n => n.type === 'img'))
  h.button().props.onClick(); await h.flush()
  assert.equal(h.find(n => n.type === 'img'), undefined); assert.equal(h.calls.length, 1); h.unmount()
})
test('disabled access, errors and malformed codes never draw a QR', async () => {
  for (const [result, message] of [[{ data: { active: false } }, /Ask an Admin/], [{ error: new Error('Assigned location required') }, /Assigned/], [{ data: { active: true, token: 'bad' } }, /could not be loaded/]]) {
    const h = page(result); await h.button().props.onClick(); await h.flush()
    assert.equal(h.find(n => n.type === 'img'), undefined)
    assert.match(h.find(n => n.props?.role === 'alert').props.children, message); h.unmount()
  }
})
test('Manager View cannot create a code', () => assert.equal(page({}, { disabled: true }).button().props.disabled, true))
