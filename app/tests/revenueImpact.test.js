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
test('the last four matching weekdays include bad weather and ignore older high sales',()=>{
  const f=fixture(80)
  const obs=[]
  for(let i=1;i<=8;i++){
    const date=shiftDate(start,-7*i)
    f.sales[date][0]=i>4 ? 1000 : i===1 ? 40 : 100
    for(let h=13;h<=25;h++) obs.push({time:Date.parse(date+'T00:00Z')+h*3600000,known:true,wet:i===1,cloud:i===2})
  }
  const d=day(f,obs)
  assert.deepEqual([d.sample,d.expected,d.loss,d.qualifies],[4,85,0,false])
  assert.equal(day(f).expected,85)
  f.sales['2026-11-30'][0]=0
  assert.equal(day(f).expected,75)
})

test('one operating outage excludes only its date and averages the remaining three including zero',()=>{
  const f=fixture(60)
  f.events.push(['2026-11-30T16:00Z','2026-11-30T18:00Z'])
  f.sales['2026-11-30']=[999,999,999,999,999]
  f.sales['2026-11-23'][0]=0
  f.sales['2026-11-23'][1]=null
  const d=day(f)
  assert.deepEqual([d.sample,d.expected,d.loss,d.qualifies,d.minutes],[3,200/3,6.67,true,120])
  assert.deepEqual([d.clubGap,d.washGap,d.saleGap],[null,2,1])
  assert.equal(d.basis,'3 days · downtime 2026-11-30')
  delete f.sales['2026-11-30']
  assert.equal(day(f).expected,200/3)
})

test('missing sales or two downtime dates stay unscored even with older history',()=>{
  for(const reason of ['missing','both','two outages']){
    const f=fixture(50)
    if(reason!=='missing') f.events.push(['2026-11-30T16:00Z','2026-11-30T18:00Z'])
    if(reason==='two outages') f.events.push(['2026-11-23T16:00Z','2026-11-23T18:00Z'])
    else delete f.sales['2026-11-23']
    const d=day(f)
    assert.deepEqual([d.sample,d.expected,d.loss,d.qualifies,d.status],[reason==='missing'?3:2,null,null,false,'Insufficient history'])
  }
})

