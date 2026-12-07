import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { summarizeDvtMetric } from '../../src/utils/dvtMetricAuthority.js'
import { parseDvtWorkbook } from '../../src/utils/dvtWorkbook.js'
const [workbookPath, pgLiteModule, rosterPath] = process.argv.slice(2)
if (!workbookPath || !pgLiteModule || !rosterPath) throw new Error('Usage: node tests/dvt/verify-snapshot.mjs <local workbook.xlsx> <absolute PGlite ESM entry file> <private approved roster.json>')
const { PGlite } = await import(pathToFileURL(pgLiteModule).href)
const db = new PGlite()
const migration = new URL('../../supabase/migrations/20261207163513_official_dvt_foundation.sql', import.meta.url)
const actor = '00000000-0000-0000-0000-000000000001'
const roster = await readFile(rosterPath,'utf8').then(JSON.parse)
const unmatched = roster.filter(site=>site.historical_only).map(site=>site.code)
const otherAdmin = '00000000-0000-0000-0000-000000000002'
await db.exec(`
  create role anon;
  create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
  $$;
  create table public.user_profiles(id uuid primary key, role text, is_active boolean, deleted_at timestamptz);
  create table public.locations(id uuid primary key default gen_random_uuid(), site_code text, exclude_from_reporting boolean default false);
  create schema configuration_private;
  create table configuration_private.super_admins(user_id uuid primary key);
  create function configuration_private.is_super_admin(p_actor uuid) returns boolean language sql stable as $$
    select exists (select 1 from configuration_private.super_admins c join public.user_profiles p on p.id=c.user_id
      where c.user_id=p_actor and p.role='admin' and p.is_active=true and p.deleted_at is null)
  $$;
  insert into public.user_profiles values ('${actor}','admin',true,null), ('${otherAdmin}','admin',true,null);
  insert into configuration_private.super_admins values ('${actor}');
`)
await db.exec(await readFile(migration,'utf8'))
const request = async (action,payload={}) => (await db.query(
  'select public.official_dvt_import($1,$2::jsonb) result',[action,JSON.stringify(payload)]
)).rows[0].result
await db.exec('set role authenticated')
await assert.rejects(request('status'), /Super Admin/)
await db.exec(`set request.jwt.claim.sub='${otherAdmin}';`)
assert.deepEqual(await request('access'), {allowed:false})
for(const action of ['begin','batch','publish','rollback','add_site','initialize_roster','comparison'])
  await assert.rejects(request(action), /Super Admin/)
await assert.rejects(db.query('select * from dvt_private.periods'), /permission denied/)
await db.exec('reset role')
const approved = roster.map(site=>site.code).sort()
const workbook = await parseDvtWorkbook(await readFile(workbookPath), '2026-12-07', approved)
assert.equal(workbook.sites.length,approved.length)
const excluded = workbook.sites.find(site=>site.closed && !unmatched.includes(site.code)).code
const reference = workbook.sites.find(site=>!site.closed && site.periods.some(period=>period.date==='2026-12-06' &&
  ['T','S','R','H','F','G'].every(column=>period.values[column]!=null)))
