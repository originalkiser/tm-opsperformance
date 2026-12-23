import {PGlite} from '@electric-sql/pglite'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const a='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'
// Run with @electric-sql/pglite installed. No external database or accounts.
const shifts=Array.from({length:1},(_,i)=>({
  day:i%7,role:'CWA '+(Math.floor(i/7)+1),employeeId:a,
  start:420,end:780,breakStart:600,adminStart:null,
}))
const inputs={hours:{sun:{open:'08:00',close:'18:00'},monSat:{open:'08:00',close:'19:00'}},
  settings:{prep:60,middayStart:660,middayEnd:900,peak:40},traffic:{},trafficEnd:'2026-12-13',
  timezone:'America/Chicago',budget:{method:'hours',hourly:null,combined:null,percentage:null}}
try{
await db.exec(`create role service_role;create role anon;create role authenticated;create schema auth;
create function auth.uid() returns uuid language sql as $$select '${a}'::uuid$$;
create table locations(id uuid primary key,timezone text,operating_hours_override jsonb,site_code text,name text);
create table user_profiles(id uuid,role text,location_id uuid,is_active boolean,deleted_at timestamptz);
create table employees(id uuid primary key default gen_random_uuid(),location_id uuid,is_active boolean,name text);
create function public.can_maintain_employee_roster(loc uuid) returns boolean language sql as $$ select loc=auth.uid() $$;
create table app_settings(key text,value jsonb);
create table budget_targets(location_id uuid,target_month date,labor_hours_non_salary numeric,labor_hours_with_salary numeric,full_service_labor_percentage numeric);
insert into locations(id) values('${a}'),('${b}');

insert into employees values('${a}','${a}',true,'Pat'),('${b}','${a}',true,'Jo');
insert into user_profiles values('${a}','store','${a}',true,null);
create schema payroll_private;
create table payroll_private.lines(site uuid,ending date,employee text,department text);
insert into payroll_private.lines values
 ('${a}','2026-12-12','Lane, Pat','1519-0'), ('${a}','2026-12-12','Oil, Test','1519-1'),
 ('${b}','2026-12-12','Other, Site','1518-0');`)
for(const file of ['20261123001213_weekly_labor_planner.sql','20261223140000_crew_schedule.sql'])
 await db.exec(fs.readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'))
const query=(s,args=[])=>db.query(s,args).then(r=>r.rows[0]?.v)
const w=await query("select (date_trunc('week',now())::date+13)::text v")
const manage=(action='read',data={},site=a)=>query('select public.crew_manage($1,$2,$3,$4) v',[site,w,action,data])
const crew=(id,action='read',data={},identity=id)=>query('select public.crew_access($1,$2,$3,$4,$5) v',[id+'@example.org',identity,w,action,data])
const plan={inputs,shifts:[{...shifts[0],private:'test'},{...shifts[0],employeeId:b,role:'CWA 2',start:780,end:1140,breakStart:900}]}
const save=revision=>query('select public.save_weekly_labor_plan($1,$2,$3,$4) v',[a,w,revision,plan])
await db.exec('set role authenticated')
await assert.rejects(manage('read',{},b),/permission denied|insufficient_privilege/)
await assert.rejects(crew(a),/permission denied/)
await assert.rejects(query('select * from crew_private.members'),/permission denied/)
for(const id of [a,b])await manage('invite',{employee:id,email:id+'@example.org'})
await save(0)
await db.exec('set role service_role')
assert.deepEqual((await crew(a)).shifts,[])
await assert.rejects(crew(a,'read',{},b))
await db.exec('set role authenticated')
await assert.rejects(manage('publish',{revision:0}),/reload/)
await manage('publish',{revision:1})
await db.exec('set role service_role')
const board=await crew(a)
assert.equal(board.shifts.length,2)
assert.ok(!JSON.stringify(board).match(/budget|@example|private|traffic/))
await assert.rejects(crew(a,'availability',{hours:[[1,2]]}))
await crew(a,'availability',{hours:Array(7).fill([480,1200])})
await crew(a,'ack',{revision:1})
const id=(await crew(a,'request',{kind:'Swap',partner:b,day:0,revision:1})).requests[0].id
await assert.rejects(crew(a,'accept',{id}))
await crew(b,'accept',{id})
await db.exec('set role authenticated')
assert.ok((await manage()).members.some(m=>m.ack))
await assert.rejects(manage('approve',{revision:1,id}),/agreed/)
plan.shifts[0].employeeId=b
plan.shifts[1].employeeId=a
await save(1)
await manage('approve',{revision:2,id})
await db.exec('set role service_role')
assert.equal((await crew(a)).shifts[0].employeeId,b)
assert.equal((await crew(a)).ack,false)
await assert.rejects(crew(a,'ack',{revision:1}))
await assert.rejects(crew(a,'request',{kind:'Time off',day:7}))
const off=(await crew(a,'request',{kind:'Time off',day:0})).requests[0].id
await db.exec('set role authenticated')
await assert.rejects(manage('approve',{id:off,revision:2}),/Remove shifts/)
await manage('revoke',{employee:b})
await db.exec("set role service_role")
await assert.rejects(crew(b))
await db.exec("reset role;update public.employees set is_active=false;update public.employees set is_active=true;set role service_role")
await assert.rejects(crew(a))
console.log('Crew membership, isolation, publishing, acknowledgment and swap checks passed')
} finally {await db.close()}
