import { score } from './managerScore.js'
import { readSitePerformanceDvt, sitePerformanceDvtMetrics, completedDvtRange } from './dvtMetricAuthority.js'
import { readPosTargets, buildPosPerformance } from './posPerformance.js'
import { fetchChecklistCompliance, buildComplianceRows, addChecklistDays } from './checklistCompliance.js'
import { fetchDailyEntryCompliance, dailyEntryRows } from './dailyEntryCompliance.js'

const fraction = (items, pass) => [items.filter(pass).length, items.length]
const required = rows => rows.flatMap(row => row.cells).filter(cell => cell.status !== 'not_applicable' && !cell.isPilot)

export function complianceInputs(data, entries, site, range) {
  if (!data.locations.some(l => l.id===site.id)) return {daily:null,weekly:null,entries:null,days:null}
  const source = {...data,locations:data.locations.filter(l => l.id===site.id)}
  const open = buildComplianceRows(source,'daily',range).filter(r => !r.closed)
  const days = new Set(open.map(r => r.period))
  const weeks = buildComplianceRows(source,'weekly',{...range,start:addChecklistDays(range.start,-7)})
    .filter(row => row.weeklyTiming?.due_date >= range.start && row.weeklyTiming.due_date <= range.end)
  return {
    days:days.size,
    daily:fraction(open.filter(r => !r.isPilot && r.score !== null), r => r.score === 100),
    weekly:fraction(required(weeks.filter(r => !r.pending)),c => c.displayStatus==='submitted_on_time'),
    entries:fraction(required(dailyEntryRows(entries,range).filter(r => days.has(r.period))),c => c.status==='submitted'),
  }
}

export function performanceInputs(authority, site, range, days, budget) {
  const through = completedDvtRange(range,authority)
  if (!authority.enabled || through.end < range.start || through.end !== range.end) return {}
  const metrics = sitePerformanceDvtMetrics(authority.byId.get(site.id),through)
  function pair(metric,target) {
    if (metric.status !== 'complete' || target==null) return null
    if (metric.denominator===0) return [0,0]
    return Number.isFinite(metric.value) ? [metric.value,target] : null
  }
  const reviewsReady = metrics.gr.through===range.end && metrics.gr.coveredDays===1+(Date.parse(range.end)-Date.parse(range.start))/86400000
  return {
    revenue:pair(metrics.revenue,budget.targetComplete && budget.target>0 ? budget.target : null),
    conversion:pair(metrics.conversion,0.1),mix:pair(metrics.p_mix,0.6),
    growth:pair(metrics.nm,days==null ? null : days*2),
    rating:reviewsReady ? metrics.gr.value===0 ? [0,0] : pair(metrics.rating,4.8) : null,
    reviews:reviewsReady && days!=null ? pair(metrics.gr,days*2) : null,
  }
}

async function readScore(client,site,month,manager,write={}) {
  const {data,error} = await client.rpc('manager_scorecard',{
    p_site:site.id,p_month:month,p_manager:manager||null,...write,
  })
  if (error) throw new Error(error.code==='42501' ? 'This scorecard is outside your access.' : error.message)
  return data
}

const finalCard = (data,site,month) => data.history.find(h => h.month===month && h.version===1 && h.site===site.id)
const needsReports = (data,site,month) => data.facts && !finalCard(data,site,month)

function readReports(client,sites,month,end) {
  const range = {start:month,end}
  return Promise.all([
    readSitePerformanceDvt(client,sites.map(s => s.id),range),
    readPosTargets(client,sites,month,end),
    fetchChecklistCompliance(client,{...range,start:addChecklistDays(month,-7)}),
    fetchDailyEntryCompliance(client,sites,range),
  ])
}

// `reports` may cover several sites. Only this site's records reach its score.
async function addReports(data,site,month,reports) {
  const range = {start:month,end:data.end}
  try {
    const [official,goals,checks,allLogs] = await reports
    const logs = {...allLogs,locations:allLogs.locations.filter(l => l.id===site.id)}
    const {daily,weekly,entries} = complianceInputs(checks,logs,site,range)
    // Live previews can use the last published date. Never seal a partial month.
    const period = data.today.slice(0,7)===month.slice(0,7) ? completedDvtRange(range,official) : range
    let performance = {}
    if (period.end>=month) {
      const {days} = complianceInputs(checks,logs,site,period)
      const budget = buildPosPerformance([site],[],goals,month,period.end).rows[0]
      performance = performanceInputs(official,site,period,days,budget)
    }
    return {...data,through:official.completed_through,inputs:{daily,weekly,entries,...performance,facts:data.facts}}
  } catch (err) {
    return {...data,warning:err.message,inputs:{facts:data.facts}}
  }
}

export async function readCard(client,site,month,manager,write) {
  const data = await readScore(client,site,month,manager,write)
  return needsReports(data,site,month) ? addReports(data,site,month,readReports(client,[site],month,data.end)) : data
}

// One private score read per site, five at a time. The shared reports load once
// for each cutoff date, since sites in different time zones can end on different days.
export async function readCards(client,sites,month) {
  const results = new Map()
  const queue = [...sites]
  await Promise.all(Array.from({length:5},async () => {
    for (let site; (site = queue.shift());) {
      try { results.set(site.id,{data:await readScore(client,site,month)}) }
      catch (err) { results.set(site.id,{error:err.message}) }
    }
  }))
  const byEnd = new Map()
  for (const site of sites) {
    const {data} = results.get(site.id)
    if (data && needsReports(data,site,month)) byEnd.set(data.end,[...byEnd.get(data.end) ?? [],site])
  }
  await Promise.all([...byEnd].map(async ([end,group]) => {
    const reports = readReports(client,group,month,end)
    await Promise.all(group.map(async site => {
      results.set(site.id,{data:await addReports(results.get(site.id).data,site,month,reports)})
    }))
  }))
  return results
}

// The finalized score wins. Otherwise use the live preview when one is available.
export function currentCard(data,site,month,fallbackName) {
  const final = finalCard(data,site,month)
  if (final) return final
  const person = data.people.find(p => p.id===data.manager)
  return data.inputs ? {site:site.id,location:site.name,month,manager:data.manager,name:person?.name || fallbackName,
    version:1,end:data.end,through:data.through,evidence:{...data.inputs,...data.facts}} : null
}

export function scorecardRow(loc,result,month) {
  const {data,error} = result ?? {}
  if (!data) return {loc,cells:{},total:null,status:error ? 'Could not load' : '—'}
  const card = currentCard(data,loc,month)
  // GM accounts are usually named after the site. The monthly rating has the person's name.
  const manager = data.legacy?.name || card?.name || data.people.find(p => p.id===data.manager)?.name
  if (!card) return {loc,manager,cells:{},total:null,status:data.manager ? 'Awaiting first day'
    : data.people.length ? 'Choose GM account' : 'No GM account'}
  const {rows,total,band,pending} = score(card.evidence,card.version)
  return {loc,manager,cells:Object.fromEntries(rows.map(r => [r.key,r])),total,
    status:band+(card.published || pending ? '' : ' · Preview')}
}
