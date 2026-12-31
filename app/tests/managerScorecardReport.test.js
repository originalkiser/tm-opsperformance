import test from 'node:test'
import assert from 'node:assert/strict'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { readCard, readCards, scorecardRow } from '../src/utils/readManagerScore.js'
import { MEASURES, score } from '../src/utils/managerScore.js'
import { isUpdateScreen } from '../src/utils/applicationUpdate.js'
import { sectionsFor, reportAllowed } from '../src/utils/reportNavigation.js'

const month='2026-11-01', end='2026-11-30', now=new Date().toISOString()
const today=now.slice(0,10)
const site=(id,extra)=>({id,name:'Site '+id,site_code:'15'+id,timezone:'UTC',show_ownership_tools:true,...extra})
const sites=Array.from({length:20},(_,i)=>String(i+1).padStart(2,'0')).map(id=>site(id))
const facts={labor:[90,100],audit:[9,10],actions:[0,0],reporting:[1,1],uptime:[0,100]}

function fakeClient({deny,final,failDvt}={}) {
  const calls=[]
  const goals=sites.flatMap((s,i)=>Array.from({length:30},(_,d)=>({location_id:s.id,
    business_date:'2026-11-'+String(d+1).padStart(2,'0'),total:String(100+i)})))
  const logs=sites.flatMap((s,i)=>Array.from({length:i+1},(_,d)=>({location_id:s.id,
    log_date:'2026-11-'+String(d+1).padStart(2,'0'),submitted_at:now})))
  return {calls,
    async rpc(name,args) {
      calls.push(name)
      if (name==='manager_scorecard') {
        if (args.p_site===deny) return {error:{code:'42501'}}
        const published=args.p_site===final
        return {data:{people:[{id:'gm'+args.p_site,name:'Site '+args.p_site}],manager:'gm'+args.p_site,
          facts:published ? null : Number(args.p_site)%4===0 ? {...facts,labor:[0,0]} : facts,end,today,legacy:args.p_site==='01' ? {name:'Paco',values:[]} : null,
          history:published ? [{site:args.p_site,month,version:1,manager:'x',name:'Final GM',published:now,
            evidence:Object.fromEntries(MEASURES.map(m=>[m.key,m.key==='uptime' ? [0,1] : [1,1]]))}] : []}}
      }
      if (name==='site_performance_dvt') {
        if (failDvt) return {error:{message:'DVT offline'}}
        return {data:{enabled:true,snapshot:1,published_at:now,completed_through:end,sites:args.p_locations.map(id=>({
          location_id:id,takeover:'2025-01-01',cutoff:end,completed_through:end,
          periods:[{date:'2026-10-31',grain:'daily',values:{CX:'100'}},{date:end,grain:'daily',values:{CX:String(100+Number(id))}}],
          reviews:{start:month,end,days:{[month]:[0,0,0,0,Number(id)]}}}))}}
      }
      assert.equal(name,'get_checklist_compliance')
      return {data:{range_start:args.p_start,range_end:args.p_end,generated_at:now,closures:[],weekly_cycle_start:'2026-12-08',
        locations:sites.map(s=>({...s,local_today:today})),
        submissions:sites.slice(0,4).flatMap(s=>['opening','midday','closing'].map(template_key=>({location_id:s.id,template_key,
          period_date:month,status:'submitted',is_pilot:false})))}}
    },
    from(table) {
      calls.push(table)
      let ids
      const query={select:()=>query,gte:()=>query,lte:()=>query,order:()=>query,in:(_,values)=>{ids=values;return query},
        range:async(a,b)=>({data:(table==='budget_daily_revenue_goals' ? goals : logs).filter(r=>ids.includes(r.location_id)).slice(a,b+1)})}
      return query
    }}
}

test('all-site scores match the single-site scorecard while sharing the reports',async()=>{
  const client=fakeClient()
  const all=await readCards(client,sites,month)
  assert.equal(client.calls.filter(c=>c==='manager_scorecard').length,sites.length)
  assert.equal(client.calls.filter(c=>c==='get_checklist_compliance').length,1)
  const totals=new Set()
  for (const s of sites) {
    const single=await readCard(fakeClient(),s,month)
    assert.equal(single.warning,undefined)
    assert.deepEqual(all.get(s.id).data,single)
    totals.add(scorecardRow(s,all.get(s.id),month).total)
  }
  assert.ok(totals.size>4)
})

