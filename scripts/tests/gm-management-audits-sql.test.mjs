// Disposable PostgreSQL; fictional profiles/sites only, no hosted calls.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setup,root,actor,api,ready,saveNew,configure,guest,uuid,site,away,admin,store,other,outsider} from './helpers/checklistPhotoFixture.mjs'
const file=n=>readFileSync(new URL('../../app/supabase/migrations/'+n,import.meta.url),'utf8')
const month='monthly_site_assessment',quarter='quarterly_safety_audit'
test('GM and AM share one official audit occurrence, preserving private ownership, evidence, scope and operational status',async()=>{
 const {db,today}=await setup()
 try{
  await db.exec('reset role')
  await db.exec("alter table user_profiles add column email text;alter table user_profiles add column settings jsonb default '{}';alter table locations add column name text;alter table locations add column market text")
  await db.exec(file('20261118145030_super_admin_checklist_editor.sql'))
  await db.exec(file('20261111200615_checklist_compliance_report.sql'))
  await db.exec(file('20261118182305_weekly_submission_deadlines.sql'))
  await db.exec(file('20261120205632_checklist_na_configuration.sql'))
  await db.exec(file('20261120213643_checklist_question_removal.sql'))
  await db.exec(file('20261122231616_management_audit_optional_na_reason.sql'))
  // Only in the disposable fixture, simulate installation before the planned transition.
  await db.exec(file('20261130160000_weekly_checklist_tuesday_cycle.sql').replace("if clock_timestamp() >= timestamptz '2026-12-07 00:00:00+00'","if timestamptz '2026-12-01 00:00:00+00' >= timestamptz '2026-12-07 00:00:00+00'"))
  await db.exec(file('20261130180421_checklist_occurrence_status.sql'))
  await db.exec(file('20261130202452_operational_checklist_validation_followups.sql'))
  await db.exec(file('20261216220000_monthly_assessment_removal.sql'))
  const storeReport=file('20261208211500_store_manager_report_access.sql')
  await db.exec(storeReport.split('create or replace function dvt_private.report_official_metrics(')[0]+'commit;')
  const periods=(await root(db,"select date_trunc('month',$1::timestamp)::date::text m,date_trunc('quarter',$1::timestamp)::date::text q,(date_trunc('month',$1::timestamp)-interval '1 month')::date::text prior",[today]))[0]
  const status=async (who,loc=site,date=today)=>{await actor(db,who);return (await db.query('select public.checklist_occurrence_status($1,$2) j',[loc,date])).rows[0].j}
  const start=async(who,key,date,loc=site)=>{await actor(db,who);return (await db.query('select public.save_checklist($1,$2,$3) j',[key,loc,date])).rows[0].j}
  const prior=await start(admin,month,periods.prior)
  const row=await start(store,month,periods.m)
  const q=await start(store,quarter,periods.q)
  const awayRow=await start(admin,month,periods.m,away)
  const old=await status(other);assert.equal(old.occurrences.some(x=>[month,quarter].includes(x.template_key)),false)
  const snapshot=async()=>root(db,'select id,created_by,period_date,status,template_snapshot,answers from public.checklist_submissions order by id')
  const before=await snapshot()
  const acl=async()=>root(db,"select proacl::text,prosecdef,provolatile,proconfig from pg_proc where oid='public.checklist_occurrence_status(uuid,date)'::regprocedure")
  const permissions=await acl()
  await db.exec('reset role');await db.exec(file('20261217174300_gm_management_audit_status.sql'))
  assert.deepEqual(await snapshot(),before);assert.deepEqual(await acl(),permissions)
  let current=await status(other)
  assert.equal(current.management_audits,true)
  assert.deepEqual(current.weekly_periods,old.weekly_periods)
  assert.deepEqual(current.occurrences.filter(x=>[month,quarter].includes(x.template_key)).sort((a,b)=>a.template_key.localeCompare(b.template_key)),[{template_key:month,period_date:periods.m,status:'draft'},{template_key:quarter,period_date:periods.q,status:'draft'}])
  assert.equal((await status(other,site,periods.prior)).occurrences.find(x=>x.template_key===month)?.status,'draft')
  for(const who of [other,outsider]) {await actor(db,who);assert.equal((await db.query('select id from public.checklist_submissions where id=$1',[row.id])).rows.length,0);await assert.rejects(api(db,'read',{id:row.id},who),/denied|access/i)}
  await assert.rejects(start(other,month,periods.m),/duplicate|unique/i)
  await assert.rejects(start(admin,quarter,periods.q),/duplicate|unique/i)
  await assert.rejects(start(store,month,periods.m,away),/assigned|access/i)
  await assert.rejects(status(outsider),/Assigned location required/)
  await assert.rejects(status(uuid(5)),/Assigned location required/)
  await assert.rejects(status(uuid(6)),/Assigned location required/)
  await actor(db,'','anon');await assert.rejects(db.query('select public.checklist_occurrence_status($1,$2)',[site,today]),/permission denied/)
  await configure(db);await assert.rejects(guest(db,'start',{template_key:quarter,period_date:periods.q}),/Authenticated checklist/)
  await assert.rejects(guest(db,'read',{id:row.id}),/denied|access/i)
  await db.exec('reset role')
  const historical=await start(admin,quarter,periods.q,away)
  await ready(db,historical,admin)
  const historicalSaved=(await saveNew(db,historical,true,admin)).submission
  await db.exec('reset role')
  const supervisor=uuid(78)
  await db.exec(`
    create schema am_compliance_private;
    create table am_compliance_private.assignments(account_id uuid,market text,timezone text,starts_on date,ends_before date);
    update public.locations set market=case when id='${site}' then 'North' else 'South' end;
    insert into public.user_profiles(id,name,role,is_active) values('${supervisor}','Supervisor','admin',true);
    insert into configuration_private.super_admins(user_id) values('${supervisor}');
    insert into am_compliance_private.assignments values ('${admin}','North','UTC',current_date,null), ('${admin}','South','UTC',current_date,null);
  `)
  await db.exec(file('20261223220000_market_audit_approval.sql'))
  const queue=async who=>{await actor(db,who);return (await db.query('select public.pending_market_audits() j')).rows[0].j}
  const approve=async(who,r)=>{await actor(db,who);return (await db.query('select public.approve_market_audit($1,$2) j',[r.id,r.revision])).rows[0].j}
  assert.deepEqual(await queue(admin),[])
  await assert.rejects(approve(admin,row),{code:'42501'})
  assert.equal((await api(db,'read',{id:historical.id},admin)).submission.audit_approval,null)
  await assert.rejects(approve(admin,historicalSaved),/current revision/)
  for(const record of [row,q]){
   const own=(await api(db,'read',{id:record.id},store));assert.equal(own.capabilities.can_edit,true)
   await assert.rejects(saveNew(db,own.submission,true,store),/signature|required|invalid/i)
   await ready(db,own.submission,store)
   const saved=await saveNew(db,own.submission,true,store);assert.equal(saved.submission.status,'submitted');assert.equal(saved.submission.created_by,store)
   const review=await api(db,'read',{id:record.id},admin);assert.equal(review.submission.status,'submitted');assert.equal(review.capabilities.can_edit,false)
   await assert.rejects(api(db,'read',{id:record.id},other),/denied|access/i)
  }
  assert.equal((await queue(admin)).length,2)
  for(const who of [store,other,outsider,supervisor,uuid(5),uuid(6)]){
    assert.deepEqual(await queue(who),[])
    await assert.rejects(approve(who,row),{code:'42501'})
  }
  await actor(db,'','anon')
  await assert.rejects(db.query('select public.pending_market_audits()'),{code:'42501'})
  const submitted=(await api(db,'read',{id:row.id},store)).submission
  assert.equal(submitted.audit_approval.status,'pending')
  assert.equal((await status(other)).occurrences.find(x=>x.template_key===month).approval_status,'pending')
  await root(db,"update am_compliance_private.assignments set ends_before=current_date where market='North'")
  assert.deepEqual(await queue(admin),[])
  await assert.rejects(approve(admin,submitted),{code:'42501'})
  await root(db,"update am_compliance_private.assignments set ends_before=null")
  await assert.rejects(approve(admin,row),/current revision/)
  assert.equal((await approve(admin,submitted)).name,'Test Admin')
  await assert.rejects(approve(admin,submitted),/current revision/)
  await assert.rejects(db.query('update public.checklist_submissions set audit_approval=null'),{code:'42501'})
  const approved=(await api(db,'read',{id:row.id},store)).submission
  assert.equal(approved.audit_approval.status,'approved')
  assert.deepEqual({...approved,audit_approval:null},{...submitted,audit_approval:null})
  const work=(await api(db,'begin_edit',{id:row.id,revision:approved.revision},store)).submission
  await ready(db,work,store)
  assert.equal((await queue(admin)).length,1)
  const revised=(await saveNew(db,work,true,store)).submission
  assert.equal(revised.audit_approval.status,'pending')
  await assert.rejects(approve(admin,submitted),/current revision/)
  assert.equal((await approve(admin,revised)).status,'approved')
  assert.equal((await root(db,"select * from public.edit_audit_log where summary='Management audit approved'")).length,2)
  current=await status(other)
  assert.equal(current.occurrences.filter(x=>[month,quarter].includes(x.template_key)&&x.status==='submitted').length,2)
  assert.equal((await status(outsider,away)).occurrences.find(x=>x.template_key===month)?.status,'draft')
  assert.equal((await api(db,'read',{id:awayRow.id},admin)).submission.status,'draft')
  await ready(db,awayRow,admin)
  const self=(await saveNew(db,awayRow,true,admin)).submission
  await assert.rejects(approve(supervisor,self),{code:'42501'})
  assert.deepEqual(await queue(supervisor),[])
  assert.ok((await queue(admin)).some(item=>item.id===self.id))
  assert.equal((await approve(admin,self)).status,'approved')
  const quarterly=(await api(db,'read',{id:q.id},admin)).submission
  assert.equal((await approve(admin,quarterly)).status,'approved')
  assert.deepEqual(await queue(admin),[])
  assert.equal((await api(db,'read',{id:prior.id},admin)).submission.status,'draft')
 }finally{await db.close()}
})
