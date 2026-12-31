import { legacyWeeklyPeriods } from './helpers/weeklyDeadlineFixture.js'
import { weeklyPmTemplate as pm } from '../src/utils/weeklyPmTemplate.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { checklistTemplates } from '../src/utils/checklistTemplates.js'
import { validateChecklist, validateEvidence, checklistTimestamp, checklistPeriod, isChecklistItemActive } from '../src/utils/checklistRules.js'
import { downloadChecklistEvidence, checklistUploadRejection } from '../src/utils/checklistEvidence.js'
const template=checklistTemplates.find(t=>t.key==='midday')
const libraryTemplate={...checklistTemplates[0],key:'monthly_site_assessment'} // Synthetic audit fixture exercises the preserved library/legacy upload path.
const actor='00000000-0000-0000-0000-000000000002'
function form({previewReadOnly=false,reviewSubmittedPhotos=false,backToChecklists=false,submitted=false,other=false,fail=false,slow=false,cached=null,cancelNavigation=false,templateData=template,uploadFail=false,attachFail=false,evidenceFiles=[],denied=false,slowEvidence=false,discardFail=false,slowDiscard=false,pending=false,admin=false,slowUpload=false,uploadError=null,saveError=null,attachError=null,liveStatus='draft',statusReadFail=false}={}) {
 const row={id:'draft',created_by:other?'another':actor,location_id:'site',template_key:templateData.key,period_date:'2026-11-02',status:submitted?'submitted':pending?'discarding':'draft',revision:1,answers:{},manager_name:'',submitted_at:'2026-11-02T12:00:00Z',updated_at:'2026-11-02T12:00:00Z',template_snapshot:{...templateData,timezone:'America/Los_Angeles'}}
 const storage=new Map(cached?[['tm_checklist_draft_'+actor+'_draft',JSON.stringify(cached)]]:[]),calls=[],events=new Map(),saved=[]
 const moves=[],revoked=[],urls=[]
 let evidenceAllowed=!denied,resolveEvidence
 const browser={confirm:()=>!cancelNavigation,history:{state:{idx:2},go:delta=>moves.push(delta),replaceState(){}},location:{href:'https://example.invalid/#/checklists'},addEventListener:(k,v)=>events.set(k,v),removeEventListener:k=>events.delete(k)}
 let unblock,finishDiscard,finishUpload
 const client={
  functions:{async invoke(name,args){calls.push({name,args});if(slowDiscard)await new Promise(resolve=>{finishDiscard=resolve});return discardFail?{error:{message:'Cleanup unavailable'}}:{data:{discarded:true,id:'draft'}}}},
  from(name){return {select(){return this},eq(){return this},setHeader(){return this},abortSignal(){return this},single(){return Promise.resolve(evidenceAllowed?{data:{object_path:evidenceFiles[0]?.object_path}}:{error:{message:'Access revoked'}})},order(){return Promise.resolve({data:evidenceFiles})},maybeSingle(){if(name==='checklist_submissions'){calls.push({name:'read_draft_status'});return Promise.resolve(statusReadFail?{error:{message:'Read unavailable'}}:{data:liveStatus===null?null:{status:liveStatus}})}return Promise.resolve({data:{name:'Test Store'}})}}},
  auth:{async getSession(){return {data:{session:{user:{id:actor}}}}}},
  async rpc(name,args){if(name==='pm_service_enabled')return {data:true};calls.push({name,args});if(name==='attach_checklist_evidence')return attachError?{error:attachError}:attachFail?{error:{message:'Attachment registration interrupted'}}:{data:{id:args.p_file,item_id:args.p_item,kind:args.p_kind,object_path:args.p_path}};if(slow)await new Promise(resolve=>{unblock=resolve});return saveError?{error:saveError}:fail?{error:{message:'Draft changed elsewhere'}}:{data:{...row,revision:2,answers:args.p_answers,manager_name:args.p_name,status:args.p_submit?'submitted':'draft'}}},
  storage:{from(){return {async upload(path,file,options){calls.push({name:'upload',path,file,options});if(slowUpload)await new Promise(resolve=>{finishUpload=resolve});return uploadError?{error:uploadError}:uploadFail?{error:{message:'Upload interrupted'}}:{data:{path}}},async download(path,options,parameters){calls.push({name:'download',path,options,parameters});if(slowEvidence)await new Promise(resolve=>{resolveEvidence=resolve});return evidenceAllowed?{data:new Blob(['fictional-image'],{type:'image/png'})}:{error:{message:'Access revoked'}}}}}},
 }
 const h=locationHelpHarness('components/ChecklistForm',{
  supabase:client,isChecklistItemActive,validateChecklist,validateEvidence,checklistTimestamp,downloadChecklistEvidence,checklistUploadRejection,URL:{createObjectURL:()=>{const url=`blob:local-${urls.length}`;urls.push(url);return url},revokeObjectURL:url=>revoked.push(url)},AbortController,crypto:{randomUUID:()=> '00000000-0000-0000-0000-000000000100'},ChecklistSignature:()=>null,
  sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  window:browser,
  document:{addEventListener(){},removeEventListener(){}},
 },{initial:row,user:{id:actor},admin,previewReadOnly,reviewSubmittedPhotos,backToChecklists,locationLabel:'1000-Fictional',onClose(){calls.push({name:'closed'})},onSaved:s=>saved.push(s)})
 return {...h,calls,saved,storage,events,browser,moves,revoked,urls,revoke:()=>{evidenceAllowed=false},finishEvidence:()=>resolveEvidence?.(),finishDiscard:()=>finishDiscard?.(),finishUpload:()=>finishUpload?.(),unblock:()=>unblock?.()}
}
const button=(h,label)=>h.find(n=>n.type==='button'&&n.props.children===label)
test('Admin and assigned managers see explicit checklist order regardless of returned template order',async()=>{
 for(const role of ['admin','store']){
  const templates=['closing','weekly','midday','opening'].map(key=>checklistTemplates.find(t=>t.key===key))
  const before=JSON.stringify(templates)
  const client={async rpc(name,args){if (name === 'checklist_occurrence_status') return {data:{weekly_periods:legacyWeeklyPeriods(args),occurrences:[]}};if(name==='checklist_weekly_periods')return {data:legacyWeeklyPeriods(args)};assert.equal(name,'configuration_capabilities');return {data:{can_edit_templates:false}}},from(name){return {select(){return this},in(){return this},gte(){return this},lte(){return this},eq(){return this},order(){return this},then(resolve){return Promise.resolve({data:name==='checklist_templates'?templates:name==='checklist_pilot_access'?[{location_id:'site',is_active:true,enabled_from:'2026-01-01'}]:[]}).then(resolve)}}}}
  const h=locationHelpHarness('pages/ManagerChecklists',{
   ChecklistAccessForm:()=>null,ChecklistQrAdmin:()=>null,ChecklistOpenWork:()=>null,
   useAuth:()=>({user:{id:actor},profile:{role,is_active:true,deleted_at:null},locations:[{id:'site',site_code:'1512',timezone:'America/New_York'}]}),supabase:client,
   checklistPeriod,completionStatus:()=> 'Not submitted',localChecklistDate:()=> '2026-11-05',checklistTimestamp,
   Link:()=>null,NavBar:()=>null,ChecklistForm:()=>null,ChecklistAdmin:()=>null,
  })
  await h.flush()
  assert.deepEqual(h.all(n=>n.type==='h2').slice(0,4).map(n=>n.props.children),['Opening Checklist','Mid-Day Checklist','Closing Checklist','Weekly Manager Administrative Checklist'])
  assert.equal(JSON.stringify(templates),before)
  h.unmount()
 }
})
test('blank required items highlighted and final RPC blocked; draft may save incomplete progress',async()=>{
 const h=form();await h.flush()
 button(h,'Submit').props.onClick()
 assert.equal(h.calls.length,0)
 assert.ok(h.all(n=>n.props?.role==='alert').length>0)
 h.find(n=>n.type==='input'&&n.props.value==='No').props.onChange()
 h.find(n=>n.type==='textarea').props.onChange({target:{value:'Debris cleared'}})
 await button(h,'Save Draft').props.onClick();await h.flush()
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].args.p_submit,false)
 assert.equal(h.calls[0].args.p_answers['midday-1'].explanation,'Debris cleared');assert.equal(h.saved.length,1)
 assert.equal(h.storage.size,0);h.unmount()
})
test('double save guarded and stale save failure never retried or marked saved',async()=>{
 const h=form({slow:true,fail:true});await h.flush()
 const save=button(h,'Save Draft').props.onClick
 const first=save();await save();assert.equal(h.calls.length,1)
 h.unblock();await first;await h.flush()
 assert.equal(h.saved.length,0);assert.equal(h.calls.length,1)
 assert.ok(h.find(n=>n.props?.role==='alert'&&String(n.props.children).includes('Nothing was retried')));h.unmount()
})
test('submitted and another owner drafts read-only, evidence controls stay separate; no save or submit actions',async()=>{
 for(const args of [{submitted:true},{other:true}]){
  const h=form(args);await h.flush()
  assert.equal(button(h,'Save Draft'),undefined);assert.equal(button(h,'Submit'),undefined)
  assert.ok(h.all(n=>n.type==='fieldset').every(n=>n.props.disabled));h.unmount()
 }
})
test('unsaved answers recover explicitly and are not overwritten on mount; unload warns',async()=>{
 const cached={revision:0,answers:{'midday-1':{value:'No',explanation:'Recovered issue'}},name:'Test Manager'}
 const h=form({cached});await h.flush()
 assert.deepEqual(JSON.parse([...h.storage.values()][0]),cached)
 button(h,'Restore unsaved answers').props.onClick();h.render()
 assert.equal(h.find(n=>n.type==='textarea').props.value,'Recovered issue')
 let prevented=false;h.events.get('beforeunload')({preventDefault(){prevented=true}});assert.equal(prevented,true)
 assert.equal(h.calls.length,0);h.unmount()
})
test('a new unsaved signature blocks final submission until captured signature is saved',async()=>{
 const h=form();await h.flush()
 const signature=h.find(n=>n.props?.onDirty)
 signature.props.onDirty(true);h.render()
 assert.equal(button(h,'Submit').props.disabled,true);h.unmount()
})
test('both Management Audit photo controls offer camera capture and photo library picker',async()=>{
 // Quarterly currently has no photo-required items: use a fictional snapshot, never edit its template.
 for(const key of ['monthly_site_assessment','quarterly_safety_audit']){
  const templateData={...libraryTemplate,key}
  const h=form({templateData});await h.flush()
  const pickers=h.all(n=>n.type==='input'&&n.props.type==='file')
  assert.equal(pickers.length,templateData.definition.filter(i=>i.photo_required).length)
  assert.ok(pickers.length>0)
  for(const picker of pickers){assert.equal(picker.props.capture,undefined);assert.equal(picker.props.accept,'image/jpeg,image/png,image/webp')}
  assert.equal(h.all(n=>typeof n.props?.onCapture==='function').length,pickers.length)
  h.unmount()
 }
})
test('navigation follows the active assigned-account access decision',()=>{
 for(const allowed of [false,true]){
  const h=locationHelpHarness('components/NavBar',{
   useAuth:()=>({profile:{role:'store',is_active:true}}),useChecklistAccess:()=>allowed,
   useDarkModeCtx:()=>[false,()=>{}],resourceAccess:()=>true,Link:()=>null,tmLogo:'',
  })
  h.find(n=>n.props?.['aria-label']==='Compliance')?.props.onClick()
  assert.equal(!!h.find(n=>n.props?.to==='/checklists'),allowed);h.unmount()
 }
})
test('signature canvas captures actual pointer strokes; blank signature cannot save',async()=>{
 const calls=[],dirty=[]
 const h=locationHelpHarness('components/ChecklistSignature',{}, {disabled:false,onDirty:x=>dirty.push(x),onSave:async b=>{calls.push(b);return true}})
 const canvas=h.find(n=>n.type==='canvas')
 const context={beginPath(){},moveTo(){},lineTo(){},stroke(){},clearRect(){}}
 canvas.ref.current={getBoundingClientRect:()=>({left:0,top:0,width:900,height:260}),setPointerCapture(){},getContext:()=>context,toBlob:cb=>cb(new Blob(['fictional-signature'],{type:'image/png'}))}
 assert.equal(button(h,'Save signature').props.disabled,true)
 canvas.props.onPointerDown({pointerId:1,clientX:10,clientY:20});canvas.props.onPointerMove({clientX:40,clientY:50});canvas.props.onPointerUp()
 assert.equal(button(h,'Save signature').props.disabled,false)
 button(h,'Save signature').props.onClick();await h.flush()
 assert.equal(calls.length,1);assert.deepEqual(dirty,[true,false]);assert.equal(button(h,'Save signature').props.disabled,true);h.unmount()
})