test('each report date rolls forward independently across a year boundary',()=>{
  const f=fixture()
  f.events=[]
  const dates=['2026-12-11','2026-12-18','2026-12-25','2027-01-01','2027-01-08','2027-01-15']
  dates.forEach((date,i)=>{ f.sales[date]=[100+i*10] })
  const rows=impactRows(f,{start:dates[4],end:dates[5]},[],Date.parse('2027-01-17'))
  assert.equal(rows[0].expected,115)
  assert.equal(rows.at(-1).expected,125)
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

const skyDay = (codes, close='17:00') => {
  const site={...fixture(),events:[],hours:{standard:{monSat:{open:'07:00',close},sun:{open:'08:00',close:'18:00'}}}}
  const csv=['station,valid,p01i,skyc1,skyc2,skyc3,skyc4,wxcodes',
    ...codes.map((code,i)=>'GWO,2026-12-07 '+(13+i)+':10,0,'+code+',M,M,M,M')].join('\n')
  return day(site,parseObservations(csv).get('GWO'))
}
test('cloud-only days need 90% time-weighted sky coverage and complete sky observations',()=>{
  const clear=Array(9).fill('CLR'), overcast=Array(9).fill('OVC')
  const one=skyDay(['OVC',...clear])
  assert.deepEqual([one.cloud,one.cloudPct,one.weather,one.loss],[1,10,false,0])
  const exact=skyDay([...overcast,'CLR'])
  assert.deepEqual([exact.cloudPct,exact.weather,exact.loss],[90,true,10])
  const below=skyDay([...overcast.slice(0,7),'BKN','BKN','BKN','BKN'],'17:30')
  assert.ok(below.cloudPct<90)
  assert.equal(below.weather,false)
  const partial=skyDay([...overcast,'VV'])
  assert.deepEqual([partial.cloudPct,partial.weather,partial.loss],[null,null,null])
  assert.equal(skyDay(['OVC','CLR'],'08:30').cloudPct,100*60/90)
})
test('weather uses cumulative sky layers, independent rain and storms, and backup only for missing sky',()=>{
  const site={...fixture(),events:[],hours:{standard:{monSat:{open:'07:00',close:'08:00'},sun:{open:'08:00',close:'18:00'}}}}
  const obs=(sky,rain='0',codes='M')=>parseObservations('station,valid,p01i,skyc1,skyc2,skyc3,skyc4,wxcodes\nGWO,2026-12-07 13:53,'+rain+','+sky+','+codes).get('GWO')
  const spare=obs('FEW,SCT,BKN,OVC')
  const check=(main)=>impactRows(site,range,main,now,spare)[0]
  assert.equal(check(obs('M,M,M,M')).cloudPct,100)
  assert.equal(check(obs('FEW,SCT,BKN,M')).cloudPct,62.5)
  assert.equal(check(obs('CLR,M,M,M','0.01')).weather,false)
  assert.equal(check(obs('CLR,M,M,M','0.02')).weather,true)
  assert.equal(check(obs('CLR,M,M,M','0','TS')).weather,true)
  assert.equal(check(obs('CLR,M,M,M','0','+FC')).weather,true)
})

test('strong day keeps zero daily loss while overlapping outages use prorated local retail traffic',()=>{
  const site=fixture(140)
  site.events=[['2026-12-07T15:45Z','2026-12-07T16:30Z'],['2026-12-07T16:00Z','2026-12-07T17:00Z']]
  site.hourly=Object.fromEntries(Object.keys(site.sales).map(date=>[date,{8:[2,1],9:[10,5],10:[30,9],11:[40,11]}]))
  const d=day(site)
  assert.deepEqual([d.windows,d.minutes,d.loss,d.riskWashes,d.risk],['09:45–11:00',75,0,12,60])
  delete site.hourly['2026-11-30'][11]
  assert.equal(day(site).risk,null)
  site.events.push(['2026-11-30T14:00Z','2026-11-30T15:00Z'])
  assert.equal(day(site).risk,60)
  site.sales['2026-11-23'][3]=0
  assert.equal(day(site).risk,null)
  assert.equal(day(site).riskWashes,12)
  site.events.push(['2026-11-23T14:00Z','2026-11-23T15:00Z'])
  assert.equal(day(site).riskWashes,null)
})

test('opening hour accepts measured zero and clips closed time',()=>{
  const site=fixture()
  site.hours={active:'winter'}
  site.events=[['2026-12-07T12:00Z','2026-12-07T14:15Z']]
  site.hourly=Object.fromEntries(Object.keys(site.sales).map(date=>[date,{9:[0,0]}]))
  assert.equal(day(site).risk,0)
  assert.equal(day(site).windows,'08:00–08:15')
  for (const counts of Object.values(site.hourly)) counts[9]=[20,8]
  assert.equal(day(site).riskWashes,3)
  assert.equal(day(site).risk,15)
  site.hourly['2026-11-30'][9]=[null,null]
  assert.equal(day(site).risk,null)
})

test('network failure retries small station groups and preserves public readings across remounts',async t=>{
  let saved
  const old=globalThis.sessionStorage
  globalThis.sessionStorage={getItem:()=>saved,setItem:(_,v)=>{saved=v}}
  t.after(()=>{if(old===undefined) delete globalThis.sessionStorage; else globalThis.sessionStorage=old})
  const sites=Object.keys(stations).map(code=>({code}))
  const calls=[]
  t.mock.method(globalThis,'fetch',async url=>{
    const ids=new URL(url).searchParams.getAll('station')
    calls.push(ids.length)
    if(ids.length>4) throw new TypeError()
    return new Response('station,valid,p01i,skyc1,skyc2,skyc3,wxcodes\n'+ids.map(id=>id+',2026-12-07 14:53,0,CLR,M,M,M').join('\n'))
  })
  assert.equal((await loadObservations(sites,range)).observations.size,23)
  assert.ok(calls.slice(1).every(n=>n<=4))
  t.mock.restoreAll()
  t.mock.method(globalThis,'fetch',async()=>new Response('',{status:429}))
  assert.equal((await loadObservations(sites,range)).retained.length,23)
  assert.equal((await loadObservations(sites,{...range,end:'2026-12-08'})).retained.length,0)
})

test('a saved closure is excluded from the baseline like one downtime date',()=>{
  const closure={closed:true,open:'00:00',close:'00:00'}
  const closed=(...dates)=>({specialHours:{'*':Object.fromEntries(dates.map(d=>[d,closure]))}})
  for(const retail of ['0',null]) {
    const f=fixture(60)
    f.sales['2026-11-30'][0]=retail
    f.hours=closed('2026-11-30')
    const d=day(f)
    assert.deepEqual([d.sample,d.expected,d.loss,d.basis],[3,100,40,'3 days · closed 2026-11-30'])
    f.hours=closed('2026-11-30','2026-11-23')
    assert.equal(day(f).loss,null)
  }
  const f={...fixture(0),hours:closed(start)}
  const d=day(f)
  assert.deepEqual([d.closed,d.status,d.minutes,d.event,d.loss],[true,'Closed',0,false,null])
})

test('a location closed in qualifying weather loses its average day, while holidays and dry closures lose nothing',()=>{
  const closure={[start]:{closed:true,open:'00:00',close:'00:00'}}
  const readings=wet=>Array.from({length:14},(_,h)=>({time:Date.parse(start+'T12:30Z')+h*3600000,known:true,wet:wet && h===5,skyPct:0}))
  const closed=(specialHours,wet=true)=>day({...fixture(0),hours:{specialHours}},readings(wet))
  const weather=closed({a:closure})
  assert.deepEqual([weather.weatherClosure,weather.event,weather.cause,weather.status,weather.loss,weather.minutes,weather.expectedHours],
    [true,true,'Weather','Closed for weather',100,0,0])
  for(const other of [closed({'*':closure}),closed({a:closure,'*':closure}),closed({a:closure},false),closed({b:closure,'*':closure})]) {
    assert.deepEqual([other.weatherClosure,other.event,other.status,other.loss],[undefined,false,'Closed',null])
  }
})
