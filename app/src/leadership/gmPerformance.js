import { shiftDate } from '../utils/budgetRevenue.js'
import { completedDvtRange, sitePerformanceDvtMetrics, sitePerformanceDvtPeriodTarget, sitePerformanceDvtRatios } from '../utils/dvtMetricAuthority.js'

// Compare the previous two Sunday–Saturday weeks.
export function gmKpiRanges(ranges) {
  const start = ranges[0].start
  return [...ranges, { label: 'Prior Week', start: shiftDate(start, -7), end: shiftDate(start, -1) }]
}

export function gmKpiReadRange(ranges) {
  return {
    start: ranges.map(range => range.start).sort()[0],
    end: ranges.map(range => range.end).sort().at(-1),
  }
}

const days = range => range.end < range.start ? 0 :
  (Date.parse(range.end) - Date.parse(range.start)) / 86400000 + 1

// Save the source's coverage with each value so a partial total never generates
// a misleading week-over-week delta. Missing values are not zero.
function status(metric, range) {
  if (!Number.isFinite(metric?.value)) return 'unavailable'
  return metric.status === 'complete' &&
    (metric.expectedDays == null || metric.expectedDays === days(range)) &&
    (metric.start == null || metric.start === range.start) &&
    (metric.through == null || metric.through === range.end) ? 'complete' : 'partial'
}

export function gmKpiPeriod(range, authority, site, goals, errors = []) {
  const effective = completedDvtRange(range, authority)
  const metrics = sitePerformanceDvtMetrics(authority.byId.get(site.id), effective)
  const target = sitePerformanceDvtPeriodTarget(metrics, goals)
  const comparison = sitePerformanceDvtRatios(metrics, null, target).comparison
  const values = Object.fromEntries(Object.entries(metrics).map(([key, metric]) => [key, metric.value]))
  const coverage = Object.fromEntries(Object.entries(metrics).map(([key, metric]) => [key, status(metric, effective)]))
  values.target = target
  values.comparison = comparison.value
  coverage.target = target == null ? 'unavailable' : metrics.revenue.expectedDays === days(effective) ? 'complete' : 'partial'
  coverage.comparison = status(comparison, effective)
  return { ...effective, officialSourceAt: authority.source_at, warnings: errors,
    rows: [{ label: site.name, values, coverage, thresholds: site.metric_thresholds }] }
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const number = new Intl.NumberFormat('en-US')

export function formatGmKpi(value, type) {
  if (!Number.isFinite(value)) return '—'
  if (type === 'money') return money.format(value)
  return type ? (value * 100).toFixed(1) + '%' : number.format(value)
}

export function gmKpiChange(last, prior, key, type) {
  const current = last?.rows?.[0], previous = prior?.rows?.[0]
  if (!current || !previous || days(last) !== 7 || days(prior) !== 7 ||
    shiftDate(prior.start, 7) !== last.start || shiftDate(prior.end, 7) !== last.end ||
    !last.officialSourceAt || last.officialSourceAt !== prior.officialSourceAt ||
    current.label !== previous.label ||
    current.coverage?.[key] !== 'complete' || previous.coverage?.[key] !== 'complete') return { text: '—', direction: 0 }
  const a = current.values[key], b = previous.values[key]
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { text: '—', direction: 0 }
  const delta = a - b
  const scale = type === 'money' ? 100 : type ? 1000 : 1
  const magnitude = Math.round(Math.abs(delta) * scale) / scale
  const direction = magnitude === 0 ? 0 : Math.sign(delta)
  const prefix = direction > 0 ? '+' : direction < 0 ? '−' : ''
  const formatted = type === 'money' ? money.format(magnitude) : type ? (magnitude * 100).toFixed(1) + ' pp' : number.format(magnitude)
  return { text: prefix + formatted, direction: key === 'target' ? 0 : direction }
}

// Use the meeting's site-local completed cutoff, including on Sunday and
// the first of a month when there may be no completed dates yet.
export function gmFocusRange(label, date, ranges) {
  const [last, mtd, prior] = gmKpiRanges(ranges)
  const end = mtd.end
  if (label === 'Last Week') return last
  if (label === 'Prior Week') return { ...prior, end: end < prior.end ? end : prior.end }
  if (label === 'WTD') return { label, start: shiftDate(last.start, 7), end }
  const first = date.slice(0, 7) + '-01'
  if (label === 'MTD') return { label, start: first, end }
  if (label === 'Last Month') {
    const previous = shiftDate(first, -1)
    return { label, start: previous.slice(0, 7) + '-01', end: end < previous ? end : previous }
  }
  return null
}
