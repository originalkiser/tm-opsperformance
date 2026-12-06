import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadCompanyReportingLocations, loadDashboardMtd } from '../src/utils/dashboardMtdRead.js'
import { selectPerformanceSources } from '../src/utils/budgetPerformanceSource.js'

const sites = [{id:'own',show_budget_tracking:true},{id:'other',show_budget_tracking:true},{id:'logs',show_budget_tracking:false}]
const range={start:'2026-10-01',end:'2026-10-16'}
const snapshot=id=>({location_id:id,entry_date:'2026-10-16',mtd_washes:1000,mtd_redemptions:500,mtd_wash_overrides:null,mtd_basic:10,mtd_good:10,mtd_better:20,mtd_best:10,current_reviews:12})

test('Dashboard requests company performance via RPC with a completed-day cutoff and no raw Budget table read',async()=>{
 let calls=0
 const client={async rpc(name,args){calls++;assert.equal(name,'dashboard_mtd_performance');assert.deepEqual(args,{p_location_ids:['own','other'],p_month_start:'2026-10-01',p_through_date:'2026-10-15'});return {data:[snapshot('own'),snapshot('other')]}}}
 const entries=await loadDashboardMtd(client,sites,range,'2026-10-15')
 assert.equal(calls,1);assert.equal(entries.length,2)
 const result=selectPerformanceSources([{location_id:'other',log_date:'2026-10-15',time_slot:'10:00',total_washes:9999}],entries,sites,range,'2026-10-16')
 assert.equal(result.totals.filter(r=>r.location_id==='other').length,1)
 assert.equal(result.totals.find(r=>r.location_id==='other').total_washes,1000)
 assert(result.notes.every(n=>n.complete))
})

test('RPC fields are whitelisted and out-of-scope locations/future dates are discarded',async()=>{
 const client={async rpc(){return {data:[{...snapshot('other'),mtd_revenue_actual:90000,entered_by:'private',cash_count:200},snapshot('not-requested'),{...snapshot('own'),entry_date:'2026-10-17'}]}}}
 const entries=await loadDashboardMtd(client,sites,range,'2026-10-15')
 assert.equal(entries.length,1)
 assert.deepEqual(Object.keys(entries[0]).sort(),Object.keys(snapshot('other')).sort())
 assert(!('mtd_revenue_actual' in entries[0]));assert(!('entered_by' in entries[0]))
})

test('missing endpoint/access denied never falls back to raw table reads or partial Daily Logs',async()=>{
 for(const code of ['PGRST202','42501']) {
  const client={async rpc(){return {error:{code}}},from(){assert.fail('No fallback table read permitted')}}
  await assert.rejects(loadDashboardMtd(client,sites,range,'2026-10-15'),/unavailable/)
 }
})

test('first of month with no completed day and non-Budget locations do not issue a request',async()=>{
 const client={rpc(){assert.fail('No request expected')}}
 assert.deepEqual(await loadDashboardMtd(client,sites,{start:'2026-11-01',end:'2026-11-01'},'2026-10-31'),[])
 assert.deepEqual(await loadDashboardMtd(client,[sites[2]],range,'2026-10-15'),[])
})

test('proposed SQL boundary explicitly authenticates active users, narrows the projection and revokes public execution',()=>{
 const sql=readFileSync(new URL('../supabase/migration21.sql',import.meta.url),'utf8')
 assert.match(sql,/p\.id=auth\.uid\(\) and p\.is_active=true and p\.deleted_at is null/)
 assert.match(sql,/reporting_role not in \('admin','area_manager','store'\)/)
 assert.match(sql,/reporting_role <> 'area_manager' or exists/)
 assert.match(sql,/stable security definer/)
 assert.match(sql,/set search_path = ''/)
 assert.match(sql,/owner to postgres/)
 assert.match(sql,/from public, anon/)
 assert.match(sql,/to authenticated/)
 const projection=sql.slice(sql.indexOf('return query'),sql.indexOf('from public.budget_daily_entries'))
 assert.doesNotMatch(projection,/revenue|cash|entered_by|rating|select \*/i)
 assert.doesNotMatch(sql,/create policy|alter policy|grant .* on (table )?public\.budget_daily_entries/i)
})

test('company location reads paginate, omit excluded sites and never change assigned scope', async () => {
 const calls=[]
 const client={from(name){ assert.equal(name,'locations');const q={select(fields){assert.doesNotMatch(fields,/email|settings/);return q},order(){return q},async range(start,end){calls.push([start,end]);return {data:start===0?Array.from({length:1000},(_,i)=>({id:String(i),exclude_from_reporting:i===0})):[{id:'last'}]}}};return q}}
 const sites=await loadCompanyReportingLocations(client)
 assert.equal(sites.length,1000)
 assert.equal(sites[0].id,'1')
 assert.equal(sites.at(-1).id,'last')
 assert.deepEqual(calls,[[0,999],[1000,1999]])
})

test('company location failures reject rather than present an assigned-only or partial company total', async () => {
 let page=0
 const client={from(){const q={select(){return q},order(){return q},async range(){return page++===0?{data:Array.from({length:1000},()=>({id:'A'}))}:{error:{message:'denied'}}}};return q}}
 await assert.rejects(loadCompanyReportingLocations(client),/could not be loaded/)
})

test('DRB Dashboard uses scoped GSR reads and discards extra fields', async () => {
  const { loadDashboardDrbGsr } = await import('../src/utils/dashboardMtdRead.js')
  const { agg } = await import('../src/utils/insightsHelpers.js')
  const client = { async rpc(name, args) {
    assert.equal(name, 'dashboard_drb_gsr_performance')
    assert.deepEqual(args, { p_location_ids: ['mesquite'], p_month_start: '2026-11-01', p_through_date: '2026-11-08' })
    return { data: [
      { location_id: 'mesquite', business_date: '2026-11-07', memberships_sold: 13, total_washes: 249, member_washes: 201, opportunities: 249,
        premium_sold: 9, unclassified_sold: 0, non_tier_sold: 1, employee_id: 'must not propagate' },
      { location_id: 'mesquite', business_date: '2026-11-08', memberships_sold: 5, total_washes: 107, member_washes: 87, opportunities: 107,
        premium_sold: 2, unclassified_sold: 0 },
      { location_id: 'mesquite', business_date: '2026-11-08', memberships_sold: null, total_washes: 100, member_washes: 20 },
      { location_id: 'mesquite', business_date: '2026-11-09', memberships_sold: 100 },
      { location_id: 'outside', business_date: '2026-11-07', memberships_sold: 100 },
    ] }
  } }
  const rows = await loadDashboardDrbGsr(client, [{ id: 'mesquite' }],
    { start: '2026-11-01', end: '2026-11-08' }, '2026-11-08')
  assert.equal(rows.length, 3)
  assert.ok(rows.every(row => !Object.hasOwn(row, 'employee_id')))
  assert.equal(agg(rows).ms, 18)
  assert.equal(agg(rows).conversion, '26.5%')
  assert.equal(agg(rows).p_mix, '61.1%')
})