assert.ok(reference)
for (const site of workbook.sites.filter(s => !unmatched.includes(s.code))) {
  await db.query('insert into public.locations(site_code,exclude_from_reporting) values($1,$2)',[site.sheet,site.code===excluded])
}
await db.exec(`set request.jwt.claim.sub='${actor}';set role authenticated;`)
assert.deepEqual((await request('status')).roster,[])
await request('initialize_roster',{sites:roster,reason:'Verified local fixture'})
await assert.rejects(request('initialize_roster',{sites:roster,reason:'Do not overwrite'}),/already initialized/)
assert.deepEqual((await request('status')).roster,approved)
const start = (data, time='2026-12-07T13:00:00Z') => request('begin',{
  sha256:data.sha256, file_name:'development-snapshot.xlsx', layout:data.layout,
  source_at:time, source_date:'2026-12-07',
  sites:data.sites.map(({periods,...site})=>({...site,expected:periods.length})),
})
const total = workbook.sites.reduce((n,s)=>n+s.periods.length,0)
async function upload(id,sites,retry=false) {
  for(const s of sites) {
    for(let n=0;n<s.periods.length;n+=250) {
      const payload={id,site:s.code,periods:s.periods.slice(n,n+250)}
      await request('batch',payload)
      if(retry){await request('batch',payload);retry=false}
    }
  }
}
const sites = structuredClone(workbook.sites)
sites.find(s=>s.code===unmatched[0]).closed=false
assert.deepEqual((await start({...workbook,sites})).unmatched,[unmatched[0]])
const {id} = await start(workbook)
await assert.rejects(request('publish',{id,baseline:null}),/incomplete/)
await upload(id,workbook.sites,true)
const preview = await request('preview',{id})
assert.equal(preview.new,total)
assert.equal(preview.received,total)
await request('publish',{id,baseline:preview.baseline})
assert.deepEqual(await start(workbook),{id,duplicate:true})
let state = await request('status')
assert.equal(state.coverage.length,approved.length)
assert.equal(state.coverage.filter(s=>s.historical_only).length,unmatched.length)
assert.equal(state.coverage.find(s=>s.site_code===excluded).exclude_from_reporting,true)
const counts = {};
for (const s of state.coverage) {
 for (const k of ['daily','monthly','unclassified','provisional','expected_days','days_with_washes_and_revenue']) counts[k]=(counts[k]??0)+Number(s[k])
}
assert.ok(counts.unclassified>0 && counts.provisional>0)
console.log('Published',total,counts)
await db.exec('reset role')
const data = await db.query(`
 select count(*) filter(where metrics->'R'='0'::jsonb) legitimate_zeros,
   count(*) filter(where not metrics ? 'R') recurring_blank,
   count(*) filter(where metrics ?& array['T','H','AA','AG']) revenue_washes_membership,
   count(*) filter(where metrics ? 'I') labor_hours,
   count(*) filter(where period_end='2026-12-07' and not provisional) bad_current_day
 from dvt_private.periods where snapshot_id=$1
`,[id])
for(const k of ['legitimate_zeros','recurring_blank','revenue_washes_membership','labor_hours']) assert.ok(Number(data.rows[0][k])>0)
assert.equal(Number(data.rows[0].bad_current_day),0)
console.log('Typed measurements and provisional treatment verified',data.rows[0])
await db.exec('set role authenticated')
const correction = {...workbook,sha256:'1'.repeat(64),sites:structuredClone(workbook.sites)}
const changed = correction.sites.find(site=>site.code===reference.code).periods.find(r=>r.date==='2026-12-06' && r.grain==='daily')
const original = changed.values.T
assert.ok(changed.values.T && changed.values.S)
changed.values.T=String(Number(original)+1)
delete changed.values.S
await assert.rejects(start(correction,'2026-12-07T12:59:00Z'),/not newer/)
const next = await start(correction,'2026-12-07T14:00:00Z')
await upload(next.id,correction.sites)
const delta = await request('preview',next)
assert.equal(delta.changed,1)
assert.equal(delta.missing_values,1)
assert.equal(delta.missing,0)
assert.equal(delta.unchanged,total-1)
await assert.rejects(request('publish',{...next,baseline:id}),/omitted/)
await request('publish',{...next,baseline:id,allow_missing:true})
state = await request('status')
assert.equal(state.current,next.id)
await request('rollback',{id,reason:'Development verification'})
assert.equal((await request('status')).current,id)
await db.exec('reset role')
const old = await db.query(`select metrics->>'T' as current_value from dvt_private.periods where snapshot_id=$1 and site_code=$2 and period_end='2026-12-06' and grain='daily'`,[id,reference.code])
assert.equal(Number(old.rows[0].current_value),Number(original))
console.log('Passed duplicate, row retry, update diff, missing metric confirmation, old snapshot rejection, rollback and authorization')
const { rows:[{ id: testLocation }] } = await db.query("select id from locations where site_code=$1",[reference.sheet])
await db.exec('set role authenticated')
await assert.rejects(request('comparison',{start:'2026-01-01',end:'2026-12-07',locations:[testLocation]}), /disabled/)
await db.exec('reset role; update dvt_private.preview_settings set enabled=true; set role authenticated')
const comparison = await request('comparison',{start:'2026-01-01',end:'2026-12-07',locations:[testLocation]})
assert.equal(comparison.snapshot,id)
const comparable = comparison.sites[0]
assert.equal(comparable.location_id,testLocation)
const windows = [
  ['daily','2026-12-06','2026-12-06'], ['weekly','2026-11-30','2026-12-06'],
  ['MTD','2026-12-01','2026-12-07'], ['monthly','2026-11-01','2026-11-30'],
  ['YTD','2026-01-01','2026-12-07'], ['custom','2026-08-23','2026-10-15'],
]
for (const [kind,start,end] of windows) {
  for (const [metric,column] of Object.entries({ revenue:'T', retailRevenue:'S', memberRevenue:'R', tw:'H', retailWashes:'F', mw:'G' })) {
    const source = workbook.sites.find(site=>site.code===reference.code).periods
      .filter(p=>p.grain==='daily' && !p.provisional && p.date>=start && p.date<=end && p.values[column]!=null)
    const expected = source.reduce((total,p)=>total+Number(p.values[column]),0)
    const result = summarizeDvtMetric(comparable,{start,end},metric)
    assert.equal(result.coveredDays,source.length,kind+' '+metric+' coverage')
    assert.ok(Math.abs(result.value-expected)<0.0001,kind+' '+metric+' amount')
  }
}
console.log('Validated daily, weekly, MTD, monthly, YTD and custom periods against the local workbook')
await assert.rejects(request('add_site',{site:'1999',reason:'Acquisition not yet mapped'}), /TM Ops location/)
const draft = await start({...workbook,sha256:'2'.repeat(64)},'2026-12-07T15:00:00Z')
await db.exec("reset role; insert into locations(site_code) values ('1999-Synthetic Acquisition'); set role authenticated")
assert.deepEqual(await request('add_site',{site:'1999',reason:'Approved synthetic acquisition'}),{site:'1999'})
assert.equal((await request('status')).roster.length,approved.length+1)
await assert.rejects(start({...workbook,sha256:'3'.repeat(64)},'2026-12-07T15:30:00Z'),/approved DVT roster/)
await upload(draft.id,workbook.sites)
await assert.rejects(request('preview',draft),/roster changed/)
console.log('Validated Super Admin restrictions and controlled acquisition roster changes')
await db.close()
