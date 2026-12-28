import {handlePassword} from '../../supabase/functions/crew-password/handler.js'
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
create function public.can_maintain_employee_roster(loc uuid) returns boolean language sql security definer as $$ select exists(select from public.user_profiles where id=auth.uid() and is_active and location_id=loc) $$;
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
await db.exec('alter table employees add show_hourly boolean default true')
await db.exec(`
 alter table user_profiles add primary key(id), add name text, add email text;
 create table auth.users(id uuid primary key,email text unique,role text,raw_app_meta_data jsonb default '{}',
   raw_user_meta_data jsonb,email_confirmed_at timestamptz,invited_at timestamptz,
   is_anonymous boolean default false,deleted_at timestamptz,banned_until timestamptz);
 create table auth.sessions(id uuid primary key,user_id uuid,created_at timestamptz default clock_timestamp(),not_after timestamptz);
 create function public.handle_new_user() returns trigger language plpgsql as $$
 begin insert into public.user_profiles(id,role) values(new.id,'store'); return new; end $$;
 create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
`)
for(const file of ['20261123001213_weekly_labor_planner.sql','20261223160000_crew_schedule.sql','20261223193000_crew_shared_auth.sql','20261224140000_crew_password.sql','20261228190000_crew_messages.sql'])
 await db.exec(fs.readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'))
const query=(s,args=[])=>db.query(s,args).then(r=>r.rows[0]?.v)
const w=await query("select (date_trunc('week',now())::date+13)::text v")
const manage=(action='read',data={},site=a)=>query('select public.crew_manage($1,$2,$3,$4) v',[site,w,action,data])
const subject=id=>'1'+id.slice(1)
const crew=(id,action='read',data={},identity=id)=>query('select public.crew_session($1,$2,$3,$4,$5) v',[subject(identity),id,w,action,data])
const provision=(site,employee)=>query('select public.crew_provision_target($1,$2) v',[site,employee])
const account=(id,email,role,meta)=>query('insert into auth.users(id,email,role,raw_app_meta_data) values ($1,$2,$3,$4)',[id,email,role,meta])
await assert.rejects(account(a,'stranger@example.org','authenticated',{}))
const onboard=async(id,email,role,meta)=>{
 await db.exec('begin')
 try {
   await account(id,email,'',{})
   assert.equal(await query('select count(*)::int v from user_profiles where id=$1',[id]),0)
   await query('update auth.users set role=$1 where id=$2',[role,id])
   await query('update auth.users set raw_app_meta_data=$1 where id=$2',[meta,id])
   await db.exec('commit')
 }catch(e){await db.exec('rollback');throw e}
}
await onboard('22222222-2222-4222-8222-222222222222','manager@example.org','authenticated',{tm_ops_managed:true})
assert.equal(await query("select role v from user_profiles where email='manager@example.org'"),'store')
assert.equal(await query("select count(*)::int v from user_profiles"),2)
{
const origin='https://pilot.example'
const creds=(op,employee=a,email=null)=>query('select public.crew_credentials($1,$2,$3,$4) v',[a,op,employee,email])
const rpc=(host,op,args)=>query('select public.crew_password_gateway($1,$2,$3) v',[host,op,args])
const send=async(input,token='',host=origin)=>{
 const r=await handlePassword(new Request(origin,{method:'POST',headers:{Origin:host,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(input)}),rpc)
 return {status:r.status,data:await r.json()}
}
await db.exec('set role authenticated')
await assert.rejects(creds('issue'))
await assert.rejects(rpc(origin,'attempt',{}))
await db.exec("reset role;insert into crew_private.password_sites(site,origin) values('"+a+"','"+origin+"');set role anon")
await assert.rejects(creds('issue'))
await assert.rejects(rpc(origin,'session',{}))
await db.exec("set role authenticated")
await assert.rejects(query("select public.crew_credentials(,'issue',) v",[b,a]))
const issued=await creds('issue')
assert.match(issued.username,/^tm[0-9a-f]{10}$/)
assert.equal((await creds('status')).accounts[a].temporary,true)
assert.ok(!JSON.stringify(await creds('status')).includes(issued.temporary))
await assert.rejects(creds('issue'))
await assert.rejects(creds('email',a,'pat@example.org'))
await db.exec('set role service_role')
const login={action:'login',username:issued.username,password:issued.temporary}
const pass='Seven ships cross an ocean.'
assert.equal((await send(login,'','https://other.example')).status,401)
assert.equal((await send({...login,password:'wrong'})).status,401)
assert.deepEqual((await send(login)).data,{changeRequired:true})
assert.equal((await send({...login,replacement:'short'})).status,422)
const first=(await send({...login,replacement:pass})).data.token
assert.equal(first.length,64)
assert.equal((await send({action:'messages',data:{summary:true}},first)).data.contacts[0].id,'team')
assert.equal((await send({action:'read'},first)).data.id,a)
assert.equal((await send({action:'read'},first,'https://other.example')).status,401)
assert.equal((await send(login)).status,401)
assert.equal((await send({action:'logout'},first)).status,200)
assert.equal((await send({action:'messages',data:{body:'blocked'}},first)).status,401)
assert.equal((await send({action:'read'},first)).status,401)
const second=(await send({...login,password:pass})).data.token
const hours=Array(7).fill([540,1020])
assert.deepEqual((await send({action:'availability',data:{hours}},second)).data.availability,hours)
const stale=await rpc(origin,'attempt',{username:issued.username})
await db.exec('set role authenticated')
const reset=await creds('reset')
assert.equal(reset.username,issued.username)
await db.exec('set role service_role')
assert.equal(await rpc(origin,'finish',{username:issued.username,version:stale.version,digest:'f'.repeat(64)}),null)
assert.equal((await send({action:'read'},second)).status,401)
for(let i=0;i<5;i++)assert.equal((await send(login)).status,401)
assert.equal((await send({...login,password:reset.temporary})).status,401)
await db.exec("reset role;update crew_private.passwords set window_start=now()-interval '20 minutes', temporary_until=now()-interval '1 second';set role service_role")
assert.equal((await send({...login,password:reset.temporary})).status,401)
await db.exec('set role authenticated')
const last=await creds('reset')
await db.exec('set role service_role')
const expiring=(await send({...login,password:last.temporary,replacement:pass})).data.token
await db.exec("reset role; update crew_private.passwords set expires=now()-interval '1 second';set role service_role")
assert.equal((await send({action:'read'},expiring)).status,401)
const third=(await send({...login,password:pass})).data.token
assert.equal((await send({action:'read'},third)).data.id,a)
await db.exec("reset role;update crew_private.password_sites set email_ready=true;set role authenticated")
await assert.rejects(creds('email',a,'manager@example.org'))
assert.ok((await creds('email',a,'pat@example.org')).linked)
assert.deepEqual((await manage()).members.find(x=>x.id===a).availability,hours)
assert.equal((await provision(a,a)).email,'pat@example.org')
await db.exec('set role service_role')
assert.equal((await send({action:'read'},third)).status,401)
await db.exec('set role authenticated')
await manage('revoke',{employee:a})
const transfer=await creds('issue')
await db.exec("reset role;update public.employees set location_id='"+b+"' where id='"+a+"';set role authenticated")
await assert.rejects(creds('issue',a))
await db.exec("set role service_role")
assert.equal((await send({action:'login',username:transfer.username,password:transfer.temporary})).status,401)
await db.exec("reset role;update public.employees set location_id='"+a+"' where id='"+a+"';set role authenticated")
await creds('issue')
await manage('revoke',{employee:a})
await db.exec('reset role')
assert.equal(await query('select count(*)::int v from crew_private.passwords'),0)
console.log('Password issuance, denial, activation, session, reset, expiry, throttle, email conversion and revocation passed')
}

await assert.rejects(account(subject(a),'new@example.org','crew_employee',{crew_employee_id:a}))
assert.equal(await query("select to_regprocedure('public.crew_access(text,uuid,date,text,jsonb)') is null v"),true)
await db.exec('set role anon')
await assert.rejects(crew(a),/permission denied/)
await assert.rejects(provision(a,a),/permission denied/)
const route=()=>query('select public.crew_code_route($1) v',[a+'@example.org'])
await assert.rejects(route(),/permission denied/)
const plan={inputs,shifts:[{...shifts[0],private:'test'},{...shifts[0],employeeId:b,role:'CWA 2',start:780,end:1140,breakStart:900}]}
const save=revision=>query('select public.save_weekly_labor_plan($1,$2,$3,$4) v',[a,w,revision,plan])
await db.exec('set role authenticated')
await assert.rejects(manage('read',{},b),/permission denied|insufficient_privilege/)
await assert.rejects(crew(a),/permission denied/)
await assert.rejects(query('select * from crew_private.members'),/permission denied/)
await assert.rejects(manage('invite',{employee:a,email:'manager@example.org'}),/assigned/)
for(const id of [a,b])await manage('invite',{employee:id,email:id+'@example.org'})
await save(0)
await assert.rejects(provision(b,a))
assert.equal((await provision(a,a)).ready,false)
await db.exec('reset role')
await assert.rejects(account(subject(a),a+'@example.org','authenticated',{tm_ops_managed:true}))
for(const id of [a,b]){
 await onboard(subject(id),id+'@example.org','crew_employee',{crew_employee_id:id})
 await query('insert into auth.sessions(id,user_id) values ($1,$2)',[id,subject(id)])
}
assert.equal(await query("select count(*)::int v from user_profiles"),2)
await assert.rejects(query('insert into user_profiles(id) values ($1)',[subject(a)]))
await assert.rejects(query("update auth.users set role='authenticated' where id=$1",[subject(a)]))
await assert.rejects(query("update auth.users set email='other@example.org' where id=$1",[subject(a)]))
await assert.rejects(crew(a))
assert.equal(await route(),'confirm')
await db.exec("update auth.users set email_confirmed_at=now();set role authenticated")
assert.equal((await provision(a,a)).ready,true)
await assert.rejects(route(),/permission denied/)
await db.exec("set role service_role")
await assert.rejects(query('select * from crew_private.identities'),/permission denied/)
await db.exec("reset role; update auth.sessions set not_after=now()-interval '1 minute'")
await assert.rejects(crew(a))
await db.exec("update auth.sessions set not_after=null")
await db.exec('set role service_role')
assert.equal(await route(),'otp')
assert.deepEqual((await crew(a)).shifts,[])
await assert.rejects(crew(a,'read',{},b))
await db.exec('set role authenticated')
await assert.rejects(manage('publish',{revision:0}),/reload/)
await manage('publish',{revision:1})
await db.exec('set role service_role')
const board=await crew(a)
await crew(b)
const chat=(id,data)=>crew(id,"messages",data)
assert.equal((await chat(a,{to:b,body:"Private"})).items.length,1)
assert.equal((await chat(b,{to:a})).contacts.find(c=>c.id===a).unread,true)
assert.equal((await chat(b,{to:a,seen:"1"})).contacts.find(c=>c.id===a).unread,false)
await assert.rejects(chat(a,{to:subject(a),body:"No"}))
await assert.rejects(chat(a,{body:"  "}))
await chat(a,{to:"managers",body:"Manager only"})
assert.equal((await chat(b,{to:"managers"})).items.length,0)
await db.exec("set role authenticated")
const inbox=(site,data)=>query("select public.crew_manager_messages($1,$2) v",[site,data])
await assert.rejects(inbox(b,{}))
assert.equal((await inbox(a,{to:a})).items[0].body,"Manager only")
assert.equal((await inbox(a,{})).items.length,0)
await inbox(a,{body:"Everyone"})
await db.exec("set role service_role")
assert.equal((await chat(b,{site:b})).items[0].body,"Everyone")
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
// Allow only the paired location, never an arbitrary site or oil center.
await assert.rejects(crew(a,'read',{site:b}))
await db.exec("reset role; update locations set site_code=case when id='"+a+"' then '1528-Dunedin' else '1529-1' end")
const other=async()=>query('select crew_private.peer($1) v',[a])
assert.equal(await other(),null)
for (const [x,y] of [['1531','1532'],['1528-Dunedin','1529-Largo']]){
 await db.query('update locations set site_code=case when id=$1 then $2 else $3 end',[a,x,y])
 assert.equal(await other(),b)
 assert.equal(await query('select crew_private.peer($1) v',[b]),a)
}
await db.exec("update user_profiles set location_id='"+b+"';set role authenticated")
const partners=site=>query('select public.crew_partner_roster($1) v',[site])
assert.equal((await partners(b)).length,2)
assert.deepEqual(await partners(a),[])
await assert.rejects(inbox(a,{}))
assert.deepEqual((await inbox(b,{})).items,[])
// No schedule or shift is required for a member of the paired roster.
const c='cccccccc-cccc-4ccc-accc-cccccccccccc'
await db.exec('reset role')
await query("insert into employees(id,location_id,name,is_active) values($1,$2,'Riley',true)",[c,b])
await db.exec('set role authenticated')
await manage('invite',{employee:c,email:c+'@example.org'},b)
await db.exec('reset role')
await onboard(subject(c),c+'@example.org','crew_employee',{crew_employee_id:c})
await query('insert into auth.sessions(id,user_id) values ($1,$2)',[c,subject(c)])
await db.exec("update auth.users set email_confirmed_at=now() where email_confirmed_at is null;set role service_role")
const directory=await chat(a,{summary:true})
const shared=directory.contacts.find(x=>x.id.startsWith('shared:')).id
assert.ok(directory.contacts.some(x=>x.name==='Shared team · 1528 + 1529'))
assert.ok(directory.contacts.some(x=>x.id===c&&x.name==='Riley [1529]'))
await chat(a,{to:c,body:'Private across sites'})
assert.equal((await chat(c,{to:a})).items[0].body,'Private across sites')
assert.equal((await chat(c,{summary:true})).contacts.find(x=>x.id===a).unread,true)
assert.equal((await chat(c,{to: a,body:'Reply'})).items.length,2)
assert.equal((await chat(a,{to:c})).items[1].body,'Reply')
assert.deepEqual((await chat(c,{to:'team'})).items,[])
await chat(c,{to:shared,body:'Both teams'})
assert.equal((await chat(a,{to:shared})).items[0].body,'Both teams')
assert.equal((await chat(b,{to:shared})).items.length,1)
assert.deepEqual((await chat(c,{to:'managers:'+a})).items,[])
await db.exec('set role authenticated')
assert.equal((await inbox(b,{to:shared})).items.length,1)
assert.deepEqual((await inbox(b,{to:a})).items,[])
await inbox(b,{to:a,body:'Largo managers'})
await db.exec('set role service_role')
assert.equal((await chat(a,{to:'managers:'+b})).items[0].body,'Largo managers')
assert.equal((await chat(a,{to:'managers'})).items[0].body,'Manager only')
// Exercise the configurable production pair lookup and toggle in the isolated database.
await db.exec(`reset role;
 alter table public.locations add column exclude_from_reporting boolean default false;
 create schema pos_import_private;
 create function pos_import_private.require_admin() returns void language plpgsql as $$ begin
   if not exists(select from public.user_profiles where id=auth.uid() and role='admin') then raise insufficient_privilege; end if;
 end $$;
 update public.user_profiles set role='admin' where id='${a}';`)
await db.exec(fs.readFileSync(new URL('../../supabase/migrations/20261224160000_shared_scheduling.sql',import.meta.url),'utf8'))
const share=enabled=>query('select public.set_employee_sharing($1,$2,$3) v',[a,b,enabled])
await db.exec('set role authenticated')
assert.equal((await share(false))[a],undefined)
await db.exec('set role service_role')
await assert.rejects(chat(a,{to:c,site:b}))
await assert.rejects(chat(c,{to:shared}))
await assert.rejects(chat(a,{to:'managers:'+b,body:'Denied'}))
assert.ok(!(await chat(a,{})).contacts.some(x=>x.id===c))
await db.exec('set role authenticated')
assert.equal((await share(true))[a],b)
await db.exec("reset role;update user_profiles set role='store' where id='"+a+"';set role authenticated")
assert.equal((await inbox(b,{to:shared})).items[0].body,'Both teams')
await assert.rejects(manage('revoke',{employee:a},b))
const visiting=revision=>query('select public.save_weekly_labor_plan($1,$2,$3,$4) v',[b,w,revision,{inputs,shifts:[shifts[0]]}])
// The earlier exchange moved Pat to 13:00. An adjacent shift is valid, an overlap is not.
shifts[0].end=840
await assert.rejects(visiting(0),/Overlapping shift/)
shifts[0].end=780
shifts[0].day=2
await visiting(0)
await visiting(1)
await manage('publish',{revision:2},b)
await db.exec('set role service_role')
const second=await crew(a,'read',{site:b})
assert.equal(second.location.id,b)
assert.equal(second.team.find(x=>x.id===a).name,'Pat [1528]')
assert.equal(second.sites.length,2)
assert.ok(second.sites.every(s=>s.mine.length===1))
assert.equal((await crew(a,'availability',{site:b,hours:Array(7).fill(null)})).location.id,b)
await crew(a,'ack',{site:b,revision:2})
assert.equal((await crew(a)).ack,false)
const offer=(await crew(a,'request',{site:b,kind:'Cover',day:2,partner:b,revision:2})).requests[0]
assert.equal(offer.status,'Offered')
await db.exec("reset role; update user_profiles set location_id='"+a+"';set role authenticated")
await manage('revoke',{employee:b})
await db.exec('set role service_role')
assert.equal((await crew(a,'read',{site:b})).requests[0].status,'Cancelled')
await db.exec("set role service_role")
await assert.rejects(crew(b))
await db.exec('set role authenticated')
await manage('invite',{employee:b,email:b+'@example.org'})
await db.exec('set role service_role')
await assert.rejects(crew(b)) // old session predates the new invitation
await db.exec("reset role;update public.employees set is_active=false;update public.employees set is_active=true;set role service_role")
await assert.rejects(crew(a))
assert.equal(await route(),null)
console.log('Crew membership, isolation, publishing, acknowledgment and swap checks passed')
} finally {await db.close()}
