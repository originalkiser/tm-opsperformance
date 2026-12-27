import { yesterdayMetrics, mtdMetrics } from './budgetMath.js'
import { shiftDate, budgetMonthStart } from './budgetRevenue.js'
import { getEffectiveSchedule, scheduleOn } from './operatingHours.js'
import { forecastHours, historyDays, officialDays, project, trafficCurve, minute } from './huddleForecast.js'
import { membershipTiers, validCount, runningDailyCounts } from './dailyLogCounts.js'
import { DEFAULT_THRESHOLDS } from './metricColors.js'

export const budFields = ['entry_date', ...['yesterday','mtd'].flatMap(prefix =>
  ['washes','redemptions','wash_overrides',...membershipTiers].map(key => prefix + '_' + key))].join(',')

function results(entry, location, prefix) {
  if (!entry || !['washes','redemptions',...membershipTiers].every(k => validCount(entry[prefix+'_'+k]))) return null
  const metrics = (prefix === 'mtd' ? mtdMetrics : yesterdayMetrics)(entry, location)
  const washes = Number(entry[prefix+'_washes'])
  if (metrics.retail == null || Number(entry[prefix+'_redemptions']) > washes) return null
  return { ...metrics, washes, premium:Number(entry[prefix+'_best']) + Number(entry[prefix+'_better']) }
}

// Reconcile the day total and premium count directly to DVT.
function splitSales(logs, reported) {
  const rows = [...runningDailyCounts(logs.filter(r => Number(r.total_washes)>0 || membershipTiers.some(k=>Number(r[k])>0)),membershipTiers)]
  const noon = rows.filter(([r]) => r.time_slot.slice(0,5)==='12:00').at(-1)
  const end = rows.at(-1)
  if (!noon || !end || end[0].time_slot.slice(0,5)<='12:00' ||
    end[1].better+end[1].best!==reported.premium || membershipTiers.some(k => noon[1][k]>end[1][k])) return null
  const count = row => membershipTiers.reduce((total,k)=>total+row[1][k],0)
  return { am:count(noon), pm:count(end)-count(noon) }
}

function month(days,date) {
  const rows=[]
  for(let d=budgetMonthStart(date);d<date;d=shiftDate(d,1)) {
    if(!days.has(d)) return null
    rows.push(days.get(d))
  }
  if(!rows.length) return null
  const sum=k=>rows.every(r=>r[k]!=null) ? rows.reduce((s,r)=>s+r[k],0) : null
  const retail=sum('retail'), plansSold=sum('plansSold'), premium=sum('premium')
  return { washes:sum('washes'),retail,plansSold,premium,
    conversion:retail && plansSold!=null ? plansSold/retail : null,
    pmix:plansSold && premium!=null ? premium/plansSold : null }
}

export function huddlePlan({ location, date, entries=[], settings, logs=[], site, forecast,
  weather=new Map(), downtime=new Set(), expected, records=[] }) {
  const schedule=getEffectiveSchedule(settings,location)
  const today=scheduleOn(schedule,date)
  const closed=!!today.closed || !today.open || !today.close || today.open>=today.close
  const prior=shiftDate(date,-1)
  const days=officialDays(site,date)
  const entry=entries.find(e=>e.entry_date===date)
  const reported=days.get(prior), cumulative=month(days,date)
  // A missing or invalid published day must not be patched with manual counts.
  const pending=!site || prior>(site.completed_through||site.cutoff||'')
  const yesterday=reported || (pending ? results(entry,location,'yesterday') : null)
  const mtd=cumulative || (pending ? results(entry,location,'mtd') : null)
  const priorLogs=logs.filter(r=>r.log_date===prior)
  const hours=scheduleOn(schedule,prior)
  const verified=reported && !hours.closed && trafficCurve(priorLogs,reported.washes,minute(hours.open),minute(hours.close))
  const split=verified ? splitSales(priorLogs,reported) : null
  const history=historyDays(days,schedule,downtime,logs,weather)
  const model=closed ? null : project(history,date,today,forecastHours(forecast),weather.get(prior))
  const washes=closed ? 0 : model.volume.total
  const baseline=closed ? 0 : model.opportunities.total==null ? null : Math.min(washes,model.opportunities.total)
  const threshold = key => {
    const value = Number(location.metric_thresholds?.[key])
    return value>0 && value<=100 ? value : DEFAULT_THRESHOLDS[key]
  }
  const capture=Math.max(10,threshold('conv_yellow'),model?.conversion||0)
  const mix=Math.max(60,threshold('pmix_green'),model?.mix||0)
  const retail=!closed && validCount(expected) ? Number(expected) : baseline
  const sales=retail==null ? null : Math.ceil(retail*capture/100)
  const premium=sales==null ? null : Math.ceil(sales*mix/100)
  const am=sales==null ? null : Math.round(sales*(model?.amShare||0))
  const comparisons=records.filter(r=>days.has(r.day)).map(r=>({...r,actual:days.get(r.day).washes}))
  const error=comparisons.length ? Math.round(comparisons.reduce((s,r)=>s+Math.abs(r.washes-r.actual),0)/comparisons.length) : null
  const bias=comparisons.length ? Math.round(comparisons.reduce((s,r)=>s+r.washes-r.actual,0)/comparisons.length) : null
  return {yesterday,mtd,bias,official:!!reported,officialMonth:!!cumulative,model,comparisons,error,
    split:split && split.am+split.pm===reported.plansSold ? split : null,baseline,closed,hours:today,
    washes,retail,sales,premium,capture,mix,am,pm:sales==null?null:sales-am}
}