test('navigation access uses active authenticated roles and existing assignments without pilot reads',()=>{
 const source=readFileSync(new URL('../src/hooks/useChecklistAccess.js',import.meta.url),'utf8').replace(/^import .*\n/gm,'').replace('export function','function')
 function allowed(profile,locations=[{id:'site'}],user={id:actor}) {
  return new Function('useAuth',source+'\nreturn useChecklistAccess()')(()=>({profile,locations,user}))
 }
 const active={role:'store',is_active:true,deleted_at:null}
 for(const role of ['admin','store']) assert.equal(allowed({...active,role}),true)
 assert.equal(allowed({...active,role:'area_manager'}),false)
 assert.equal(allowed(active,[]),false)
 assert.equal(allowed({...active,role:'admin'},[]),true)
 for(const profile of [{...active,is_active:false},{...active,deleted_at:'2026-01-01'},{...active,role:'unknown'},null]) assert.equal(allowed(profile),false)
 assert.equal(allowed(active,undefined,null),false)
})

test('canceling browser Back preserves the draft and restores the prior history position',async()=>{
 const h=form({cancelNavigation:true});await h.flush()
 h.find(n=>n.type==='input'&&n.props.value==='No').props.onChange();h.render()
 h.browser.history.state={idx:1};let stopped=false
 h.events.get('popstate')({stopImmediatePropagation(){stopped=true}})
 assert.equal(stopped,true);assert.deepEqual(h.moves,[1]);assert.equal(h.calls.length,0)
 h.browser.history.state={idx:2};h.events.get('popstate')({stopImmediatePropagation(){throw Error('restoration must not be blocked')}})
 assert.equal(h.find(n=>n.type==='input'&&n.props.value==='No').props.checked,true);h.unmount()
})

