import * as dashboardViews from '../src/utils/dashboardViews.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import * as posSales from '../src/utils/teamSalesPos.js'
import * as scoring from '../src/utils/employeePerformance.js'
import { needsDailyLogs } from '../src/utils/reportReads.js'
import * as colors from '../src/utils/metricColors.js'
import { thCls } from '../src/utils/insightsHelpers.js'
import { fmtNum } from '../src/utils/format.js'

const dateRange={start:'2026-10-01',end:'2026-10-22'},locations=[{id:'s',name:'Site',opportunities_formula:'simple'}]
const row=(name,time,total,best)=>({location_id:'s',log_date:'2026-10-20',employee_name:name,time_slot:time,split_index:0,total_washes:total,member_washes:0,basic:0,good:0,better:0,best,google_reviews:2})
const fixture=()=>[row('Alex','08:00:00',200,20),row('Blair','09:00:00',400,40),row('Casey','10:00:00',600,50)]
const source=readFileSync(new URL('../src/components/EmployeeScoreDetails.jsx',import.meta.url),'utf8')
const mod={exports:{}}
new Function('module','exports','React',transformSync(source,{loader:'jsx',format:'cjs'}).code)(mod,mod.exports,React)
const Export=()=>null
const walk=n=>!n||typeof n!=='object'?[]:[n,...React.Children.toArray(n.props?.children).flatMap(walk)]
async function table(data=fixture(),dataComplete=true,locs=locations,overrides={}) {
  let spec, reportSort
  const h=locationHelpHarness('components/TeamSalesTable',{
    ReportInformation: ({children}) => React.createElement('details', {}, children),
    supabase:{},readMappings:async()=>[],usePosMembershipReport:()=>null,useTeamSalesIdentities:()=>null,...overrides,
    ...scoring,...posSales,...colors,thCls,fmtNum,EmployeeScoreDetails:mod.exports.default,
    useDisplayAuth: () => ({ user: { id: 'fixture' } }),
    useReportTableLayout: (_id, _account, _columns, defaults) => {
      reportSort ??= defaults
      return { sort: reportSort, width: () => 112, sortBy: c => { reportSort = { col: c.key, dir: reportSort.col === c.key && reportSort.dir === 'desc' ? 'asc' : 'desc' } } }
    },
    ReportLayoutColumns: () => null, ReportLayoutReset: () => null, ColumnResizeHandle: () => null,
    ExportMenu:Export,fmtDateRange:()=> 'October',exportCsv:value=>{spec=value},exportXlsx:value=>{spec=value},exportPdf:value=>{spec=value},
  },{data,locations:locs,dateRange,dataComplete})
  h.csv=()=>{h.find(n=>n.type===Export).props.items[2].run();return spec}
  h.html=()=>renderToStaticMarkup(h.render())
  h.export=index=>{h.find(n=>n.type===Export).props.items[index].run();return spec}
  h.sort=label=>{
    const t=h.find(n=>n.type?.name==='Table'),table=t.type(t.props)
    const head=walk(table).find(n=>n.type?.name==='TableHead'),tree=head.type(head.props)
    walk(tree).find(n=>n.type==='button'&&n.props.children?.[0]===label).props.onClick()
  }
  h.render();await h.flush();return h
}

