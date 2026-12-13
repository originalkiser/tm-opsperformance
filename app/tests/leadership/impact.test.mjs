import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const engine=process.env.PGLITE_MODULE
test('Revenue Impact returns completed daily values and limits report scope', {skip:!engine}, async()=>{
  const { PGlite }=await import(engine)
  const db=new PGlite()
  const file=name=>readFile(new URL(name,import.meta.url),'utf8')
  try {
    await db.exec(await file('workspace_postgres.sql'))
    await db.exec(`
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
      create schema facilities_private;
      create function facilities_private.allowed() returns boolean language sql stable as $$ select auth.uid()='00000000-0000-4000-8000-000000000005' $$;
      update public.user_profiles set role='area_manager' where name='North site leader';
      alter table public.locations add column operating_hours_override jsonb;
      create schema dvt_private;
      create table dvt_private.publication_history(id int,snapshot_id int);
      create table dvt_private.snapshots(id int,source_date date);
      create table dvt_private.snapshot_sites(snapshot_id int,location_id uuid,site_code text,takeover date,cutoff date);
      create table dvt_private.periods(snapshot_id int,site_code text,grain text,period_end date,provisional boolean,metrics jsonb);
      create table public.app_settings(key text,value jsonb);
      create table public.budget_daily_revenue_goals(location_id uuid,business_date date,total_revenue_goal numeric);
      create table public.downtime_logs(location_id uuid,started_at timestamptz,ended_at timestamptz);
      insert into dvt_private.publication_history values(1,1);
      insert into dvt_private.snapshots values(1,'2026-12-10');
      insert into dvt_private.snapshot_sites select 1,id,site_code,'2025-01-01','2026-12-10' from public.locations;
      insert into dvt_private.periods values
        (1,'1001','daily','2026-12-07',false,'{"S":"0","Z":"10","T":"50","F":"0","CR":"1","other":"omit"}'),
        (1,'1001','daily','2026-12-08',true,'{"S":"88"}'),
        (1,'1001','monthly','2026-11-30',false,'{"S":"9000"}'),
        (1,'1001','daily','2026-12-10',false,'{"S":"90"}');
    `)
    await db.exec(await file('../../supabase/migrations/20261213160000_revenue_impact.sql'))
    const read=async actor=>{
      await db.exec('reset role; set role authenticated')
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",['00000000-0000-4000-8000-00000000000'+actor])
      return (await db.query("select public.revenue_impact('2026-12-01','2026-12-10') data")).rows[0].data
    }
    assert.equal((await read(1)).length,3)
    assert.equal((await read(2)).length,1)
    assert.equal(await read(4),null)
    const data=await read(5)
    assert.equal(data.length,3)
    assert.deepEqual(data[0].sales,{'2026-12-07':['0','10','50','0','1']})
    await db.exec("reset role; update public.user_profiles set is_active=false where name='South GM'")
    assert.equal(await read(5),null)
    await db.exec('reset role; set role anon')
    await assert.rejects(db.query("select public.revenue_impact('2026-12-01','2026-12-10')"))
  } finally {await db.close()}
})
