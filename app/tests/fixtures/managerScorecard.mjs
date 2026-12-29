// Optional standalone integration check in an isolated database.
// Run from app/ with @electric-sql/pglite available. No Supabase credentials.
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const id=n=>'00000000-0000-4000-9000-00000000000'+n
const s=id(1), t=id(2), admin=id(3), gm=id(4), other=id(5)
const asUser=n=>db.exec("set role authenticated; set test.uid='"+n+"'")
try {
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create schema leadership_private;create schema payroll_private;create schema labor_planner_private;create schema zero_wash_private;
create function auth.uid() returns uuid language sql as $$select current_setting('test.uid')::uuid$$;
create function leadership_private.site_access(uuid,uuid) returns boolean language sql as $$select $1='${admin}' and $2='${s}'$$;
create function labor_planner_private.holiday_budget(uuid,date,numeric,numeric,boolean) returns numeric language sql as $$select $3$$;
create table public.user_profiles(id uuid,name text,role text,location_id uuid,is_active boolean default true,deleted_at timestamptz);
create table public.locations(id uuid,name text,timezone text,operating_hours_override jsonb,downtime_tracking_enabled boolean default true,exclude_from_reporting boolean);
create table public.downtime_logs(id uuid default gen_random_uuid(),location_id uuid,started_at timestamptz,ended_at timestamptz,scope text,status text,downtime_type text,created_at timestamptz);
create table public.app_settings(key text,value jsonb);
create table payroll_private.lines(site uuid,ending date,hours numeric,department text,description text);
create table public.budget_targets(location_id uuid,target_month date,full_service_labor_percentage numeric,labor_hours_non_salary numeric,labor_hours_with_salary numeric);
create table public.checklist_submissions(location_id uuid,template_key text,period_date date,status text,submitted_at timestamptz,template_snapshot jsonb,answers jsonb,audit_approval jsonb);
create table leadership_private.actions(entry_id uuid,owner_id uuid,due_date date,completed_at timestamptz);
create table leadership_private.entries(id uuid,status text,location_id uuid,site_ids uuid[]);
create table zero_wash_private.alerts(id uuid,site uuid,day date,until_time time,detected_at timestamptz);
create table zero_wash_private.responses(alert uuid,answer text,answered_at timestamptz);
create table public.ownership_scorecard_entries(location_id uuid,score_month date,manager_name text,problem_solving int default 9,consistency int default 9,stay_open_mentality int default 9,team_leadership int default 9,compliance int default 9,communication int default 9,car_wash_knowledge int default 9,kpi_targeting int default 9,team_player int default 9,site_management int default 9);
insert into public.locations(id,name,timezone) values ('${s}','One','UTC'),('${t}','Two','UTC');
insert into public.user_profiles(id,name,role,location_id) values ('${admin}','Admin','admin',null),('${gm}','GM','store','${s}'),('${other}','Other','store','${t}');
insert into public.ownership_scorecard_entries(location_id,score_month,manager_name) values ('${s}','2025-01-01','Original');
insert into public.downtime_logs(location_id,started_at,ended_at,status,downtime_type,created_at) values
('${s}','2025-01-02 06:30Z','2025-01-02 09:00Z','resolved','IT','2025-01-02 06:35Z'),
('${s}','2025-01-02 08:30Z','2025-01-02 09:30Z','resolved','Unplanned','2025-01-02 10:35Z'),
('${s}','2025-01-02 10:30Z','2025-01-02 12:00Z','resolved','Weather','2025-01-02 10:40Z');
insert into zero_wash_private.alerts values ('${gm}','${s}','2025-01-02','09:00','2025-01-02 09:05Z'),('${other}','${s}','2025-01-02','15:00','2025-01-02 15:01Z');
insert into zero_wash_private.responses values ('${gm}','Down','2025-01-02 09:10Z'),('${other}','Down','2025-01-02 15:05Z');
insert into public.budget_targets values ('${s}','2025-01-01',null,185,230),('${s}','2024-12-01',null,185,230);
insert into payroll_private.lines select '${s}','2025-01-04'::date+i*7,100,'200','Regular' from generate_series(0,3) i;
insert into payroll_private.lines values ('${s}','2025-01-04',45,'200','Salary Regular Hours'),('${s}','2025-01-04',3,'200','Overtime');
insert into public.checklist_submissions values ('${s}','monthly_site_assessment','2025-01-01','submitted',now(),'{"definition":[{"id":"x","options":["Passed","Failed"]}]}','{"x":{"value":"Passed"}}',null);
insert into leadership_private.entries values ('${gm}','complete','${s}',null);
insert into leadership_private.actions values ('${gm}','${gm}','2025-01-02','2025-01-02 18:00Z');
`)
await db.exec(readFileSync('supabase/migrations/20261224200000_manager_scorecards.sql','utf8'))
await db.exec(`
alter table leadership_private.actions add column id uuid default gen_random_uuid(),add column action text,
  add column assigned_site uuid,add column disposition text;
insert into leadership_private.entries values ('${other}','published',null,array['${s}'::uuid]);
insert into leadership_private.actions(entry_id,owner_id,due_date,completed_at,disposition,assigned_site) values
 ('${other}','${gm}','2025-01-03',null,null,'${s}'),
 ('${other}','${gm}','2025-01-03','2025-01-06',null,'${s}'),
 ('${other}','${gm}','2025-01-03',null,'excused','${s}'),
 ('${other}','${gm}','2025-01-03',null,'canceled','${s}'),
 ('${other}','${gm}','2025-01-03',null,null,'${t}');
`)
await db.exec(readFileSync('supabase/migrations/20261230101000_manager_evidence.sql','utf8'))
const partial=async()=> (await db.query("select manager_scores.facts($1,$2,'2025-01-01','2025-01-02','UTC') facts",[s,gm])).rows[0].facts
assert.deepEqual((await partial()).actions,[1,1])
assert.equal((await partial()).labor,null)
assert.equal((await partial()).actionDetails.filter(a=>a.status==='Not yet due').length,1)
const get=async(site=s,manager=null,write=null,legacy=null)=>(await db.query("select public.manager_scorecard($1,'2025-01-01',$2,$3,$4) card",[site,manager,write,legacy])).rows[0].card
await asUser(admin)
const data=await get()
console.log(data.facts)
assert.deepEqual(data.facts.labor,[403,740])
assert.deepEqual(data.facts.actions,[1,3])
assert.deepEqual(data.facts.audit,[1,1])
assert.deepEqual(data.facts.reporting,[3,5])
assert.equal(data.facts.uptime[0],150)
await assert.rejects(get(t))
await assert.rejects(get(s,other))
const evidence={facts:data.facts,daily:[1,1],weekly:[1,1],entries:[1,1],rating:[5,4.8],
  reviews:[62,62],growth:[62,62],mix:[0.6,0.6],conversion:[0.1,0.1],revenue:[1,1]}
await assert.rejects(get(s,gm,{...evidence,conversion:[1,1]}))
await assert.rejects(get(s,gm,{...evidence,facts:{}}))
await get(s,gm,evidence)
await assert.rejects(get(s,gm,evidence))
await get(s,gm,null,data.legacy)
await asUser(other)
await assert.rejects(get())
assert.deepEqual((await get(t)).history,[])
await asUser(gm)
assert.equal((await get()).history.length,2)
const current=(await db.query("select public.manager_scorecard($1,date_trunc('month',now())::date) card",[s])).rows[0].card
assert.equal(current.manager,gm)
assert.deepEqual(current.people,[])
assert.equal(current.legacy,null)
assert.equal((await get()).legacy,null)
assert.equal((await get()).facts,null)
await assert.rejects(get(s,gm,evidence))
await assert.rejects(get(s,null,null,data.legacy))
await assert.rejects(db.query('select * from manager_scores.history'))
await db.exec(`reset role;update public.user_profiles set location_id=case when id='${gm}' then '${t}'::uuid else '${s}'::uuid end where role='store'`)
await asUser(gm)
assert.equal((await get(t)).history.length,2)
await asUser(other)
assert.equal((await get(s)).history.length,0)
console.log('Role, evidence, overlap, payroll, transfer and archive tests passed')
} catch(e){console.log(e.message,e.position,e.detail,e.where);process.exitCode=1}
await db.close()