test('one unavailable site or report never hides the other sites',async()=>{
  const denied=await readCards(fakeClient({deny:'02',final:'03'}),sites,month)
  assert.equal(denied.size,sites.length)
  assert.deepEqual(scorecardRow(sites[1],denied.get('02'),month),{loc:sites[1],cells:{},total:null,status:'Could not load'})
  const final=scorecardRow(sites[2],denied.get('03'),month)
  assert.deepEqual([final.manager,final.total,final.status],['Final GM',100,'Exceptional'])
  const first=scorecardRow(sites[0],denied.get('01'),month)
  assert.equal(first.manager,'Paco')
  assert.equal(first.cells.labor.points,15)
  const offline=await readCards(fakeClient({failDvt:true}),sites,month)
  for (const s of sites) {
    assert.equal(offline.get(s.id).data.warning,'DVT offline')
    assert.ok(offline.get(s.id).data.inputs.daily)
    assert.equal(scorecardRow(s,offline.get(s.id),month).status,'Provisional')
  }
})

test('sites without one clear GM account stay listed',()=>{
  const data={people:[],history:[],manager:null,facts:null,legacy:null}
  assert.equal(scorecardRow(sites[0],{data},month).status,'No GM account')
  assert.equal(scorecardRow(sites[0],{data:{...data,people:[{id:1},{id:2}]}},month).status,'Choose GM account')
  assert.deepEqual(MEASURES.map(m=>m.key),score({}).rows.map(r=>r.key))
})

test('Manager Performance uses the authorized comparison or the manager’s own scorecard', () => {
  const ManagerScorecardReport = () => null
  const ManagerScorecard = () => null
  const open = (role, flags = {}) => locationHelpHarness('pages/ManagerPerformance', {
    useDisplayAuth: () => ({ profile: { id: 'me', role, is_active: true }, locations: [sites[0], site('hidden', { exclude_from_reporting: true })], ...flags }),
    useMemo: fn => fn(), NavBar: () => null, ManagerScorecardReport, ManagerScorecard,
  })
  for (const flags of [{}, { impersonating: true }, { managerPreview: true }]) {
    const h = open('admin', flags)
    const report = h.find(node => node.type === ManagerScorecardReport)
    assert.deepEqual(report.props.locations, [sites[0]])
    assert.equal(report.props.available, !flags.impersonating && !flags.managerPreview)
    h.unmount()
  }
  const store = open('store')
  assert.equal(store.find(node => node.type === ManagerScorecard).props.title, 'Manager Performance')
  assert.equal(store.find(node => node.type === ManagerScorecardReport), undefined)
  store.unmount()
})

test('Manager Scorecard sits beside Ownership Scorecard for admins only',()=>{
  const access=role=>({profile:{role,location_id:'01'},locations:sites})
  assert.deepEqual(sectionsFor(access('admin')).find(s=>s.id==='ownership_scorecard').views,
    ['ownership_scorecard','manager_scorecard','ownership_log'])
  assert.equal(reportAllowed('manager_scorecard',access('admin')),true)
  assert.equal(reportAllowed('manager_scorecard',access('store')),false)
  assert.equal(isUpdateScreen('/reports','manager_scorecard'),true)
})

test('partial Google coverage is labeled, usable live and excluded from closed-month scores',async()=>{
  const client=fakeClient()
  const rpc=client.rpc
  let live=true
  client.rpc=async(name,args)=>{
    const result=await rpc(name,args)
    if(name==='manager_scorecard')result.data.today=live?'2026-11-30':'2026-12-01'
    if(name==='site_performance_dvt')result.data.sites[0].reviews.end='2026-11-12'
    return result
  }
  const preview=await readCard(client,sites[0],month)
  assert.deepEqual(preview.inputs.rating,[5,4.8])
  assert.deepEqual(preview.inputs.reviews,[1,24])
  assert.equal(preview.inputs.partialReviews,true)
  assert.match(preview.details.rating[0],/2026-11-12/)
  live=false
  const closed=await readCard(client,sites[0],month)
  assert.equal(closed.inputs.rating,null)
  assert.equal(closed.inputs.reviews,null)
})
