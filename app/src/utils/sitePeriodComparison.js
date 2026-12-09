import { shiftDate } from './budgetRevenue.js'
import { SITE_PREFERENCE_COLUMNS } from './performanceColumns.js'
import { combineSitePerformanceDvtMetrics, sitePerformanceDvtGoal, sitePerformanceDvtMetrics, sitePerformanceDvtRatios } from './dvtMetricAuthority.js'
import { summarizeSitePerformance } from './sitePerformance.js'

const definitions = [
  ['Financial Performance', ['revenue','retailRevenue','memberRevenue','target','comparison','revenuePct','planPct','rpc']],
  ['Wash Volume', ['tw','mw','opp','retailMix','redeemMix']],
  ['Sales Performance', ['ms','conversion','opportunities','p_mix']],
  ['Membership Health', ['members','nm','growth','expectedGrowth','netNewDaily','memberGrowthPct','cancellations','declines','reactivations']],
  ['Customer Experience', ['gr','rating']],
  ['Overall Performance', ['score','rank']],
]
const labels = { revenue:'Total Revenue', memberRevenue:'Recurring Revenue', revenuePct:'% of Monthly Revenue Goal',
  planPct:'MTD Goal % (legacy)', rpc:'Revenue per Car', opp:'Retail Washes', p_mix:'Membership Sold P-Mix', members:'Active Members',
  rating:'Review Rating', gr:'Reviews', growth:'Membership Growth (legacy)', expectedGrowth:'Expected Growth (legacy)',
  retailMix:'Retail P-Mix (legacy)', redeemMix:'Member Redeem P-Mix (legacy)' }
export const metricGroups = definitions.map(([label, keys]) => ({ label, metrics: keys.map(key => {
  const column = SITE_PREFERENCE_COLUMNS.find(candidate => candidate.key === key)
  return { key, label: labels[key] || column.label, percent: column.type === 'percent',
    money: key === 'revenue' || column.money }
}) }))
export const comparisonMetrics = metricGroups.flatMap(group => group.metrics)
export const periodTypes = { day:'Day', week:'Week', month:'Month', quarter:'Quarter', year:'Year',
  mtd:'Month to Date', ytd:'Year to Date', custom:'Custom range' }
export const periodColors = ['#007693', '#bb6414', '#7357a8']
const dateText = date => date.toISOString().slice(0,10)
const parse = value => new Date(value + 'T00:00:00Z')
const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && Number.isFinite(+parse(value)) && dateText(parse(value)) === value
const dateAt = (year, month, day) => dateText(new Date(Date.UTC(year, month, day)))
const days = (start, end) => Math.round((parse(end) - parse(start)) / 86400000) + 1

export function resolveComparisonPeriod(period) {
  if (!valid(period.anchor)) return null
  const anchor = parse(period.anchor), month = anchor.getUTCMonth(), year = anchor.getUTCFullYear()
  const make = (start, end = start) => ({ start, end, preset: period.type })
  switch (period.type) {
    case 'day': return make(period.anchor)
    case 'week': {
      const start = shiftDate(period.anchor, -anchor.getUTCDay())
      return make(start, shiftDate(start, 6))
    }
    case 'month': return make(dateAt(year, month, 1), dateAt(year, month + 1, 0))
    case 'quarter': {
      const startMonth = month - month % 3
      return make(dateAt(year, startMonth, 1), dateAt(year, startMonth + 3, 0))
    }
    case 'year': return make(dateAt(year, 0, 1), dateAt(year, 11, 31))
    case 'mtd': return make(dateAt(year, month, 1), period.anchor)
    case 'ytd': return make(dateAt(year, 0, 1), period.anchor)
    case 'custom': return valid(period.end) && period.end >= period.anchor ? make(period.anchor, period.end) : null
    default: return null
  }
}

export function comparisonPreset(kind, anchor, count) {
  const source = parse(anchor)
  const year = source.getUTCFullYear(), month = source.getUTCMonth(), day = source.getUTCDate()
  return Array.from({ length: count }, (_, index) => {
    const offset = index - count + 1
    if (kind === 'wow') return { type:'week', anchor:shiftDate(anchor, offset * 7) }
    const targetYear = kind === 'yoy' ? year + offset : year
    const targetMonth = kind === 'mom' ? month + offset : month
    const last = parse(dateAt(targetYear, targetMonth + 1, 0)).getUTCDate()
    return { type:kind === 'yoy' ? 'ytd' : 'mtd', anchor:dateAt(targetYear, targetMonth, Math.min(last,day)) }
  })
}

const elapsedFamily = { month:'month', mtd:'month', year:'year', ytd:'year' }

