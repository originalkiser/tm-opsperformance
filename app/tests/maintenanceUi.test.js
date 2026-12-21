import { sunday } from '../src/utils/laborPlanner.js'
import { shiftDate } from '../src/utils/budgetRevenue.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { localChecklistDate, weeklyPeriodStart } from '../src/utils/checklistRules.js'

test('maintenance remains hidden without permission and in Manager View', () => {
  for (const [maintenance,managerPreview] of [[false,false],[true,true]]) {
    const h = locationHelpHarness('pages/Maintenance', { NavBar: () => null,
      useDisplayAuth: () => ({ maintenance,managerPreview,user:{id:'test'} }) })
    assert.ok(h.find(n => n.props?.children === 'Maintenance access required.'))
  }
})

test('maintenance filters sites, carries open jobs, and separates PM, parts and downtime', async () => {
  const data = {
    sites:[{id:'a',name:'First'},{id:'b',name:'Second'}],
    jobs:[{id:'1',location_id:'a',status:'Open',parts:'',description:'Pump'},
      {id:'2',location_id:'b',status:'Waiting for parts',parts:'Seal',description:'Air'}],
    downtime:[{id:'closed',location_id:'b',reason:'Resolved',ended_at:'2026-12-08'},
      {id:'d',location_id:'b',reason:'Service'}],
    pm:[{location_id:'a',status:'submitted',submitted_at:'2026-12-09',items:[{text:'Sample',answer:'Yes'}]}],
  }
  const h=locationHelpHarness('pages/Maintenance',{localChecklistDate,weeklyPeriodStart,shiftDate,sunday,
    supabase:{rpc:async () => ({data})}}, {}, 'Board')
  await h.flush()
  const articles=()=>h.all(n=>n.type==='article').length
  const tab=name=>h.find(n=>n.type==='button' && n.props.children[0]===name).props.onClick()
  assert.equal(articles(),2)
  tab('Parts needed')
  assert.equal(articles(),1)
  tab('Weekly PM')
  assert.equal(h.all(n=>n.type==='details').length,2)
  const shortcut = () => h.find(n=>n.type==='button' && n.props.children[0]==='View downtime')
  const count = () => shortcut().props.children[1].props.children[0]
  assert.equal(count(),1)
  shortcut().props.onClick()
  assert.equal(articles(),2)
  assert.equal(h.find(n=>n.type==='h2').props.children.join(''),'Second · Service')
  tab('Downtime')
  assert.equal(articles(),2)
  h.find(n=>n.type==='select').props.onChange({target:{value:'a'}})
  assert.equal(articles(),0)
  assert.equal(count(),0)
  shortcut().props.onClick()
  assert.equal(articles(),0)
  tab('To do')
  assert.equal(articles(),1)
  h.unmount()
})
