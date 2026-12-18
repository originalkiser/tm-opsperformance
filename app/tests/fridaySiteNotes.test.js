import assert from 'node:assert/strict'
import test from 'node:test'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { sectionBriefingBlocks } from '../src/leadership/fridayBriefing.js'
import { siteNotes, writeNote } from '../src/leadership/meetingAgendaTools.js'

const site = { id: 'a', name: 'First', market: 'North' }
const other = { ...site, id: 'b', name: 'Second' }
const entry = { id: 'record', market: 'North', kind: 'friday', status: 'published', revision: 2,
  can_edit_site_notes: true, site_ids: ['a','b','moved','excluded'],
  body: writeNote({ expectations: 'Keep this' }, other, 'Unchanged') }

function notes(saveSiteNotes, record = entry) {
  const states = []
  const page = locationHelpHarness('leadership/MeetingSections', { sectionBriefingBlocks }, {
    entry: record, saveSiteNotes, onState: value => states.push(value),
    sites: [site, other, { ...site, id: 'new' }, { ...site, id: 'moved', market: 'South' },
      { ...site, id: 'excluded', exclude_from_reporting: true }],
  }, 'PublishedSiteNotes')
  const button = label => page.find(node => node.type === 'button' && node.props.children === label)?.props
  const change = text => page.render().props.change(writeNote(page.render().props.body, site, text))
  return { page, button, change, states }
}

test('Friday edits send only changed notes, honor the original scope and use the saved revision next time', async () => {
  const calls = []
  const { page, button, change, states } = notes(async (id, revision, patch) => {
    calls.push({ id, revision, patch })
    return { ...entry, revision: revision + 1, body: writeNote(entry.body, site, patch.a) }
  })
  assert.deepEqual(page.render().props.sites, [site, other])
  button('Edit site notes').onClick()
  assert.equal(button('Save site notes').disabled, true)
  change('Check staffing')
  await button('Save site notes').onClick()
  assert.deepEqual(siteNotes(page.render().props.body).map(note => note.text), ['Unchanged', 'Check staffing'])
  assert.deepEqual(states, ['editing','dirty','saving','idle'])
  button('Edit site notes').onClick()
  change('Discard')
  button('Cancel').onClick()
  button('Edit site notes').onClick()
  assert.equal(siteNotes(page.render().props.body).at(-1).text, 'Check staffing')
  change('')
  await button('Save site notes').onClick()
  assert.deepEqual(calls, [{ id: 'record', revision: 2, patch: { a: 'Check staffing' } },
    { id: 'record', revision: 3, patch: { a: '' } }])
})

test('a stale Friday revision preserves the unsaved text and warns the editor', async () => {
  const { page, button, change, states } = notes(async () => { throw Object.assign(Error(), { code: '40001' }) })
  button('Edit site notes').onClick()
  change('Still needed')
  await button('Save site notes').onClick()
  assert.equal(states.at(-1), 'dirty')
  assert.match(page.find(node => node.props.role === 'alert').props.children, /reopen the record/)
  assert.equal(siteNotes(page.render().props.body).at(-1).text, 'Still needed')
})

test('Friday editing requires verified access and works with no existing notes', () => {
  assert.ok(notes(() => {}, { ...entry, body: {} }).button('Edit site notes'))
  assert.equal(notes(undefined).button('Edit site notes'), undefined)
  for (const change of [{ can_edit_site_notes: false }, { can_edit_site_notes: undefined },
    { status: 'draft' }, { kind: 'monday' }, { kind: 'one_on_one' }, { site_ids: [] }]) {
    assert.equal(notes(() => {}, { ...entry, ...change }).button('Edit site notes'), undefined)
  }
})
