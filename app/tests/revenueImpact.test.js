import test from 'node:test'
import assert from 'node:assert/strict'
import { shiftDate } from '../src/utils/budgetRevenue.js'
import { impactRows, parseObservations, loadObservations, stations, backupStations } from '../src/utils/revenueImpact.js'

const start='2026-12-07'
const range={start,end:start}
const now=Date.parse('2026-12-10T12:00Z')
const outage=['2026-12-07T15:00:00Z','2026-12-07T17:00:00Z']
const fixture=(retail=90,n=8)=>{
  const sales={[start]:[retail,17,230,18,2]}
  for(let i=1;i<=n;i++) sales[shiftDate(start,-7*i)]=['100','20','250','20','3']
  return {id:'a',code:'1518',timezone:'America/Chicago',sales,events:[outage]}
}
const day=(site,obs=[])=>impactRows(site,range,obs,now)[0]
test('10% is inclusive, full gap below baseline, preserves measured zeros and missing revenue',()=>{
  const d=day(fixture())
  assert.equal(d.loss,10)
  assert.equal(d.saleGap,1)
  assert.equal(d.washGap,2)
  assert.equal(d.clubGap,3)
  assert.equal(d.excludedByCutoff,null)
  for(const [retail,excluded] of [[90.01,9.99],[95,5],[95.01,null]]) {
    const row=day(fixture(retail))
    assert.deepEqual([row.loss,row.clubGap,row.saleGap,row.washGap,row.excludedByCutoff,row.status,row.minutes],
      [0,0,0,0,excluded,'Below 10%',120])
  }
  const weatherOnly={...fixture(95),events:[]}
  const rain=[{time:Date.parse(start+'T15:00Z'),wet:true,known:true}]
  assert.equal(day(weatherOnly,rain).excludedByCutoff,5)
  assert.equal(day(weatherOnly,[]).excludedByCutoff,null)
  assert.equal(day(fixture(95),rain).excludedByCutoff,5)
  assert.equal(day(fixture(0)).loss,100)
  assert.equal(day(fixture(null)).loss,null)
  assert.equal(day(fixture(50,3)).loss,null)
  assert.equal(day(fixture(120)).minutes,120)
  assert.deepEqual(impactRows(fixture(),range,[],Date.parse(start+'T18:00Z')),[])
})
test('overlapping and overnight outages merge within local opening hours, including Sunday',()=>{
  const f=fixture()
  f.events.push(['2026-12-07T16:00Z','2026-12-07T18:00Z'],['2026-12-06T23:00Z','2026-12-07T14:00Z'])
  const rows=impactRows(f,{start:'2026-12-06',end:start},[],now)
  assert.deepEqual(rows.map(r=>r.minutes),[60,240])
  f.events=[['2026-12-07T03:00Z','2026-12-07T10:00Z']]
  assert.equal(day(f).minutes,0)
})
test('weather is site-local, counts unique reported hours and combines events only once',()=>{
  const obs=parseObservations('station,valid,p01i,skyc1,skyc2,skyc3,wxcodes\nGWO,2026-12-07 08:53,1.1,OVC,M,M,TSRA\nGWO,2026-12-07 14:53,0.01,CLR,M,M,M\nGWO,2026-12-07 15:53,0.02,BKN,OVC,M,TSRA').get('GWO')
  const f=fixture()
  const d=day(f,[...obs,...obs])
  assert.deepEqual([d.rain,d.storm,d.cloud,d.loss,d.cause],[1,1,1,10,'Both'])
  f.events=[]
  assert.equal(day(f,obs).cause,'Weather')
  assert.equal(day(f,obs.slice(0,2)).loss,null)
  assert.equal(day(f,obs.slice(0,2)).weather,null)
  assert.throws(()=>parseObservations('server unavailable'))
})
test('uses four clean comparisons and excludes a prior downtime day',()=>{
  const f=fixture(), obs=[]
  for(let i=1;i<=5;i++){
    const date=shiftDate(start,-7*i)
    for(let h=13;h<=25;h++) obs.push({time:Date.parse(date+'T00:00Z')+h*3600000,known:true})
  }
  f.events.push(['2026-11-30T16:00Z','2026-11-30T18:00Z'])
  f.sales['2026-11-30'][0]=12000
  const d=day(f,obs)
  assert.equal(d.sample,4)
  assert.equal(d.expected,100)
  assert.equal(d.fallback,false)
})

test('backup fills only missing measurements, preserves primary events and counts each hour once',()=>{
  const f=fixture()
  f.hours={standard:{monSat:{open:'07:30',close:'10:30'},sun:{open:'08:00',close:'18:00'}}}
  const header='station,valid,p01i,skyc1,skyc2,skyc3,wxcodes\n'
  const obs=parseObservations(header+[
    'GWO,2026-12-07 13:53,0,CLR,M,M,M',
    'GWO,2026-12-07 14:53,0.3,M,M,M,TSRA',
    'RNV,2026-12-07 13:53,0.4,OVC,M,M,TSRA',
    'RNV,2026-12-07 14:53,0,CLR,M,M,M',
    'RNV,2026-12-07 15:53,0.2,OVC,M,M,M',
  ].join('\n'))
  const base=day(f,obs.get('GWO'))
  assert.equal(base.missingHours,'08:30, 09:30')
  const d=impactRows(f,range,obs.get('GWO'),now,obs.get('RNV'))[0]
  assert.deepEqual([d.coveragePct,d.backupHours,d.rain,d.cloud,d.storm,d.complete,d.minutes],[100,2,2,1,1,true,90])
  assert.equal(d.missingHours,null)
  const partial=impactRows(f,range,[],now,obs.get('RNV').slice(0,1))[0]
  assert.equal(partial.coveredHours,1)
  assert.equal(partial.complete,false)
})

