import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const engine = process.env.PGLITE_MODULE
test('grouping, cross-site isolation, PM carryover and signed close/reopen', {skip:!engine},async t=>{
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(()=>db.close())
  const read = path=>readFile(new URL(path,import.meta.url),'utf8')
  await db.exec(await read('./leadership/workspace_postgres.sql'))
  await db.exec(`
    create table public.checklist_submissions(id uuid primary key default gen_random_uuid(),location_id uuid,
      template_key text,template_snapshot jsonb,answers jsonb,status text,period_date date,submitted_at timestamptz,manager_name text);
    create table public.downtime_logs(id uuid,location_id uuid,started_at timestamptz,ended_at timestamptz,reason text,details text,resolution_notes text);
  `)
  await db.exec(await read('../supabase/migrations/20261213020000_maintenance.sql'))
  await db.exec(await read('../supabase/migrations/20261222233000_pm_repair_followup.sql'))
  const site='10000000-0000-4000-8000-000000000001', other=site.slice(0,-1)+'2'
  const one=async (sql,args=[]) => (await db.query(sql,args)).rows[0]
  const start=(day,loc=site)=>one(`insert into public.checklist_submissions(location_id,template_key,period_date,status,template_snapshot,answers)
    values($1,'weekly_pm',$2,'draft','{"definition":[{"id":"a","text":"Pump"},{"id":"b","text":"Filter"}]}','{}') returning id,template_snapshot`,[loc,day])
  const submit=(draft,obj)=>one("update public.checklist_submissions set status='submitted',answers=$1 where id=$2 returning id",[JSON.stringify(obj),draft.id])
  const source=await start('2026-12-08')
  const answers={a:{value:'No',service:true,service_note:'Motor'},b:{value:'No',service:true,service_note:'Same pump'}}
  await submit(source,answers)
  await submit(await start('2026-12-08',other),answers)
  const actor=async i=>db.exec("reset role; set role authenticated; set request.jwt.claim.sub='00000000-0000-4000-8000-00000000000"+i+"'")
  const jobs=async()=>((await one("select public.maintenance_board('2026-12-06') as board")).board.jobs||[])
  await actor(1)
  const initial=await jobs(),[a,b]=initial.filter(j=>j.location_id===site)
  const group=id=>one("select public.maintenance_group($1,1,$2,1)",[a.id,id])
  await actor(3)
  await assert.rejects(group(b.id),/permission denied|insufficient_privilege/)
  await actor(1)
  await assert.rejects(group(initial.find(j=>j.location_id===other).id),/same site/)
  await group(b.id)
  await assert.rejects(group(b.id),/same site/)
  const primary=async()=> (await jobs()).find(j=>j.id===a.id)
  assert.equal((await primary()).duplicates[0].request_note,b.request_note)
  assert.equal((await jobs()).length,3)
  const complete=j=>one("select public.maintenance_save($1,$2,null,null,'Completed','Motor','Replaced')",[j.id,j.revision])
  await assert.rejects(complete({...b,revision:2}),/changed/)
  await db.exec('reset role')
  const open=await start('2026-12-15')
  assert.equal(open.template_snapshot.open_repairs.length,1)
  assert.equal(open.template_snapshot.open_repairs[0].items.length,2)
  await actor(1)
  await complete(await primary())
  assert.equal((await primary()).awaiting_pm,true)
  await db.exec('reset role')
  const check=await start('2026-12-22')
  const prompt=check.template_snapshot.definition[0]
  assert.equal(check.template_snapshot.definition.length,3)
  assert.match(prompt.instruction,/Same pump/)
  assert.equal((await start('2026-12-22',other)).template_snapshot.definition.length,2)
  await assert.rejects(submit(check,{}),/Review completed/)
  await assert.rejects(submit(check,{[prompt.id]:{value:'Still needs repair'}}),/Review completed/)
  await submit(check,{[prompt.id]:{value:'Still needs repair',explanation:'Leaks'}})
  await actor(1)
  assert.equal((await primary()).status,'Open')
  assert.equal((await primary()).review_note,'Leaks')
  await complete(await primary())
  await db.exec('reset role')
  const next=await start('2026-12-29')
  const approve={[next.template_snapshot.definition[0].id]:{value:'Confirm and close'}}
  await submit(next,approve)
  await submit(next,approve)
  assert.equal((await start('2027-01-05')).template_snapshot.definition.length,2)
  assert.deepEqual((await one('select answers from public.checklist_submissions where id=$1',[source.id])).answers,answers)
  await db.exec("update facilities_private.jobs set withdrawn=true where parent_id is not null")
  await db.exec("update facilities_private.jobs set withdrawn=false where parent_id is not null")
  assert.equal((await one('select status from facilities_private.jobs where id=$1',[a.id])).status,'Open')
  assert.equal((await one('select reviewed_in from facilities_private.jobs where id=$1',[a.id])).reviewed_in,next.id)
})
