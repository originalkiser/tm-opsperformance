import test from 'node:test'
import assert from 'node:assert/strict'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const text = n => Array.isArray(n) ? n.map(text).join('') : n && typeof n === 'object' ? text(n.props.children) : String(n ?? '')
const button = (h, label) => h.find(n => n.type === 'button' && text(n) === label)
const row = { id: 'submission', revision: 3, template_snapshot: { timezone: 'America/Chicago' } }
function render(name, props, rpc) {
  return locationHelpHarness('components/ChecklistComments', {
    supabase: { rpc }, withViewWrite: fn => fn(), checklistTimestamp: () => 'Noon',
  }, props, name)
}

test('photo comments preserve the target, draft and request ID after a lost response', async () => {
  const calls = []
  const review = { row, canSend: true, reload() {} }
  const h = render('CommentTarget', { review, photo: 'second', item: 'pump', label: 'photo 2' }, async (_, params) => {
    calls.push(params)
    if (calls.length === 1) throw new Error('Offline')
    return { data: true }
  })
  button(h, 'Comment on photo 2').props.onClick()
  assert.equal(button(h, 'Send comment').props.disabled, true)
  h.find(n => n.type === 'textarea').props.onChange({ target: { value: ' Check again ' } })
  await button(h, 'Send comment').props.onClick()
  assert.match(text(h.render()), /Offline/)
  await button(h, 'Send comment').props.onClick()
  assert.deepEqual(calls[0], { p_action: 'send', p_item: 'pump', p_submission: row.id, p_revision: 3,
    p_photo: 'second', p_body: 'Check again', p_comment: calls[0].p_comment })
  assert.ok(calls[0].p_comment)
  assert.deepEqual(calls[1], calls[0])
  assert.match(text(h.render()), /Sent to/)
})

test('read receipts apply only to displayed unread IDs and old versions have no jump links', async () => {
  let sent, reloads = 0
  const reload = () => reloads++
  const review = { row, reload, inbox: { reload }, items: [
    { id: 'previous', revision: 2, unread: false, photo_id: 'old' },
    { id: 'new', revision: 3, unread: true },
  ] }
  const h = render('ReviewNotes', { review }, async (_, params) => { sent = params; return { data: true } })
  assert.equal(button(h, 'Go to photo'), undefined)
  assert.ok(button(h, 'Go to question'))
  await button(h, 'Mark comments as read').props.onClick()
  assert.deepEqual(sent, { p_action: 'read', p_submission: row.id, p_ids: ['new'] })
  assert.equal(reloads, 2)
})

test('read comments retain the submission indicator', () => {
  const h = locationHelpHarness('components/CommentBadge', {}, { count: { total: 2, unread: 1 } }, 'CommentBadge')
  assert.equal(text(h.render()), '2 comments · 1 new')
  assert.equal(text(h.props({ count: { total: 2, unread: 0 } })), '2 comments')
})
