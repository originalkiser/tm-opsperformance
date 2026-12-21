import {PGlite} from '@electric-sql/pglite'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const a='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',w='2026-12-13'
// Run with @electric-sql/pglite installed. No external database or accounts.
const shifts=Array.from({length:1},(_,i)=>({
  day:i%7,role:'CWA '+(Math.floor(i/7)+1),employeeId:a,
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
create table employees(id uuid primary key,location_id uuid,is_active boolean);
create table app_settings(key text,value jsonb);
create table budget_targets(location_id uuid,target_month date,labor_hours_non_salary numeric,labor_hours_with_salary numeric,full_service_labor_percentage numeric);
insert into locations(id) values('${a}'),('${b}');

insert into employees values('${a}','${a}',true),('${b}','${a}',true);
insert into user_profiles values('${a}','store','${a}',true,null);
create schema payroll_private;
create table payroll_private.lines(site uuid,ending date,employee text,department text);
insert into payroll_private.lines values
 ('${a}','2026-12-12','Lane, Pat','1519-0'), ('${a}','2026-12-12','Oil, Test','1519-1'),
 ('${b}','2026-12-12','Other, Site','1518-0');`)
for(const file of ['20261123001213_weekly_labor_planner.sql','20261221170000_planner_names.sql'])
  await db.exec(fs.readFileSync(new URL('../../supabase/migrations/'+file, import.meta.url),'utf8'))
const names = (site=a)=>db.query('select public.planner_names($1) n',[site]).then(r=>r.rows[0].n)
const save = (date,changes,rev=0,employeeId=a)=>db.query('select public.save_weekly_labor_plan($1,$2,$3,$4)',
  [a,date,rev,JSON.stringify({shifts:[{...shifts[0],employeeId}],inputs,nameChanges:changes})])
await db.exec('set role authenticated')
assert.deepEqual((await names()).payroll,['Lane, Pat'])
await assert.rejects(names(b),/access denied/)
await assert.rejects(db.query('select * from labor_planner_private.names'),/permission denied/)
await save(w,{[a]:{revision:0,alias:'Pat J Lane',role:'CWA'}})
await save(w,{},1)
const next='2026-12-20'
await assert.rejects(save(next,{}),/returning employees/)
await assert.rejects(save(next,{[a]:{revision:1,payroll:'Other, Site'}}),/this wash/)
await save(next,{[a]:{revision:1,payroll:'Lane, Pat'}})
const link=(await names()).links[a]
assert.equal(link.alias,'Pat J Lane')
assert.equal(link.payroll,'Lane, Pat')
await save('2026-12-27',{})
await assert.rejects(save(next,{[a]:{revision:1,alias:'New'}},1),/matches changed/)
await assert.rejects(save('2027-01-03',{[b]:{revision:0,payroll:'Lane, Pat'}},0,b),/already linked/)
console.log('Planner payroll links passed')
} finally { await db.close() }
