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

test('acknowledgment targets one message and old versions have no jump links', async () => {
  let sent, reloads = 0
  const reload = () => reloads++
  const review = { row, reload, inbox: { reload }, items: [
    { id: 'previous', revision: 2, unread: false, photo_id: 'old' },
    { id: 'new', message_version: 2, revision: 3, unread: true },
  ] }
  const h = render('ReviewNotes', { review }, async (_, params) => { sent = params; return { data: true } })
  assert.equal(button(h, 'Go to photo'), undefined)
  assert.ok(button(h, 'Go to question'))
  await button(h, 'Acknowledge comment').props.onClick()
  assert.deepEqual(sent, { p_action: 'acknowledge', p_submission: row.id, p_comment: 'new', p_message_version: 2 })
  assert.equal(reloads, 2)
})

test('read comments retain the submission indicator', () => {
  const h = locationHelpHarness('components/CommentBadge', {}, { count: { total: 2, unread: 1 } }, 'CommentBadge')
  assert.equal(text(h.render()), '2 messages · 1 pending')
  assert.equal(text(h.props({ count: { total: 2, unread: 0 } })), '2 messages')
})

test('manager responds to the parent ID without choosing a recipient or changing the evidence', async () => {
  let sent
  const parent = { id: 'original', message_version: 2, author_name: 'Reviewer' }
  const review = { row, canSend: false, reload() {} }
  const h = render('CommentTarget', { review, parent }, async (_, params) => { sent = params; return { data: true } })
  button(h, 'Reply to Reviewer').props.onClick()
  assert.equal(button(h, 'Send reply').props.disabled, true)
  h.find(n => n.type === 'textarea').props.onChange({ target: { value: ' Checked again ' } })
  await button(h, 'Send reply').props.onClick()
  assert.deepEqual(sent, { p_action: 'reply', p_submission: row.id, p_parent: 'original', p_message_version: 2, p_body: 'Checked again', p_comment: sent.p_comment })
  assert.ok(sent.p_comment)
  assert.match(text(h.render()), /Reply sent to Reviewer/)
})

test('reviewer sees the selected reply with its parent and confirms only that reply', async () => {
  let sent
  const review = { row, reload() {}, items: [
    { id: 'other', revision: 3, body: 'Another discussion' },
    { id: 'reply', message_version: 1, parent_id: 'first', revision: 3, unread: true, body: 'Checked again' },
    { id: 'first', revision: 3, body: 'Check fitting' },
  ] }
  const h = render('ReviewNotes', { review, focusMessage: 'reply' }, async (_, params) => { sent = params; return { data: true } })
  assert.match(text(h.render()), /Check fitting.*Selected message.*Checked again.*Another discussion/)
  await button(h, 'Acknowledge reply').props.onClick()
  assert.deepEqual(sent, { p_action: 'acknowledge', p_submission: row.id, p_comment: 'reply', p_message_version: 1 })
})

test('recent messages require Admin View and a partial acknowledgment remains pending', async () => {
  let preview = true, calls = 0
  const pending = { name: 'Manager', acknowledged_at: null }
  const done = { name: 'Reviewer', acknowledged_at: '2026-12-23T12:00:00Z' }
  const h = locationHelpHarness('pages/ChecklistMessages', {
    useAuth: () => ({ profile: { id: 'a', role: 'admin', is_active: true }, user: { id: 'a' }, managerPreview: preview }),
    SentCommentActions: () => null, Link: () => null, watchBudgetReport: () => () => {},
    supabase: { rpc: async (_, params) => {
      calls++
      assert.equal(params.p_action, 'recent')
      return { data: [{ id: 'a', mine: true, recipients: [pending, done] }, { id: 'b', recipients: [done] }] }
    } },
  })
  await h.flush()
  assert.equal(calls, 0)
  preview = false
  await h.flush()
  const articles = () => h.all(n => n.type === 'article')
  assert.equal(articles().length, 2)
  const filter = value => h.find(n => n.type === 'select').props.onChange({ target: { value } })
  filter('pending')
  assert.equal(articles().length, 1)
  assert.match(text(articles()[0]), /Awaiting acknowledgment/)
  filter('done')
  assert.equal(articles().length, 1)
  h.find(n => n.type === 'input').props.onChange({ target: { checked: true } })
  assert.equal(articles().length, 0)
})

function sentActions(item, rpc, reload = () => {}) {
  return locationHelpHarness('components/SentCommentActions', {
    supabase: { rpc }, withViewWrite: fn => fn(),
  }, { item, reload })
}
const sent = { id: 'original', submission_id: row.id, mine: true, message_version: 3, body: 'Check the seal.' }

test('only owned original comments expose edit and removal, and removal needs confirmation', async () => {
  for (const item of [{ ...sent, mine: false }, { ...sent, parent_id: 'parent' }]) {
    assert.equal(sentActions(item).render(), null)
  }
  const calls = []
  const h = sentActions(sent, async (_, args) => { calls.push(args); return { data: true } })
  button(h, 'Remove comment').props.onClick()
  button(h, 'Cancel').props.onClick()
  assert.equal(calls.length, 0)
  button(h, 'Remove comment').props.onClick()
  await button(h, 'Confirm removal').props.onClick()
  assert.deepEqual(calls, [{ p_action: 'remove', p_submission: row.id, p_comment: sent.id, p_message_version: 3 }])
})

test('edits start with the sent text, reject blanks and retain unsaved wording on error', async () => {
  let payload, refreshes = 0
  const h = sentActions(sent, async (_, args) => {
    payload = args
    return { error: { message: 'Refresh before continuing.' } }
  }, () => refreshes++)
  button(h, 'Edit comment').props.onClick()
  const field = () => h.find(n => n.type === 'textarea')
  assert.equal(field().props.value, sent.body)
  assert.equal(button(h, 'Save changes').props.disabled, true)
  field().props.onChange({ target: { value: '  ' } })
  assert.equal(button(h, 'Save changes').props.disabled, true)
  field().props.onChange({ target: { value: ' Check both seals. ' } })
  await button(h, 'Save changes').props.onClick()
  assert.deepEqual(payload, { p_action: 'edit', p_submission: row.id, p_comment: sent.id, p_message_version: 3, p_body: 'Check both seals.' })
  assert.equal(field().props.value, ' Check both seals. ')
  assert.match(text(h.render()), /Refresh before continuing/)
  assert.equal(refreshes, 0)
})

test('removing a comment leaves its pending reply visible and actionable', () => {
  const review = { row, items: [{ id: 'reply', parent_id: 'removed', body: 'All clear', unread: true, revision: 3 }] }
  const h = render('ReviewNotes', { review })
  assert.match(text(h.render()), /Original comment removed.*All clear/)
  assert.ok(button(h, 'Acknowledge reply'))
})