test('operational photo requirements expose separate camera and library inputs through the existing upload action',async()=>{
 for(const templateData of [...checklistTemplates,pm]){
  const h=form({templateData});await h.flush()
  const library=h.all(n=>n.type==='input'&&n.props.type==='file')
  assert.equal(library.length,templateData.definition.filter(i=>i.photo_required).length)
  assert.ok(library.every(n=>n.props.capture===undefined&&n.props.accept==='image/jpeg,image/png,image/webp'))
  const cameras=h.all(n=>typeof n.props?.onCapture==='function')
  assert.deepEqual(cameras.map(n=>n.props.itemId),templateData.definition.filter(i=>i.photo_required).map(i=>i.id))
  if(cameras.length) {await cameras[0].props.onCapture(new Blob(['invalid'],{type:'image/svg+xml'}));await h.flush();assert.equal(h.calls.length,0)}
  h.unmount()
 }
})
test('Opening has gauge and both Critical trap-door cameras with removal instructions',async()=>{
 const h=form({templateData:checklistTemplates[0]});await h.flush()
 assert.deepEqual(h.all(n=>typeof n.props?.onCapture==='function').map(n=>n.props.itemId),['opening-6','opening-9','opening-10'])
 for(const id of ['opening-9','opening-10']){
  const item=checklistTemplates[0].definition.find(i=>i.id===id)
  assert.equal(item.critical,true);assert.equal(item.photo_required,true)
  assert.equal(item.instruction,'Photo must clearly show the inspected components with the grate(s) removed.')
 }
 assert.equal(h.all(n=>n.type==='p'&&textContent(n).includes('Photo must clearly show the inspected components')).length,2)
 h.unmount()
})
test('photo uploads save draft first, never upsert, and register evidence only after upload succeeds',async()=>{
 for(const config of [{},{uploadFail:true},{attachFail:true}]){
  const h=form({...config,templateData:libraryTemplate});await h.flush()
  h.find(n=>n.type==='input'&&n.props.type==='file').props.onChange({target:{files:[new Blob(['fictional-image'],{type:'image/png'})],value:'selected'}})
  await h.flush()
  assert.deepEqual(h.calls.map(x=>x.name),config.uploadFail?['save_checklist','upload']:['save_checklist','upload','attach_checklist_evidence'])
  assert.equal(h.calls[0].args.p_submit,false);assert.equal(h.calls[1].options.upsert,false);assert.equal(h.calls[1].options.cacheControl,'0')
  assert.equal(h.saved.length,1)
  const view=h.find(n=>Array.isArray(n.props?.files)&&n.props.files.some(file=>file.kind==='photo'))
  assert.equal(!!view,!config.uploadFail&&!config.attachFail)
  if(config.uploadFail||config.attachFail)assert.ok(h.find(n=>n.props?.role==='alert'))
  h.unmount()
 }
})

test('photo/signature previews use only in-memory blobs, freshly authorize every view and release memory',async()=>{
 for(const kind of ['photo','signature']){
  const file={id:'file',kind,item_id:kind==='photo'?'midday-1':null,object_path:'draft/file.png'}
  const h=form({evidenceFiles:[file]});await h.flush()
  const links=h.find(n=>n.props?.files?.some(f=>f.id===file.id))
  await links.props.onOpen(file);h.render()
  assert.equal(h.find(n=>n.type==='img').props.src,'blob:local-0')
  assert.equal(h.find(n=>n.type==='a'),undefined)
  button(h,'Close evidence').props.onClick();h.render();assert.deepEqual(h.revoked,['blob:local-0'])
  await links.props.onOpen(file);h.render();assert.equal(h.find(n=>n.type==='img').props.src,'blob:local-1')
  h.revoke();await links.props.onOpen(file);h.render()
  assert.equal(h.find(n=>n.type==='img'),undefined)
  assert.deepEqual(h.revoked,['blob:local-0','blob:local-1'])
  assert.equal(h.calls.filter(c=>c.name==='download').length,3);h.unmount()
 }
})
test('leaving during an evidence request aborts it and never creates an orphaned preview URL',async()=>{
 const file={id:'file',kind:'signature',item_id:null,object_path:'draft/file.png'}
 const h=form({evidenceFiles:[file],slowEvidence:true});await h.flush()
 const reading=h.find(n=>n.props?.files?.some(f=>f.id===file.id)).props.onOpen(file)
 await h.flush()
 h.unmount();assert.equal(h.calls.find(c=>c.name==='download').parameters.signal.aborted,true)
 h.finishEvidence();await reading;assert.equal(h.urls.length,0)
})


