import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import * as agenda from '../src/leadership/meetingAgendaTools.js'
import * as friday from '../src/leadership/fridayBriefing.js'
import * as model from '../src/leadership/meetingModel.js'

const sections = { exports: {} }
new Function('module', 'exports', 'require', 'React', transformSync(
  readFileSync(new URL('../src/leadership/MeetingSections.jsx', import.meta.url), 'utf8'), { loader: 'jsx', format: 'cjs' }).code)(
  sections, sections.exports, id => ({ react: React, './meetingAgendaTools.js': agenda, './fridayBriefing.js': friday }[id] || {}), React)
const { AgendaSections } = sections.exports

const id = n => '00000000-0000-4000-8000-00000000000' + n
const notes = JSON.stringify([
  { id: id(1), kind: 'text', section: 'new_actions', text: 'Earlier note' },
  { id: id(2), kind: 'image', section: 'new_actions', caption: 'Earlier image' },
  { id: id(3), kind: 'text', section: 'content', text: 'Shared text' },
])
// The order recurring meetings are still created with on the server.
const serverOrder = ['previous','performance','photos','coaching','recap','content','new_actions','email']
const assignment = { action: 'Coach greeters', target: '10 observed greetings', owner_id: 'gm', due_date: '2026-12-31', priority: 'High' }

function editor(body, extra = {}) {
  const saved = []
  const entry = { id: 'm', kind: 'one_on_one', status: 'draft', location_id: 's', market: 'North', meeting_date: '2026-12-29',
    scheduled_time: '10:00', gm_id: 'gm', reviewer_id: 'am', body, actions: [assignment], coaching: { sectionOrder: serverOrder }, ...extra }
  const h = locationHelpHarness('leadership/LeadershipEditor', { ...agenda, ...friday, ...model, ...sections.exports,
    useMemo: fn => fn(), meetingReady: () => true, useWeekendForecast: () => ({ forecast: null, loading: false }),
    useMeetingDraft: value => ({ status: 'idle', getSaved: () => value, persist: async (...args) => { saved.push(args) } }),
    FridayBriefingEditor: () => 'EDITOR', FridayBriefingView: ({ body, section }) =>
      friday.sectionBriefingBlocks(body, section).map(block => block.text ?? block.caption).join(' '),
    MeetingSupport: () => null, PreviousMeeting: () => null, supportForQuestion: () => null, MeetingSnapshot: () => null,
    SnapshotView: () => null, OnlineCancellationReport: () => null, DeleteDraftButton: () => null, ChecklistForm: () => null,
    FridayPhotoReview: () => null, WeekendForecast: () => null, supabase: {} },
  { entry, sites: [{ id: 's', name: 'Site', market: 'North', timezone: 'America/Chicago' }], viewer: { id: 'am', name: 'AM' }, today: '2026-12-29',
    data: { people: [{ id: 'gm', name: 'Pat', role: 'store', location_id: 's' }, { id: 'am', name: 'AM', role: 'admin', site_ids: ['s'] }], actions: [], markets: [] } })
  const page = () => h.find(node => node.type === AgendaSections)
  const visible = () => renderToStaticMarkup(React.createElement(AgendaSections, page().props))
  return { h, page, visible, saved, email: () => h.render() && renderToStaticMarkup(page().props.sections.email) }
}

test('a prepared GM draft has no New Action Items section or restore control, and keeps GM assignments', () => {
  const { h, visible, email } = editor({})
  assert.doesNotMatch(visible(), /New Action Items/i)
  assert.match(renderToStaticMarkup(h.render()), /GM assignments/)
  assert.match(email(), /GM assignments\n- Coach greeters \| Owner: Pat \| Target: 10 observed greetings \| Due: 2026-12-31/)
  assert.doesNotMatch(email(), /New Action Items/)
})

test('notes and images in an unfinished draft stay visible, read-only and in the finalized record', async () => {
  const { h, page, visible, saved } = editor({ briefing_content: notes })
  assert.match(visible(), /New Action Items<\/h3>.*Earlier note Earlier image/)
  assert.doesNotMatch(renderToStaticMarkup(page().props.sections.new_actions), /EDITOR|<textarea|<input/)
  const snapshot = page().props.sections.performance.props.children.flat().find(node => node?.props?.setCapture)
  snapshot.props.setCapture({ key: snapshot.props.scopeKey, value: { layout: 'x', periods: [{ label: 'WTD', rows: [] }] } })
  h.find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, nativeEvent: { submitter: { value: 'complete' } } })
  const [draft, shared, status] = saved[0]
  assert.equal(status, 'complete')
  assert.equal(friday.briefingBlocks(draft.body).length, 3)
  assert.deepEqual(draft.actions, [assignment])
  assert.deepEqual(shared.sectionOrder, ['performance','photos','recap','content','new_actions'])
})

test('an area manager can leave earlier draft notes out before sharing', () => {
  const draft = { body: { briefing_content: notes }, coaching: { sectionOrder: serverOrder.filter(key => key !== 'new_actions') } }
  assert.deepEqual(friday.briefingBlocks(agenda.sharedDraft(draft).body).map(block => block.section), ['content'])
  assert.match(editor(draft.body, draft).visible(), /Restore New Action Items/)
})

test('finalized meetings with saved notes still show them and list them in the recap', () => {
  const past = editor({ briefing_content: notes }, { status: 'complete', coaching: {}, snapshot: {} })
  assert.match(past.visible(), /Earlier note Earlier image/)
  assert.match(past.email(), /New Action Items\nEarlier note\n\[View image in TM Ops\] Earlier image/)
  assert.doesNotMatch(editor({}, { status: 'complete', coaching: {}, snapshot: {} }).visible(), /New Action Items/)
})

test('the master template neither offers nor republishes the retired section', async () => {
  let published
  const h = locationHelpHarness('leadership/MasterTemplate', { ...agenda, ...model, ...sections.exports,
    useRef: () => ({ current: { showModal() {} } }) }, {
    record: { settings: { sectionOrder: serverOrder } }, close() {}, publish: async value => { published = value },
  }, 'TemplateEditor')
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(AgendaSections, h.find(node => node.type === AgendaSections).props)), /New Action Items/i)
  h.find(node => node.type === 'button' && node.props.children === 'Publish for all AMs').props.onClick()
  await h.flush()
  assert.deepEqual(published.sectionOrder, serverOrder.filter(key => key !== 'new_actions'))
})
