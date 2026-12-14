import assert from 'node:assert/strict'
import { test } from 'node:test'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { parseOnlineCancellationCsv } from '../src/utils/onlineCancellationCsv.js'

const path = 'pages/OnlineCancellationImport'
const locations = [{ id: 'example', site_code: '1520-Example', name: 'Example' }]

test('focus recheck retains the form only for the same account and drops it on denial', () => {
  let access = { canImport: true }
  const h = locationHelpHarness(path, { useOnlineCancellationAccess: () => access }, { locations, accountId: 'a' })
  const form = h.render()
  access = null
  assert.equal(h.render().type, form.type)
  assert.equal(h.render().key, form.key)
  assert.equal(h.render().props.checking, true)
  assert.notEqual(h.props({ locations, accountId: 'b' }).key, form.key)
  for (access of [{ canImport: false }, { error: true }]) assert.equal(h.render().props.role, 'alert')
  h.unmount()
})

test('picker receives change during focus recheck, then requires preview and coverage before save', async () => {
  const calls = []
  const supabase = { async rpc(name, args) {
    assert.equal(name, 'online_cancellation_import')
    if (!args.p_rows) return { data: { history: [] } }
    calls.push(args)
    return { data: { rows: 1, corrections: 0, revision: 4, saved: args.p_confirm_coverage } }
  } }
  const h = locationHelpHarness(path, { supabase, parseOnlineCancellationCsv }, { locations, checking: false }, 'CancellationForm')
  const picker = () => h.render().props.children[1].props.children[1]
  const button = name => h.find(n => n.type === 'button' && n.props.children === name)
  const file = { name: 'sample.csv', text: async () =>
    'ticket_id,location_name,membership_start_date,cancellation_request_date,days_as_member,cancellation_reason,member_comments\n0001,1520 Example,12/1/2026,12/2/2026,1,Cost,' }
  assert.equal(picker().props.type, 'file')
  h.props({ locations, checking: true })
  assert.equal(picker().props.type, 'file')
  const target = { files: [file], value: file.name }
  picker().props.onChange({ target })
  await h.flush()
  assert.equal(target.value, '')
  assert.equal(button('Preview import'), undefined)
  assert.equal(calls.length, 0)
  h.props({ locations, checking: false })
  assert.ok(h.find(n => n.props.children === file.name))
  await button('Preview import').props.onClick()
  assert.equal(calls[0].p_confirm_coverage, false)
  assert.equal(button('Save reviewed import').props.disabled, true)
  h.find(n => n.props.type === 'checkbox' && !n.props.checked).props.onChange({ target: { checked: true } })
  assert.equal(button('Save reviewed import').props.disabled, false)
  await button('Save reviewed import').props.onClick()
  assert.equal(calls[1].p_expected_revision, 4)
  assert.equal(calls[1].p_confirm_coverage, true)
  assert.ok(h.find(n => n.props.role === 'status' && String(n.props.children).includes('Import saved')))
  assert.equal(button('Save reviewed import'), undefined)
  h.unmount()
})
