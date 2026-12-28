import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import React from 'react'
import { cutoff } from '../src/utils/revenueImpact.js'
import { renderToStaticMarkup } from 'react-dom/server'

const source=readFileSync(new URL('../src/components/RevenueImpact.jsx',import.meta.url),'utf8')
  .replace(/^import .*\n/gm,'')+'\nexport {ImpactResults}'
const mod={exports:{}}
function Table({rows,renderRow}) {
  return React.createElement('table',null,React.createElement('tbody',null,rows.map(renderRow)))
}
new Function('module','exports','React','InteractiveReportTable','useState','cutoff',
  transformSync(source,{loader:'jsx',format:'cjs'}).code)(mod,mod.exports,React,Table,React.useState,cutoff)
test('combined result counts a shared day once, leaves signup gap separate and preserves below-cutoff hours',()=>{
  const common={id:'a',name:'Test site',hours:2,minutes:120,complete:true,event:true,total:100,plan:120,clubGap:7}
  const data={sites:[{id:'a',name:'Test site'}],rows:[
    {...common,cause:'Both',date:'2026-12-01',loss:10,weather:true,qualifies:true},
    {...common,cause:'Downtime',date:'2026-12-02',loss:0,excludedByCutoff:7,weather:false,qualifies:false},
  ]}
  const view=initialTab=>renderToStaticMarkup(React.createElement(mod.exports.ImpactResults,{data,initialTab}))
  assert.match(view('Combined'),/\$210\.00/)
  assert.match(view('Combined'),/1 of 2 event days/)
  assert.match(view('Weather'),/Prior 4 matching weekdays/)
  assert.ok(view('Combined').includes('$17.00 · 2 location-days'))
  assert.ok(view('Combined').includes('$7.00 · 1 location-day'))
  assert.ok(view('Weather').includes('$10.00 · 1 location-day'))
  assert.ok(view('Combined').includes('Retail drop ≥ 10%'))
  assert.match(view('Downtime'),/Operating hours down<\/h3><p[^>]*>4</)
  assert.match(view('Weather'),/1 of 1 event days/)
  assert.match(view('All days'),/2026-12-01/)
  data.rows.push({...common,cause:'Downtime',date:'2026-12-03',total:null,plan:999,pending:true,loss:null})
  assert.match(view('Combined'),/awaiting sales/)
  assert.match(view('Combined'),/\$210\.00/)
  assert.match(view('Combined'),/Operating hours down<\/h3><p[^>]*>6</)
})

test('gap details include local hours for non-event days and respect site selection',()=>{
  const row={name:'First',id:'a',date:'2026-12-07',complete:false,expectedHours:10,coveredHours:9,
    backupHours:2,missingHours:'12:00',coveragePct:90,station:'GWO',backupStation:'RNV'}
  const data={failed:['GWO','XYZ'],empty:['RNV'],sites:[],rows:[row,{...row,id:'b',name:'Second'}]}
  const html=renderToStaticMarkup(React.createElement(mod.exports.ImpactResults,{data,initialTab:'Combined',initialSite:'a'}))
  for(const text of ['90.0%','2 covered hours used a backup station','Weather download failed for GWO','No archive readings returned for RNV','<summary','First','12:00','2026-12-07','RNV']) assert.ok(html.includes(text))
  assert.ok(!html.includes('Second') && !html.includes('XYZ'))
})

test('Dallas rain-only coverage is visibly separate from sky coverage',()=>{
  const data={sites:[],grid:new Map(),rows:[{name:'Dallas',id:'d',date:'2026-12-13',expectedHours:304,
    coveredHours:0,noaaHours:304,stationHours:0,skyHours:0,backupHours:0,complete:false}]}
  const html=renderToStaticMarkup(React.createElement(mod.exports.ImpactResults,{data,initialTab:'Weather'}))
  for(const label of ['Rainfall coverage 100.0%','Cloud coverage 0.0%','Both rain and cloud readings 0.0%']) assert.ok(html.includes(label))
})

test('closed days are not weather gaps and do not mark totals partial',()=>{
  const base={name:'First',id:'a',station:'GWO',minutes:0,hours:0,backupHours:0}
  const event={...base,date:'2026-12-24',complete:true,expectedHours:8,coveredHours:8,event:true,weather:true,
    qualifies:true,loss:40,total:100,plan:100}
  const closed={...base,date:'2026-12-25',closed:true,complete:false,expectedHours:0,coveredHours:0,total:0,plan:0,loss:null}
  const view=rows=>renderToStaticMarkup(React.createElement(mod.exports.ImpactResults,{data:{sites:[],observations:new Map(),rows},initialTab:'Combined'}))
  const html=view([event,closed])
  assert.ok(!html.includes('Weather gaps') && !html.includes('· partial'))
  assert.ok(view([event,{...closed,closed:false}]).includes('Weather gaps'))
})