test('weekly section camera sits outside questions and preserves attachment item keys',async()=>{
 const weekly=checklistTemplates.find(t=>t.key==='weekly'),h=form({templateData:weekly});await h.flush()
 const libraryLabels = ['Choose photo from library weekly-9', 'Choose photo from library weekly-13']
 assert.deepEqual(h.all(n=>n.type==='input'&&n.props.type==='file').map(n=>n.props['aria-label']), libraryLabels)
 const cameras=h.all(n=>typeof n.props?.onCapture==='function')
 assert.deepEqual(cameras.map(n=>n.props.itemId),['weekly-9','weekly-13'])
 const containsCamera=node=>Array.isArray(node)?node.some(containsCamera):!!node&&typeof node==='object'&&(node.props?.itemId==='weekly-9'||node.props?.['aria-label']===libraryLabels[0]||containsCamera(node.props?.children))
 assert.ok(h.find(n=>n.props?.['aria-label']==='Communications Board section photo'))
 assert.ok(h.all(n=>n.type==='fieldset').every(n=>!containsCamera(n)))
 assert.ok(button(h,'Save Draft'));h.unmount()
 const review=form({templateData:weekly,submitted:true});await review.flush()
 assert.equal(review.all(n=>typeof n.props?.onCapture==='function' || n.type==='input'&&n.props.type==='file').length,0);review.unmount()
})

test('answers use local recovery only; server saves are explicit and discard requires confirmation',async()=>{
 const h=form({cancelNavigation:true});await h.flush()
 h.find(n=>n.type==='input'&&n.props.value==='No').props.onChange();await h.flush()
 assert.equal(h.calls.length,0);assert.equal(h.storage.size,1)
 await button(h,'Discard Draft').props.onClick();await h.flush()
 assert.equal(h.calls.length,0);assert.ok(button(h,'Save Draft'));h.unmount()
})
test('confirmed discard clears local recovery, closes only on success, and blocks stale save/upload callbacks',async()=>{
 const h=form({slowDiscard:true,templateData:libraryTemplate});await h.flush()
 h.find(n=>n.type==='input'&&n.props.value==='Not Completed').props.onChange();await h.flush()
 const save=button(h,'Save Draft').props.onClick,discard=button(h,'Discard Draft').props.onClick
 const upload=h.find(n=>n.type==='input'&&n.props.type==='file').props.onChange
 const first=discard();await discard();await save();upload({target:{files:[new Blob(['photo'],{type:'image/png'})],value:''}})
 assert.deepEqual(h.calls.map(c=>c.name),['discard-checklist-draft'])
 h.finishDiscard();await first;await h.flush();await save()
 assert.equal(h.storage.size,0);assert.equal(h.calls.filter(c=>c.name==='closed').length,1)
 assert.equal(h.calls.filter(c=>c.name==='save_checklist').length,0);h.unmount()
})
test('discard unavailable for submitted/other-owner managers; Admin can discard reviewed drafts and resume interrupted cleanup',async()=>{
 for(const config of [{submitted:true},{other:true},{submitted:true,admin:true}]){
  const h=form(config);await h.flush();assert.equal(button(h,'Discard Draft'),undefined);h.unmount()
 }
 const admin=form({other:true,admin:true});await admin.flush()
 assert.ok(button(admin,'Discard Draft'));assert.equal(button(admin,'Save Draft'),undefined);admin.unmount()
 const h=form({pending:true,discardFail:true});await h.flush()
 assert.equal(button(h,'Save Draft'),undefined);assert.equal(button(h,'Submit'),undefined)
 await button(h,'Discard Draft').props.onClick();await h.flush()
 assert.ok(h.find(n=>n.props?.role==='alert'));assert.equal(h.calls.filter(c=>c.name==='closed').length,0)
 assert.equal(h.calls.filter(c=>c.name==='discard-checklist-draft').length,1);h.unmount()
})
test('pending save prevents discard; no overlapping cleanup while an upload/save is active',async()=>{
 const h=form({slow:true});await h.flush()
 const discard=button(h,'Discard Draft').props.onClick,save=button(h,'Save Draft').props.onClick
 const saving=save();await discard();assert.equal(h.calls.length,1);assert.equal(h.calls[0].name,'save_checklist')
 h.unblock();await saving;h.unmount()
})


test('an in-flight evidence upload prevents discard until upload and registration finish',async()=>{
 const h=form({slowUpload:true,templateData:libraryTemplate});await h.flush()
 const discard=button(h,'Discard Draft').props.onClick
 h.find(n=>n.type==='input'&&n.props.type==='file').props.onChange({target:{files:[new Blob(['photo'],{type:'image/png'})],value:''}})
 await h.flush();await discard()
 assert.deepEqual(h.calls.map(c=>c.name),['save_checklist','upload'])
 h.finishUpload();await h.flush()
 assert.deepEqual(h.calls.map(c=>c.name),['save_checklist','upload','attach_checklist_evidence']);h.unmount()
})

