import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const item = {id:'alert',day:'2026-12-24',ending:'11:00',total:58,consecutive:true,sent:true}
function component(file, name, imports) {
  const source = readFileSync(new URL('../src/'+file+'.jsx',import.meta.url),'utf8').replace(/^import .*\n/gm,'')
  const mod = {exports:{}}
  new Function('React','module','exports',...Object.keys(imports),
    transformSync(source+'\nexport { '+name+' as Subject }',{loader:'jsx',format:'cjs'}).code
  )(React,mod,mod.exports,...Object.values(imports))
  return mod.exports.Subject
}

test('two-hour prompt requires a note, displays local interval and prevents Escape', () => {
  const Dialog = component('components/ZeroWashAlerts','Verification',{
    useEffect:()=>{},useRef:React.useRef,useState:React.useState,
  })
  const html=renderToStaticMarkup(React.createElement(Dialog,{item,name:'Test',canReport:true}))
  assert.match(html,/10 AM – 11 AM/)
  assert.match(html,/textarea[^>]*required/)
  assert.match(html,/Area Manager has been notified/)
  let blocked=false
  const simple=component('components/ZeroWashAlerts','Verification',{
    useEffect:()=>{},useRef:()=>({}),useState:x=>[x,()=>{}],
  })
  simple({item,name:'Test'}).props.onCancel({preventDefault:()=>{blocked=true}})
  assert.ok(blocked)
})

test('failed save keeps prompt and successful down response starts reporting only after confirmation',async()=>{
  let success=false, reported, stored
  const calls=[]
  const h=locationHelpHarness('components/ZeroWashAlerts',{
    watchBudgetReport:()=>()=>{},withViewWrite:work=>work(),
    supabase:{rpc:async (name,payload)=>{
      calls.push([name,payload])
      if(payload.p_alert&&!success)return {error:new Error('offline')}
      return {data:[success?{...item,answer:'Down'}:item]}
    }},
  },{site:'test',day:item.day,name:'Test',items:[item],setItems:rows=>{stored=rows},report:t=>{reported=t}})
  h.render();await h.flush()
  const prompt=()=>h.find(node=>!!node.props?.submit)
  await prompt().props.submit('Down','Drive fault');await h.flush()
  assert.match(prompt().props.error,/offline/)
  assert.equal(reported,undefined)
  success=true
  await prompt().props.submit('Down','Drive fault');await h.flush()
  assert.equal(reported,'10:00')
  assert.equal(stored[0].answer,'Down')
  assert.deepEqual(calls.find(([,p])=>p.p_alert)[1],{p_site:'test',p_day:item.day,p_alert:item.id,p_answer:'Down',p_note:'Drive fault'})
  h.unmount()
})

for (const admin of [true,false]) test((admin?'Admin':'Store')+' bell shows both responses and acknowledges just this notification',()=>{
  let opened
  const inbox={admin,pending:[],comments:[],items:[],
    wash:[{...item,site:'Test',firstAnswer:'Open',answer:'Down',note:'Belt'}],markWashRead:id=>{opened=id}}
  const imports={
    createContext:()=>({}),useContext:()=>inbox,
    useState:initial=>[initial===false?true:initial,()=>{}],useRef:()=>({}),useEffect:()=>{},
    useMissingTargets:()=>({missing:[],loading:false}),Link:'a',
  }
  const ZeroWashNotices=component('leadership/BriefingAlerts','ZeroWashNotices',imports)
  const Bell=admin ? component('components/TargetsBell','TargetsBell',{...imports,ZeroWashNotices,useBriefings:()=>inbox})
    : component('leadership/BriefingAlerts','BriefingBell',imports)
  const tree=Bell()
  const html=renderToStaticMarkup(tree)
  assert.match(html,/1 zero wash alerts/)
  assert.match(html,/Zero wash alert · Test/)
  assert.match(html,/First hour · Open/)
  assert.match(html,/Second hour · Down Belt/)
  if(admin) assert.match(html,/Recent checklist messages/)
  function visit(node){
    if(!node?.props)return
    if(typeof node.type==='function')return visit(node.type(node.props))
    if(node.props.children==='Mark as read')node.props.onClick()
    React.Children.forEach(node.props.children,visit)
  }
  visit(tree)
  assert.equal(opened,'alert')
  inbox.wash=[]
  assert.doesNotMatch(renderToStaticMarkup(Bell()),/Zero wash alert · Test/)
})
