import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as agenda from '../src/leadership/meetingAgendaTools.js'
import * as friday from '../src/leadership/fridayBriefing.js'
import * as model from '../src/leadership/meetingModel.js'

// Compile the original imports too, so a missing binding fails during render.
const source = readFileSync(new URL('../src/pages/LeadershipWorkspace.jsx', import.meta.url), 'utf8')
const { code } = transformSync(source + '\nexport { StoreBriefings }', { loader: 'jsx', format: 'cjs' })
const sections = { exports: {} }
const sectionSource = readFileSync(new URL('../src/leadership/MeetingSections.jsx', import.meta.url), 'utf8')
new Function('module', 'exports', 'require', 'React',
  transformSync(sectionSource, { loader: 'jsx', format: 'cjs' }).code)(
  sections, sections.exports, id => ({ './meetingAgendaTools.js': agenda, './fridayBriefing.js': friday }[id] || {}), React)
const dependencies = {
  '../leadership/MeetingSections': sections.exports,
  '../leadership/fridayBriefing.js': friday,
  '../leadership/meetingAgendaTools.js': agenda,
  '../leadership/meetingModel.js': model,
  '../leadership/LeadershipEditor': { ActionsList: () => null, panel: '', primary: '' },
  '../leadership/FridayBriefingContent': { FridayBriefingView: () => null },
  '../leadership/WeekendForecast': { WeekendForecast: ({monday,historical}) => monday && historical ? 'Saved weather' : null },
  '../leadership/MeetingSnapshot': { SnapshotView: () => null },
}
const mod = { exports: {} }
new Function('module', 'exports', 'require', 'React', code)(mod, mod.exports, id => dependencies[id] || {}, React)
const render = recaps => renderToStaticMarkup(React.createElement(mod.exports.StoreBriefings, {
  data: { briefings: [{ id: 'b', market: 'Test market' }], recaps, actions: [] },
}))

test('store briefing renders GM-visible fields alongside Friday content and omits private notes', () => {
  const html = render([{ id: 'r', body: { summary: 'Weekly plan', support: 'Coach on Monday', private: 'Never display' } }])
  assert.match(html, /Test market/)
  assert.match(html, /Weekly plan/)
  assert.match(html, /Coach on Monday/)
  assert.doesNotMatch(html, /Never display/)
})

test('empty weeks and incomplete recaps leave the store briefing usable', () => {
  assert.doesNotMatch(render([]), /Weekly GM 1:1 recap/)
  assert.match(render([{ id: 'r', body: null }]), /My commitments/)
})

test('completed Monday and personal GM views expose no meeting edit controls', () => {
  const html = renderToStaticMarkup(React.createElement(mod.exports.StoreBriefings, {data:{
    mondays:[{id:'m',market:'North',body:{priorities:'Team priority',private:'Hidden notes'}}],
    briefings:[],recaps:[{id:'r',body:{summary:'Weekly summary'}}],actions:[],
  }}))
  assert.match(html,/Team priority/)
  assert.match(html,/My weekly GM 1:1/)
  assert.match(html,/Weekly summary/)
  assert.equal(html.match(/View only/g).length,2)
  assert.doesNotMatch(html,/Hidden notes|<button|<textarea|<input/)
})

test('completed Monday keeps checklist, review, KPIs and saved forecast in meeting order', () => {
  const html = renderToStaticMarkup(React.createElement(mod.exports.StoreBriefings, {data:{
    mondays:[{id:'m',market:'North',body:{leadership:'Team news'},snapshot:{mondayRecap:true}}],
    briefings:[],recaps:[],actions:[],
  }}))
  assert.match(html,/Updates.*Team news.*Checklist Compliance.*Checklist Photo Review.*Last Week and MTD KPIs.*Saved weather/)
  assert.doesNotMatch(html,/<button|<textarea|<input/)
})

test('only assigned meetings offer acknowledgment and the linked briefing opens', () => {
  const data = { mondays:[{id:'m'}], briefings:[{id:'f',recipient:true}], recaps:[{id:'g'}], actions:[] }
  const view = items => renderToStaticMarkup(React.createElement(mod.exports.StoreBriefings, {
    data, inbox: {items}, target:'g',
  }))
  const fresh = view([{id:'m'},{id:'g'}])
  assert.equal(fresh.match(/Acknowledge briefing/g).length,3)
  assert.equal(fresh.match(/ open=""/g).length,1)
  assert.match(fresh,/id="selected-briefing" data-briefing="g"/)
  const read = view([{id:'g',acknowledged_at:'2026-12-14T12:00:00Z'}])
  assert.equal(read.match(/Acknowledge briefing/g).length,1)
  assert.match(read,/Acknowledged /)
})

test('the GM recap displays shared action content and preserves the plain text recap', () => {
  const body = { briefing_content: JSON.stringify([
    {id:'00000000-0000-4000-8000-000000000001',kind:'text',section:'new_actions',text:'Review the display'},
    {id:'00000000-0000-4000-8000-000000000002',kind:'image',section:'new_actions',caption:'Display example'},
  ]) }
  assert.match(render([{id:'r',body}]), /New Action Items/)
  assert.doesNotMatch(render([{id:'r',body:{}}]), /New Action Items/)
  const email=model.recapEmail({body,coaching:{private:'Private note'}},{gm:'GM',site:'Site',reviewer:'AM'},[])
  assert.match(email,/New Action Items\nReview the display\n\[View image in TM Ops\] Display example/)
  assert.doesNotMatch(email,/00000000|Private note/)
})