test('known stale Storage rejection gets a clear message, no attachment and no automatic retry',async()=>{
 const h=form({templateData:libraryTemplate,uploadError:{status:500,statusCode:'500',message:'database error, code: P0001'},liveStatus:null});await h.flush()
 const upload=h.find(n=>n.type==='input'&&n.props.type==='file').props.onChange
 upload({target:{files:[new Blob(['photo'],{type:'image/png'})],value:''}});await h.flush()
 assert.deepEqual(h.calls.map(c=>c.name),['save_checklist','upload','read_draft_status'])
 assert.ok(h.find(n=>n.props?.role==='alert'&&n.props.children==='This draft is no longer available. Uploads are no longer allowed.'))
 assert.equal(button(h,'Save Draft'),undefined);assert.equal(button(h,'Submit'),undefined);assert.equal(button(h,'Discard Draft'),undefined)
 upload({target:{files:[new Blob(['photo'],{type:'image/png'})],value:''}});await h.flush()
 assert.equal(h.calls.filter(c=>c.name==='upload').length,1);assert.equal(h.calls.filter(c=>c.name==='attach_checklist_evidence').length,0);h.unmount()
})
test('interrupted cleanup blocks uploads with clear guidance while preserving explicit discard resumption',async()=>{
 const h=form({templateData:libraryTemplate,uploadError:{status:500,message:'database error, code: P0001'},liveStatus:'discarding'});await h.flush()
 const upload=h.find(n=>n.type==='input'&&n.props.type==='file').props.onChange
 upload({target:{files:[new Blob(['photo'],{type:'image/png'})],value:''}});await h.flush()
 upload({target:{files:[new Blob(['photo'],{type:'image/png'})],value:''}});await h.flush()
 assert.equal(h.calls.filter(c=>c.name==='upload').length,1)
 assert.ok(h.find(n=>n.props?.role==='alert'&&String(n.props.children).includes('being discarded')))
 assert.equal(button(h,'Save Draft'),undefined);assert.equal(button(h,'Submit'),undefined);assert.ok(button(h,'Discard Draft'))
 assert.equal(h.calls.filter(c=>c.name==='attach_checklist_evidence').length,0)
 assert.equal(h.calls.filter(c=>c.name==='discard-checklist-draft').length,0)
 await button(h,'Discard Draft').props.onClick();await h.flush()
 assert.equal(h.calls.filter(c=>c.name==='discard-checklist-draft').length,1);assert.equal(h.calls.filter(c=>c.name==='closed').length,1);h.unmount()
})
test('stale photo/signature saves and attachment registration failures are handled without recreating records',async()=>{
 for(const kind of ['photo','signature']){
  const h=form({templateData:libraryTemplate,saveError:{code:'P0002',message:'query returned no rows'},liveStatus:null});await h.flush()
  const blob=new Blob(['synthetic'],{type:'image/png'})
  if(kind==='photo')h.find(n=>n.type==='input'&&n.props.type==='file').props.onChange({target:{files:[blob],value:''}})
  else await h.find(n=>typeof n.props?.onDirty==='function').props.onSave(blob)
  await h.flush();assert.deepEqual(h.calls.map(c=>c.name),['save_checklist','read_draft_status'])
  assert.ok(h.find(n=>n.props?.role==='alert'&&String(n.props.children).includes('Uploads are no longer allowed.')));h.unmount()
 }
 const h=form({templateData:libraryTemplate,attachError:{code:'P0002',message:'query returned no rows'},liveStatus:null});await h.flush()
 h.find(n=>n.type==='input'&&n.props.type==='file').props.onChange({target:{files:[new Blob(['photo'],{type:'image/png'})],value:''}});await h.flush()
 assert.equal(h.calls.filter(c=>c.name==='attach_checklist_evidence').length,1)
 assert.equal(h.all(n=>Array.isArray(n.props?.files)&&n.props.files.length>0).length,0);h.unmount()
})
test('unknown Storage errors, still-editable drafts and failed state reads keep the original error',async()=>{
 for(const config of [
  {uploadError:{status:500,message:'Unexpected backend failure'},liveStatus:null},
  {uploadError:{status:500,message:'database error, code: P0001'},liveStatus:'draft'},
  {uploadError:{status:500,message:'database error, code: P0001'},statusReadFail:true},
 ]){
  const h=form({...config,templateData:libraryTemplate});await h.flush()
  h.find(n=>n.type==='input'&&n.props.type==='file').props.onChange({target:{files:[new Blob(['photo'],{type:'image/png'})],value:''}});await h.flush()
  assert.ok(h.find(n=>n.props?.role==='alert'&&String(n.props.children).startsWith(config.uploadError.message)))
  assert.ok(button(h,'Save Draft'));assert.equal(h.calls.filter(c=>c.name==='upload').length,1)
  assert.equal(h.calls.filter(c=>c.name==='attach_checklist_evidence').length,0);h.unmount()
 }
})

test('availability does not auto-create drafts; Store reviews only assigned-site submissions',async()=>{
 for(const role of ['admin','store']) {
  const Review = () => null
  const calls=[],records=[{id:'historic',location_id:'site',template_key:'midday',period_date:'2026-11-02',status:'submitted',is_pilot:true,manager_name:'Fictional Manager',submitted_at:'2026-11-02T12:00:00Z',template_snapshot:{name:'Mid-Day Checklist',timezone:'America/New_York'}}]
  records.push({ ...records[0], id:'other-site', location_id:'other-site' },
    { ...records[0], id:'other-draft', status:'draft', template_key:'opening' })
  const h=locationHelpHarness('pages/ManagerChecklists',{
   ChecklistAccessForm:()=>null,ChecklistQrAdmin:()=>null,ChecklistOpenWork:()=>null,ChecklistSubmissionReview:Review,
   useAuth:()=>({user:{id:actor},profile:{role,is_active:true},locations:[{id:'site',site_code:'Fictional Site',timezone:'America/New_York'}]}),
   supabase:{from(name){calls.push(name);return {select(){return this},in(){return this},gte(){return this},lte(){return this},eq(){return this},order(){return this},then(resolve){return Promise.resolve({data:name==='checklist_templates'?checklistTemplates:records}).then(resolve)}}},async rpc(name,args){calls.push(name);if (name === 'checklist_occurrence_status') return {data:{weekly_periods:legacyWeeklyPeriods(args),occurrences:[]}};if(name==='checklist_weekly_periods')return {data:legacyWeeklyPeriods(args)};assert.equal(name,'configuration_capabilities','Availability must not create drafts');return {data:{can_edit_templates:false}}}},
   checklistPeriod,completionStatus:(t,d,rows)=>rows.some(r=>r.template_key===t.key)?'Submitted':'Available',localChecklistDate:()=> '2026-11-02',checklistTimestamp,
   Link:()=>null,NavBar:()=>null,ChecklistForm:()=>null,ChecklistAdmin:()=>null,
  })
  await h.flush()
  assert.equal(h.all(n=>n.type==='section').length,4)
  assert.equal(calls.includes('checklist_pilot_access'),false)
  assert.equal(calls.includes('save_checklist'),false)
  const review = h.find(n=>n.type===Review)
  assert.ok(review)
  assert.deepEqual(review.props.records.map(record=>record.id), role==='admin' ? ['historic','other-site','other-draft'] : ['historic'])
  assert.ok(h.find(n=>n.type==='button'&&n.props.children==='View submission'))
  assert.equal(h.all(n=>n.type==='button'&&String(n.props.children).includes('pilot access')).length,0)
  if(role==='admin') {
   await review.props.onOpen(review.props.records[0]);h.render()
   assert.equal(h.find(n=>n.props?.initial?.id==='historic').props.initial.is_pilot,true)
  }
  h.unmount()
 }
})
test('direct checklist page denies inactive, deleted, unknown and unauthenticated accounts without querying',async()=>{
 for(const profile of [{role:'store',is_active:false},{role:'admin',is_active:true,deleted_at:'2026-11-01'},{role:'unknown',is_active:true},null]) {
  const h=locationHelpHarness('pages/ManagerChecklists',{
   ChecklistAccessForm:()=>null,ChecklistQrAdmin:()=>null,ChecklistOpenWork:()=>null,
   useAuth:()=>({user:profile?{id:actor}:null,profile,locations:[]}),supabase:{from(){throw new Error('Denied account queried database')}},
   localChecklistDate:()=>'',Link:()=>null,NavBar:()=>null,ChecklistForm:()=>null,ChecklistAdmin:()=>null,
  })
  await h.flush();assert.equal(h.find(n=>n.props?.role==='alert').props.children,'Active checklist account required.');h.unmount()
 }
})
test('checklist configuration links to Administration for Admin only, with the selected site', async () => {
 for (const [role, managerPreview, allowed] of [['admin', false, true], ['store', false, false], ['admin', true, false]]) {
  const calls = []
  const h = locationHelpHarness('pages/ManagerChecklists', {
   useAuth: () => ({ user: { id: actor }, profile: { role, is_active: true }, managerPreview, locations: [{ id: 'site', site_code: 'Fictional', timezone: 'America/New_York' }] }),
   supabase: {
    async rpc(name, args) { calls.push(name); if (name === 'checklist_occurrence_status') return {data:{weekly_periods:legacyWeeklyPeriods(args),occurrences:[]}};assert.equal(name, 'checklist_weekly_periods'); return { data: legacyWeeklyPeriods(args) } },
    from(name) { return { select() { return this }, in() { return this }, gte() { return this }, lte() { return this }, eq() { return this }, order() { return this }, then(resolve) { return Promise.resolve({ data: name === 'checklist_templates' ? checklistTemplates : [] }).then(resolve) } } },
   },
   checklistPeriod, completionStatus: () => 'Available', localChecklistDate: () => '2026-11-02', checklistTimestamp,
   Link: () => null, NavBar: () => null, ChecklistForm: () => null, ChecklistOpenWork: () => null,
  })
  await h.flush()
  assert.equal(!!h.find(node => node.props?.to === '/admin?category=checklists&site=site'), allowed)
  const expectedRpc = role === 'store' ? 'checklist_occurrence_status' : 'checklist_weekly_periods'
  assert.ok(calls.includes(expectedRpc))
  assert.ok(calls.every(name => name === expectedRpc))
  h.unmount()
 }
})

