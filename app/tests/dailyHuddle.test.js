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

test('median excludes the outlier effect, goals round up and split exactly',()=>{
  const p=plan()
  assert.equal(p.sample,4)
  assert.equal(p.baseline,101)
  assert.equal(p.sales,11)
  assert.equal(p.premium,7)
  assert.equal(p.am+p.pm,p.sales)
  assert.equal(plan({expected:'0'}).sales,0)
  assert.equal(plan({expected:'112',location:{metric_thresholds:{conv_yellow:12}}}).sales,14)
  assert.equal(plan({entries:[]}).sales,null)
  assert.equal(plan({entries:[entry(1),entry(2),entry(3)]}).sameDay,false)
})

test('special hours reduce the traffic forecast, closed days never get a goal',()=>{
  const short={specialHours:{a:{[date]:{open:'12:00',close:'18:00'}}}}
  const p=plan({settings:short})
  assert.equal(p.baseline,47)
  assert.equal(p.am,0)
  assert.equal(p.pm,5)
  short.specialHours['*']={[date]:{open:'00:00',close:'00:00',closed:true}}
  assert.equal(plan({settings:short,expected:130}).sales,0)
})

test('noon totals are cumulative and must agree with the budget tiers',()=>{
  const logs=[{...values,time_slot:'12:00:00',best:1},{...values,time_slot:'17:00:00'}]
  assert.deepEqual(plan({logs}).split,{am:6,pm:4})
  logs[1].best=2
  assert.equal(plan({logs}).split,null)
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
  await db.exec('reset role; set role anon')
  await assert.rejects(call(),/permission denied/)
})
