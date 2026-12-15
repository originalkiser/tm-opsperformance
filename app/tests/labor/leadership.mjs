import {PGlite} from '@electric-sql/pglite'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const a='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',w='2026-12-13'
// Run with @electric-sql/pglite installed. No external database or accounts.
const shifts=Array.from({length:36},(_,i)=>({
  day:i%7,role:'CWA '+(Math.floor(i/7)+1),employeeId:String(Math.floor(i/7)+1),
  start:420,end:780,breakStart:600,adminStart:null,
}))
const inputs={hours:{sun:{open:'08:00',close:'18:00'},monSat:{open:'08:00',close:'19:00'}},
  settings:{prep:60,middayStart:660,middayEnd:900,peak:40},traffic:{},trafficEnd:w,
  timezone:'America/Chicago',budget:{method:'hours',hourly:null,combined:null,percentage:null}}
try{
await db.exec(`create role anon;create role authenticated;create schema auth;
create function auth.uid() returns uuid language sql as $$select '${a}'::uuid$$;
create table locations(id uuid primary key,timezone text,operating_hours_override jsonb);
create table user_profiles(id uuid,role text,location_id uuid,is_active boolean,deleted_at timestamptz);
create table employees(id text,location_id uuid,is_active boolean);
create table app_settings(key text,value jsonb);
create table budget_targets(location_id uuid,target_month date,labor_hours_non_salary numeric,labor_hours_with_salary numeric,full_service_labor_percentage numeric);
insert into locations(id) values('${a}'),('${b}');
insert into employees select i::text,'${a}',true from generate_series(1,8) i;
insert into employees values('9','${b}',true),('10','${a}',false);
insert into user_profiles values('${a}','admin','${a}',true,null);`)
for(const f of ['20261123001213_weekly_labor_planner.sql','20261215143000_labor_leadership.sql','20261215163000_regular_labor_leaders.sql']){
  await db.exec(fs.readFileSync(new URL('../../supabase/migrations/'+f,import.meta.url),'utf8'))
}
const get=(loc=a,date=w)=>db.query('select weekly_labor_leadership($1,$2) v',[loc,date]).then(r=>r.rows[0].v)
const set=(id='5',rev=null)=>db.query("select set_weekly_labor_leadership($1,$2,$3,$4,array['1','4'],array['AGM','TL 1','TL 2']) v",[a,w,rev,id])
await assert.rejects(set('9'),/distinct active/)
await assert.rejects(set('10'),/distinct active/)
await assert.rejects(set('1'),/distinct active/)
const p=(await set()).rows[0].v
assert.equal(p.interim,'5')
assert.equal((await get(a,'2026-12-06')).interim,'')
assert.equal((await get(a,'2026-12-20')).interim,'5')
await assert.rejects(set(),/changed/)
const regular=(staff,interim='',vacancies=[])=>db.query(
  "select set_weekly_labor_leadership($1,'2026-12-20',$2,$3,array['4'],$4,$5) v",
  [a,p.revision,interim,vacancies,JSON.stringify(staff)])
for(const bad of [{GM:'9'},{GM:'10'},{GM:'4'},{GM:'2',AGM:'2'},{GM:1},{unknown:'2'}])
  await assert.rejects(regular(bad))
await assert.rejects(regular({GM:'2'},'5'))
await assert.rejects(regular({AGM:'3'},'',['AGM']))
const staff={GM:'2',AGM:'3','TL 1':'6','TL 2':'7'}
const next=(await regular(staff)).rows[0].v
assert.deepEqual((await get(a,'2026-12-27')).assigned,staff)
await assert.rejects(db.query("select set_weekly_labor_leadership($1,'2026-12-20',$2,'','{}','{}')",[a,next.revision]),/Update TM Ops/)
await db.exec("update user_profiles set role='store';set role authenticated;")
assert.equal((await get()).interim,'5')
await assert.rejects(regular(staff),/Admin access/)
assert.deepEqual((await get(a,'2026-12-20')).assigned,staff)
await assert.rejects(get(b),/Site access/)
await assert.rejects(set('2',p.revision),/Admin access/)
const save=(loc,rows)=>db.query('select save_weekly_labor_plan($1,$2,0,$3) rev',[loc,w,JSON.stringify({shifts:rows,inputs})])
await assert.rejects(save(b,shifts),/Location access/)
await assert.rejects(save(a,[{...shifts[0],employeeId:'9'}]),/outside this location/)
assert.equal((await save(a,shifts)).rows[0].rev,1)
assert.equal((await db.query('select weekly_labor_planner($1,$2) v',[a,w])).rows[0].v.draft.plan.shifts.length,36)
await assert.rejects(save(a,shifts),/changed/)
await db.exec("reset role;update user_profiles set is_active=false;set role authenticated;")
await assert.rejects(get(),/Site access/)
console.log('PASS permissions, historical assignment, concurrency, 36-shift save and read')
}catch(e){console.log(e.message,e.where,e.detail);process.exitCode=1}
await db.close()
