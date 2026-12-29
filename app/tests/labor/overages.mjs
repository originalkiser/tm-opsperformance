// Run from app/ with @electric-sql/pglite installed. No external database or accounts.
// Applies the real planner, payroll, meeting, holiday and scorecard migrations.
import {PGlite} from '@electric-sql/pglite'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const id=n=>'00000000-0000-4000-9000-00000000000'+n
const site=id(1), full=id(2), admin=id(3), gm=id(4)
const week='2025-01-05', ending='2025-01-11'
const file=name=>fs.readFileSync(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8')
const asUser=n=>db.exec("reset role; set role authenticated; set test.uid='"+n+"'")
const one=async(sql,args)=>Object.values((await db.query(sql,args)).rows[0])[0]
try {
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create schema leadership_private; create schema configuration_private; create schema facilities_private;
create schema am_compliance_private; create schema zero_wash_private;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create function configuration_private.is_super_admin(uuid) returns boolean language sql as $$select $1='${admin}'$$;
create function leadership_private.site_access(uuid,uuid) returns boolean language sql as $$select $1='${admin}'$$;
create table facilities_private.managers(user_id uuid);
create table am_compliance_private.assignments(account_id uuid,market text,starts_on date,ends_before date,timezone text);
create table public.locations(id uuid primary key,name text,site_code text,market text,timezone text,operating_hours_override jsonb,downtime_tracking_enabled boolean default true,exclude_from_reporting boolean);
create table public.user_profiles(id uuid primary key,name text,email text,role text,location_id uuid,is_active boolean default true,deleted_at timestamptz);
create table public.employees(id uuid,location_id uuid);
create table public.app_settings(key text,value jsonb);
create table public.budget_targets(location_id uuid,target_month date,full_service_labor_percentage numeric,labor_hours_non_salary numeric,labor_hours_with_salary numeric);
create table public.downtime_logs(id uuid,location_id uuid,started_at timestamptz,ended_at timestamptz,scope text,status text,downtime_type text,created_at timestamptz);
create table public.checklist_submissions(location_id uuid,template_key text,period_date date,status text,submitted_at timestamptz,template_snapshot jsonb,answers jsonb,audit_approval jsonb);
create table leadership_private.actions(entry_id uuid,owner_id uuid,due_date date,completed_at timestamptz,id uuid,action text,disposition text,assigned_site uuid);
create table leadership_private.entries(id uuid,status text,location_id uuid,site_ids uuid[]);
create table zero_wash_private.alerts(id uuid,site uuid,day date,until_time time,detected_at timestamptz);
create table zero_wash_private.responses(alert uuid,answer text,answered_at timestamptz);
create table public.ownership_scorecard_entries(location_id uuid,score_month date,manager_name text,problem_solving int,consistency int,stay_open_mentality int,team_leadership int,compliance int,communication int,car_wash_knowledge int,kpi_targeting int,team_player int,site_management int);
create table configuration_private.operating_closures(business_date date,location_id uuid);
create table configuration_private.short_days(business_date date,location_id uuid,regular_minutes integer,opens time,closes time);
create function public.maintenance_board(date) returns text language sql as $$ select ''::text /*
'code',l.site_code
d.started_at < p_week+7 and d.ended_at>=p_week
j.updated_at>=p_week and j.updated_at<p_week+7
s.period_date=p_week
*/ $$;
insert into public.locations(id,name,site_code,timezone) values('${site}','One','1520','UTC'),('${full}','Two','1521','UTC');
insert into public.user_profiles(id,name,role,location_id) values('${admin}','Admin','admin',null),('${gm}','GM','store','${site}');
insert into public.budget_targets values('${site}','2025-01-01',null,185,230),('${full}','2025-01-01',.3,0,0),('${site}','2024-12-01',null,185,230);
`)
await db.exec(fs.readFileSync(new URL('../../supabase/migration7.sql',import.meta.url),'utf8').replace(/drop policy[\s\S]*?;|create policy[\s\S]*?;/g,''))
for(const name of ['20261123001213_weekly_labor_planner','20261215090000_weekly_payroll','20261216010000_meeting_hours',
  '20261216040000_gm_hour_budgets','20261221233000_local_reporting_labor']) await db.exec(file(name+'.sql').replace(/create function public\.gm_meeting_photos[\s\S]*$/,'commit;')) // Photos are unrelated.
await db.exec('begin;'+file('20261224150000_holiday_hours.sql').split('-- Each calendar day owns')[1].replace(/^/,'--'))
await db.exec(file('20261224200000_manager_scorecards.sql'))
await db.exec(file('20261230101000_manager_evidence.sql'))
const before={}
const budget=salary=>one('select labor_planner_private.holiday_budget($1,$2,185,230,$3)',[site,week,salary])
before.hourly=await budget(false)
await db.exec(file('20261229170000_approved_hourly_overages.sql'))
await db.exec(`insert into payroll_private.weeks select '2025-01-04'::date+i*7,1,'${admin}' from generate_series(0,3) i;
insert into payroll_private.lines select '2025-01-04'::date+i*7,'${site}','1520-0','P'||p,'Regular',case when i=1 then 45 else 37 end,1,1
  from generate_series(0,3) i,generate_series(1,5) p;`)
const approve=(hours,reason='GM PTO',where=site,when=week)=>one('select public.approve_weekly_labor_overage($1,$2,$3,$4)',[where,when,hours,reason])
const planner=()=>one('select public.weekly_labor_planner($1,$2)',[site,week])
const payroll=()=>one('select public.weekly_payroll_report($1)',[ending])
const meeting=()=>one('select public.meeting_labor_hours($1,$2)',[ending,[site]])
const labor=()=>one("select public.manager_scorecard($1,'2025-01-01')",[site]).then(r=>r.facts.labor)

// Unchanged until someone approves hours.
assert.equal(+before.hourly,185)
assert.equal(+await budget(false),185); assert.equal(+await budget(true),230)
await asUser(gm)
await assert.rejects(approve(40),/Only authorized Admin/)
await assert.rejects(db.query('select * from labor_planner_private.hourly_overages'),/permission denied/)
assert.equal((await planner()).overage,null)
await asUser(admin)
assert.deepEqual(await labor(),[4*185+40,4*185])
await assert.rejects(approve(40,' '),/reason/)
await assert.rejects(approve(-1),/500/)
await assert.rejects(approve(501),/500/)
await assert.rejects(approve(40,'x',site,'2025-01-06'),/Sunday/)
await assert.rejects(approve(40,'x',full),/hourly labor budget/)
await assert.rejects(approve(40,'x',site,'2025-03-02'),/hourly labor budget/)

// Every labor view uses the same approved hours, for that week only.
await approve(40)
const plan=await planner()
assert.equal(plan.target.labor_hours_non_salary,225); assert.equal(plan.target.labor_hours_with_salary,230)
assert.equal(plan.target.regular_hourly,185)
assert.deepEqual([plan.overage.hours,plan.overage.reason,plan.overage.by],[40,'GM PTO','Admin'])
assert.deepEqual(await labor(),[4*185+40,4*185+40])
const met=JSON.stringify(await meeting())
assert.match(met,/"hourlyBudget":225/); assert.match(met,/"budget":230/)
await asUser(gm)
const report=await payroll()
assert.deepEqual([report.hourlyHours,report.hourlyBudget,report.combinedBudget],[225,225,230])
assert.equal((await planner()).overage.hours,40)

// A draft saved against the approved budget passes the existing validation.
const inputs={hours:{sun:{},monSat:{}},settings:{prep:60,middayStart:720,middayEnd:1020,peak:40},traffic:{},trafficEnd:week,timezone:'UTC',
  budget:{method:'hours',hourly:225,combined:230,percentage:null}}
assert.equal(await one('select public.save_weekly_labor_plan($1,$2,0,$3)',[site,week,JSON.stringify({shifts:[],inputs})]),1)

// Changes replace the total, log both values, and combined never trails hourly.
await asUser(admin)
await approve(60.5,'GM PTO and training')
assert.equal((await planner()).target.labor_hours_non_salary,245.5)
assert.equal((await planner()).target.labor_hours_with_salary,245.5)
await approve(40)
await db.exec('reset role')
await db.query('insert into configuration_private.operating_closures values($1,null)',['2025-01-08'])
assert.equal(+await budget(false),199); assert.equal(+await budget(true),204)
await asUser(admin)
await approve(0)
assert.equal((await planner()).overage,null)
await db.exec('reset role')
assert.equal(+await budget(false),159); assert.equal(+await budget(true),204)
// Same person, second worked site. Exclude salary and oil, and prorate a half day.
await db.exec(`insert into payroll_private.lines values
  ('${ending}','${full}','1521-2','P1','Regular',8,1,1),
  ('${ending}','${site}','1520-1','P1','Regular',4,1,1),
  ('${ending}','${site}','1520-0','GM','Salary Regular Hours',45,1,1);
  insert into configuration_private.short_days values('2025-01-09','${site}',600,'08:00','13:00');`)
assert.equal(+await budget(false),145)
await asUser(admin)
assert.deepEqual(await labor(),[780,700])
await db.exec('reset role')
await db.exec("delete from payroll_private.lines where ending='2025-01-25'")
await asUser(admin)
assert.equal(await labor(),null)
await db.exec('reset role')
const log=(await db.query('select summary,changed_by_name from public.edit_audit_log order by changed_at')).rows
assert.deepEqual(log.map(r=>r.summary.replace(/^.*: /,'')),['0 → 40 (GM PTO)','40 → 60.5 (GM PTO and training)','60.5 → 40 (GM PTO)','40 → 0 (GM PTO)'])
assert.equal(log[0].changed_by_name,'Admin')
console.log('Approval access, shared budgets, draft validation, holidays, removal and audit tests passed')
} catch(e){console.log(e.message,e.position||'',e.detail||'',e.where||'',e.stack?.split('\n').filter(l=>l.includes('overages.mjs')).join());process.exitCode=1}
await db.close()
