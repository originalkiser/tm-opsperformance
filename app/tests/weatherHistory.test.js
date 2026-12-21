import test from 'node:test'
import assert from 'node:assert/strict'
import { aviation, combine, stationDay, ids } from '../supabase/functions/weather-history/archive.js'
import { historicalWeather, sharedRain } from '../src/utils/weatherHistory.js'
import { impactRows } from '../src/utils/revenueImpact.js'
import { rainHours } from '../src/utils/mrmsHours.js'

const start=Date.parse('2026-12-13'), day=86400000
const range={start:'2026-12-13',end:'2026-12-19'}
const now=start+9*day
const sites=['1508','1511','1516','1517'].map(code=>({code,timezone:'America/Chicago',hours:{active:'winter'}}))
const signal=new AbortController().signal
const report={icaoId:'KHQZ',obsTime:start/1000+14*3600,clouds:[{cover:'BKN'},{cover:'OVC'}],wxString:'TSRA'}
test('Aviation only fills sky gaps, detects storms, never invents rain or replaces a valid clear reading',()=>{
  const secondary=aviation([report,{...report,icaoId:'KDAL'},{...report,obsTime:start/1000-1}],['HQZ'],start)
  assert.equal(secondary.size,1)
  const [a]=secondary.get('HQZ')
  assert.equal(a.skyPct,100)
  assert.equal(a.hasRain,false)
  const primary=new Map([['HQZ',[{time:a.time,hasSky:true,skyPct:0,hasRain:true,wet:false,storm:false}]]])
  const saved=combine({},primary,secondary,start)
  assert.equal(saved.HQZ.length,1)
  assert.equal(saved.HQZ[0].skyPct,0)
  assert.equal(saved.HQZ[0].storm,true)
  assert.deepEqual(combine(saved,new Map(),new Map(),start),saved)
})
test('rain-only Dallas week is fully covered for precipitation and unknown for cloud',()=>{
  const hours=rainHours(sites,range,now)
  const grid=new Map(hours.map(time=>[time,Object.fromEntries(sites.map(s=>[s.code,0]))]))
  const rows=sites.flatMap(site=>impactRows(site,range,[],now,[],grid))
  assert.equal(rows.reduce((n,r)=>n+r.noaaHours,0),304)
  assert.ok(rows.every(r=>r.rainCoverage===100 && r.skyCoverage===0 && r.coveredHours===0 && r.weather===null))
})
function mock(rows,invoke) {
  const query={select:()=>query,eq:()=>query,in:(_,keys)=>({abortSignal:()=>({data:rows.filter(r=>keys.includes(r.bucket))})})}
  return {from:()=>query,functions:{invoke}}
}
test('reuses overlapping UTC dates across sessions and fetches only gaps, including the local-day tail',async()=>{
  const readings={HQZ:[{time:start+15*3600000,storm:true}]}
  const rows=[{bucket:new Date(start).toISOString(),readings,retry_at:'infinity'}]
  let calls=0
  const db=mock(rows,async (_,opts)=>{
    calls++
    assert.deepEqual(opts.body,{source:'stations-v1',start:start+day})
    rows.push({bucket:new Date(start+day).toISOString(),readings:{DAL:[{time:start+day}]},retry_at:'infinity'})
    return {data:{readings:rows[1].readings}}
  })
  for(let i=0;i<2;i++) {
    const result=await historicalWeather(db,sites,{...range,end:range.start},signal)
    assert.equal(result.observations.get('HQZ')[0].storm,true)
    assert.equal(result.observations.get('DAL').length,1)
  }
  assert.equal(calls,1)
})
test('cached NOAA zero survives and only one missing grid is downloaded',async()=>{
  const cache=new Map(), hours=[start,start+3600000]
  const db=mock([{bucket:new Date(start).toISOString(),readings:{1508:0}}],async (_,opts)=>{
    assert.deepEqual(opts.body,{source:'mrms-v1',start:hours[1]})
    return {data:{readings:{1508:2}}}
  })
  await sharedRain(db,hours,cache,signal,()=>{})
  assert.deepEqual([...cache.values()],[{1508:0},{1508:2}])
})
test('a station timeout retries once and valid NOAA sky survives a primary outage',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async url=>{
    if(String(url).includes('mesonet')) { calls++; throw new DOMException('timeout','TimeoutError') }
    const group=new URL(url).searchParams.get('ids').split(',')
    return Response.json(group.map(icaoId=>({...report,icaoId})))
  })
  const values=await stationDay(start,{},now)
  assert.equal(calls,2)
  assert.equal(Object.keys(values).length,ids.length)
  assert.ok(values.HQZ[0].aviationStorm)
})
