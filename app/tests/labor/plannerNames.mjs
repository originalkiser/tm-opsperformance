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
await db.exec(`reset role;
  insert into payroll_private.lines values ('${a}','2026-12-12','West, Jo','1519-0'),
    ('${a}','2026-12-12','Test, New','1519-2'),('${a}','2026-12-12','Team, Member','1519-0');
  grant select on employees to authenticated;`)
const guard = fs.readFileSync(new URL('../../supabase/migrations/20261024232850_employee_roster_names_and_review.sql',import.meta.url),'utf8')
await db.exec(guard.slice(guard.indexOf('create function public.employee_roster_trim'),guard.indexOf('for each row execute function public.guard_employee_roster_name();')+'for each row execute function public.guard_employee_roster_name();'.length))
await db.exec(fs.readFileSync(new URL('../../supabase/migrations/20261221183000_shared_payroll_roster.sql', import.meta.url),'utf8'))
await db.exec('set role authenticated')
const linkName=(pay,id=null,old=null,show=false,site=a)=>db.query('select link_payroll_roster($1,$2,$3,$4,$5) id',[site,pay,id,old,show]).then(r=>r.rows[0].id)
const employee=id=>db.query('select name,show_hourly from employees where id=$1',[id]).then(r=>r.rows[0])
await assert.rejects(linkName('Other, Site',null,null,false,b),/access denied/)
await assert.rejects(linkName('Oil, Test'),/payroll name/)
await assert.rejects(linkName('West, Jo',b,'Outdated',true),/Roster changed/)
assert.equal(await linkName('Lane, Pat',a,'Pat',true),a)
assert.deepEqual(await employee(a),{name:'Pat Lane',show_hourly:true})
const added=await linkName('Test, New')
assert.deepEqual(await employee(added),{name:'New Test',show_hourly:false})
await assert.rejects(linkName('Test, New'),/already has this name/)
assert.equal((await employee(await linkName('Team, Member',null,null,true))).show_hourly,true)
await db.query('update employees set show_hourly=false where id=$1',[b])
await save('2027-01-10',{[b]:{revision:0,payroll:'West, Jo'}},0,b)
assert.deepEqual(await employee(b),{name:'Jo West',show_hourly:false})
await db.exec('reset role')
await assert.rejects(db.query('update employees set name=$1 where id=$2',['Oops',b]),/linked to ADP/)
assert.equal((await db.query('select count(*)::int n from labor_planner_private.roster_renames')).rows[0].n,2)
// Apply the new migration to a populated database, exercising existing links.
await db.exec(fs.readFileSync(new URL('../../supabase/migrations/20261229140000_remember_adp_schedule_assignments.sql', import.meta.url),'utf8'))
await db.exec('set role authenticated')
assert.deepEqual((await names()).links[a].aliases,['Pat J Lane'])
await assert.rejects(db.query('select * from labor_planner_private.schedule_aliases'),/permission denied/)
await assert.rejects(names(b),/access denied/)
const before=(await names()).links[a]
await save('2027-01-17',{[a]:{revision:before.revision,alias:'Pat Lane',aliasOwner:null,role:'CWA'}})
let linked=(await names()).links[a]
assert.deepEqual(linked.aliases,['Pat J Lane','Pat Lane'])
assert.equal(linked.payroll,'Lane, Pat')
await save('2027-01-24',{[a]:{revision:linked.revision,alias:'PAT J. LANE',aliasOwner:a,role:'CWA'}})
linked=(await names()).links[a]
assert.deepEqual(linked.aliases,['PAT J. LANE','Pat Lane'])
// A later week and different session can apply the saved employee without changes.
await save('2027-01-31',{})
const jo=(await names()).links[b]
await assert.rejects(save('2027-02-07',{[b]:{revision:jo.revision,alias:'Pat J Lane',aliasOwner:null}},0,b),/matches changed/)
assert.deepEqual((await names()).links[a].aliases,linked.aliases)
await save('2027-02-07',{[b]:{revision:jo.revision,alias:'Pat J Lane',aliasOwner:a,role:'CWA'}},0,b)
const corrected=(await names()).links
assert.deepEqual(corrected[a].aliases,['Pat Lane'])
assert.equal(corrected[a].payroll,'Lane, Pat')
assert.equal(corrected[b].payroll,'West, Jo')
assert.deepEqual(corrected[b].aliases,['Pat J Lane'])
assert.equal(corrected[b].role,'CWA')
await assert.rejects(save('2027-02-14',{[a]:{revision:linked.revision,alias:'Pat J Lane',aliasOwner:a}},0,a),/matches changed/)
await db.exec('reset role')
assert.equal((await db.query("select plan->'shifts'->0->>'employeeId' id from labor_planner_private.drafts where week_start='2027-01-24'")).rows[0].id,a)
assert.equal((await db.query("select count(*)::int n from labor_planner_private.drafts where plan ? 'nameChanges'")).rows[0].n,0)
// An employee can appear on the confirmed schedule before the payroll import
// supplies their name. The new migration changes only the save requirement.
await db.exec(fs.readFileSync(new URL('../../supabase/migrations/20261229180000_allow_pending_planner_payroll.sql', import.meta.url),'utf8'))
const c='cccccccc-cccc-4ccc-accc-cccccccccccc'
await db.query('insert into employees(id,location_id,is_active,name) values($1,$2,true,$3)',[c,a,'Pending Employee'])
await db.exec('set role authenticated')
await save('2027-02-21',{[c]:{revision:0,alias:'Pending Middle Employee',aliasOwner:null,role:'CWA'}},0,c)
const pending=(await names()).links[c]
assert.equal(pending.payroll,null)
assert.equal(pending.first,'2027-02-21')
await save('2027-02-28',{},0,c)
await save('2027-03-07',{},0,c)
await save('2027-03-07',{},1,c)
assert.equal((await names()).links[c].payroll,null)
assert.equal((await employee(c)).name,'Pending Employee')
await assert.rejects(save('2027-03-14',{[c]:{revision:pending.revision,payroll:'Other, Site'}},0,c),/this wash/)
await assert.rejects(save('2027-03-14',{[c]:{revision:pending.revision,payroll:'Oil, Test'}},0,c),/this wash/)
await assert.rejects(save('2027-03-14',{[c]:{revision:pending.revision,payroll:'Lane, Pat'}},0,c),/already linked/)
await assert.rejects(names(b),/access denied/)
await assert.rejects(db.query('select * from labor_planner_private.names'),/permission denied/)
await db.exec('reset role')
assert.equal((await db.query("select plan->'shifts'->0->>'employeeId' id from labor_planner_private.drafts where week_start='2027-03-07'")).rows[0].id,c)
await db.query('insert into payroll_private.lines values($1,$2,$3,$4)',[a,'2027-03-13','Employee, Pending Middle','1519-0'])
await db.exec('set role authenticated')
assert.ok((await names()).payroll.includes('Employee, Pending Middle'))
await save('2027-03-14',{[c]:{revision:pending.revision,payroll:'Employee, Pending Middle'}},0,c)
assert.equal((await names()).links[c].payroll,'Employee, Pending Middle')
assert.equal((await employee(c)).name,'Pending Middle Employee')
assert.deepEqual((await names()).links[c].aliases,['Pending Middle Employee'])
assert.equal((await names()).links[a].payroll,'Lane, Pat')
await save('2027-03-21',{},0,c)
await db.exec('reset role')
console.log('Planner and shared payroll roster passed; returning unmatched employees can save and match later')
} finally { await db.close() }