const pmClean = () => Object.fromEntries(pm.definition.filter(i=>!i.condition).map(i=>[i.id,{value:i.options.find(v=>!i.failure_values.includes(v))}]))
const textContent = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(textContent).join('') : node?.props ? textContent(node.props.children) : ''
test('PM mobile form shows 62 main items and one employee signature',async()=>{
 const h=form({templateData:pm});await h.flush()
 assert.equal(h.all(n=>n.type==='input'&&n.props.type==='checkbox').length,62)
 assert.equal(h.all(n=>n.type==='fieldset').length,62)
 assert.equal(h.all(n=>typeof n.props?.onDirty==='function').length,1)
 assert.ok(h.find(n=>n.props?.['aria-label']==='Checklist completed by:'))
 assert.ok(h.find(n=>n.props?.['aria-label']==='Final employee signature'))
 assert.equal(h.all(n=>n.type==='input'&&n.props.type==='file').length,0)
 assert.equal(h.all(n=>n.type==='h3').length,8)
 const legends=h.all(n=>n.type==='legend').map(textContent)
 assert.ok(legends.some(s=>s.startsWith('14. Pit/Trench')))
 assert.ok(legends.some(s=>s.startsWith('26. Do the blowers')))
 assert.equal(legends.some(s=>s.startsWith('25.')),false)
 assert.ok(legends.some(s=>s.includes('Check pump levels! If the level is low add')))
 assert.ok(h.all(n=>n.type==='p').some(n=>textContent(n).includes('reach out to your AM')))
 assert.ok(button(h,'Save Draft'));assert.ok(button(h,'Discard Draft'))
 h.unmount()
})
test('PM UI displays each conditional question only for the original trigger; inactive answers survive draft saves',async()=>{
 const h=form({templateData:pm});await h.flush()
 for(const follow of pm.definition.filter(i=>i.condition)) {
  h.find(n=>n.type==='input'&&n.props.name===follow.condition.item_id&&n.props.value===follow.condition.value).props.onChange();h.render()
  const control=follow.type==='text'?h.find(n=>n.props?.['aria-label']===`Written response ${follow.id}`):h.find(n=>n.type==='input'&&n.props.name===follow.id&&n.props.value==='Completed')
  assert.ok(control)
  control.props.onChange(follow.type==='text'?{target:{value:'Fictional follow-up details'}}:undefined)
  h.find(n=>n.type==='input'&&n.props.name===follow.condition.item_id&&n.props.value!==follow.condition.value).props.onChange();h.render()
  assert.equal(h.find(n=>n.props?.['aria-label']===`Written response ${follow.id}`),undefined)
  assert.equal(h.find(n=>n.type==='input'&&n.props.name===follow.id),undefined)
 }
 await button(h,'Save Draft').props.onClick();await h.flush()
 assert.equal(Object.keys(h.saved[0].answers).length,36)
 h.unmount()
})
test('PM legacy snapshot has only one signature pad and unsaved drawing protects Submit',async()=>{
 const h=form({templateData:pm});await h.flush()
 const pads=h.all(n=>typeof n.props?.onDirty==='function')
 assert.equal(pads.length,1)
 pads[0].props.onDirty(true);h.render()
 assert.equal(button(h,'Submit').props.disabled,true)
 pads[0].props.onDirty(false);h.render();assert.equal(button(h,'Submit').props.disabled,false)
 for(const pad of h.all(n=>typeof n.props?.onDirty==='function')) await pad.props.onSave(new Blob(['fictional-signature'],{type:'image/png'}))
 await h.flush()
 assert.deepEqual(h.calls.filter(c=>c.name==='attach_checklist_evidence').map(c=>[c.args.p_kind,c.args.p_item]),[['signature',null]])
 h.unmount()
})
test('PM restored draft can submit with inactive branches unanswered and only the final signature',async()=>{
 const files=[...pm.definition.filter(i=>i.photo_required).map(i=>({id:i.id,kind:'photo',item_id:i.id})),{id:'c',kind:'signature',item_id:null}]
 const h=form({templateData:pm,cached:{answers:pmClean(),name:'Fictional Manager'},evidenceFiles:files});await h.flush()
 button(h,'Restore unsaved answers').props.onClick();h.render()
 await button(h,'Submit').props.onClick();await h.flush()
 assert.equal(h.calls.find(c=>c.name==='save_checklist').args.p_submit,true)
 assert.equal(button(h,'Save Draft'),undefined);assert.equal(button(h,'Discard Draft'),undefined)
 const links=h.all(n=>Array.isArray(n.props?.files)&&n.props.files.some(f=>f.kind==='signature'))
 assert.deepEqual(links.flatMap(n=>n.props.files.map(f=>f.id)),['c'])
 assert.equal(h.all(n=>typeof n.props?.onDirty==='function').length,0)
 const containsSignatureLink = node => Array.isArray(node) ? node.some(containsSignatureLink) : !!node?.props && (node.props.files?.some(f=>f.kind==='signature') || containsSignatureLink(node.props.children))
 assert.ok(h.all(n=>n.type==='fieldset').every(n=>!containsSignatureLink(n)))
 h.unmount()
})
test('PM remains fifth after Weekly Manager Administrative regardless of database order',async()=>{
 const client={async rpc(name,args){if (name === 'checklist_occurrence_status') return {data:{weekly_periods:legacyWeeklyPeriods(args),occurrences:[]}};assert.equal(name,'checklist_weekly_periods');return {data:legacyWeeklyPeriods(args)}},from(name){return {select(){return this},in(){return this},gte(){return this},lte(){return this},eq(){return this},order(){return this},then(resolve){return Promise.resolve({data:name==='checklist_templates'?[pm,...checklistTemplates.slice().reverse()]:[]}).then(resolve)}}}}
 const h=locationHelpHarness('pages/ManagerChecklists',{
   ChecklistAccessForm:()=>null,ChecklistQrAdmin:()=>null,ChecklistOpenWork:()=>null,
  useAuth:()=>({user:{id:actor},profile:{role:'store',is_active:true},locations:[{id:'site',timezone:'America/New_York'}]}),supabase:client,
  checklistPeriod,completionStatus:()=> 'Available',localChecklistDate:()=> '2026-11-09',checklistTimestamp,
  Link:()=>null,NavBar:()=>null,ChecklistForm:()=>null,ChecklistAdmin:()=>null,
 })
 await h.flush();assert.deepEqual(h.all(n=>n.type==='section'&&n.props['data-status']).map(card=>card.props.children[0].props.children[0].props.children),[...checklistTemplates,pm].map(t=>t.name));h.unmount()
})


