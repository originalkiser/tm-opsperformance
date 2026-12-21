import test from 'node:test'
import assert from 'node:assert/strict'
import { budgetUsed, sectionOrder, sharedDraft, siteNotes, writeNote, withLabor } from '../src/leadership/meetingAgendaTools.js'
import { briefingBlocks } from '../src/leadership/fridayBriefing.js'

test('subtotal uses summed hours divided by summed budget and preserves an overage', () => {
  const period = { rows: [{siteId:'a'}, {siteId:'b'}, {total:true,label:'Market subtotal'}] }
  const labor = { data:{a:{hours:150,budget:100},b:{hours:30,budget:200}} }
  const result = withLabor(period,labor,true)
  assert.deepEqual(result.rows.map(r=>r.values.laborUsed), [1.5,0.15,0.6])
  assert.equal(result.rows[2].label,'All locations')
  assert.equal(period.rows[2].label,'Market subtotal')
  assert.equal(period.rows[0].values,undefined)
})
test('missing hours, zero budget and incomplete coverage stay unavailable', () => {
  for(const x of [[],[null],[{hours:15,budget:0}],[{hours:0,budget:1},undefined]]) assert.equal(budgetUsed(x),null)
  assert.equal(budgetUsed([{hours:0,budget:30}]),0)
})
test('notes track sites independently through edits and removal', () => {
  const a={id:'a',name:'First'}, b={id:'b',name:'Second'}
  let body=writeNote(writeNote({leadership:'Update'},a,'one'),b,'two')
  const id=siteNotes(body)[0].id
  body=writeNote(writeNote(body,b,''),a,'edited')
  assert.equal(body.leadership,'Update')
  assert.deepEqual(siteNotes(body).map(n=>[n.name,n.text,n.id]),[['First','edited',id]])
})
test('order survives a save, removed content is excluded from the shared body', () => {
  const order=sectionOrder(['photos','content','photos','bad'])
  assert.deepEqual(order,['photos','content'])
  assert.deepEqual(sectionOrder([]),[])
  const body={summary:'hidden',support:'hidden',briefing_content:JSON.stringify(['photos','content','new_actions'].map(section=>({
    section,id:crypto.randomUUID(),kind:'text',text:section
  })))}
  const next=sharedDraft({body,coaching:{sectionOrder:order}})
  assert.deepEqual(briefingBlocks(next.body).map(b=>b.section),order)
  assert.equal(next.body.summary,undefined)
  assert.equal(briefingBlocks(body).length,3)
})

test('private coaching order is independent of shared section order', () => {
  const topics = {'1':'Scheduling', '4':'Staffing', '7':'Damage'}
  assert.deepEqual(sectionOrder(['7','1','photos'],topics),['7','1'])
  assert.deepEqual(sectionOrder(null,topics),['1','4','7'])
  assert.deepEqual(sectionOrder(['7','1','photos']),['photos'])
})

import { applyPrompts, marketSections, templateFields } from '../src/leadership/meetingAgendaTools.js'

test('new meetings get independent template copies with private questions and fresh text IDs', () => {
  const template = { revision: 3, settings: { sectionOrder: ['content','coaching'], topicOrder: ['4','1'],
    intro: 'Welcome', prompts: { goals: 'Discuss your goal' } } }
  const first = templateFields(template)
  const next = templateFields(template)
  template.settings.prompts.goals = 'Changed'
  assert.equal(first.coaching.templatePrompts.goals, 'Discuss your goal')
  assert.deepEqual(first.coaching.topicOrder, ['4','1'])
  assert.deepEqual(first.coaching.sectionOrder, ['content','coaching'])
  assert.equal(briefingBlocks(first.body)[0].text, 'Welcome')
  assert.notEqual(briefingBlocks(first.body)[0].id, briefingBlocks(next.body)[0].id)
  assert.ok(!JSON.stringify(first.body).includes('goal'))
  assert.deepEqual(templateFields({settings:{sectionOrder:[],intro:'hidden'}}).body, {})
  assert.deepEqual(templateFields({settings:{}}).coaching.sectionOrder, sectionOrder())
})

test('questions preserve response types, fixed interviews and previous meeting labels', () => {
  const original = [['4. Staffing', [['a','Old','yesno'],['b','Other'],['interviews','Required','count']]]]
  const result = applyPrompts(original, {a:'Updated', b:'', interviews:'', extra_4:'Anything else?'})
  assert.deepEqual(result[0][1], [['a','Updated','yesno'],['interviews','Required','count'],['extra_4','Anything else?']])
  assert.equal(original[0][1][0][1],'Old')
})

import { marketFields, publishedMarket } from '../src/leadership/meetingAgendaTools.js'

test('Monday and Friday copy independent layouts, defaults and text blocks', () => {
  const settings = { starters: { briefing: 'Goals', five_star: 'Recognize wins', forecast: 'Rain plan' } }
  const monday = marketFields('monday', { settings, revision: 2 })
  const friday = marketFields('friday', { settings, revision: 5 })
  assert.equal(monday.body.leadership, 'Goals')
  assert.equal(briefingBlocks(monday.body).length, 0)
  assert.ok(!monday.snapshot.marketOrder.includes('reviews'))
  assert.equal(friday.snapshot.templateRevision, 5)
  assert.ok(friday.snapshot.marketOrder.includes('reviews'))
  assert.deepEqual(briefingBlocks(friday.body).map(block => block.text), ['Goals','Recognize wins','Rain plan'])
  assert.equal(monday.snapshot.marketOrder.at(-1), 'notes')
})

test('removed market sections leave no text, photos, KPI data or forecast in the published copy', () => {
  const draft = { kind: 'friday', ...marketFields('friday', { revision: 1, settings: {
    starters: { briefing: 'Hello', market_reviews: 'internal', photo_review: 'review', forecast: 'plan' },
  } }) }
  draft.snapshot.marketOrder = ['notes','briefing']
  draft.body = writeNote(draft.body, {id:'abc',name:'Site'}, 'Note')
  const [shared, data] = publishedMarket(draft, { marketCompliance:[1], weekendForecast:{},
    periods:[{rows:[1]},{rows:[2]}] })
  assert.deepEqual(briefingBlocks(shared.body).map(block => block.text), ['Hello','Note'])
  assert.equal(briefingBlocks(draft.body).length, 5)
  assert.equal(data.weekendForecast, undefined)
  assert.equal(data.marketCompliance, undefined)
  assert.deepEqual(data.periods.map(row=>row.rows), [[],[]])
})

test('removed Monday updates and site notes stay out of shared records', () => {
  const draft = { kind:'monday', ...marketFields('monday', {revision:1,settings:{starters:{briefing:'Old'}}}) }
  draft.body = writeNote(draft.body, {id:'abc',name:'Site'}, 'Note')
  draft.snapshot.marketOrder = ['performance']
  const [shared, data] = publishedMarket(draft, {periods:[{rows:[1]}]})
  assert.deepEqual(shared.body,{briefing_content:'[]'})
  assert.deepEqual(data.periods[0].rows,[1])
})

test('GM agendas retire assigned actions while preserving existing records and market controls', () => {
  assert.ok(!sectionOrder().includes('actions'))
  const settings = {sectionOrder: ['actions', 'new_actions', 'recap']}
  assert.deepEqual(templateFields({settings}).coaching.sectionOrder, ['new_actions', 'recap'])
  const actions = [{action: 'Review training'}]
  assert.deepEqual(sharedDraft({coaching: settings, body: {}, actions}).actions, actions)
  for (const names of Object.values(marketSections)) assert.ok(sectionOrder(null, names).includes('actions'))
})