export function effectiveComparisonRanges(requested, cutoff, match) {
  const clipped = requested.map(range => range && cutoff && range.start <= cutoff
    ? { ...range, end: range.end < cutoff ? range.end : cutoff } : null)
  if (!match) return clipped
  return clipped.map(range => {
    const family = elapsedFamily[range?.preset]
    if (!family) return range
    const peers = clipped.filter(peer => elapsedFamily[peer?.preset] === family)
    const elapsed = Math.min(...peers.map(peer => days(peer.start, peer.end)))
    return { ...range, end:shiftDate(range.start, elapsed - 1) }
  })
}

export function operatingThroughout(site, ranges) {
  return !!site && ranges.every(range => range && site.takeover <= range.start && (!site.closed || site.cutoff >= range.end))
}

const sumKnown = values => values.length && values.every(value => Number.isFinite(value)) ? values.reduce((total, value) => total + value, 0) : null
const cell = (value, status = 'complete') => Number.isFinite(value) ? { value, status } : { value:null, status:'unavailable' }

export function comparisonPeriodValues(locationIds, { authority, range, sites, budgetRows, metricsBySite }) {
  if (!range || !authority?.enabled || !locationIds.length) return {}
  const ids = new Set(locationIds)
  const list = sites.filter(site => ids.has(site.location.id))
  const budgets = new Map(budgetRows.map(row => [row.loc.id, row]))
  const official = locationIds.map(id => metricsBySite?.get(id) ?? sitePerformanceDvtMetrics(authority.byId.get(id), range))
  const summary = official.length === 1 ? official[0] : combineSitePerformanceDvtMetrics(official)
  const monthlyGoal = sumKnown(locationIds.map((id, index) => sitePerformanceDvtGoal(official[index], budgets.get(id)?.target, range)))
  const legacy = summarizeSitePerformance(list)
  const targets = list.length === ids.size && list.every(site => site.targetComplete)
    && legacy.coverage.target.days === summary.revenue.expectedDays ? legacy.target : null
  const siteBudget = locationIds.length === 1 ? budgets.get(locationIds[0]) : null
  const legacyCell = (value, status) => ({ ...cell(value, status), source:'legacy' })
  return { ...summary, ...sitePerformanceDvtRatios(summary, monthlyGoal, targets),
    target: cell(targets),
    retailMix: legacyCell(legacy.retailMix, legacy.coverage.retailMix.days === legacy.coverage.retailMix.expected ? 'complete' : 'partial'),
    redeemMix: legacyCell(legacy.redeemMix, legacy.coverage.redeemMix.days === legacy.coverage.redeemMix.expected ? 'complete' : 'partial'),
    planPct:legacyCell(siteBudget?.plan.progress), growth:legacyCell(siteBudget?.scoringResult.growth),
    expectedGrowth:legacyCell(siteBudget?.scoringResult.expectedGrowth), score:cell(siteBudget?.score), rank:cell(siteBudget?.rank),
  }
}

export function periodVariance(base, later, percent) {
  if (!Number.isFinite(base) || !Number.isFinite(later)) return { delta:null, relative:null }
  const delta = later - base
  return { delta:percent ? delta * 100 : delta, relative:base === 0 ? null : delta / Math.abs(base) }
}

export function formatComparisonValue(value, metric, delta = false) {
  if (!Number.isFinite(value)) return '—'
  const sign = delta && value > 0 ? '+' : ''
  if (metric.percent && delta) return sign + value.toLocaleString(undefined,{ maximumFractionDigits:2 }) + ' pp'
  return sign + value.toLocaleString(undefined, metric.percent ? { style:'percent', maximumFractionDigits:2 }
    : metric.money ? { style:'currency',currency:'USD' } : { maximumFractionDigits:2 })
}

export function comparisonExport(groups, metrics, requested, effective, scope) {
  const columns = ['Scope','Group','Metric','Period','Selected dates','Effective dates','Value','Coverage',
    'Change vs Period 1','% change vs Period 1'].map(label => ({ label }))
  const span = range => range ? range.start + ' to ' + range.end : 'Unavailable'
  return {
    filename:'site-performance-comparison', title:'Site Performance Comparison',
    subtitle:scope, columns, rows:groups.flatMap(group => metrics.flatMap(metric => {
      const data = group.periods.map(period => period[metric.key])
      return data.map((entry,index) => {
        const diff = index ? periodVariance(data[0]?.value,entry?.value,metric.percent) : {}
        return [scope,group.label,metric.label,'Period ' + (index + 1),span(requested[index]),span(effective[index]),
          formatComparisonValue(entry?.value,metric),entry?.status ?? 'unavailable',
          formatComparisonValue(diff.delta,metric,true),formatComparisonValue(diff.relative,{ percent:true })]
      })
    })),
  }
}