test('Store completion uses shared status on return without opening another owner’s submission', async () => {
  const day = '2026-11-30'
  const templates = [...checklistTemplates, pm]
  const events = new Map()
  let saved = false
  let failing = false
  const client = {
    from(table) {
      return { select(){return this},in(){return this},gte(){return this},lte(){return this},eq(){return this},order(){return this},
        then(resolve){return Promise.resolve({data:table==='checklist_templates'?templates:[]}).then(resolve)} }
    },
    async rpc(name, args) {
      assert.equal(name, 'checklist_occurrence_status')
      assert.equal(args.p_location, 'site')
      if (failing) return { error: { message: 'Offline' } }
      return { data: { weekly_periods: legacyWeeklyPeriods(args), occurrences: saved
        ? ['opening','midday','closing','weekly','weekly_pm'].map(template_key => ({ template_key, period_date: day, status:'submitted' })) : [] } }
    },
  }
  const h=locationHelpHarness('pages/ManagerChecklists',{
    useAuth:()=>({user:{id:actor},profile:{role:'store',is_active:true},locations:[{id:'site',timezone:'America/Chicago'}]}),
    supabase:client,checklistPeriod,localChecklistDate:()=>day,NavBar:()=>null,Link:()=>null,ChecklistOpenWork:()=>null,ChecklistAccessForm:()=>null,
    window:{addEventListener:(type,fn)=>events.set(type,fn),removeEventListener:type=>events.delete(type)},
    document:{visibilityState:'visible',addEventListener(){},removeEventListener(){}},
  })
  await h.flush()
  assert.equal(h.all(n=>n.props['data-status']==='available').length,5)
  saved=true
  events.get('focus')()
  await h.flush()
  assert.equal(h.all(n=>n.props['data-status']==='submitted').length,5)
  assert.equal(h.all(n=>n.type==='button'&&n.props.children==='View submission').length,0)
  assert.equal(h.all(n=>n.type==='button'&&n.props.children==='Start checklist').length,0)
  failing=true
  events.get('focus')()
  await h.flush()
  assert.equal(h.all(n=>n.props['data-status']==='unknown').length,5)
  assert.ok(h.all(n=>n.type==='button'&&n.props.children==='Start checklist').every(n=>n.props.disabled))
  h.unmount()
})

test('both Back to Checklists buttons use the same unsaved-change guard', async () => {
 for (const index of [0, 1]) {
  const h = form({ backToChecklists: true, cancelNavigation: true })
  await h.flush()
  h.find(n => n.type === 'input' && n.props.value === 'No').props.onChange()
  const buttons = h.all(n => n.type === 'button' && n.props.children === '← Back to Checklists')
  assert.equal(buttons.length, 2)
  buttons[index].props.onClick()
  assert.equal(h.calls.length, 0)
  h.browser.confirm = () => true
  buttons[index].props.onClick()
  assert.deepEqual(h.calls, [{ name: 'closed' }])
  h.unmount()
 }
})

test('AM compliance offers photo review separately from editing submitted records', async () => {
  const file = {id:'file', kind:'photo', item_id:'midday-1', object_path:'draft/file.png'}
  for (const [options, allowed] of [
    [{previewReadOnly:true,reviewSubmittedPhotos:true}, true],
    [{previewReadOnly:true,reviewSubmittedPhotos:true,submitted:false}, false],
    [{previewReadOnly:true,admin:true}, false], [{admin:true},true], [{},false],
  ]) {
    const h = form({submitted:true, evidenceFiles:[file], ...options})
    await h.flush()
    const links = h.find(n => n.props?.files?.some(f => f.id === file.id))
    assert.equal(!!links.props.canFlag, allowed)
    assert.ok(!button(h,'Save Draft') || button(h,'Save Draft').props.disabled)
    assert.equal(h.find(n=>n.type==='fieldset').props.disabled,true)
    const panel = {open:false,querySelector:()=>null,scrollIntoView(){}}
    await links.props.onOpen(file, panel)
    const shortcut = button(h,'Flag for meeting review')
    assert.equal(!!shortcut,allowed)
    shortcut?.props.onClick()
    assert.equal(panel.open, allowed)
    h.unmount()
  }
})

test('Open record and photos passes review permission only to active leaders outside Manager View', async () => {
  const row = {id:'submission',location_id:'site',template_key:'opening',period_date:'2026-12-14',can_open:true,submitted_at:'2026-12-14'}
  const ChecklistForm = () => null
  for (const [role,managerPreview,allowed] of [['admin',false,true],['admin',true,false],['store',false,false]]) {
    const h = locationHelpHarness('leadership/AreaComplianceEvidence',{
      ChecklistForm,control:'',timeLabel:()=>'',shiftDate:()=>'',readCompliance:async()=>[row],
      useAuth:()=>({user:{id:actor},profile:{id:actor,role,is_active:true},managerPreview}),
      supabase:{from:()=>({select:()=>({eq:()=>({single:async()=>({data:row})})})})},
    },{source:'shifts',assignment:{id:'am'},sites:[{id:'site'}],cadence:'daily',period:row.period_date},'Checklists')
    await h.flush()
    await button(h,'Open record and photos').props.onClick()
    const props=h.find(n=>n.type===ChecklistForm).props
    assert.equal(props.previewReadOnly,true)
    assert.equal(props.reviewSubmittedPhotos,allowed)
    h.unmount()
  }
})

