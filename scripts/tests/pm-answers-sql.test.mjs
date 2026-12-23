import { mondayOf } from '../../app/src/utils/checklistRules.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { changePmAnswer, pmChoices, newChecklistQuestion } from '../../app/src/utils/checklistTemplateEditor.js'

test('Weekly PM choice changes preserve fault triggers and protected fields', () => {
  const parent = {id:'a',...pmChoices.yesProblem,critical:true,na_allowed:true,signature_required:true}
  const items = [parent,...['Yes','No'].map((value,i)=>({id:String(i),type:'text',condition:{item_id:'a',value}}))]
  const changed = changePmAnswer(items,0,'passfail')
  assert.deepEqual(changed[0],{...parent,...pmChoices.passfail})
  assert.deepEqual(changed.slice(1).map(i=>i.condition.value),['Fail','Pass'])
  const complete = changePmAnswer(changed,0,'completion')
  assert.deepEqual(complete.slice(1).map(i=>i.condition.value),['Incomplete','Complete'])
  assert.deepEqual(changePmAnswer(complete,0,'yesProblem'),items)
  assert.equal(changePmAnswer(items,1,'passfail'),items)
})

async function setupMaintenance(t) {
  const fixture=await import('./helpers/checklistPhotoFixture.mjs')
  const {admin,uuid}=fixture
  const {db,today}=await fixture.setup()
  t.after(()=>db.close())
  await db.exec(`reset role;
    alter table public.locations add column name text, add column market text;
    alter table public.user_profiles add column email text, add column settings jsonb default '{}';
    create table public.downtime_logs(id uuid,location_id uuid,started_at timestamptz,ended_at timestamptz,reason text,details text,resolution_notes text);`)
  const migrations=[
    '20261118145030_super_admin_checklist_editor','20261120205632_checklist_na_configuration',
    '20261120213643_checklist_question_removal','20261122231616_management_audit_optional_na_reason',
    '20261130202452_operational_checklist_validation_followups','20261213020000_maintenance',
    '20261216220000_monthly_assessment_removal','20261222210000_weekly_pm_single_signature',
    '20261222233000_pm_repair_followup','20261223140000_weekly_pm_answer_types',
    '20261223210000_admin_maintenance_access',
  ]
  for(const name of migrations) await db.exec(await readFile(new URL('../../app/supabase/migrations/'+name+'.sql',import.meta.url),'utf8'))
  await db.query('insert into configuration_private.super_admins(user_id) values($1)',[admin])
  const ordinary=uuid(70)
  await db.query("insert into public.user_profiles(id,role,is_active) values($1,'admin',true)",[ordinary])
  return {...fixture,db,today,ordinary}
}

test('Maintenance covers active admins and designated facilities stores only', {skip:!process.env.PGLITE_MODULE}, async t=>{
  const {db,admin,ordinary,actor,store,other,site,away,root,uuid}=await setupMaintenance(t)
  const capabilities=async ()=>(await db.query('select public.configuration_capabilities() as caps')).rows[0].caps
  const board=async ()=>(await db.query('select public.maintenance_board(current_date) as board')).rows[0].board
  const create=async ()=>(await db.query(
    "select public.maintenance_save(null,null,$1,'Pump','Open','','') as id",[site])).rows[0].id
  await actor(db,ordinary)
  assert.deepEqual(await capabilities(),{maintenance:true,can_edit_templates:false})
  assert.ok((await board()).sites.some(s=>s.id===away))
  const primary=await create(), duplicate=await create()
  const group=()=>db.query('select public.maintenance_group($1,1,$2,1)',[primary,duplicate])
  await group()
  assert.equal((await board()).jobs.find(j=>j.id===primary).duplicates[0].id,duplicate)
  await actor(db,admin)
  assert.deepEqual(await capabilities(),{maintenance:true,can_edit_templates:true})
  await root(db,'insert into facilities_private.managers(user_id) values($1)',[store])
  await actor(db,store)
  assert.deepEqual(await capabilities(),{maintenance:true,can_edit_templates:false})
  assert.equal((await board()).jobs.length,1)
  const denied=async id=>{
    await actor(db,id)
    assert.equal((await capabilities()).maintenance,false)
    for(const run of [board,create,group]) await assert.rejects(run(),{code:'42501'})
  }
  await denied(other)
  await denied((await root(db,"select id from public.user_profiles where role='area_manager'"))[0].id)
  await denied(uuid(99))
  for(const change of ['is_active=false','is_active=true, deleted_at=now()', "deleted_at=null, role='store'"]){
    await root(db,'update public.user_profiles set '+change+' where id=$1',[ordinary])
    await denied(ordinary)
  }
  await actor(db,null,'anon')
  await assert.rejects(board(),{code:'42501'})
})

