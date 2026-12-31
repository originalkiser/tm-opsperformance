import { currentAudit, managementAudits, managementAuditUrl, managementAuditScore, managementAuditScoreText } from '../src/utils/managementAudits.js'
import { legacyWeeklyPeriods } from './helpers/weeklyDeadlineFixture.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { checklistTemplates } from '../src/utils/checklistTemplates.js'
import { checklistPeriod, weeklyPeriodStart, validateChecklist, isChecklistItemActive, checklistTimestamp, validateEvidence } from '../src/utils/checklistRules.js'
const sql=readFileSync(new URL('../supabase/migrations/20261112222936_management_audits.sql',import.meta.url),'utf8')
const audits=[...sql.matchAll(/values \('([^']+)','([^']+)','([^']+)',\$audit\$(.*?)\$audit\$::jsonb\)/gs)].map(m=>({key:m[1],name:m[2],cadence:m[3],definition:JSON.parse(m[4])}))
const text=n=>Array.isArray(n)?n.map(text).join(''):typeof n==='object'&&n?n.props?text(n.props.children):'':String(n??'')
const fill=t=>Object.fromEntries(t.definition.filter(i=>i.required!==false&&!i.condition).map(i=>[i.id,{value:i.type==='text'?'Fictional response':i.options[0]}]))
const evidence=t=>[{id:'signature',kind:'signature',item_id:null},...t.definition.filter(i=>i.photo_required).map(i=>({id:i.id,kind:'photo',item_id:i.id}))]
test('monthly/quarterly browser periods normalize calendar dates and reject invalid dates',()=>{
 for(const [date,month,quarter]of [['2026-11-12','2026-11-01','2026-10-01'],['2026-01-01','2026-01-01','2026-01-01'],['2026-04-30','2026-04-01','2026-04-01'],['2028-02-29','2028-02-01','2028-01-01'],['2026-12-31','2026-12-01','2026-10-01']]){
 assert.equal(checklistPeriod(audits[0],date),month);assert.equal(checklistPeriod(audits[1],date),quarter)
 }
 assert.throws(()=>checklistPeriod(audits[0],'2026-02-30'),/Invalid checklist date/)
})
test('approved optional comments do not block submission; Failed activates required source follow-ups without extra explanations',()=>{
 assert.equal(audits.length,2)
 for(const t of audits){const answers=fill(t),files=evidence(t);assert.deepEqual(validateChecklist(t.definition,answers,files,'Fictional Auditor',true),{})
 for(const follow of t.definition.filter(i=>i.condition)){
 assert.equal(isChecklistItemActive(follow,answers),false);answers[follow.condition.item_id]={value:'Failed'};assert.equal(isChecklistItemActive(follow,answers),true)
 const errors=validateChecklist(t.definition,answers,files,'Fictional Auditor',true);assert.ok(errors[follow.id]);assert.equal(errors[follow.condition.item_id],undefined)
 answers[follow.id]={value:'Fictional corrective issue'}
 }
 assert.deepEqual(validateChecklist(t.definition,answers,files,'Fictional Auditor',true),{})
 assert.ok(validateChecklist(t.definition,answers,[], 'Fictional Auditor',true)._signature)
 assert.equal(validateChecklist(t.definition,answers,files,'',true)._name,'Enter your full auditor name.')
 }
})
function page(excluded=false){
 const calls=[],records=audits.map(t=>({id:t.key,template_key:t.key,location_id:'site',period_date:checklistPeriod(t,'2026-11-12'),status:'draft',template_snapshot:{...t,timezone:'America/New_York'},manager_name:'Fictional',updated_at:'2026-11-12T12:00:00Z'}))
 const templates=[...checklistTemplates,{key:'weekly_pm',name:'Weekly Preventive Maintenance Checklist',cadence:'weekly'},...audits]
 const client={from(name){const q={name,keys:null,start:null};calls.push(q);return {select(){return this},in(k,v){q.keys=v;return this},gte(k,v){q.start=v;return this},lte(){return this},eq(){return this},order(){return this},then(resolve){return Promise.resolve({data:name==='checklist_templates'?templates:records.filter(r=>q.keys?.includes(r.template_key))}).then(resolve)}}},async rpc(name,args){if(name==='checklist_weekly_periods')return {data:legacyWeeklyPeriods(args)};assert.equal(name,'configuration_capabilities','Page must not auto-create audits');return {data:{can_edit_templates:false}}}}
 const h=locationHelpHarness('pages/ManagerChecklists',{useAuth:()=>({user:{id:'auditor'},profile:{role:'admin',is_active:true},locations:[{id:'site',site_code:'QA Fictional',timezone:'America/New_York',exclude_from_reporting:excluded}]}),supabase:client,checklistPeriod,completionStatus:()=> 'Available',localChecklistDate:()=> '2026-11-12',checklistTimestamp,NavBar:()=>null,Link:()=>null,ChecklistAccessForm:()=>null,ChecklistQrAdmin:()=>null,ChecklistOpenWork:()=>null,ChecklistAdmin:()=>null})
 return {...h,calls}
}
test('authenticated audits have their own group and query period; original three daily/two weekly cards remain separate',async()=>{
 const h=page();await h.flush()
 const groups=h.all(n=>n.props?.role==='group');assert.deepEqual(groups.map(g=>g.props['aria-label']),['Daily checklists','Weekly checklists','Management Audits'])
 assert.equal((text(groups[0]).match(/Checklist/g)||[]).length,3);assert.ok(text(groups[1]).includes('Weekly Manager Administrative Checklist'));assert.ok(text(groups[1]).includes('Weekly Preventive Maintenance Checklist'))
 assert.ok(text(groups[2]).includes('Monthly Site Assessment'));assert.ok(text(groups[2]).includes('Quarterly Safety Audit'))
 assert.ok(h.calls.some(q=>q.keys?.includes('monthly_site_assessment')&&q.start==='2026-10-01'))
 assert.ok(h.calls.some(q=>q.keys?.includes('opening')&&q.start==='2026-11-09'))
 assert.equal(h.all(n=>n.props?.['aria-label']==='Management audit submission review').length,1);h.unmount()
})
test('excluded location has no management-audit start cards',async()=>{const h=page(true);await h.flush();assert.equal(h.all(n=>n.props?.['aria-label']==='Management Audits').length,0);h.unmount()})
test('audit form preserves sections/wording, labels optional comments and uses an auditor signature/name',async()=>{
 for(const template of audits){const row={id:template.key,template_key:template.key,created_by:'auditor',status:'draft',revision:1,updated_at:'2026-11-12T12:00:00Z',answers:fill(template),manager_name:'Fictional Auditor',period_date:checklistPeriod(template,'2026-11-12'),template_snapshot:{...template,timezone:'America/New_York'}}
 const capabilities={can_edit:true,can_upload:true},transport={async load(){return {row,capabilities,evidence:evidence(template)}}}
 const h=locationHelpHarness('components/ChecklistForm',{supabase:{},validateChecklist,validateEvidence,checklistTimestamp,isChecklistItemActive,ChecklistSignature:()=>null,sessionStorage:{getItem(){return null},setItem(){},removeItem(){}},window:{history:{state:{}},location:{href:'https://fictional.invalid/#/checklists'},addEventListener(){},removeEventListener(){},confirm(){return true}},document:{addEventListener(){},removeEventListener(){}},AbortController,setTimeout,clearTimeout,URL},{initial:row,user:{id:'auditor'},transport,onClose(){},onSaved(){}})
 await h.flush();assert.ok(h.find(n=>n.props?.['aria-label']==='Auditor full name'));assert.ok(h.find(n=>n.props?.label==='Auditor handwritten signature'))
 assert.equal(h.all(n=>n.type==='legend'&&text(n).includes('(optional)')).length,template.definition.filter(i=>i.required===false).length)
 const first=template.definition.find(i=>i.condition);assert.equal(h.find(n=>n.props?.['aria-label']===`Written response ${first.id}`),undefined)
 h.find(n=>n.type==='input'&&n.props.name===first.condition.item_id&&n.props.value==='Failed').props.onChange();await h.flush();assert.ok(h.find(n=>n.props?.['aria-label']===`Written response ${first.id}`));h.unmount()
 }
})
test('optional comments still reject invalid types and over-limit blank input',()=>{
 const t=audits[0],comment=t.definition.find(i=>i.required===false),answers=fill(t),files=evidence(t)
 for(const value of [123,null,' '.repeat(4001)]){answers[comment.id]={value};assert.ok(validateChecklist(t.definition,answers,files,'Fictional',true)[comment.id])}
 answers[comment.id]={value:'   '};assert.deepEqual(validateChecklist(t.definition,answers,files,'Fictional',true),{})
})
test('audit template preview states only source-required evidence without claiming unprinted failure explanations',async()=>{
 const h=locationHelpHarness('components/ChecklistTemplatePreview',{}, {name:audits[0].name,definition:audits[0].definition})
 await h.flush()
 const copy=h.all(n=>n.type==='p').map(text).join('\n');assert.ok(copy.includes('All conditional follow-ups'));assert.equal(copy.includes('Failed/incomplete answers always require explanations.'),false);h.unmount()
})

test('audit N/A is optional only when enabled; Failed still requires its follow-up and signature', () => {
 const choice = { id: 'q', type: 'passfail', options: ['Passed', 'Failed'], na_allowed: true, failure_values: ['Failed'], critical: true, photo_required: true }
 const followup = { id: 'follow', type: 'text', failure_values: [], condition: { item_id: 'q', value: 'Failed' } }
 const na = { q: { value: 'N/A' } }
 const files = [{ id: 'signature', kind: 'signature', item_id: null }, { id: 'photo', kind: 'photo', item_id: 'q' }]
 assert.deepEqual(validateChecklist([choice, followup], na, files, 'Auditor', true), {})
 assert.deepEqual(validateChecklist([choice], na, files, 'Manager'), {})
 assert.match(validateChecklist([{ ...choice, na_allowed: false }], na, files, 'Auditor', true)[choice.id], /Choose/)
 assert.match(validateChecklist([choice, followup], na, [], 'Auditor', true)[choice.id], /photo/)
 const failed = validateChecklist([choice, followup], { q: { value: 'Failed' } }, [], 'Auditor', true)
 assert.match(failed.q, /explanation/)
 assert.ok(failed.follow && failed._signature)
})

test('audit scores use immutable saved choices and ignore unanswered, inactive, and written responses', () => {
 const item = id => ({ id, type: 'passfail', options: ['Passed', 'Failed'], na_allowed: true })
 const row = {
  status: 'submitted', template_key: 'monthly_site_assessment',
  template_snapshot: { definition: ['pass', 'fail', 'na', 'blank'].map(item).concat(
   { ...item('inactive'), condition: { item_id: 'pass', value: 'Failed' } },
   { id: 'comment', type: 'text', options: [] }) },
  answers: { pass: { value: 'Passed' }, fail: { value: 'Failed' }, na: { value: 'N/A' },
   inactive: { value: 'Passed' }, comment: { value: 'Passed' }, removed: { value: 'Passed' } },
 }
 assert.deepEqual(managementAuditScore(row), { passed: 1, failed: 1, na: 1, percentage: '50.0' })
 assert.deepEqual(managementAuditScore({ ...row, answers: { na: row.answers.na } }), { passed: 0, failed: 0, na: 1, percentage: null })
 assert.equal(managementAuditScore({ ...row, template_key: 'weekly' }), null)
 assert.equal(managementAuditScore({ ...row, working_copy_id: 'correction' }), null)
 assert.equal(managementAuditScore({ ...row, status: 'draft' }), null)
 assert.match(managementAuditScoreText({ ...row, answers: {} }), /Audit score: N\/A/)
})

test('QR destinations are signed-in audit routes with no store grant, location or guest token', () => {
 for (const audit of managementAudits) {
  const url = managementAuditUrl('https://app.invalid/repo/?old=value#/guest-checklists?token=fictional', audit)
  assert.equal(url, 'https://app.invalid/repo/#' + audit.path)
 }
})

test('the audit QR workflow waits for an authorized location and opens only its own audit', async () => {
 for (const audit of managementAudits) {
  const template = audits.find(t => t.key === audit.key)
  const sites = [{ id: 'allowed', site_code: '100', timezone: 'UTC' }, { id: 'excluded', site_code: '200', exclude_from_reporting: true }]
  const calls = [], Form = () => null
  const supabase = {
   from(table) {
    assert.ok(['checklist_templates', 'checklist_submissions'].includes(table))
    const query = { select() { return this }, eq(key, value) { calls.push([table, key, value]); return this },
     async maybeSingle() { return { data: template } },
     then(resolve) { return Promise.resolve({ data: [] }).then(resolve) } }
    return query
   },
   async rpc(name, args) {
    calls.push([name, args])
    if (name === 'checklist_occurrence_status') return { data: { management_audits: true, occurrences: [] } }
    assert.equal(name, 'save_checklist')
    return { data: { id: 'draft', template_key: audit.key, location_id: 'allowed' } }
   },
  }
  const binding = role => ({ useAuth: () => ({ user: role ? { id: 'auditor' } : null, profile: { role, is_active: true }, locations: sites }),
   supabase, checklistPeriod, completionStatus: () => 'Available', localChecklistDate: timezone => timezone ? '2026-11-12' : '',
   Link: () => null, NavBar: () => null, ChecklistAccessForm: Form })
  const h = locationHelpHarness('pages/ManagerChecklists', binding('store'), { audit })
  await h.flush()
  const select = () => h.find(n => n.props['aria-label'] === 'Checklist location')
  const start = () => h.find(n => n.type === 'button' && n.props.children === 'Start audit')
  assert.equal(select().props.value, '')
  assert.equal(h.find(n => n.type === 'option' && n.props.value === 'excluded'), undefined)
  assert.deepEqual(calls, [])
  select().props.onChange({ target: { value: 'excluded' } }); await h.flush()
  assert.equal(start(), undefined)
  assert.deepEqual(calls, [])
  select().props.onChange({ target: { value: 'allowed' } }); await h.flush()
  assert.ok(calls.some(([table, key, value]) => table === 'checklist_submissions' && key === 'template_key' && value === audit.key))
  assert.ok(calls.some(([table, key, value]) => table === 'checklist_submissions' && key === 'location_id' && value === 'allowed'))
  assert.ok(!calls.some(([name]) => name === 'save_checklist'))
  await start().props.onClick(); await h.flush()
  assert.deepEqual(calls.at(-1), ['save_checklist', { p_template: audit.key, p_location: 'allowed', p_date: checklistPeriod(template, '2026-11-12') }])
  assert.equal(h.find(n => n.type === Form).props.initial.template_key, audit.key)
  h.unmount()

  calls.length = 0
  const guest = locationHelpHarness('pages/ManagerChecklists', binding(null), { audit })
  await guest.flush()
  assert.ok(guest.find(n => n.props.role === 'alert'))
  assert.deepEqual(calls, [])
  guest.unmount()
 }
})

function gmPage({occurrences=[], records=[], marker=true, preview=false}={}) {
 const calls=[], Form=()=>null, Review=()=>null
 const templates=[...checklistTemplates,{key:'weekly_pm',name:'Weekly Preventive Maintenance Checklist',cadence:'weekly'},...audits]
 const client={
  from(name){const q={name};calls.push(q);return {select(){return this},eq(k,v){q[k]=v;return this},in(k,v){q.keys=v;return this},gte(){return this},lte(){return this},order(){return this},then(resolve){return Promise.resolve({data:name==='checklist_templates'?templates:records.filter(r=>q.keys?.includes(r.template_key)&&r.location_id===q.location_id)}).then(resolve)}}},
  async rpc(name,args){calls.push({name,args});if(name==='checklist_occurrence_status')return {data:{weekly_periods:legacyWeeklyPeriods(args),occurrences,...(marker?{management_audits:true}:{})}};assert.equal(name,'save_checklist');return {data:{id:'new',template_key:args.p_template,location_id:args.p_location,period_date:args.p_date,status:'draft',created_by:'gm'}}}
 }
 const h=locationHelpHarness('pages/ManagerChecklists',{useAuth:()=>({user:{id:'gm'},profile:{role:'store',is_active:true},managerPreview:preview,locations:[{id:'site',site_code:'1000',timezone:'America/New_York'}]}),supabase:client,checklistPeriod,localChecklistDate:()=> '2026-11-12',ChecklistAccessForm:Form,ChecklistSubmissionReview:Review,ChecklistOpenWork:()=>null,Link:()=>null,NavBar:()=>null})
 return {...h,calls,Form,Review}
}
const card=(h,key)=>h.find(n=>n.type==='section'&&n.props?.['data-status']&&text(n).includes(audits.find(a=>a.key===key).name))
const button=card=>[card.props.children[1]].find(n=>n?.type==='button')
test('active GM starts each official audit using site and calendar period, not a preview or self-assessment',async()=>{
 for(const a of audits){
  const h=gmPage();await h.flush()
  const c=card(h,a.key);assert.equal(c.props['data-status'],'available');assert.equal(button(c).props.children,'Start audit');assert.equal(button(c).props.disabled,false)
  assert.ok(h.calls.filter(q=>q.name==='checklist_submissions').every(q=>q.location_id==='site'))
  await button(c).props.onClick();await h.flush()
  assert.deepEqual(h.calls.at(-1),{name:'save_checklist',args:{p_template:a.key,p_location:'site',p_date:checklistPeriod(a,'2026-11-12')}})
  const form=h.find(n=>n.type===h.Form);assert.equal(form.props.previewReadOnly,false);assert.equal(form.props.initial.created_by,'gm');h.unmount()
 }
})
test('GM sees shared AM draft and submitted status without answers or a duplicate start',async()=>{
 const h=gmPage({occurrences:audits.map((a,i)=>({template_key:a.key,period_date:checklistPeriod(a,'2026-11-12'),status:i?'submitted':'draft',submitted_at:i?'2026-11-12T18:00:00Z':null,timezone:'America/Chicago'}))});await h.flush()
 const month=card(h,audits[0].key),quarter=card(h,audits[1].key)
 assert.equal(month.props['data-status'],'draft');assert.match(text(month),/already in progress/);assert.equal(button(month),undefined)
 assert.match(text(quarter),/Submitted Nov 12, 2026, 12:00:00 PM CST/)
 assert.doesNotMatch(text(month),/Submitted/)
 assert.equal(quarter.props['data-status'],'submitted');assert.match(text(quarter),/Completed for this location/);assert.equal(button(quarter),undefined)
 assert.equal(h.find(n=>n.props?.['aria-label']==='Management audit submission review'),undefined)
 assert.ok(!h.calls.some(q=>q.name==='save_checklist'));h.unmount()
})
test('GM resumes own draft and can open own submitted audit; manager preview stays write-free',async()=>{
 const records=audits.map((a,i)=>({id:a.key,created_by:'gm',template_key:a.key,location_id:'site',period_date:checklistPeriod(a,'2026-11-12'),status:i?'submitted':'draft'}))
 const h=gmPage({records,occurrences:records});await h.flush()
 assert.equal(button(card(h,audits[0].key)).props.children,'Resume draft')
 assert.equal(button(card(h,audits[1].key)).props.children,'View submission')
 assert.deepEqual(h.find(n=>n.type===h.Review&&n.props.showAuditScores).props.records,[records[1]])
 await button(card(h,audits[0].key)).props.onClick();await h.flush()
 assert.equal(h.find(n=>n.type===h.Form).props.initial.id,records[0].id)
 assert.ok(!h.calls.some(q=>q.name==='save_checklist'));h.unmount()
 const preview=gmPage({preview:true});await preview.flush()
 await button(card(preview,audits[0].key)).props.onClick();await preview.flush()
 assert.equal(preview.find(n=>n.type===preview.Form).props.previewReadOnly,true)
 assert.ok(!preview.calls.some(q=>q.name==='save_checklist'));preview.unmount()
})
test('without verified audit status GM cannot start a duplicate; operational status remains usable',async()=>{
 const h=gmPage({marker:false});await h.flush()
 for(const a of audits){const c=card(h,a.key);assert.equal(c.props['data-status'],'unknown');assert.equal(button(c).props.disabled,true)}
 assert.ok(h.find(n=>n.type==='button'&&n.props.children==='Start checklist'&&!n.props.disabled));h.unmount()
})

test('approval follows the submitted revision and leaves the audit score intact',()=>{
 const row={status:'submitted',template_key:'quarterly_safety_audit',template_snapshot:{timezone:'UTC',definition:[]},answers:{}}
 assert.equal(managementAuditScoreText({...row,audit_approval:{status:'pending'}}),'Pending approval · '+managementAuditScoreText(row))
 const approved={...row,audit_approval:{status:'approved',name:'Sam Reviewer',approved_at:'2026-12-21T12:00:00Z'}}
 assert.match(managementAuditScoreText(approved),/^Approved by Sam Reviewer .*2026.*Audit score:/)
 assert.equal(managementAuditScoreText({...approved,working_copy_id:'draft'}),null)
})

test('only an eligible reviewer of the displayed revision can confirm approval',async t=>{
 const previous=globalThis.window
 t.after(()=>{globalThis.window=previous})
 let confirm=false, result
 globalThis.window={addEventListener(){},removeEventListener(){},confirm:()=>confirm}
 const row={id:'one',revision:4,audit_approval:{status:'pending'}}, calls=[]
 const supabase={rpc:async (name,args)=>{
  if(name==='pending_market_audits')return {data:[row]}
  calls.push([name,args])
  return {data:{status:'approved'}}
 }}
 const props={row:{...row,revision:3},onDecision:data=>{result=data}}
 const h=locationHelpHarness('components/AuditApproval',{supabase,withViewWrite:fn=>fn()},props,'AuditApproval')
 const approve=()=>h.find(n=>n.type==='button'&&n.props.children==='Approve audit')
 await h.flush()
 assert.equal(approve(),undefined)
 h.props({...props,row})
 await approve().props.onClick()
 assert.deepEqual(calls,[])
 confirm=true
 await approve().props.onClick()
 assert.deepEqual(calls,[['approve_market_audit',{p_id:'one',p_revision:4}]])
 assert.equal(result.status,'approved')
 h.unmount()
})

test('an audit submitted before approvals can only be rejected, with a reason and confirmation',async t=>{
 const previous=globalThis.window
 t.after(()=>{globalThis.window=previous})
 let confirm=false, result, reply={data:{status:'rejected',reason:'Wrong photos'}}
 globalThis.window={addEventListener(){},removeEventListener(){},confirm:()=>confirm}
 const row={id:'one',revision:1}, calls=[]
 const supabase={rpc:async (name,args)=>{
  if(name==='pending_market_audits')return {data:[row]}
  calls.push([name,args]);return reply
 }}
 const h=locationHelpHarness('components/AuditApproval',{supabase,withViewWrite:fn=>fn()},{row,onDecision:data=>{result=data}},'AuditApproval')
 await h.flush()
 const named=name=>h.find(n=>n.type==='button'&&n.props.children===name)
 assert.equal(named('Approve audit'),undefined)
 assert.equal(named('Reject audit').props.disabled,true)
 h.find(n=>n.type==='textarea').props.onChange({target:{value:' Wrong photos '}})
 assert.equal(named('Reject audit').props.disabled,false)
 await named('Reject audit').props.onClick()
 assert.deepEqual(calls,[])
 confirm=true
 reply={error:Error('offline')}
 await named('Reject audit').props.onClick()
 assert.equal(result,undefined)
 assert.match(text(h.find(n=>n.props?.role==='alert')),/Rejection could not be confirmed/)
 reply={data:{status:'rejected',reason:'Wrong photos'}}
 await named('Reject audit').props.onClick()
 assert.deepEqual(calls.at(-1),['reject_market_audit',{p_id:'one',p_revision:1,p_reason:'Wrong photos'}])
 assert.equal(result.status,'rejected')
 h.unmount()
})

test('a rejected audit names its reviewer beside the unchanged score',()=>{
 const row={status:'submitted',template_key:'monthly_site_assessment',template_snapshot:{timezone:'UTC',definition:[]},answers:{}}
 const rejected={...row,audit_approval:{status:'rejected',name:'Sam Reviewer',rejected_at:'2026-12-21T12:00:00Z'}}
 assert.match(managementAuditScoreText(rejected),/^Rejected by Sam Reviewer .*2026.*Audit score:/)
})

const every=(n,type)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(c=>every(c,type)):[...(n.type===type?[n]:[]),...every(n.props?.children,type)]
test('the current audit is the active record, then the newest rejection',()=>{
 const rejected=(id,created_at)=>({id,created_at,audit_approval:{status:'rejected'}}), draft={id:'draft',created_at:'2026-12-01',audit_approval:null}
 assert.equal(currentAudit([]),undefined)
 assert.equal(currentAudit([rejected('a','2026-12-02'),rejected('b','2026-12-09'),rejected('c','2026-12-05')]).id,'b')
 assert.equal(currentAudit([rejected('a','2026-12-02'),draft]).id,'draft')
})
test('a rejected audit offers its reason and a new audit to its author and to other accounts',async()=>{
 const a=audits[0], period=checklistPeriod(a,'2026-11-12')
 const occurrences=[{template_key:a.key,period_date:period,status:'submitted',approval_status:'rejected',rejection_reason:'Wrong site photos'}]
 const mine={id:'old',created_by:'gm',template_key:a.key,location_id:'site',period_date:period,status:'submitted',created_at:'2026-11-02',audit_approval:{status:'rejected',reason:'Wrong site photos'}}
 for(const records of [[],[mine]]){
  const h=gmPage({occurrences,records});await h.flush()
  const shown=card(h,a.key), buttons=every(shown,'button')
  assert.match(text(shown),/Rejected.*Reason: Wrong site photos/)
  assert.deepEqual(buttons.map(b=>b.props.children),records.length?['Start new audit','View rejected audit']:['Start new audit'])
  await buttons[0].props.onClick();await h.flush()
  assert.deepEqual(h.calls.at(-1),{name:'save_checklist',args:{p_template:a.key,p_location:'site',p_date:period}});h.unmount()
 }
 // Another account's replacement hides this account's rejected audit.
 const h=gmPage({records:[mine],occurrences:[{template_key:a.key,period_date:period,status:'draft'}]});await h.flush()
 assert.match(text(card(h,a.key)),/already in progress/);assert.deepEqual(every(card(h,a.key),'button'),[]);h.unmount()
})
test('the store QR offers to redo a rejected audit after its month ends',async()=>{
 const a=audits[0], calls=[], context={location:{id:'site',site_code:'9001',timezone:'UTC'},templates:audits,submissions:[],weekly_periods:[{period_date:weeklyPeriodStart('2027-01-02'),period_end:'2027-01-04'}],
  server_now:'2027-01-02T12:00:00Z',redo_audits:[{template_key:a.key,period_date:'2026-12-01',reason:'Wrong site photos'}]}
 const h=locationHelpHarness('pages/GuestChecklists',{useLocation:()=>({search:''}),window:{location:{hash:''},history:{}},sessionStorage:{},takeGuestAccess:()=>({recoveryKey:'x'}),clearGuestAccess:()=>{},
  createChecklistTransport:()=>({request:async()=>context,start:async body=>{calls.push(body);return {row:{id:'new',...body},evidence:[],capabilities:{}}}}),findChecklistOccurrence:async()=>null,
  supabase:{},supabasePublicKey:'key',checklistPeriod,localChecklistDate:()=>'2027-01-02',ChecklistForm:()=>null})
 await h.flush()
 const cards=h.all(n=>n.type==='article'&&text(n).includes(a.name))
 assert.equal(cards.length,2)
 assert.match(text(cards[0]),/2027-01-01 · Available/)
 assert.match(text(cards[1]),/2026-12-01 · Rejected.*Reason: Wrong site photos Start a new audit\./)
 assert.deepEqual(every(cards[1],'button').map(b=>b.props.children),['Start new audit'])
 await every(cards[1],'button')[0].props.onClick();await h.flush()
 assert.deepEqual(calls,[{template_key:a.key,period_date:'2026-12-01'}]);h.unmount()
})

test('Monthly Site Assessments and Quarterly Safety Audits support save, close, reopen, camera capture, library upload, save again and submit without losing pre-existing draft progress',async()=>{
 for(const template_key of ['monthly_site_assessment','quarterly_safety_audit']){
  const uploads=[], saves=[], submits=[]
  const Camera=()=>null
  let persistedRow={
   id:`draft-${template_key}`,location_id:'1520',template_key,period_date:'2026-12-01',status:'draft',revision:2,created_by:'gm',manager_name:'Pat Manager',
   answers:{q1:{value:'Fail',comment:'Existing comment',followup:'Existing follow-up'}},
   template_snapshot:{name:template_key,timezone:'UTC',definition:[{id:'q1',section:'Exterior',number:1,label:'Check signage',type:'passfail',options:['Pass','Fail'],photo_required:true}]}
  }
  let persistedEvidence=[
   {id:'p1',kind:'photo',item_id:'q1',file_name:'existing.jpg'},
   {id:'s1',kind:'signature',item_id:null,file_name:'sig.png'}
  ]
  const transport={
   guest:false,
   async load(){return {row:persistedRow,evidence:[...persistedEvidence],capabilities:{can_edit:true,can_upload:true}}},
   async save(row,patch){
    const submit=patch?.submit===true
    persistedRow={...persistedRow,...patch,status:submit?'submitted':'draft',revision:row.revision+1}
    if(submit) submits.push(persistedRow); else saves.push(persistedRow)
    return {row:persistedRow,evidence:[...persistedEvidence],capabilities:{can_edit:!submit,can_upload:!submit}}
   },
   async upload(_row,file,itemId,kind){
    uploads.push({itemId,kind,type:file.type})
    const attachment={id:`p${uploads.length+1}`,kind,item_id:itemId,file_name:`new-${uploads.length}.jpg`}
    persistedEvidence=[...persistedEvidence,attachment]
    return {attachment}
   },
  }
  const mount=()=>locationHelpHarness('components/ChecklistForm',{
   ChecklistCamera:Camera,ChecklistSignature:()=>null,AuditApproval:()=>null,FlagChecklistPhoto:()=>null,
   useReviewComments:()=>({}),ReviewNotes:()=>null,CommentTarget:({children})=>children,
   supabase:{from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:null})}),rpc:async()=>({data:false})},
   window:{addEventListener(){},removeEventListener(){},confirm:()=>true},document:{addEventListener(){},removeEventListener(){},visibilityState:'visible'},sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},
   validateChecklist:()=>({}),validateEvidence:()=>({}),checklistExplanationRequired:()=>false,checklistTimestamp:()=>'2026-12-01',isChecklistItemActive:()=>true,
   downloadChecklistEvidence:async()=>new Blob(),checklistUploadRejection:()=>'',managementAuditScoreText:()=>''
  },{initial:persistedRow,user:{id:'gm'},locationLabel:'1520',onClose(){},onSaved(){},transport,initialCapabilities:{can_edit:true,can_upload:true},initialEvidence:[...persistedEvidence]})

  // 1. Open existing pre-repair draft, save, and close.
  const first=mount();await first.flush()
  const saveBtn=h=>h.find(n=>n.type==='button'&&n.props.children==='Save Draft')
  const submitBtn=h=>h.find(n=>n.type==='button'&&n.props.children==='Submit')
  await saveBtn(first).props.onClick();await first.flush()
  assert.equal(saves.length,1)
  first.unmount()

  // 2. Reopen the saved draft: camera + library controls must be immediately available and prior progress preserved.
  const reopened=mount();await reopened.flush()
  const camera=reopened.find(n=>n.type===Camera&&n.props.itemId==='q1')
  assert.ok(camera&&camera.props.disabled===false,`${template_key} should render enabled ChecklistCamera immediately on reopen`)
  const libraryInput=reopened.find(n=>n.type==='input'&&n.props['aria-label']==='Choose photo from library q1')
  assert.ok(libraryInput,`${template_key} should render Choose from photo library input`)
  assert.equal(libraryInput.props.type,'file')
  assert.equal(libraryInput.props.accept,'image/jpeg,image/png,image/webp')
  assert.equal(reopened.find(n=>n.type==='input'&&n.props['aria-label']==='Upload photo q1'),undefined)

  // 3. Capture a photo via camera and attach a photo via library, then save again and submit.
  await camera.props.onCapture(new Blob(['cam'],{type:'image/jpeg'}));await reopened.flush()
  await libraryInput.props.onChange({target:{files:[new Blob(['lib'],{type:'image/png'})],value:'x'}});await reopened.flush()
  assert.deepEqual(uploads,[{itemId:'q1',kind:'photo',type:'image/jpeg'},{itemId:'q1',kind:'photo',type:'image/png'}])
  assert.deepEqual(persistedEvidence.filter(f=>f.kind==='photo').map(f=>f.id),['p1','p2','p3'])

  await saveBtn(reopened).props.onClick();await reopened.flush()
  await submitBtn(reopened).props.onClick();await reopened.flush()
  assert.equal(submits.length,1)
  assert.deepEqual(submits[0].answers.q1,{value:'Fail',comment:'Existing comment',followup:'Existing follow-up'})
  reopened.unmount()
 }
})