test('an unavailable secondary request preserves primary data and backup requests omit private fields',async t=>{
  const requests=[]
  t.mock.method(globalThis,'fetch',async url=>{
    const ids=new URL(url).searchParams.getAll('station')
    requests.push(ids)
    assert.ok(!url.includes('Private'))
    if(ids.includes('RNV')) throw Error('Unavailable')
    return new Response('station,valid,p01i,skyc1,skyc2,skyc3,wxcodes\nGWO,2026-12-07 14:53,0,CLR,M,M,M')
  })
  const {observations:obs,failed}=await loadObservations([{code:'1518',name:'Private'}],range)
  assert.deepEqual(failed,['RNV'])
  assert.deepEqual(requests,[['GWO','RNV'],['GWO'],['RNV']])
  assert.equal(obs.get('GWO')[0].known,true)
  for(const id of Object.values(stations)) assert.ok(backupStations[id] && backupStations[id]!==id)
})

test('retry missing primary stations before backup and retain successful primary readings',async t=>{
  const calls=[]
  const header='station,valid,p01i,skyc1,skyc2,skyc3,wxcodes\n'
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(new URL(url).searchParams.getAll('station'))
    const id=['GWO','GLH','RNV'][calls.length-1]
    return new Response(header+id+',2026-12-07 14:53,0,CLR,M,M,M')
  })
  const result=await loadObservations([{code:'1518'},{code:'1519'}],range)
  assert.deepEqual(calls,[['GWO','GLH','RNV'],['GLH'],['RNV']])
  assert.equal(result.observations.size,3)
  assert.deepEqual(result.failed,[])
  assert.deepEqual(result.empty,[])
})

test('failed primary and partial backup are not counted as recovered hours',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async ()=>{
    if (++calls<3) throw Error('download failed')
    return new Response('station,valid,p01i,skyc1,skyc2,skyc3,wxcodes\nRNV,2026-12-07 14:53,M,CLR,M,M,M')
  })
  const {observations,failed}=await loadObservations([fixture()],range)
  assert.deepEqual(failed,['GWO'])
  const d=impactRows(fixture(),range,[],now,observations.get('RNV'))[0]
  assert.equal(d.coveredHours,0)
  assert.equal(d.backupHours,0)
  assert.equal(d.weather,null)
})

test('a lost primary batch cannot skip shared backups across the 20 locations',async t=>{
  let requests=0
  t.mock.method(globalThis,'fetch',async url=>{
    if (++requests<=2) return new Response('unavailable',{status:503})
    const lines=new URL(url).searchParams.getAll('station').map(id=>id+',2026-12-07 14:53,0,CLR,M,M,M')
    return new Response('station,valid,p01i,skyc1,skyc2,skyc3,wxcodes\n'+lines.join('\n'))
  })
  const sites=Object.keys(stations).map(code=>({code}))
  const {observations,failed}=await loadObservations(sites,range)
  for(const id of Object.values(stations)){
    assert.ok(observations.has(backupStations[id]))
    assert.equal(failed.includes(id),!observations.has(id))
  }
})

test('December schedule retrieves 23 unique stations together and fills all 39 simulated gaps',async t=>{
  const dates={start:'2026-12-01',end:'2026-12-12'}
  const sites=Object.keys(stations).map(code=>({code,hours:{active:'winter'}}))
  const calls=[]
  t.mock.method(globalThis,'fetch',async url=>{
    const ids=new URL(url).searchParams.getAll('station')
    calls.push(ids)
    const lines=['station,valid,p01i,skyc1,skyc2,skyc3,wxcodes']
    for(const id of ids) {
      let skip=id==='IFP'?39:0
      for(let i=0;i<12;i++){
        const date=shiftDate(dates.start,i)
        const hours=i===5?10:11
        for(let j=0;j<hours;j++){
          if(skip>0){skip--;continue}
          const stamp=new Date(Date.parse(date+'T14:53Z')+j*3600000).toISOString().slice(0,16).replace('T',' ')
          lines.push(id+','+stamp+',0,CLR,M,M,M')
        }
      }
    }
    return new Response(lines.join('\n'))
  })
  const {observations}=await loadObservations(sites,dates)
  assert.equal(calls.length,1)
  assert.equal(new Set(calls[0]).size,23)
  const rows=sites.flatMap(s=>impactRows(s,dates,observations.get(stations[s.code]),Date.parse('2026-12-14'),observations.get(backupStations[stations[s.code]])))
  const sum=key=>rows.reduce((n,r)=>n+r[key],0)
  assert.equal(sum('coveredHours'),2620)
  assert.equal(sum('backupHours'),39)
  assert.equal(sum('coveredHours')-sum('backupHours'),2581)
})

test('rate limited refresh keeps prior readings only within the same range and does not retry',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async ()=>{calls++;return new Response('',{status:429})})
  const prior={...range,observations:new Map([['GWO',[{time:now}]]])}
  const result=await loadObservations([fixture()],range,undefined,prior)
  assert.equal(calls,1)
  assert.deepEqual(result.retained,['GWO'])
  assert.equal(result.errors.get('GWO'),'HTTP 429')
  const other=await loadObservations([fixture()],{...range,start:'2026-12-01'},undefined,prior)
  assert.equal(other.observations.size,0)
})
