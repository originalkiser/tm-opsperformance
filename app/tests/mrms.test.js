import assert from 'node:assert/strict'
import test from 'node:test'
import { impactRows } from '../src/utils/revenueImpact.js'
import { rainHours } from '../src/utils/mrmsHours.js'
import { gridUrl, sampleGrid } from '../src/utils/mrmsGrid.js'

const site={code:'1530',timezone:'America/Chicago',hours:{active:'winter'}}
const start='2026-12-12', range={start,end:start}, now=Date.parse('2026-12-14T02:00Z')
const hours=rainHours([site],range,now)
const observations=hours.map(time=>({time,known:true,wet:true,skyPct:20}))
const grid=new Map(hours.map(t=>[t,{'1530':0,'1531':1}]))
function day(rain,obs=observations,spare=[]) {
  return impactRows(site,range,obs,now,spare,rain)[0]
}
test('local open hours deduplicate UTC requests and use hour-ending filenames',()=>{
  assert.equal(hours.length,11)
  assert.equal(hours[0],Date.parse('2026-12-12T14:00Z'))
  assert.match(gridUrl(hours.at(-1)),/20261213\/MRMS_MultiSensor_QPE_01H_Pass2_00.00_20261213-010000.grib2.gz$/)
  assert.equal(rainHours([site,site,{...site,timezone:'America/New_York'}],range,now).length,12)
  assert.deepEqual(rainHours([site],range,hours[4]),[])
  assert.throws(()=>sampleGrid(new Uint8Array(220),hours[0]))
})
test('NOAA zero overrides station rain, isolates sites, and preserves clouds and storms',()=>{
  const r=day(grid)
  assert.deepEqual([r.weather,r.rain,r.noaaHours,r.stationHours,r.cloudPct],[false,0,11,0,20])
  assert.equal(day(null).rain,11)
  assert.equal(day(grid,observations.map(o=>({...o,storm:true}))).storm,11)
  assert.equal(day(grid,observations.map(o=>({...o,skyPct:90}))).weather,true)
  assert.equal(day(grid,[]).weather,null)
})
test('strict rain threshold, unknown cells and primary/backup station fallback',()=>{
  const g=new Map(grid)
  g.set(hours[0],{1530:0.254})
  g.set(hours[1],{1530:0.3})
  g.set(hours[2],{1530:-1})
  g.delete(hours[3])
  const r=day(g)
  assert.deepEqual([r.rain,r.noaaHours,r.stationHours,r.coveredHours],[3,9,2,11])
  const backup=day(g,[],observations)
  assert.deepEqual([backup.rain,backup.backupHours],[3,11])
})
