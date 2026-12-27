import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { huddlePlan } from '../src/utils/dailyHuddle.js'
import { shiftDate } from '../src/utils/budgetRevenue.js'
import { workspaceGroups } from '../src/utils/workspaceNavigation.js'

const date='2027-01-01'
const location={id:'a',opportunities_formula:'detailed'}
const values={ washes:201,redemptions:90,wash_overrides:10,basic:2,good:1,better:2,best:5 }
function entry(days, washes=201) {
  const row = {entry_date:shiftDate(date,1-days)}
  for(const [k,v] of Object.entries({...values,washes})) {
    row['yesterday_'+k]=v
    row['mtd_'+k]=v*4
  }
  return row
}
const entries=[entry(1),entry(7),entry(14),entry(21,1000),entry(28)]
const plan = options=>huddlePlan({date,location,entries,...options})

test('morning entry contains prior day and cumulative totals, never sums overlapping MTD',()=>{
  const p=plan()
  assert.equal(p.yesterday.retail,101)
  assert.equal(p.mtd.plansSold,40)
  assert.equal(p.mtd.pmix,0.7)
  assert.equal(p.mtd.conversion,10/101)
  assert.equal(plan({location:{id:'a'}}).yesterday.retail,111)
  assert.equal(plan({entries:[entry(2)]}).yesterday,null)
  assert.equal(plan({entries:[{...entry(1),mtd_best:null}]}).mtd,null)
})

function siteDays(dates) {
  return {cutoff:shiftDate(date,-1), periods:dates.map(d=>({
    grain:'daily',date:shiftDate(date,-d),values:{H:'201',BF:'101',CR:'10',CO:'2',CP:'5'}
  }))}
}
const site=siteDays([1,7,14,21,28])

test('manual results are preliminary only and never train forecasts',()=>{
  const p=plan()
  assert.equal(p.baseline,null)
  assert.equal(p.sales,null)
  assert.equal(plan({entries:[],expected:'112',location:{metric_thresholds:{conv_yellow:12}}}).sales,14)
  assert.equal(plan({site,expected:'0'}).sales,0)
  assert.equal(plan({site:siteDays([2,3,4])}).yesterday,null)
  assert.equal(plan({site:siteDays([2,3,4])}).model.sameDay,false)
  assert.equal(plan({site:siteDays([2,3,4])}).baseline,101)
  const official=plan({site,entries:[entry(1,9999)]})
  assert.equal(official.yesterday.washes,201)
  assert.equal(official.mtd,null)
  assert.equal(official.am+official.pm,11)
  assert.equal(official.premium,7)
})

test('special hours reduce the traffic forecast, closed days never get a goal',()=>{
  const short={specialHours:{a:{[date]:{open:'12:00',close:'18:00'}}}}
  const p=plan({site,settings:short})
  assert.equal(p.baseline,47)
  assert.equal(p.am,0)
  assert.equal(p.pm,5)
  short.specialHours['*']={[date]:{open:'00:00',close:'00:00',closed:true}}
  assert.equal(plan({site,settings:short,expected:130}).sales,0)
})

const checkpoints=Array.from({length:13},(_,i)=>({...values,log_date:'2026-12-31',
  time_slot:String(i+8).padStart(2,'0')+':00:00',total_washes:Math.round(201*(i+1)/13),best:i<=4?1:5}))
test('noon totals require a verified traffic curve and matching final sales',()=>{
  assert.deepEqual(plan({site,logs:checkpoints}).split,{am:6,pm:4})
  assert.equal(plan({site,logs:checkpoints.slice(1)}).split,null)
  assert.equal(plan({site,logs:checkpoints.map(r=>({...r,best:2}))}).split,null)
})
test('huddle shortcut uses Site Entry and respects the location flag',()=>{
  const shortcut=flag=>workspaceGroups({site:{show_budget_tracking:flag},reports:[]})[0].items.find(i=>i.tab==='huddle')
  assert.equal(shortcut(true).state.entryTab,'huddle')
  assert.equal(shortcut(false),undefined)
})

test('huddle notes are scoped, reject stale saves, and cannot change metrics',async t=>{
  const db=new PGlite()
  t.after(()=>db.close())
  await db.exec(await readFile(new URL('leadership/workspace_postgres.sql',import.meta.url),'utf8'))
  await db.exec(`create role service_role; create schema tm_ops_authorization;
    create function tm_ops_authorization.can_operate_at(site uuid) returns boolean language sql as $$
    select exists(select from public.user_profiles where id=auth.uid() and location_id=site)
      or exists(select from public.manager_locations where manager_id=auth.uid() and location_id=site) $$;`)
  await db.exec(await readFile(new URL('../supabase/migrations/20261226190000_site_daily_huddles.sql',import.meta.url),'utf8'))
  const site='10000000-0000-4000-8000-000000000001'
  const actor=async n=>db.query("select set_config('request.jwt.claim.sub',$1,false)",['00000000-0000-4000-8000-00000000000'+n])
  const call=async(fields=null,revision=0,day=date)=>(await db.query('select site_daily_huddle($1,$2,$3,$4) result',[site,day,fields&&JSON.stringify(fields),revision])).rows[0].result
  await db.exec('set role authenticated')
  await actor(4)
  assert.equal(await call(),null)
  assert.equal((await call({leader:'Sam'})).revision,1)
  await assert.rejects(call({leader:'Wrong'}),/Someone else/)
  await assert.rejects(call({sales:9},1),/Invalid/)
  assert.equal(await call(null,0,'2027-01-02'),null)
  await actor(5)
  await assert.rejects(call(),/insufficient_privilege|permission denied/)
  await actor(2)
  assert.equal((await call()).fields.leader,'Sam')
  assert.equal((await call({leader:'Taylor'},1)).revision,2)
  const today=(await db.query("select ((now() at time zone 'America/Chicago')::date)::text d")).rows[0].d
  const capture=async(day,n,revision)=>(await db.query("select site_daily_huddle($1,$2,'{}',$3,$4) r",[site,day,revision,n])).rows[0].r
  const startRevision=(await call(null,0,today))?.revision||0
  assert.equal((await capture(today,215,startRevision)).original,215)
  assert.equal((await capture(today,900,startRevision+1)).original,215)
  assert.equal((await capture(shiftDate(today,-45),999,0)).original,null)
  assert.deepEqual((await call(null,0,shiftDate(today,1))).records,[{day:today,washes:215}])
  await db.exec('reset role; set role anon')
  await assert.rejects(call(),/permission denied/)
})
