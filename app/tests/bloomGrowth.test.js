import test from 'node:test'
import assert from 'node:assert/strict'
import { shiftDate } from '../src/utils/budgetRevenue.js'
import { bloomFormat, bloomValues, bloomWeek, impactTotal, metrics, weatherGaps } from '../src/utils/bloomGrowth.js'
import { impactRows } from '../src/utils/revenueImpact.js'
import { combineSitePerformanceDvtMetrics, sitePerformanceDvtMetrics } from '../src/utils/dvtMetricAuthority.js'
import { SITE_PREFERENCE_COLUMNS, normalizePreferences } from '../src/utils/performanceColumns.js'

const range = bloomWeek('2026-12-21')
function site(open, net, days = 7, sales = 1) {
  return { takeover:'2025-01-01', cutoff:range.end, completed_through:range.end,
    periods:Array.from({length:days+1},(_,i)=>({
      date:shiftDate(range.start,i-1),grain:'daily',
      values:{CX:String(i ? open+net : open), T:'110', CR:String(sales), CO:'1', CP:'0', BF:'10', BU:'3',BV:'2',BW:'10'},
    })) }
}
test('Monday meeting always starts on previous Sunday, including year boundaries',()=>{
  assert.deepEqual(range,{start:'2026-12-13',end:'2026-12-19'})
  assert.deepEqual(bloomWeek('2027-01-03'),{start:'2026-12-27',end:'2027-01-02'})
  assert.deepEqual(bloomWeek('2026-12-20'),range)
  assert.equal(metrics.length,10)
})
test('Power BI example averages six sites over six days before rounding',()=>{
  const selected = {...range,end:shiftDate(range.start,5)}
  const closing = [1488,2236,2299,1132,983,2661]
  const rows = [-4,-16,-17,-2,-6,-13].map((net,i)=>sitePerformanceDvtMetrics(site(closing[i]-net,net,6),selected))
  const total = combineSitePerformanceDvtMetrics(rows,{perSiteDaily:true})
  assert.equal(total.startingMembers.value,10857)
  assert.equal(total.members.value,10799)
  assert.equal(total.netNewDaily.value,-58/36)
  assert.equal(bloomFormat(total.netNewDaily.value,'number'),'-1.61')
  assert.equal(combineSitePerformanceDvtMetrics(rows.slice(0,1),{perSiteDaily:true}).netNewDaily.value,-4/6)
  assert.equal(combineSitePerformanceDvtMetrics(rows.slice(1,3),{perSiteDaily:true}).netNewDaily.value,-33/12)
  const missing = site(400,3)
  missing.periods.shift()
  const result = sitePerformanceDvtMetrics(missing,range)
  assert.equal(result.startingMembers.value,null)
  assert.equal(result.netNewDaily.value,null)
})
test('old preferences insert opening before active, retaining other choices',()=>{
  for (const order of [undefined,['name','members','revenue']]) {
    const prefs=normalizePreferences({order,hidden:['rating']},SITE_PREFERENCE_COLUMNS)
    assert.equal(prefs.order.indexOf('startingMembers'),prefs.order.indexOf('members')-1)
    assert.deepEqual(prefs.hidden,['rating'])
  }
})
test('market weights rates, payroll and Google stars, and separates impact events',()=>{
  const group=[{id:'a'},{id:'b'}]
  const official={byId:new Map([['a',site(50,14)],['b',site(100,7,7,3)]])}
  const days=Array.from({length:7},(_,i)=>({retail:100,complete:true,weather:i===0,minutes:i===1?60:0,loss:i===0?40:20}))
  const sources={
    goals:new Map(group.map(l=>[l.id,{target:700,targets:Array(7),targetComplete:true}])),
    labor:{a:{hours:80,budget:100,hourlyHours:45,hourlyBudget:50},b:{hours:220,budget:200,hourlyHours:135,hourlyBudget:150}},
    google:new Map([['a',{stars:5,reviews:1}],['b',{stars:9,reviews:3}]]),
    impact:new Map(group.map(l=>[l.id,days])),
  }
  const market=bloomValues(group,range,official,sources)
  assert.deepEqual(market,{sales:1.1,conversion:0.2,daily:1.5,p_mix:0.5,retailMix:0.5,labor:1,hourlyLabor:.9,rating:3.5,rain:80,down:40})
  assert.equal(bloomValues([group[0]],range,official,sources).daily,2)
  assert.equal(bloomValues(group,range,null,{}).sales,null)
  assert.equal(impactTotal(days.slice(1),true),null)
  assert.equal(impactTotal(days.map(d=>({...d,loss:null})),false),null)
})
test('a closed day never blanks weekly impact, while an open day with missing sales does',()=>{
  const open={retail:100,weather:false,minutes:0,loss:0}
  const week=[{...open,weather:true,loss:400},...Array(5).fill(open)]
  for(const retail of [0,null]) {
    const closed={closed:true,retail,weather:null,minutes:0,loss:null}
    assert.equal(impactTotal([...week,closed],true),400)
    assert.equal(impactTotal([...week,closed],false),0)
  }
  assert.equal(impactTotal([...week,{...open,retail:null}],true),null)
  const weatherClosure={closed:true,weatherClosure:true,retail:0,weather:true,minutes:0,loss:100}
  assert.equal(impactTotal([...week,weatherClosure],true),500)
  assert.equal(impactTotal([...week,weatherClosure],false),0)
  assert.equal(impactTotal(week,true),null)
})
test('any impact loss misses the $0 goal',()=>{
  for(const id of ['rain','down']) {
    const [,,goal,min,,max]=metrics.find(m=>m[0]===id)
    assert.deepEqual([goal,min,max],['$0',0,0])
  }
})
test('Weather impact counts storm and heavy cloud days like Revenue Impact',()=>{
  const dates=Array.from({length:7},(_,i)=>shiftDate(range.start,i))
  const sales=Object.fromEntries(Array.from({length:35},(_,i)=>[shiftDate(range.start,i-28),['100','0','100','10','0']]))
  const [cloudy,stormy]=[dates[1],dates[2]]
  sales[cloudy][0]='60'
  sales[stormy][0]='70'
  const observations=dates.flatMap(date=>Array.from({length:14},(_,h)=>({time:Date.parse(date+'T12:30Z')+h*3600000,
    known:true,wet:false,storm:date===stormy && h===6,skyPct:date===cloudy?100:0})))
  const rows=impactRows({id:'a',code:'1511',timezone:'America/Chicago',sales,events:[]},range,observations,Date.parse('2026-12-28T12:00Z'))
  assert.ok(rows.every(row=>row.rain===0))
  assert.equal(impactTotal(rows,true),70)
  assert.equal(impactTotal(rows,true),rows.reduce((n,row)=>n+row.loss,0))
})
test('missing readings leave a partial weather total and count only days that could hide a loss',()=>{
  const open={retail:100,weather:false,minutes:0,loss:0,drop:0}
  const unknown={...open,weather:null,loss:null}
  const week=[{...open,weather:true,loss:400,drop:40},...Array(4).fill(open),{...unknown,drop:50},{...unknown,drop:5}]
  assert.equal(impactTotal(week,true),400)
  assert.equal(weatherGaps(week),1)
  assert.equal(weatherGaps([{...unknown,drop:null},{...unknown,closed:true}]),1)
  assert.equal(weatherGaps(undefined),0)
  assert.equal(impactTotal(Array(7).fill(unknown),true),null)
})
