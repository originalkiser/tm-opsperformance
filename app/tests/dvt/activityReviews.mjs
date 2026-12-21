// From app/ with @electric-sql/pglite@0.3.14 installed locally, run node tests/dvt/activityReviews.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { readActivity } from '../../src/utils/activityReviews.js'

const db = new PGlite()
const migration = name => fs.readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
const sid = '00000000-0000-0000-0000-000000000001'
const uid = '00000000-0000-0000-0000-000000000002'
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
await db.exec(`
  create role authenticated; create role anon;
  create schema auth; create schema configuration_private; create schema dvt_private;
  create function auth.uid() returns uuid language sql as $$select '${uid}'::uuid$$;
  create function configuration_private.is_super_admin(uuid) returns boolean language sql as $$select true$$;
  create table public.user_profiles(id uuid,role text,location_id uuid,is_active boolean,deleted_at timestamptz);
  insert into user_profiles values('${uid}','admin',null,true,null);
  create table public.locations(id uuid default gen_random_uuid(),site_code text,name text,market text,timezone text,exclude_from_reporting boolean);
  create table public.manager_locations(manager_id uuid,location_id uuid);
  create table dvt_private.snapshots(id uuid primary key,status text,source_at timestamptz,source_date date,published_at timestamptz);
  insert into dvt_private.snapshots values('${sid}','published',now(),current_date,now());
  create table dvt_private.publication_history(id int,snapshot_id uuid,occurred_at timestamptz);
  insert into dvt_private.publication_history values(1,'${sid}',now());
  create table dvt_private.snapshot_sites(snapshot_id uuid,location_id uuid,site_code text,takeover date,cutoff date,closed_in_workbook boolean);
  create table dvt_private.review_feeds(snapshot_id uuid,first_day date,last_day date,sites jsonb);
  insert into dvt_private.review_feeds values('${sid}',current_date-30,current_date-3,'{}');
  create table dvt_private.periods(snapshot_id uuid,site_code text,grain text,provisional boolean,metrics jsonb,period_end date,invalid_columns text[]);
`)
await db.exec(migration('20261209173512_dvt_customer_review_retention'))
const metrics = migration('20261209210000_site_performance_reporting_and_widths')
await db.exec(metrics.slice(metrics.indexOf('create or replace function dvt_private.report_official_metrics'),metrics.lastIndexOf('commit;')))
await db.exec(migration('20261221210000_activity_reviews'))
const preview = async (rows, token = null) => (await one('select public.import_activity_reviews($1,$2) as plan',[JSON.stringify(rows),token])).plan
const { day } = await one("select ((now() at time zone 'America/New_York')::date-1)::text as day")
const sample = { code:'1512',date:day,source:'Google',rating:5,reviewer:'Test A',message:'Great',response:'' }
const rows = process.argv[2] ? await readActivity(new Blob([fs.readFileSync(process.argv[2])])) :
  [sample,{...sample,response:'Thanks'},{...sample,reviewer:'Test B',rating:4}]
await db.query('insert into locations(site_code,name) select code,code from unnest($1::text[]) s(code)',[[...new Set(rows.map(r=>r.code))]])
await db.exec(`insert into dvt_private.snapshot_sites select '${sid}',id,site_code,current_date-100,current_date,false from locations`)
const plan = await preview(rows)
console.log({total:plan.total,newCount:plan.new_count,repeated:plan.repeated})
if (!process.argv[2]) assert.equal(plan.new_count,2)
assert.ok(plan.new_count>0)
assert.equal((await one('select count(*) n from dvt_private.activity_reviews')).n,0)
assert.equal((await preview(rows,plan.token)).applied,true)
assert.equal((await preview(rows)).new_count,0)
assert.equal((await preview(rows.slice(1).map(r=>({...r,response:'Updated'})))).new_count,0)
await assert.rejects(preview(rows,plan.token),/changed/)
const history = async () => (await one('select public.customer_review_history() h')).h
const report = async () => (await one("select dvt_private.report_official_metrics(array(select id from locations),current_date-90,current_date,true,false) h")).h
const total = async () => (await report()).sites.flatMap(s=>Object.values(s.reviews.days)).flat().reduce((a,b)=>a+b,0)
assert.equal(await total(),plan.new_count)
assert.equal((await history()).summary.count,plan.new_count)
const r = rows[0]
await db.exec(`insert into dvt_private.review_detail_jobs values('${sid}','test',1,1,false)`)
await db.query(`insert into dvt_private.review_detail_queue(snapshot_id,sequence,site_code,review_date,source,reviewer,rating,message,public_response,content_hash,occurrence)
  values('${sid}',1,$1,$2,$3,$4,$5,$6,'other reply','x',1)`,[r.code,r.date,r.source,r.reviewer,r.rating,r.message])
await assert.rejects(preview([r]),/Finish processing/)
await db.exec('select dvt_private.drain_review_details()')
assert.equal(await total(),plan.new_count)
assert.equal((await history()).summary.count,plan.new_count)
assert.equal((await preview([r])).existing,1)
const next = {...r,reviewer:'Synthetic new person',rating:3}
const overlap = await preview([r,next])
assert.equal(overlap.existing,1)
assert.equal(overlap.new_count,1)
await preview([r,next],overlap.token)
assert.equal(await total(),plan.new_count+1)
assert.equal((await history()).summary.count,plan.new_count+1)
await db.query('update dvt_private.review_feeds set sites=$1',[JSON.stringify({[r.code]:{[r.date]:[0,0,0,0,2]}})])
assert.equal((await preview([{...r,reviewer:'Uncertain'}])).held,1)
assert.equal((await preview([{...r,rating:r.rating===1?2:1}])).held,1)
await assert.rejects(preview([{...r,code:'9999'}]),/Check Activity/)
await db.exec('create or replace function configuration_private.is_super_admin(uuid) returns boolean language sql as $$select false$$')
await assert.rejects(preview(rows),/Super Admin/)
await db.close()
console.log('Activity review checks passed')
