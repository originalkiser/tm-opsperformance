import test from 'node:test'
import assert from 'node:assert/strict'
import { score } from '../src/utils/managerScore.js'
import { performanceInputs, complianceInputs } from '../src/utils/readManagerScore.js'

const perfect = Object.fromEntries(score({}).rows.map(r=>[r.key,r.key==='uptime'?[0,100]:[1,1]]))
test('100 points capped, missing vs excused vs verified zero, preserved legacy ratings',()=>{
  assert.equal(score(perfect).total,100)
  assert.equal(score(perfect).available,100)
  assert.equal(score({...perfect,growth:[-5,2],conversion:[2,1]}).total,90)
  assert.equal(score({...perfect,reporting:[0,0]}).available,95)
  assert.equal(score({...perfect,reporting:[0,0]}).pending,false)
  assert.equal(score({...perfect,actions:null}).pending,true)
  assert.equal(score({...perfect,actions:[0,1]}).band,'Exceptional')
  assert.equal(score({...perfect,actions:[0,1],audit:[0,1]}).band,'Meets expectations')
  assert.equal(score(Array(10).fill(7),0).total,70)
})
test('hourly payroll and uptime bands include exact endpoints',()=>{
  for(const [key,values,points] of [
    ['labor',[80,100,102,105,110,110.1],[15,15,13,10,5,0]],
    ['uptime',[0,0.01,0.5,1,2,3,5,5.01],[5,4.5,4.5,4,3,2,1,0]],
  ]) assert.deepEqual(values.map(n=>score({[key]:[n,100]}).rows.find(r=>r.key===key).points),points)
  assert.equal(score({...perfect,reporting:[1,2]}).total,97.5)
})
test('DVT rates, balances, review coverage, confirmed zero and provisional periods',()=>{
  const start='2026-12-01', range={start,end:start}, site={id:'x'}
  const row={date:start,grain:'daily',values:{T:'0',CX:'101',CR:'10',BF:'100',CV:'.1',CO:'2',CP:'4'}}
  const source={takeover:'2025-01-01',cutoff:start,completed_through:start,
    periods:[{date:'2026-11-30',grain:'daily',values:{CX:'99'}},row],
    reviews:{start,end:start,days:{[start]:[0,0,0,0,2]}}}
  const authority={enabled:true,byId:new Map([['x',source]]),completed_through:start}
  const read=()=>performanceInputs(authority,site,range,1,{targetComplete:true,target:500})
  assert.deepEqual(read(),{revenue:[0,500],conversion:[.1,.1],mix:[.6,.6],growth:[2,2],rating:[5,4.8],reviews:[2,2]})
  row.provisional=true
  assert.equal(read().revenue,null)
  assert.equal(read().growth,null)
  source.reviews.days={}
  assert.deepEqual(read().reviews,[0,2])
  assert.deepEqual(read().rating,[0,0])
  delete source.reviews
  assert.equal(read().reviews,null)
  assert.equal(read().rating,null)
  authority.enabled=false
  assert.deepEqual(read(),{})
})
test('early close excuses Mid-Day only, closure excludes day, weekly checks follow due date',()=>{
  const site={id:'x',timezone:'UTC',local_today:'2026-12-30',site_code:'1',show_ownership_tools:true}
  const start='2026-12-24',end='2026-12-25'
  const data={locations:[site],generated_at:'2026-12-30T18:00Z',closures:[{day:end}],middayExcused:[{location_id:'x',day:start}],
    weekly_cycle_start:'2026-12-08',weekly_periods:[{location_id:'x',period_date:'2026-12-22',weekly_timing:{due_date:'2026-12-28',phase:'overdue'}}],
    submissions:['opening','closing'].map(template_key=>({location_id:'x',template_key,period_date:start,status:'submitted',submitted_at:start+'T08:00Z'}))}
  const logs={...data,budget:[],ownership:[]}
  const read=()=>complianceInputs(data,logs,site,{start,end})
  assert.deepEqual(read(),{days:1,daily:[1,1],weekly:[0,0],entries:[0,1]})
  data.submissions.pop()
  assert.deepEqual(read().daily,[0,1])
  assert.deepEqual(complianceInputs(data,logs,site,{start,end:'2026-12-28'}).weekly,[0,2])
})

test('full daily credit survives late submissions and an unfinished day before its deadline',()=>{
  const start='2026-12-27',end='2026-12-28'
  const site={id:'x',site_code:'1520',timezone:'America/Chicago',local_today:end}
  const data={locations:[site],generated_at:end+'T14:30Z',weekly_cycle_start:'2026-12-08',
    weekly_periods:[{location_id:'x',period_date:'2026-12-22',score:null,weekly_timing:{due_date:end,phase:'not_started'}}],
    submissions:['opening','midday','closing'].map(template_key=>({location_id:'x',template_key,period_date:start,status:'submitted',submitted_at:end+'T04:00Z'}))}
  const read=()=>complianceInputs(data,{...data,budget:[],ownership:[]},site,{start,end})
  assert.deepEqual(read().daily,[1,1])
  assert.equal(score(read()).rows.find(r=>r.key==='daily').points,10)
  assert.deepEqual(read().weekly,[0,0])
  data.generated_at=end+'T15:01Z'
  assert.deepEqual(read().daily,[1,2])
})

test('both weekly submissions earn five points, a missing deadline feed stays pending',()=>{
  const site={id:'x',site_code:'1',timezone:'UTC',local_today:'2026-12-29'}
  const range={start:'2026-12-22',end:'2026-12-28'}
  const weekly_timing={due_date:range.end,phase:'submitted_on_time'}
  const period={location_id:site.id,period_date:range.start,weekly_timing}
  const data={locations:[site],weekly_cycle_start:'2026-12-08',generated_at:'2026-12-29T10:00Z',
    weekly_periods:[{...period,score:100}],submissions:['weekly','weekly_pm'].map(template_key=>({...period,template_key,status:'submitted'}))}
  const read=()=>score(complianceInputs(data,null,site,range)).rows.find(r=>r.key==='weekly')
  assert.equal(read().points,5)
  data.weekly_periods=[]
  assert.equal(read().pending,true)
})
