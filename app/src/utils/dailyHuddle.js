import { yesterdayMetrics, mtdMetrics } from './budgetMath.js'
import { shiftDate } from './budgetRevenue.js'
import { getEffectiveSchedule, scheduleOn } from './operatingHours.js'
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

const minutes = time => Number(time.slice(0,2))*60 + Number(time.slice(3,5))
function hours(schedule,date) {
  const day = scheduleOn(schedule,date)
  if (day?.closed || !day?.open || !day.close) return { total:0, am:0 }
  const start = minutes(day.open), end = minutes(day.close)
  return { total:Math.max(0,end-start), am:Math.max(0, Math.min(end,720)-start) }
}

function median(values) {
  const sorted = [...values].sort((a,b) => a-b)
  const mid = Math.floor(sorted.length/2)
  return (sorted[mid] + sorted[sorted.length-1-mid])/2
}

// Only display a checkpoint split when the final tier counts match Budget Tracking.
function splitSales(logs, entry) {
  const rows = [...runningDailyCounts(logs.filter(r => Number(r.total_washes)>0 || membershipTiers.some(k=>Number(r[k])>0)),membershipTiers)]
  const noon = rows.filter(([r]) => r.time_slot.slice(0,5)==='12:00').at(-1)
  const end = rows.at(-1)
  if (!noon || !end || end[0].time_slot.slice(0,5)<='12:00' ||
    membershipTiers.some(k => end[1][k]!==Number(entry['yesterday_'+k]) || noon[1][k]>end[1][k])) return null
  const count = row => membershipTiers.reduce((total,k)=>total+row[1][k],0)
  return { am:count(noon), pm:count(end)-count(noon) }
}

export function huddlePlan({ location, date, entries, settings, logs = [], expected }) {
  const schedule = getEffectiveSchedule(settings,location)
  const today = hours(schedule,date)
  const entry = entries.find(e=>e.entry_date===date)
  const yesterday = results(entry,location,'yesterday')
  const mtd = results(entry,location,'mtd')
  const history = []
  for (let i=1; i<=56; i++) {
    const day = shiftDate(date,-i)
    const duration = hours(schedule,day).total
    const actual = results(entries.find(row=>row.entry_date===shiftDate(day,1)),location,'yesterday')
    if (!duration || !actual?.washes || duration!==hours({ monSat:schedule.monSat,sun:schedule.sun },day).total) continue
    history.push({ i, ...actual, duration })
  }
  const matched = history.filter(r=>r.i%7===0)
  const sameDay = matched.length>=3
  const sample = sameDay ? matched : history.filter(r=>r.i<=14)
  const estimate = key => !today.total ? 0 : sample.length<3 ? null :
    Math.round(median(sample.map(r=>r[key]/r.duration))*today.total)
  const baseline = estimate('retail')
  const retail = today.total && validCount(expected) ? Number(expected) : baseline
  const threshold = key => {
    const value = Number(location.metric_thresholds?.[key])
    return value>0 && value<=100 ? value : DEFAULT_THRESHOLDS[key]
  }
  const capture = threshold('conv_yellow'), mix = threshold('pmix_green')
  const sales = retail==null ? null : Math.ceil(retail*capture/100)
  const premium = sales==null ? null : Math.ceil(sales*mix/100)
  const am = sales==null ? null : today.total ? Math.round(sales*today.am/today.total) : 0
  return { yesterday, mtd, split:yesterday && splitSales(logs,entry), baseline, sameDay, sample:sample.length,
    closed:!today.total, hours:scheduleOn(schedule,date), washes:estimate('washes'), retail, sales, premium, capture, mix,
    am, pm:sales==null ? null : sales-am }
}