test('unified leaderboard shows requested columns, visible points arithmetic, accessible sorting and themes',async()=>{
  const h=await table(),html=h.html()
  for(const label of ['Rank','Employee','Site','TM Ops Sales','POS Verified Sales','Difference','Total Opportunities','Conversion %','P-Mix %','Total Points'])assert.ok(html.includes(label))
  assert.match(html,/130\.0/);assert.match(html,/20 \+ 10\.0 \+ 100\.0/)
  assert.doesNotMatch(html,/Simple #|Detailed #|33\.33|Score details|Google Reviews/)
  assert.match(html,/scope="col"/);assert.match(html,/aria-sort="ascending"/);assert.match(html,/dark:/);assert.match(html,/report-table-scroll/)
  h.sort('Total Points');assert.equal(h.csv().rows[0][1],'Alex')
  h.sort('Total Points');assert.equal(h.csv().rows[0][1],'Casey')
  h.unmount()
})

test('By Site is a presentation change, retaining unified rank/qualification and aligned exports',async()=>{
  const locs=[...locations,{id:'d',name:'Detailed',opportunities_formula:'detailed'}]
  const h=await table([...fixture(),{...row('Other','08:00:00',100,10),location_id:'d'}],true,locs),before=h.csv()
  h.find(n=>n.type==='button'&&n.props.children==='By Site').props.onClick()
  const html=h.html();assert.match(html,/Detailed/);assert.doesNotMatch(html,/Simple #|Detailed #/)
  assert.deepEqual(h.csv().rows,before.rows)
  assert.equal(before.columns.length,11);assert.ok(before.rows.every(r=>r.length===11));assert.equal(before.totalsRow.length,11)
  assert.deepEqual(before.columns.map(c=>c.label),['Rank','Employee','Site','TM Ops Sales','POS Verified Sales','Difference','Total Opportunities','Conversion %','P-Mix %','Total Points','Data status'])
  h.unmount()
})

test('low-volume employees receive their computed points and official rank',async()=>{
  const h=await table([row('A','08:00:00',200,20),row('B','09:00:00',400,40),row('Low','10:00:00',410,41)])
  assert.doesNotMatch(h.html(),/Not Qualified|Top 50%|cutoff ties|Top 2 cutoff/)
  const low=h.csv().rows.find(r=>r[1]==='Low');assert.equal(low[0],'3');assert.equal(low[9],111)
  h.sort('Rank');assert.equal(h.csv().rows[0][0],'3')
  h.unmount()
})

test('invalid opportunities retain known sales, missing indicators and incomplete status in UI/export',async()=>{
  const h=await table([row('Alex','08:00:00','invalid',20)]),html=h.html(),spec=h.csv()
  assert.match(html,/Unranked · Incomplete or invalid data/);assert.match(html,/Invalid cumulative/)
  assert.match(html,/Known attributed subtotal/);assert.doesNotMatch(html,/NaN|Infinity/)
  assert.equal(spec.rows[0][3],20);assert.equal(spec.rows[0][6],'');assert.equal(spec.rows[0][7],'—');assert.equal(spec.rows[0][9],'')
  assert.equal(spec.totalsRow[7],'—');assert.equal(spec.totalsRow[8],'100.0%')
  h.unmount()
})

test('zero sales and positive opportunities are visible zero rates, points and rank',async()=>{
  const h=await table([row('Zero','08:00:00',1,0)]),html=h.html(),r=h.csv().rows[0]
  assert.deepEqual(r.slice(0,10),['1','Zero','Site',0,'','',1,'0.0%','0.0%',0])
  assert.match(html,/0\.0%/);assert.doesNotMatch(html,/NaN|Infinity|Not Qualified|Incomplete data/)
  assert.equal(h.csv().totalsRow[7],'0.0%');h.unmount()
})

test('a correction with a sole prior contributor updates that owner without charging the entering employee',async()=>{
  const h=await table([row('Alex','08:00:00',200,20),row('Corrector','09:00:00',180,18),row('Blair','10:00:00',200,20)])
  const spec=h.csv();assert.doesNotMatch(h.html(),/Cumulative counts decreased/)
  assert.equal(spec.rows.find(r=>r[1]==='Alex')[3],18)
  assert.equal(spec.rows.find(r=>r[1]==='Alex')[9],128)
  assert.equal(spec.rows.find(r=>r[1]==='Blair')[9],112)
  assert.equal(spec.totalsRow[1],'Totals')
  h.unmount()
})

test('all export buttons use the same aligned table specification and selected reporting period',async()=>{
  const h=await table(),spec=h.csv()
  assert.equal(spec.filename,'team-member-sales_2026-10-01_to_2026-10-22')
  assert.match(spec.subtitle,/Only ADP-matched employees qualify/)
  assert.equal(h.find(n=>n.type===Export).props.items.length,3)
  assert.deepEqual(h.export(0),spec);assert.deepEqual(h.export(1),spec)
  assert.ok(spec.rows.every(r=>r.length===spec.columns.length));assert.equal(spec.totalsRow.length,spec.columns.length)
  h.unmount()
})

test('incomplete reads withhold rankings and unnamed activity remains visible as a limitation',async()=>{
  const failed=await table(fixture(),false)
  assert.match(failed.html(),/role="alert"/);assert.match(failed.html(),/data is incomplete/)
  assert.doesNotMatch(failed.html(),/130\.0/);failed.unmount()
  const unnamed=await table([row('','08:00:00',200,20)])
  assert.match(unnamed.html(),/no employee name/);assert.match(unnamed.html(),/No named employee data/);unnamed.unmount()
})

test('Reports Team Sales integration scopes complete reads and rejects late or failed requests before ranking',async()=>{
  const source=readFileSync(new URL('../src/pages/Reports.jsx',import.meta.url),'utf8')
  const load=source.slice(source.indexOf('  const fetchLogs = async () => {'),source.indexOf('  const fetchDowntimeLogs = async () => {'))
  let state,loading
  const teamRequest={current:0},pending=[]
  function request(range) {
    const bindings={activeReport:'team',teamRequest,locations,dateRange:range,teamScope:`s:${range.start}:${range.end}`,
      supabaseClient:{},setLoading:v=>{loading=v},setTeamLogState:v=>{state=v},
      fetchEmployeeLogs:()=>new Promise((resolve,reject)=>pending.push({resolve,reject})),
      setLogs:()=>assert.fail('Team reads must not replace other reports data'),
    }
    return new Function(...Object.keys(bindings),load+';return fetchLogs')(...Object.values(bindings))()
  }
  const first=request(dateRange),nextRange={...dateRange,end:'2026-10-21'},second=request(nextRange)
  pending[1].resolve(fixture());await second
  assert.equal(state.scope,'s:2026-10-01:2026-10-21');assert.equal(state.complete,true)
  pending[0].resolve([]);await first
  assert.equal(state.scope,'s:2026-10-01:2026-10-21');assert.equal(state.rows.length,3)
  const failed=request(dateRange);pending[2].reject(new Error('denied'));await failed
  assert.equal(state.complete,false);assert.deepEqual(state.rows,[]);assert.equal(loading,false)
  assert.match(source,/dataComplete=\{teamLogState\?\.scope === teamScope && teamLogState.complete\}/)
})

// Exercise the actual page and pager, including server caps and late replies.
function insights(saved = {}, search = '', useSavedExpansion = true) {
  if (useSavedExpansion) saved = {
    tm_section_open_daily: 'true', tm_section_open_team: 'true', tm_section_open_dow: 'true',
    tm_section_open_downtime: 'true', ...saved,
  }
  const pending = [], storage = new Map(Object.entries(saved))
  const widgets = Object.fromEntries(['DateSelector', 'NavBar', 'DashboardRatings', 'DashboardPerformance', 'MarketMultiSelect',
    'ShopMultiSelect', 'TeamSalesTable', 'DailyTrendsSection', 'DayOfWeekSection', 'DowntimeSection',
    'AreaManagerOverview', 'HomeCompliance'].map(key => [key, () => null]))
  const supabase = { from(table) {
    const request = { table }
    return {
      select() { return this }, in(_, ids) { request.ids = ids; return this },
      gte(_, start) { request.start = start; return this }, lte() { return this },
      order() { return this }, range(offset) { request.offset = offset; return this },
      abortSignal(signal) { return new Promise(resolve => pending.push({ ...request, signal, resolve })) },
    }
  } }
  const auth = { profile: { role: 'store', id: 'gm', name: 'Chris Morgan', location_id: 's', is_active: true }, locations }
  const h = locationHelpHarness('pages/Insights', {
    ...widgets, ...dashboardViews, useLocation: () => ({ search }), window: { scrollTo() {} }, supabase, needsDailyLogs, fetchEmployeeLogs: scoring.fetchEmployeeLogs,
    loadCompanyReportingLocations: async () => [{ ...locations[0], market: 'North' }, { id: 'other', name: 'Other', market: 'South' }],
    useAuth: () => auth, useDarkModeCtx: () => [false], useMemo: fn => fn(),
    loadSavedDateRange: () => dateRange, saveDateRange() {}, fmtDateRange: () => '',
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (k,v) => storage.set(k,v) },
  })
  const widget = name => h.find(node => node.type === widgets[name])?.props
  const toggle = id => h.find(node => node.props.id === id && node.props.onToggle).props.onToggle()
  return { h, pending, widget, toggle, auth, storage }
}

test('Insights pages assigned sites once for all history reports while company performance loads independently', async () => {
  const { h, pending, widget } = insights()
  await h.flush()
  assert.deepEqual(widget('DashboardPerformance').locations.map(s => s.id), ['s', 'other'])
  assert.deepEqual(pending.map(q => [q.table, q.ids]), [['daily_logs', ['s']], ['downtime_logs', ['s']]])
  const rows = fixture().map((r,i) => ({ ...r, id: String(i) }))
  pending[0].resolve({ count: 3, data: rows.slice(0,1) })
  pending[1].resolve({ data: [] })
  await h.flush()
  assert.equal(pending[2].offset, 1)
  assert.equal(widget('TeamSalesTable'), undefined)
  assert.equal(widget('DailyTrendsSection'), undefined)
  pending[2].resolve({ count: 3, data: rows.slice(1) })
  await h.flush()
  assert.equal(widget('TeamSalesTable').dataComplete, true)
  assert.deepEqual(widget('TeamSalesTable').data, rows)
  assert.deepEqual(widget('DailyTrendsSection').logs, rows)
  assert.deepEqual(widget('DayOfWeekSection').logs, rows)
  widget('DowntimeSection').onRefresh()
  await h.flush()
  assert.deepEqual(pending.map(q => q.table), ['daily_logs','downtime_logs','daily_logs','downtime_logs'])
  h.unmount()
})

test('Insights skips hidden and collapsed history and cancels pagination when the last consumer closes', async () => {
  const { h, pending, toggle, storage } = insights({
    tm_insights_layout: JSON.stringify([{ id: 'dow', visible: false }]),
    tm_section_open_team: 'false', tm_section_open_daily: 'false', tm_section_open_downtime: 'false',
  })
  await h.flush()
  assert.equal(pending.length, 0)
  toggle('daily'); await h.flush()
  assert.equal(storage.get('tm_section_open_daily:gm'), 'true')
  toggle('team'); await h.flush()
  toggle('daily'); await h.flush()
  assert.equal(pending.length, 1)
  assert.equal(pending[0].signal.aborted, false)
  toggle('team'); await h.flush()
  assert.equal(pending[0].signal.aborted, true)
  pending[0].resolve({ count: 3, data: [{ id: 'partial' }] })
  await h.flush()
  assert.equal(pending.length, 1)
  h.unmount()
})

test('Insights rejects late, failed and stale history before ranking and permits retry for the current scope', async () => {
  const { h, pending, widget, auth } = insights({ tm_section_open_downtime: 'false' })
  await h.flush()
  widget('DateSelector').onChange({ ...dateRange, start: '2026-10-20' })
  await h.flush()
  assert.equal(pending[0].signal.aborted, true)
  assert.equal(pending[1].start, '2026-10-20')
  pending[1].resolve({ count: 1, data: [{ id: 'new', location_id: 's' }] })
  await h.flush()
  pending[0].resolve({ count: 0, data: [] })
  await h.flush()
  assert.equal(widget('TeamSalesTable').data[0].id, 'new')
  auth.profile = { ...auth.profile, id: 'second' }
  assert.equal(widget('TeamSalesTable'), undefined)
  pending[2].resolve({ error: new Error('denied') })
  await h.flush()
  assert.equal(widget('TeamSalesTable'), undefined)
  assert.equal(widget('DayOfWeekSection'), undefined)
  h.find(node => node.type === 'button' && node.props.children === 'Retry').props.onClick()
  await h.flush()
  pending[3].resolve({ count: 0, data: [] })
  await h.flush()
  assert.deepEqual(widget('TeamSalesTable').data, [])
  assert.equal(widget('TeamSalesTable').dataComplete, true)
  h.unmount()
})

test('Team Sales displays and exports the same approved attribution, without combining pending aliases', async()=>{
  const logs=[row('Alex','08:00:00',200,20),row('Alias','09:00:00',400,40)]
  const mappings=['Alex','Alias'].map((original_name,i)=>({id:String(i),original_name,location_id:'s',employee_id:'one',employee_name:'Official',status:'approved'}))
  const h=await table(logs,true,locations,{readMappings:async()=>mappings})
  assert.equal(h.csv().rows.length,1)
  assert.equal(h.csv().rows[0][1],'Official')
  assert.equal(h.csv().rows[0][3],40)
  h.unmount()
})
test('mapping read failure or missing RPC withholds scores rather than hiding approved decisions',async()=>{
  const failed=await table(fixture(),true,locations,{readMappings:async()=>{throw new Error('offline')}})
  assert.match(failed.html(),/Historical mappings could not be verified/)
  assert.doesNotMatch(failed.html(),/130\.0/);failed.unmount()
  const absent=await table(fixture(),true,locations,{readMappings:async()=>{throw Object.assign(new Error('missing table'),{code:'42P01'})}})
  assert.match(absent.html(),/Historical mappings could not be verified/);absent.unmount()
})


test('zero and negative opportunities show unranked reasons and missing conversion in UI and exports',async()=>{
 for(const total of [0,-1]) {
  const data=total===0?[{...row('Invalid','08:00:00',1,0),member_washes:1}]:[{...row('Invalid','08:00:00',1,0),member_washes:2}]
  const h=await table(data),spec=h.csv(),html=h.html()
  assert.match(html,/Unranked/);assert.match(html,/Opportunities must be positive/)
  assert.equal(spec.rows[0][7],'—');assert.equal(spec.rows[0][9],'')
  assert.match(spec.rows[0][10],/Opportunities must be positive/)
  assert.equal(spec.totalsRow[7],'—');assert.doesNotMatch(html,/NaN|Infinity/)
  h.unmount()
 }
})

test('POS columns join by verified site and employee, sort numerically, and preserve legacy rank and metrics',async()=>{
  const locs=[...locations,{id:'d',name:'Other site',opportunities_formula:'simple'}]
  const data=fixture().map((r,i)=>({...r,employee_id:['alex','blair','casey'][i]}))
  const report={
    people:[{location_id:'s',employee_id:'alex',name:'Canonical Alex',credited:25},{location_id:'s',employee_id:'new',name:'POS Only',credited:4},
      {location_id:'outside',employee_id:'casey',name:'Outside',credited:100}],
    coverage:[{loc:'s',imported:true,gsr:29,observed:29,unresolved:0},{loc:'d',imported:false,gsr:0,observed:0,unresolved:0}],
  }
  const baseline=await table(data,true,locs)
  const h=await table(data,true,locs,{usePosMembershipReport:(sites,start,end)=>{
    assert.deepEqual(sites,locs);assert.deepEqual({start,end},dateRange);return {result:report}
  }})
  const rows=h.csv().rows
  for(const r of baseline.csv().rows)assert.deepEqual(rows.find(j=>j[1]===r[1]).filter((_,i)=>[0,1,2,3,6,7,8,9].includes(i)),r.filter((_,i)=>[0,1,2,3,6,7,8,9].includes(i)))
  assert.deepEqual(rows.find(r=>r[1]==='Alex').slice(3,6),[20,25,-5])
  assert.match(h.html(),/text-red-700[^>]*>-5/)
  assert.deepEqual(rows.find(r=>r[1]==='Blair').slice(4,6),[0,20])
  assert.deepEqual(rows.find(r=>r[1]==='POS Only').slice(0,6),['—','POS Only','Site','',4,''])
  assert.ok(!rows.some(r=>r[1]==='Outside'))
  h.sort('POS Verified Sales');assert.equal(h.csv().rows[0][1],'Alex')
  h.sort('POS Verified Sales');assert.equal(h.csv().rows[0][1],'Blair')
  h.sort('Difference');assert.equal(h.csv().rows[0][1],'Blair')
  h.sort('Difference');assert.equal(h.csv().rows[0][1],'Alex')
  h.find(n=>n.type==='button'&&n.props.children==='By Site').props.onClick()
  assert.match(h.html(),/POS Only/)
  assert.deepEqual(h.export(0),h.export(1))
  baseline.unmount();h.unmount()
})

test('incomplete site coverage preserves verified counts and zeroes for resolved employees only',async()=>{
  const data=[{...row('Alex','08:00:00',200,20),employee_id:'alex'},row('Unverified','09:00:00',250,22),
    {...row('Lindsey','10:00:00',300,70),employee_id:'zero'}]
  const report={people:[{location_id:'s',employee_id:'alex',name:'Alex',credited:4}],
    coverage:[{loc:'s',imported:true,gsr:9,observed:7,unresolved:1}]}
  const h=await table(data,true,locations,{usePosMembershipReport:()=>({result:report})})
  assert.deepEqual(h.csv().rows.find(r=>r[1]==='Alex').slice(3,6),[20,4,16])
  assert.doesNotMatch(h.html(),/· Partial/)
  assert.match(h.html(),/Employee comparisons may be provisional/)
  assert.match(h.html(),/POS imports: .*1\/1 site-days/)
  assert.match(h.html(),/text-red-700[^>]*>\+16/)
  assert.equal(h.csv().rows.find(r=>r[1]==='Alex')[10],'')
  assert.deepEqual(h.csv().rows.find(r=>r[1]==='Lindsey').slice(3,6),[48,0,48])
  assert.match(h.html(),/text-red-700[^>]*>\+48/)
  assert.equal(h.csv().rows.find(r=>r[1]==='Lindsey')[10],'')
  assert.match(h.csv().rows.find(r=>r[1]==='Unverified')[10],/identity unverified/)
  h.unmount()
})

test('approved historical aliases join to POS while identical names in other locations stay independent',async()=>{
  const locs=[...locations,{id:'d',name:'Other site',opportunities_formula:'simple'}]
  const logs=[row('Alex','08:00:00',100,7),{...row('Alex','08:00:00',100,3),location_id:'d',employee_id:'other'}]
  const report={people:[{location_id:'s',employee_id:'alex',name:'Alex',credited:5},{location_id:'d',employee_id:'other',name:'Alex',credited:1}],
    coverage:locs.map(({id})=>({loc:id,imported:true,gsr:5,observed:5,unresolved:0}))}
  const mappings=[{id:'mapping',original_name:'Alex',location_id:'s',employee_id:'alex',employee_name:'Alex',status:'approved',start_date:'2026-10-20',end_date:'2026-10-20'}]
  const h=await table(logs,true,locs,{readMappings:async()=>mappings,usePosMembershipReport:()=>({result:report})})
  assert.deepEqual(h.csv().rows.find(r=>r[2]==='Site').slice(3,6),[7,5,2])
  assert.deepEqual(h.csv().rows.find(r=>r[2]==='Other site').slice(3,6),[3,1,2])
  const posOnly=await table([],true,locs,{usePosMembershipReport:()=>({result:report})})
  assert.deepEqual(posOnly.csv().rows.map(r=>r.slice(3,6)).sort(),[['',1,''],['',5,'']])
  h.unmount();posOnly.unmount()
})

test('verified roster names merge split identities without guessing between active names',async()=>{
  const data=[row('Kaden','08:00:00',100,7),row('Dasia','09:00:00',200,10),
    row('Ambiguous','10:00:00',300,12),row('Rylan','11:00:00',400,14),
    {...row('Rylan','12:00:00',100,3),log_date:'2026-10-21'},row('Old name','13:00:00',500,16)]
  const roster=[['k','Kaden',true],['d','Dasia',true],['di','Dasia',false],
    ['a','Ambiguous',true],['a2','Ambiguous',true],['r','Rylan',true],['old','Old name',false],['kept','Retained',true]]
    .map(([id,name,is_active])=>({id,name,is_active,location_id:'s'}))
  const audits=[{location_id:'s',retained_id:'kept',roster_before:[{id:'old'},{id:'kept'}]}]
  const report={people:[['k','Kaden',6],['d','Dasia',2],['a','Ambiguous',3],['r','Rylan',4],['kept','Retained',1]]
    .map(([employee_id,name,credited])=>({location_id:'s',employee_id,name,credited})),
    coverage:[{loc:'s',imported:true,gsr:16,observed:15,unresolved:0}]}
  const mappings=[{id:'one',location_id:'s',original_name:'Rylan',employee_name:'Rylan',employee_id:'r',status:'approved',end_date:'2026-10-20'}]
  const h=await table(data,true,locations,{readMappings:async()=>mappings,usePosMembershipReport:()=>({result:report}),
    useTeamSalesIdentities:()=>({sites:[{id:'s',roster,audits}]})})
  const rows=h.csv().rows
  assert.deepEqual(rows.find(r=>r[1]==='Kaden').slice(3,6),[7,6,1])
  assert.equal(rows.find(r=>r[1]==='Dasia')[4],2)
  assert.equal(rows.find(r=>r[1]==='Retained')[4],1)
  assert.equal(rows.find(r=>r[1]==='Ambiguous'&&r[3]!=='')[4],'')
  assert.equal(rows.find(r=>r[1]==='Ambiguous'&&r[3]==='')[4],3)
  assert.deepEqual(rows.filter(r=>r[1]==='Rylan').map(r=>r.slice(3,6)),[[5,4,1]])
  assert.doesNotMatch(h.html(),/TM Ops sales span multiple rows|POS shown on another TM Ops row/)
  h.unmount()
})

test('a verified zero is green and missing imports are unavailable, including in exports',async()=>{
  const locs=[...locations,{id:'d',name:'Other site',opportunities_formula:'simple'}]
  const logs=[{...row('Zero','08:00:00',100,0),employee_id:'zero'},
    {...row('No import','08:00:00',100,0),location_id:'d',employee_id:'missing'}]
  const report={people:[],coverage:[
    {loc:'s',day_date:'2026-10-20',imported:true,gsr:0,observed:0,unresolved:0},
    {loc:'d',day_date:'2026-10-20',imported:false,gsr:0,observed:0,unresolved:0},
  ]}
  const h=await table(logs,true,locs,{usePosMembershipReport:()=>({result:report})})
  const rows=h.csv().rows
  assert.deepEqual(rows.find(r=>r[1]==='Zero').slice(3,6),[0,0,0])
  assert.deepEqual(rows.find(r=>r[1]==='No import').slice(3,6),[0,'',''])
  assert.match(rows.find(r=>r[1]==='No import')[10],/No membership import/)
  assert.match(h.html(),/text-green-700[^>]*>0/)
  assert.match(h.csv().subtitle,/1\/2 site-days/)
  h.unmount()
})

test('Dasia’s historical and roster rows score as one and display the POS credits once',async()=>{
  const data=[row('Dasia','08:00:00',100,60),{...row('Dasia','08:00:00',100,1),log_date:'2026-10-21'}]
  const mappings=[{id:'one',location_id:'s',original_name:'Dasia',employee_name:'Dasia',employee_id:'d',status:'approved',end_date:'2026-10-20'}]
  const report={people:[{location_id:'s',employee_id:'d',name:'Dasia',credited:47}],
    coverage:[{loc:'s',imported:true,gsr:61,observed:47,unresolved:0}]}
  const h=await table(data,true,locations,{readMappings:async()=>mappings,usePosMembershipReport:()=>({result:report}),
    useTeamSalesIdentities:()=>({sites:[{id:'s',roster:[{id:'d',name:'Dasia',is_active:true}],audits:[]}]})})
  assert.deepEqual(h.csv().rows.map(r=>r.slice(0,10)),[['1','Dasia','Site',61,47,14,200,'30.5%','100.0%',191.5]])
  h.unmount()
})

test('new Home welcomes by profile or preferred name and defers all historical reads until expanded', async () => {
  const { h, widget, pending, toggle } = insights({}, '', false)
  await h.flush()
  assert.equal(h.find(node => node.type === 'h1').props.children, 'Welcome Chris')
  assert.equal(widget('DashboardPerformance').daily, true)
  assert.equal(pending.length, 0)
  toggle('team')
  await h.flush()
  assert.equal(pending.length, 1)
  h.unmount()
  const other = insights({ 'tm_welcome:gm': 'Sam', 'tm_welcome:other': 'Alex' })
  assert.equal(other.h.find(node => node.type === 'h1').props.children, 'Welcome Sam')
  other.h.unmount()
})

test('dedicated dashboards are independent from Home, keep assigned logs private and scope company reads', async () => {
  for (const [view, ids] of [['company', ['s', 'other']], ['location', ['other']], ['market', ['other']], ['ratings', ['s','other']]]) {
    const { h, widget, pending } = insights({
      'tm_reporting_market_filter:gm': '["North"]', 'tm_market_dashboard:gm': 'South', 'tm_location_dashboard:gm': 'other',
    }, '?view=' + view)
    await h.flush()
    const panel = widget(view === 'ratings' ? 'DashboardRatings' : 'DashboardPerformance')
    assert.deepEqual(panel.locations.map(s => s.id), ids)
    assert.equal(widget('TeamSalesTable'), undefined)
    assert.equal(pending.length, 0)
    if (view !== 'ratings') {
      assert.equal(panel.daily, true)
      h.find(node => node.type === 'button' && node.props.children === 'Month to date').props.onClick()
      const mtd = widget('DashboardPerformance')
      assert.equal(mtd.daily, false)
      assert.equal(mtd.companyRead, true)
    }
    h.unmount()
  }
})

test('dashboard saved scopes cannot extend permissions or select deactivated ratings', () => {
  const sites = [{ id: 'north', market: 'North' }, { id: 'south', market: 'South' }]
  for (const view of ['market', 'location']) {
    const result = dashboardViews.dashboardScope(view, sites, 'south', 'Missing', 'gone')
    assert.deepEqual(result.visible, [sites[1]])
    assert.deepEqual(dashboardViews.dashboardScope(view, [], 'north', 'South', 'south').visible, [])
  }
  const profile = { role: 'store', is_active: true }
  for (const disabled of [{is_active:false},{deleted_at:'2026-11-01'},{role:'unknown'}]) {
    assert.equal(dashboardViews.dashboardView('?view=ratings', { ...profile, ...disabled }), 'home')
  }
  assert.equal(dashboardViews.dashboardView('?view=ratings', profile, true), 'home')
  assert.equal(dashboardViews.dashboardView('?view=toString', profile), 'home')
})

test('Team Sales expands every site and returns to window sizing without changing exports', async () => {
  const h = await table()
  const before = h.csv().rows
  const click = label => h.find(n => n.type === 'button' && n.props.children === label).props.onClick()
  assert.match(h.html(), /max-block-size:var\(--sales-height/)
  click('Show all rows')
  assert.match(h.html(), /max-block-size:none/)
  click('By Site')
  assert.match(h.html(), /max-block-size:none/)
  click('Fit to window')
  assert.match(h.html(), /max-block-size:var\(--sales-height/)
  assert.deepEqual(h.csv().rows, before)
  h.unmount()
})

test('Jackson-style alias and roster spelling join once after confirmation and remain separate before', async()=>{
  const data=[row('kyle','08:00:00',120,4),{...row('Kyle Williams','09:00:00',240,7),employee_id:'one'}]
  const roster=[{id:'one',name:'Kyle Williams',location_id:'s',is_active:true}]
  const report={people:[{location_id:'s',employee_id:'one',name:'Kyle Williams',credited:6}],
    coverage:[{loc:'s',imported:true,gsr:6,observed:6,unresolved:0}]}
  const sources={useTeamSalesIdentities:()=>({sites:[{id:'s',roster,audits:[]}]}),usePosMembershipReport:()=>({result:report})}
  const before=await table(data,true,locations,sources)
  assert.equal(before.csv().rows.length,2)
  assert.match(before.html(),/Review names/)
  assert.doesNotMatch(before.html(),/Unavailable/)
  before.unmount()
  const after=await table(data,true,locations,{...sources,readMappings:async()=>[
    {location_id:'s',employee_id:'one',employee_name:'Kyle Williams',original_name:'kyle',status:'approved'}]})
  assert.equal(after.csv().rows.length,1)
  assert.deepEqual(after.csv().rows[0].slice(1,6),['Kyle Williams','Site',7,6,1])
  after.unmount()
})

test('ADP roster and rename history unify Cleveland, Port Arthur and Groves before scoring and POS joins',async()=>{
  const names=[
    ['Xavian Rich','Xavian','xavian'],['Kayla Johnson','Kayla','Kayla'],
    ['Jayden Barajas','Jaden','Jaden'],['Mizrrahim Mendez','Mizrahim','Mizrahim'],
    ['Kaden Talamantes','Kaden','Kaden'],['Jason Sandoval','Jason','Jason'],
    ['Tonia Powell',null,'Tonia`'],['Alyssa Niedenthal','Alyssa','Alyssa'],
  ]
  for (const [name,alias,original] of names) {
    const roster=[{id:'a',name,is_active:true}]
    const adp=[{id:'a',name,aliases:alias?[alias]:[],unique_first:true}]
    const report={people:[{location_id:'s',employee_id:'a',name:original,credited:5}],
      coverage:[{loc:'s',imported:true,gsr:5,observed:5,unresolved:0}]}
    const h=await table([row(original,'08:00:00',100,4),row(name,'09:00:00',150,6)],true,locations,{
      useTeamSalesIdentities:()=>({sites:[{id:'s',roster,adp,audits:[]}]}),usePosMembershipReport:()=>({result:report})})
    assert.equal(h.csv().rows.length,1)
    assert.deepEqual(h.csv().rows[0].slice(1,7),[name,'Site',6,5,1,150])
    assert.doesNotMatch(h.html(),/Check name|POS only|Review names/)
    h.unmount()
  }
})

test('shared first names, unlinked records and conflicting payroll names require review even with a single POS sale',async()=>{
  const adp=[{id:'a',name:'Alex West',aliases:[],unique_first:true},{id:'b',name:'Alex East',aliases:[],unique_first:true},
    {id:'d',name:'Lee North',aliases:[],unique_first:false}]
  const roster=adp.concat({id:'c',name:'Unlinked'}).map(e=>({...e,is_active:true}))
  const sources={useTeamSalesIdentities:()=>({sites:[{id:'s',adp,roster,audits:[]}]}),
    usePosMembershipReport:()=>({result:{people:[{location_id:'s',employee_id:'a',name:'Alex',credited:1}],coverage:[]}})}
  const h=await table([row('Alex','08:00:00',120,2),row('Unlinked','09:00:00',140,3),row('Lee','10:00:00',190,5)],true,locations,sources)
  assert.equal(h.csv().rows.filter(r=>r[1]==='ADP review required').length,3)
  assert.equal(h.csv().totalsRow[3],5)
  assert.match(h.html(),/Review 3 unmatched ADP records/)
  assert.match(h.html(),/Alex West/)
  h.unmount()
})

test('ADP schedule names, same-name sites, payroll suffixes and dated decisions are isolated',async()=>{
  const locs=[...locations,{...locations[0],id:'d',name:'Other'}]
  const sites=locs.map(({id},i)=>{
    const adp=[{id:'a'+i,name:i?'Casey North':'Casey South',aliases:['CJ'],unique_first:true},
      {id:'b'+i,name:'Pat Smith',aliases:[],unique_first:true}]
    return {id,adp,roster:adp.map(x=>({...x,is_active:true})),audits:[]}
  })
  const logs=[row('CJ','08:00:00',100,2),row('Casey South 20003916','09:00:00',120,3),
    {...row('CJ','08:00:00',80,4),location_id:'d'}]
  const result=scoring.buildTeamSalesPerformance(logs,locs,dateRange,[],sites,[])
  assert.deepEqual(result.rows.map(r=>[r.name,r.ms]).sort(),[['Casey North',4],['Casey South',3]])
  const mappings=[{location_id:'s',employee_id:'b0',employee_name:'Pat Smith',original_name:'CJ',
    status:'locked',end_date:'2026-10-18'}]
  const conflict=scoring.buildTeamSalesPerformance(logs,locs,dateRange,mappings,sites,[])
  assert.equal(conflict.rows.find(r=>r.needsAdp).ms,2)
  assert.equal(conflict.rows.find(r=>r.needsAdp).rank,null)
})
