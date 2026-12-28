import { shiftDate } from './budgetRevenue.js'
import { combineSitePerformanceDvtMetrics, sitePerformanceDvtMetrics, sitePerformanceDvtPeriodTarget } from './dvtMetricAuthority.js'
import { cutoff } from './revenueImpact.js'
import { budgetUsed } from '../leadership/meetingAgendaTools.js'

export function bloomWeek(today, offset = 0) {
  const end = shiftDate(today, -1 - new Date(today + 'T00:00:00Z').getUTCDay() + offset * 7)
  return { start: shiftDate(end, -6), end }
}

export const metrics = [
  ['sales', 'Sales to Plan (LW)', '≥ 100%', 1, 'pct'],
  ['conversion', 'Membership Conversion', '≥ 7%', .07, 'pct'],
  ['daily', 'Net New Members Per Day', '≥ 2', 2, 'number'],
  ['p_mix', 'Membership Sales P-Mix', '≥ 60%', .6, 'mix'],
  ['retailMix', 'Retail P-Mix', '≥ 50%', .5, 'mix'],
  ['hourlyLabor', 'Labor to Plan · without salary', '90% – 105%', .9, 'pct', 1.05],
  ['labor', 'Labor to Plan · with salary', '90% – 105%', .9, 'pct', 1.05],
  ['rating', 'Google Rating', '≥ 4.7', 4.7, 'number'],
  ['rain', 'Weather Revenue Impact', '$0', 0, 'money', 0],
  ['down', 'Total Downtime Revenue Impact', '$0', 0, 'money', 0],
]

export function bloomFormat(value, type) {
  if (!Number.isFinite(value)) return '—'
  if (type === 'money') return value.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0})
  if (type === 'number') return value.toFixed(2)
  return (100 * value).toFixed(type === 'mix' ? 2 : 1) + '%'
}

export function impactTotal(days, rain) {
  if (days?.length !== 7) return null
  // A holiday has no sales to lose. A weather closure loses the whole day.
  const open = days.filter(day => !day.closed || day.weatherClosure)
  if (open.some(day => day.retail == null)) return null
  // Revenue Impact totals the confirmed weather days and labels gaps partial. Blank only without any readings.
  if (rain && open.length && open.every(day => day.weather == null)) return null
  const events = open.filter(day => rain ? day.weather : day.minutes > 0)
  return events.every(day => Number.isFinite(day.loss)) ? events.reduce((n, day) => n + day.loss, 0) : null
}

// Open days whose missing readings could still hide a weather loss.
export const weatherGaps = days => (days || []).filter(day => !day.closed && day.weather == null && (day.drop == null || day.drop >= cutoff - 1e-9)).length

const sum = values => values.length && values.every(Number.isFinite) ? values.reduce((a,b) => a+b,0) : null

export function bloomValues(group, range, official, { goals, labor, google, impact }) {
  const sites = group.map(l => official?.byId.get(l.id))
  const complete = sites.every(s => s?.completed_through >= range.end && s.takeover <= range.start)
  const parts = complete ? sites.map(s => sitePerformanceDvtMetrics(s,range)) : []
  const combined = parts.length && combineSitePerformanceDvtMetrics(parts, { perSiteDaily: true })
  const metric = key => combined && combined[key].status === 'complete' ? combined[key].value : null
  const target = sum(parts.map((m,i) => sitePerformanceDvtPeriodTarget(m,goals?.get(group[i].id))))
  const reviews = group.map(l => google?.get(l.id))
  const count = sum(reviews.map(r => r?.reviews))
  const stars = sum(reviews.map(r => r?.reviews === 0 ? 0 : r?.stars))
  return {
    sales: target > 0 && metric('revenue') != null ? metric('revenue') / target : null,
    conversion: metric('conversion'), daily: metric('netNewDaily'),
    p_mix: metric('p_mix'), retailMix: metric('retailMix'),
    hourlyLabor: budgetUsed(group.map(l => labor?.[l.id]),true),
    labor: budgetUsed(group.map(l => labor?.[l.id])),
    rating: count > 0 && stars != null ? stars / count : null,
    rain: sum(group.map(l => impactTotal(impact?.get(l.id),true))),
    down: sum(group.map(l => impactTotal(impact?.get(l.id),false))),
  }
}
