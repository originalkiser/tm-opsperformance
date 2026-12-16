import test from 'node:test'
import assert from 'node:assert/strict'
import { stagePeriods, uploadPlan } from '../src/utils/dvtUpload.js'

function fixture(code, count) {
  return { code, periods: Array.from({length:count}, (_,i) => ({
    row: i + 43, date: new Date(Date.UTC(2021,0,i+1)).toISOString().slice(0,10), grain:'daily',
  })) }
}
function saved(site, n) {
  const prefix = site.periods.slice(0,n)
  return { rows:prefix.map(x=>x.row), dates:prefix.map(x=>x.date), grains:prefix.map(x=>x.grain) }
}
const fast = { sleep:async()=>{}, now:()=>1 }

test('28-site recovery sends exactly the missing 14,395 records and resumes inside 1524', async () => {
  // Synthetic workbook with the observed totals, not production worksheet contents.
  const counts = [1224,1110,791,788,1612,976,976,1612,721,718,1612,1488,1401,1401,1489,1606,1617,
    1606,1489,1488,1401,1413,1413,1124,1125,1612,1612,1612]
  const sites = counts.map((n,i)=>fixture(i===17?'1524':String(9000+i),n))
  const draft = {id:'same',saved:{}}
  for (const site of sites.slice(0,18)) draft.saved[site.code]=saved(site,site.code==='1524'?1500:site.periods.length)
  const sent=[]
  await stagePeriods(draft,sites,async(action,{id,site,periods})=>{
    assert.equal(id,'same')
    assert.equal(action,'batch')
    assert.ok(periods.length<=250)
    sent.push(...periods.map(p=>[site,p.row]))
  },()=>{},fast)
  assert.equal(sites.reduce((n,s)=>n+s.periods.length,0),37037)
  assert.equal(sent.length,14395)
  assert.deepEqual(sent[0],['1524',43+1500])
  assert.deepEqual(sent,sites.slice(17).flatMap(s=>s.periods.slice(s.code==='1524'?1500:0).map(p=>[s.code,p.row])))
})

test('saved coordinates must match before the first write',async()=>{
  const sites=[fixture('9001',2),fixture('9002',2)]
  const good=saved(sites[1],2)
  for (const bad of [null, {...good,rows:[43,45]}, {...good,dates:good.dates.slice().reverse()},
    {...good,grains:['monthly','daily']}, {...good,grains:[]},saved(fixture('9002',3),3)]) {
    await assert.rejects(stagePeriods({saved:{9002:bad}},sites,assert.fail,assert.fail,fast),/do not match/)
  }
  assert.throws(()=>uploadPlan(sites,{9999:good}),/do not match/)
  assert.deepEqual(uploadPlan(sites),[0,0])
})

test('slow responses shrink batches and pause without automatic retries',async()=>{
  let clock=0
  const sizes=[], waits=[]
  const options={now:()=>clock,sleep:async ms=>waits.push(ms)}
  await assert.rejects(stagePeriods({},[fixture('9001',1200)],async(_,payload)=>{
    sizes.push(payload.periods.length)
    clock+=3500
  },()=>{},options),/paused after 625/)
  assert.deepEqual(sizes,[250,125,125,125])
  assert.deepEqual(waits,[3500,3500,30000])
})

test('lost response after commit is reconciled on next manual submission',async()=>{
  const site=fixture('9001',300)
  let calls=0
  await assert.rejects(stagePeriods({id:'a'},[site],async()=>{calls++;throw Error('timeout')},()=>{},fast),/timeout/)
  assert.equal(calls,1)
  await stagePeriods({id:'a',saved:{9001:saved(site,250)}},[site],async(_,payload)=>{
    assert.deepEqual(payload.periods,site.periods.slice(250))
    calls++
  },()=>{},fast)
  assert.equal(calls,2)
  await stagePeriods({id:'a',saved:{9001:saved(site,300)}},[site],assert.fail,assert.fail,fast)
})

test('one slow confirmed save rests and continues from the very next row', async () => {
  const site = fixture('9001',600)
  const rows = [], waits = [], messages = []
  let clock = 0
  await stagePeriods({}, [site], async (_, payload) => {
    clock += rows.length ? 100 : 11000
    rows.push(...payload.periods)
  }, message => messages.push(message), { now: () => clock, sleep: async ms => waits.push(ms) })
  assert.deepEqual(rows,site.periods)
  assert.equal(waits.filter(ms => ms === 30000).length,1)
  assert.match(messages[1], /250 of 600 records saved.*30 seconds/)
})
