import test from 'node:test'
import assert from 'node:assert/strict'
import { huddlePlan } from '../src/utils/dailyHuddle.js'
import { trafficCurve, stationDays } from '../src/utils/huddleForecast.js'
import { shiftDate } from '../src/utils/budgetRevenue.js'
import { parseObservations } from '../supabase/functions/weather-history/archive.js'

const date='2026-12-17'
const day=i=>shiftDate(date,-i)
const history=n=>Array.from({length:n},(_,i)=>({date:day(i+1),grain:'daily',
  values:{H:'400',BF:'100',CO:'5',CP:'5',CR:'13'}}))
const run=(periods,options={})=>huddlePlan({date,location:{id:'a'},site:{periods,cutoff:day(1)},...options})
const log=(amount=400)=>Array.from({length:13},(_,i)=>({
  time_slot:String(i+8).padStart(2,'0')+':00:00',total_washes:i===12?amount:i<5?50*(i+1):250+(i-4)*10
}))

test('allow a 5% miss, reject incomplete, inconsistent or decreasing checkpoints',()=>{
  assert.equal(trafficCurve(log(380),400,420,1200)(720),250/380)
  for (const rows of [log(379),log(421),log().slice(0,12),log().filter((_,i)=>i!==4),
    log().map((r,i)=>i===3?{...r,total_washes:90}:r)]) assert.equal(trafficCurve(rows,400,420,1200),null)
})
test('validated traffic determines AM goals, rejected days retain DVT totals',()=>{
  const periods=history(56)
  const logs=periods.flatMap(p=>log().map(r=>({...r,log_date:p.date})))
  const p=run(periods,{logs})
  assert.equal(p.am,8)
  assert.equal(p.sales,13)
  assert.equal(p.mix,77)
  assert.equal(p.mtd.plansSold,16*13)
  const invalid=run(periods,{logs:logs.filter(r=>r.time_slot!=='12:00:00')})
  assert.equal(invalid.am,5)
  assert.equal(invalid.washes,400)
  assert.equal(invalid.model.curves,0)
})
test('exclude outages, incomplete and provisional imports and never train on future or monthly totals',()=>{
  const rows=history(21).filter((_,i)=>(i+1)%7===0)
  assert.equal(run(rows).washes,400)
  for(const fields of [{provisional:true},{grain:'monthly'},{date},{values:{H:''}},{invalid:['H']}])
    assert.equal(run([{...rows[0],...fields},...rows.slice(1)]).washes,null)
  assert.equal(run(rows,{downtime:new Set([day(7)])}).washes,null)
  assert.equal(run(rows,{settings:{specialHours:{a:{[day(7)]:{open:'09:00',close:'18:00'}}}}}).washes,null)
  assert.equal(run(rows.map(r=>({...r,values:{H:'310'}}))).washes,310)
  assert.equal(run(rows.map(r=>({...r,values:{H:'310'}}))).sales,null)
})
test('station timestamps are local, temperature is optional, missing rain stays unknown',()=>{
  const csv='station,valid,p01i,skyc1,skyc2,skyc3,skyc4,wxcodes,tmpf\nRNV,2026-12-15 01:00,0.4,OVC,M,M,M,RA,37'
  const rows=stationDays(parseObservations(csv).get('RNV'),'America/Chicago')
  assert.deepEqual(rows.get('2026-12-14')[0],{time:1140,rain:1,temp:37,cloud:100})
})
test('weather learns the response from each site, with a transparent no-weather fallback',()=>{
  const periods=history(180),weather=new Map()
  for(const [i,p] of periods.entries()) {
    const wet=i%4===0
    if(wet) p.values.H='140'
    weather.set(p.date,log().map((_,j)=>({time:(j+7)*60,rain:Number(wet),temp:60,cloud:wet?100:0})))
  }
  const forecast={hours:log().map((r,j)=>({time:String(j+7).padStart(2,'0')+':00',rain:95,sky:'Rain',temperature:60}))}
  const p=run(periods,{weather,forecast})
  assert.ok(p.washes<250)
  assert.ok(p.model.volume.weather<0)
  assert.equal(run(periods,{weather}).model.volume.weather,null)
  assert.equal(run(periods,{forecast}).model.volume.weather,null)
})
test('forecast error uses completed DVT only, with a minimum of 10% and 60%',()=>{
  const periods=history(42)
  periods.forEach(p=>Object.assign(p.values,{CR:'5',CO:'1',CP:'1'}))
  periods[0].provisional=true
  const p=run(periods,{location:{metric_thresholds:{conv_yellow:5,pmix_green:30}},
    records:[{day:day(1),washes:300},{day:day(2),washes:350},{day:day(3),washes:420}]})
  assert.equal(p.error,35)
  assert.equal(p.capture,10)
  assert.equal(p.mix,60)
})

import { huddleSources } from '../src/utils/huddleSources.js'

test('read only selected site, page hourly history, isolate unavailable DVT and overnight downtime',async()=>{
  const location={id:'one',timezone:'America/Chicago'}
  const requests=[]
  const db={
    rpc:async (name,args)=>{
      assert.equal(name,'site_performance_dvt')
      assert.deepEqual(args.p_locations,['one'])
      assert.equal(args.p_end,day(1))
      return {data:{enabled:false,sites:[]}}
    },
    from(table) {
      return {select(){return this},eq(key,value){requests.push([table,key,value]);return this},
        lt(){return this},gte(){return this},lte(){return this},or(){return this},order(){return this},
        range(n){this.n=n;return this},abortSignal(){
          return {data: table==='daily_logs'?Array(this.n?1:900).fill({}):[
            {scope:'Site',started_at:'2026-12-16T05:00Z',ended_at:'2026-12-16T07:00Z'},
            {scope:'Vacuum',started_at:'2026-12-12T12:00Z',ended_at:'2026-12-12T18:00Z'}]}
        }}
    }
  }
  const input=await huddleSources(db,location,date,false,new AbortController().signal)
  assert.equal(input.logs.length,901)
  assert.equal(input.site,null)
  assert.deepEqual(input.warnings,['DVT'])
  assert.ok(requests.every(([,key,value])=>key==='location_id' && value==='one'))
  assert.deepEqual([...input.downtime],[day(2),day(1)])
})
