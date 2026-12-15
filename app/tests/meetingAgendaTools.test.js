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

import { applyPrompts, templateFields } from '../src/leadership/meetingAgendaTools.js'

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