for (const templateKey of ['opening','midday','closing','weekly']) test('Save photo flag confirms the review destination for ' + templateKey, async () => {
  const calls = []
  const h = locationHelpHarness('leadership/FridayPhotoReview', {
    withViewWrite: fn => fn(), supabase: {rpc: async (name,args) => { calls.push([name,args]); return {error:null} }},
  }, {file:{id:'selected-photo'},templateKey}, 'FlagChecklistPhoto')
  h.find(n=>n.type==='select').props.onChange({target:{value:'quality'}})
  h.find(n=>n.type==='textarea').props.onChange({target:{value:'Retake in daylight'}})
  await button(h,'Save photo flag').props.onClick()
  assert.deepEqual(calls,[['set_friday_photo_flag',{p_attachment:'selected-photo',p_reason:'quality',p_notes:'Retake in daylight',p_addressed:null}]])
  assert.equal(h.find(n=>n.props?.role==='status').props.children,templateKey === 'weekly'
    ? 'Flag saved for market and GM meeting review.' : 'Flag saved for the next Market meeting only.')
  h.unmount()
})

test('review opens one preview at the selected question or weekly section, never below the final signature', async () => {
  for (const [key, ids] of [['midday', ['midday-1', 'midday-2']], ['weekly', ['weekly-9']]]) {
    const templateData = checklistTemplates.find(t => t.key === key)
    const evidenceFiles = ids.map(item_id => ({ id: item_id, item_id, kind: 'photo', object_path: 'draft/file.png' }))
    const h = form({ submitted: true, templateData, evidenceFiles })
    await h.flush()
    for (const file of evidenceFiles) {
      const hasFile = node => node?.props?.files?.includes(file)
      await h.find(hasFile).props.onOpen(file)
      const figure = h.find(node => node.type === 'figure')
      assert.ok(figure)
      assert.equal(h.all(node => node.type === 'img').length, 1)
      assert.ok(h.find(node => node.type === 'div' && Array.isArray(node.props?.children) &&
        hasFile(node.props.children[0]) && node.props.children[1]?.type === 'figure'))
      if (key === 'weekly') {
        assert.ok(h.find(node => node.type === 'div' && textContent(node).startsWith('Communications Board') &&
          textContent(node).includes('Close evidence')))
      }
    }
    button(h, 'Close evidence').props.onClick()
    assert.equal(h.find(node => node.type === 'figure'), undefined)
    assert.equal(h.revoked.length, ids.length)
    h.unmount()
  }
})

test('Weekly PM review retains archived item signatures without asking for new ones',async()=>{
 const evidenceFiles=['weekly-pm-tunnel-27','weekly-pm-booster-1',null].map((item_id,i)=>({id:String(i),kind:'signature',item_id}))
 const h=form({templateData:pm,submitted:true,evidenceFiles});await h.flush()
 assert.deepEqual(h.all(n=>Array.isArray(n.props?.files)).flatMap(n=>n.props.files.map(f=>f.id)),['0','1','2'])
 assert.equal(h.all(n=>typeof n.props?.onDirty==='function').length,0)
 h.unmount()
})

test('Weekly PM review keeps one signature and offers a reason for returning a repair',async()=>{
 const prompt={id:'repair-test',completion_id:'test',section:'Verify completed repairs',text:'Pump?',type:'yesno',options:['Confirm and close','Still needs repair'],failure_values:['Still needs repair']}
 const h=form({templateData:{...pm,definition:[prompt],open_repairs:[{items:['motor'],status:'Open',sources:'Motor'}]}})
 await h.flush()
 assert.equal(h.all(n=>typeof n.props?.onDirty==='function').length,1)
 assert.equal(h.all(n=>n.type==='input'&&n.props.type==='checkbox').length,0)
 assert.ok(h.find(n=>n.type==='input'&&n.props.value==='Confirm and close'))
 h.find(n=>n.type==='input'&&n.props.value==='Still needs repair').props.onChange()
 h.render()
 assert.ok(h.find(n=>n.type==='textarea'))
 h.unmount()
})

test('Weekly PM announces automatic service only while a pass/fail answer is failing',async()=>{
  for(const options of [['Pass','Fail'],['Passed','Failed']]){
    const item={id:'test-motor',section:'Equipment',type:'passfail',text:'Inspect motor',options,failure_values:[options[1]]}
    const h=form({templateData:{...pm,definition:[item]}})
    await h.flush()
    const choose=value=>h.find(n=>n.type==='input' && n.props.value===value).props.onChange()
    const warning=()=>h.find(n=>n.props.role==='status' && String(n.props.children).includes('automatically sends'))
    choose(options[1])
    assert.ok(warning())
    assert.equal(h.all(n=>n.type==='input' && n.props.type==='checkbox').length,0)
    choose(options[0])
    assert.equal(warning(),undefined)
    assert.equal(h.find(n=>n.type==='input' && n.props.type==='checkbox').props.checked,false)
    h.unmount()
  }
})

test('weekly items accept independent notes and optional photos without relaxing required answers',async()=>{
 for(const weekly of [checklistTemplates.find(t=>t.key==='weekly'),pm]){
  const h=form({templateData:weekly});await h.flush()
  const active=weekly.definition.filter(i=>!i.condition)
  assert.equal(h.all(n=>n.type==='button'&&['Add note','Add note or photo'].includes(n.props.children)).length,active.length)
  const item=active.find(i=>!i.photo_required)
  button(h,'Add note or photo').props.onClick()
  const note=h.find(n=>n.type==='textarea'&&n.props.rows===2)
  note.props.onChange({target:{value:'Check again on Friday'}})
  assert.ok(h.find(n=>n.props?.['aria-label']==='Choose photo from library '+item.id))
  assert.ok(h.find(n=>n.props?.itemId===item.id && n.props.onCapture))
  assert.ok(!textContent(h.render()).includes('0 photos required'))
  button(h,'Hide options').props.onClick()
  assert.match(textContent(h.render()),/Check again on Friday/)
  await button(h,'Save Draft').props.onClick();await h.flush()
  const answer=h.saved[0].answers[item.id]
  assert.deepEqual(answer,{value:'',note:'Check again on Friday'})
  assert.ok(validateChecklist([item],{[item.id]:answer})[item.id])
  h.unmount()
  const review=form({templateData:weekly,submitted:true});await review.flush()
  assert.equal(button(review,'Add note or photo'),undefined)
  review.unmount()
 }
 const h=form();await h.flush()
 assert.equal(button(h,'Add note or photo'),undefined)
 h.unmount()
})