test('Super Admin publishes PM choices and only active submitted failures create repairs', {skip:!process.env.PGLITE_MODULE}, async t=>{
  const {db,today,api,actor,admin,store,ordinary,start,ready,saveNew,allAnswers,root}=await setupMaintenance(t)
  const editor=async(action,state,items,key='weekly_pm',restore=null)=>(await db.query(
    'select public.checklist_template_editor($1,$2,$3,$4,$5::jsonb,$6,$7) result',
    [action,key,state?.draft?.revision??0,state?.published.version??null,items?JSON.stringify(items):null,'Test PM',restore])).rows[0].result
  await actor(db,admin)
  const original=await editor('read')
  const def=original.published.definition
  const child=def.find(i=>i.type==='text' && i.condition?.value==='Yes')
  const index=def.findIndex(i=>i.id===child.condition.item_id)
  const changed=changePmAnswer(changePmAnswer(def,index,'passfail'),0,'completion')
  const extra={...newChecklistQuestion('passfail',def.at(-1).section,()=>crypto.randomUUID()),...pmChoices.passfail}
  changed.push(extra)
  await actor(db,ordinary)
  await assert.rejects(editor('save',original,changed),/Super Admin/)
  await actor(db,admin)
  const daily=await editor('read',null,null,'midday')
  await assert.rejects(editor('save',daily,changePmAnswer(daily.published.definition,0,'passfail'),'midday'),/Protected/)
  for(const patch of [{failure_values:[]},{options:['Pass','Other']},{signature_required:true}]){
    const forged=structuredClone(changed)
    Object.assign(forged[index],patch)
    await assert.rejects(editor('save',original,forged),/Protected/)
  }
  const saved=await editor('save',original,changed)
  await editor('preview',saved)
  const published=await editor('publish',saved)
  const row=(await start(db,'weekly_pm',store,null,mondayOf(today))).submission
  const items=row.template_snapshot.definition
  assert.deepEqual(items[index].options,['Pass','Fail'])
  assert.equal(items.find(i=>i.id===child.id).condition.value,'Fail')
  const answers=allAnswers(row)
  answers[items[index].id]={value:'Fail'}
  answers[child.id]={value:'Worn bearing'}
  answers[items[0].id]={value:'Incomplete',explanation:'Reschedule'}
  answers[extra.id]={value:'Fail',explanation:'Motor',service:true,service_note:'Need parts'}
  const legacy=items.find(i=>i.type==='passfail' && i.options.includes('Failed'))
  answers[legacy.id]={value:'Failed',explanation:'Legacy'}
  const draft=(await saveNew(db,row,false,store,null,answers)).submission
  const jobs=()=>root(db,'select * from facilities_private.jobs where submission_id=$1',[row.id])
  assert.deepEqual(await jobs(),[])
  await ready(db,draft)
  const submitted=(await saveNew(db,draft,true,store,null,answers)).submission
  const tickets=await jobs()
  assert.equal(tickets.length,3)
  assert.match(tickets.find(j=>j.item_id===items[index].id).request_note,/Worn bearing/)
  assert.match(tickets.find(j=>j.item_id===extra.id).request_note,/Need parts/)
  assert.ok(tickets.some(j=>j.item_id===legacy.id))
  const correction=(await api(db,'begin_edit',{id:row.id,revision:submitted.revision})).submission
  await ready(db,correction)
  answers[items[index].id]={value:'Pass'}
  await saveNew(db,correction,true,store,null,answers)
  const after=await jobs()
  assert.equal(after.length,3)
  assert.equal(after.find(j=>j.item_id===items[index].id).withdrawn,true)
  assert.equal(after.filter(j=>!j.withdrawn).length,2)
  await actor(db,admin)
  const restored=await editor('restore',published,null,'weekly_pm',original.published.version)
  await editor('preview',restored)
  await editor('publish',restored)
  assert.deepEqual((await root(db,'select template_snapshot from public.checklist_submissions where id=$1',[row.id]))[0].template_snapshot.definition,items)
})
