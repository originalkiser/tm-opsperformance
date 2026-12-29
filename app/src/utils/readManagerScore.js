import { score } from './managerScore.js'
import { readSitePerformanceDvt, sitePerformanceDvtMetrics, completedDvtRange } from './dvtMetricAuthority.js'
import { readPosTargets, buildPosPerformance } from './posPerformance.js'
import { fetchChecklistCompliance, buildComplianceRows, addChecklistDays, complianceStatusLabels } from './checklistCompliance.js'
import { fetchDailyEntryCompliance, dailyEntryRows } from './dailyEntryCompliance.js'

const fraction = (items, pass) => [items.filter(pass).length, items.length]
const required = rows => rows.flatMap(row => row.cells).filter(cell => cell.status !== 'not_applicable' && !cell.isPilot)

export function complianceInputs(data, entries, site, range, details) {
  if (!data?.locations.some(l => l.id===site.id)) return {daily:null,weekly:null,entries:null,days:null}
  const source = {...data,locations:data.locations.filter(l => l.id===site.id)}
  const daily = buildComplianceRows(source,'daily',range)
  const open = daily.filter(r => !r.closed)
  const days = new Set(open.map(r => r.period))
  const periods = buildComplianceRows(source,'weekly',{...range,start:addChecklistDays(range.start,-7)})
  const weeks = periods.filter(row => row.weeklyTiming?.due_date >= range.start && row.weeklyTiming.due_date <= range.end)
  // Once the Tuesday cycle is in force, every elapsed Monday requires a server deadline.
  const missingTiming=periods.some(r=>r.period>='2026-12-08' && !r.weeklyTiming &&
    addChecklistDays(r.period,6)>=range.start && addChecklistDays(r.period,6)<=range.end)
  const logs = entries && dailyEntryRows(entries,range).filter(r => days.has(r.period))
  if (details) {
    const list = rows => rows.flatMap(row => row.cells.filter(c=>!c.isPilot &&
      !['submitted','submitted_on_time'].includes(c.displayStatus)).map(c=>{
        const due = row.weeklyTiming?.due_date
        const week = due && addChecklistDays(due,-new Date(due+'T12:00Z').getUTCDay())
        const date = week ? week+' – '+addChecklistDays(week,6)+' · due '+due : row.period
        return date+' · '+c.label+' · '+(row.closed ? 'Excused' : complianceStatusLabels[c.displayStatus || c.status])
      }))
    details.daily=list(daily)
    details.weekly=list(periods.filter(row=>row.weeklyTiming?.due_date>=range.start &&
      (row.weeklyTiming.due_date<=range.end || row.pending)))
    details.entries=list(logs ?? [])
  }
  return {
    days:days.size,
    daily:fraction(open.filter(r => !r.isPilot && r.score !== null), r => r.score === 100),
    weekly:missingTiming ? null : fraction(required(weeks.filter(r => !r.pending)).filter(c=>!c.pending),c => c.displayStatus==='submitted_on_time'),
    entries:logs ? fraction(required(logs.filter(r=>!r.pending)),c => c.status==='submitted') : null,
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
  const source = authority.byId.get(site.id)
  const start = source?.takeover > range.start ? source.takeover : range.start
  const reviewsReady = source?.reviews?.start && source.reviews.end && source.reviews.days && metrics.gr.through===range.end && metrics.gr.coveredDays===1+(Date.parse(range.end)-Date.parse(start))/86400000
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
  return Promise.allSettled([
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
    const results = await reports
    const warning = results.filter(r=>r.status==='rejected').map(r=>r.reason.message).join(' ') || undefined
    const [official,goals,checks,allLogs] = results.map(r=>r.value)
    const logs = allLogs && {...allLogs,locations:allLogs.locations.filter(l => l.id===site.id)}
    const details = {}
    const {daily,weekly,entries} = complianceInputs(checks,logs,site,range,details)
    const live = data.today.slice(0,7)===month.slice(0,7)
    const period = live ? completedDvtRange(range,official) : range
    let performance = {}
    if (official?.enabled && period.end>=month) {
      const source=official.byId.get(site.id)
      const {days} = complianceInputs(checks,null,site,period)
      const budget = goals ? buildPosPerformance([site],[],goals,month,period.end).rows[0] : {}
      performance = performanceInputs(official,site,period,days,budget)
      const feed=source?.reviews
      if (feed?.start && feed.end && feed.days) {
        const expectedStart=source.takeover>month ? source.takeover : month
        const start=feed.start>expectedStart ? feed.start : expectedStart
        const end=[period.end,feed.end,source.closed && source.cutoff].filter(Boolean).sort()[0]
        if (start<=end) {
          const covered={start,end}
          const metrics=sitePerformanceDvtMetrics(source,covered)
          const summary=start+' – '+end+' · '+metrics.gr.value+' reviews · '+(metrics.rating.value?.toFixed(2) ?? 'No rating')
          details.rating=details.reviews=[summary]
          // A certified shorter window is useful in a live preview. Never seal a partial month.
          const complete=start===expectedStart && end===range.end
          details.partialReviews=!complete
          if (live || complete) {
            const count=metrics.gr.value
            const eligible=complianceInputs(checks,null,site,covered).days
            performance.rating=count===0 ? [0,0] : [metrics.rating.value,4.8]
            performance.reviews=eligible==null ? null : [count,eligible*2]
          }
        }
      }
    }
    return {...data,warning,through:official?.completed_through,details,
      inputs:{daily,weekly,entries,...performance,...(details.partialReviews ? {partialReviews:true} : {}),facts:data.facts}}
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
    version:1,details:data.details,end:data.end,through:data.through,evidence:{...data.inputs,...data.facts}} : null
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
