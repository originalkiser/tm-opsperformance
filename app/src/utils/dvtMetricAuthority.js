import { revenueMonthStart, shiftDate } from './budgetRevenue.js'
import { periodDays } from './metricAuthority.js'

export const dvtRevenueAndWashMetrics = {
  revenue: { label: 'Total revenue', column: 'T', currency: true },
  retailRevenue: { label: 'Retail revenue', column: 'S', currency: true },
  memberRevenue: { label: 'Recurring revenue', column: 'R', currency: true },
  tw: { label: 'Total washes', column: 'H' },
  retailWashes: { label: 'Retail washes', column: 'F' },
  mw: { label: 'Member washes', column: 'G' },
}

const dateMax = (a, b) => a > b ? a : b
const dateMin = (a, b) => a < b ? a : b
const nextMonth = value => {
  const [year, month] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
}
const decimal = /^-?\d+(?:\.\d+)?$/
const hasValue = value => typeof value === 'string' && decimal.test(value) && Number.isFinite(Number(value))

function exactSum(values) {
  if (!values.length) return null
  const scale = Math.max(...values.map(value => value.split('.')[1]?.length ?? 0))
  const amount = values.reduce((total, value) => {
    const [whole, fraction = ''] = value.split('.')
    const digits = whole + fraction.padEnd(scale, '0')
    return total + BigInt(digits)
  }, 0n)
  return Number(amount) / 10 ** scale
}

export function summarizeDvtMetric(site, range, metric) {
  const definition = dvtRevenueAndWashMetrics[metric]
  if (!site || !definition) return { value: null, status: 'unavailable', coveredDays: 0, expectedDays: null }
  const start = dateMax(range.start, site.takeover)
  const end = site.closed ? dateMin(range.end, site.cutoff) : range.end
  const expectedDays = start <= end ? periodDays({ start, end }) : 0
  if (!expectedDays) return { value: null, status: 'unavailable', coveredDays: 0, expectedDays: 0 }
  const { column } = definition
  const daily = new Map(), months = new Map()
  for (const period of site.periods) {
    if (period.grain === 'daily') daily.set(period.date, period)
    if (period.grain === 'monthly') months.set(period.date, period)
  }
  const selected = [], provisional = []
  let coveredDays = 0, monthlyDays = 0, monthOnlyDays = 0, missingDays = 0, unavailableDays = 0
  for (let month = revenueMonthStart(start); month <= end; month = nextMonth(month)) {
    const monthEnd = shiftDate(nextMonth(month), -1)
    const first = dateMax(month, start), last = dateMin(monthEnd, end)
    const days = []
    for (let date = first; date <= last; date = shiftDate(date, 1)) days.push(daily.get(date))
    const monthly = months.get(monthEnd)
    const completeDaily = days.every(period => !period?.provisional && hasValue(period?.values[column]))
    // A month-end total is usable only when its entire interval is in scope.
    // If selected, it replaces all of that month's daily slices for this metric.
    if (!completeDaily && first === month && last === monthEnd && monthEnd <= site.cutoff
        && monthly && !monthly.provisional && hasValue(monthly.values[column])) {
      selected.push(monthly.values[column])
      monthlyDays += days.length
      coveredDays += days.length
      continue
    }
    const hasMonthly = monthly && !monthly.provisional && hasValue(monthly.values[column])
    for (const period of days) {
      const value = period?.values[column]
      if (!hasValue(value)) {
        if (period?.invalid?.includes(column)) unavailableDays++
        else if (hasMonthly) monthOnlyDays++
        else missingDays++
      } else if (period.provisional) provisional.push(value)
      else {
        selected.push(value)
        coveredDays++
      }
    }
  }
  const status = coveredDays === expectedDays ? 'complete'
    : coveredDays ? 'partial'
    : provisional.length ? 'provisional'
    : unavailableDays || monthOnlyDays ? 'unavailable' : 'missing'
  return { value: exactSum(selected), status, coveredDays, expectedDays, monthlyDays, monthOnlyDays, missingDays, unavailableDays,
    provisionalValue: exactSum(provisional), provisionalDays: provisional.length }
}

// Report surfaces can opt into certified metrics individually after review.
// Reverting the source policy restores the existing reader. An official gap
// stays an official gap even when legacy data is available for comparison.
export function selectReportingMetric({ authority = 'legacy', metric, legacy, site, range }) {
  if (authority !== 'dvt' || !Object.hasOwn(dvtRevenueAndWashMetrics, metric)) return { ...legacy, source: 'legacy' }
  return { ...summarizeDvtMetric(site, range, metric), source: 'dvt' }
}

export async function readOfficialDvtComparison(client, locations, range) {
  const { start, end } = range
  const responses = await Promise.all(Array.from({ length: Math.ceil(locations.length / 6) }, (_, index) =>
    client.rpc('official_dvt_import', { p_action: 'comparison',
      p_request: { start, end, locations: locations.slice(index * 6, index * 6 + 6) } })
  ))
  const failure = responses.find(response => response.error)
  if (failure) throw new Error(failure.error.message)
  const snapshots = responses.map(response => response.data)
  if (new Set(snapshots.map(response => response.snapshot)).size > 1)
    throw new Error('The active DVT publication changed during this comparison. Reopen the preview.')
  return { snapshot: snapshots[0]?.snapshot, sourceAt: snapshots[0]?.published_source_at,
    byId: new Map(snapshots.flatMap(response => response.sites).map(site => [site.location_id, site])) }
}

// This allowlist deliberately excludes recurring revenue pending certification.
export const sitePerformanceDvtKeys = {
  revenue: 'revenue',
  retailRevenue: 'retailRevenue',
  tw: 'tw',
  mw: 'mw',
  opp: 'retailWashes',
}

export async function readSitePerformanceDvt(client, locations, { start, end }, enabled) {
  const read = async (ids, setting) => {
    const { data, error } = await client.rpc('site_performance_dvt', {
      p_locations: ids, p_start: start, p_end: end,
      ...(setting === undefined ? {} : { p_enabled: setting }),
    })
    if (error) throw new Error(error.message)
    return data
  }
  const batches = Array.from({ length: Math.ceil(locations.length / 6) }, (_, index) => locations.slice(index * 6, index * 6 + 6))
  const first = await read(batches[0], enabled)
  const pages = first.enabled ? [first, ...await Promise.all(batches.slice(1).map(ids => read(ids)))] : [first]
  if (pages.some(page => page.snapshot !== first.snapshot || page.published_at !== first.published_at || page.enabled !== first.enabled))
    throw new Error('Site Performance authority changed while loading. Refresh the report.')
  return { ...first, byId: new Map(pages.flatMap(page => page.sites).map(site => [site.location_id, site])) }
}

export function sitePerformanceDvtMetrics(site, range) {
  return Object.fromEntries(Object.entries(sitePerformanceDvtKeys).map(([key, metric]) => {
    const result = selectReportingMetric({ authority: 'dvt', site, range, metric })
    return [key, { ...result, expectedDays: result.expectedDays ?? periodDays(range) }]
  }))
}

export function combineSitePerformanceDvtMetrics(sites) {
  return Object.fromEntries(Object.keys(sitePerformanceDvtKeys).map(key => {
    const results = sites.map(site => site[key])
    const count = field => results.reduce((total, metric) => total + (metric[field] ?? 0), 0)
    const sum = field => exactSum(results.flatMap(metric => metric[field] == null ? [] : [
      metric[field].toFixed(dvtRevenueAndWashMetrics[sitePerformanceDvtKeys[key]].currency ? 2 : 0),
    ]))
    const coveredDays = count('coveredDays')
    const expectedDays = count('expectedDays')
    const provisionalDays = count('provisionalDays')
    const status = results.length && results.every(metric => metric.status === 'complete') ? 'complete'
      : coveredDays ? 'partial' : provisionalDays ? 'provisional'
        : results.some(metric => metric.status === 'missing') ? 'missing' : 'unavailable'
    return [key, { value: sum('value'), status, coveredDays, expectedDays, provisionalDays,
      provisionalValue: sum('provisionalValue'), monthlyDays: count('monthlyDays'), monthOnlyDays: count('monthOnlyDays'),
      missingDays: count('missingDays'), unavailableDays: count('unavailableDays') }]
  }))
}

export function dvtMetricCoverage(metric, formatProvisional = String) {
  const status = { complete: 'Official completed', partial: 'Partial official coverage',
    provisional: 'Provisional only', missing: 'Official data missing', unavailable: 'Official data unavailable' }[metric.status]
  const coverage = metric.expectedDays ? ` · ${metric.coveredDays}/${metric.expectedDays} location-days` : ''
  const provisional = metric.provisionalDays
    ? ` · Provisional separately: ${formatProvisional(metric.provisionalValue)} (${metric.provisionalDays} ${metric.provisionalDays === 1 ? 'day' : 'days'})` : ''
  const monthly = metric.monthlyDays ? ` · ${metric.monthlyDays} days from monthly totals` : ''
  const missing = metric.missingDays ? ` · ${metric.missingDays} missing days` : ''
  const unavailableDays = (metric.unavailableDays || 0) + (metric.monthOnlyDays || 0)
  const unavailable = unavailableDays ? ` · ${unavailableDays} days unavailable at the selected grain` : ''
  return status + coverage + monthly + provisional + missing + unavailable + (metric.reason ? ` · ${metric.reason}` : '')
}

export function sitePerformanceDvtGoal(metrics, target, range) {
  const goal = Number(target?.revenue_goal)
  return Number.isFinite(goal) && goal > 0 && target.target_month === range.start
    && range.start.endsWith('-01') && range.start.slice(0, 7) === range.end.slice(0, 7)
    && metrics.revenue.status === 'complete' && metrics.revenue.coveredDays === periodDays(range)
    ? goal : null
}

export function sitePerformanceDvtRatios(metrics, goal) {
  const { revenue, tw } = metrics
  const rpc = revenue.status === 'complete' && tw.status === 'complete'
    && revenue.coveredDays === tw.coveredDays && tw.value > 0 ? revenue.value / tw.value : null
  const revenuePct = revenue.status === 'complete' && goal > 0 ? revenue.value / goal : null
  const coverage = (value, reason) => ({ value, coveredDays: value == null ? 0 : revenue.coveredDays,
    expectedDays: revenue.expectedDays, status: value == null ? 'unavailable' : 'complete', reason: value == null ? reason : '' })
  return {
    rpc: coverage(rpc, 'Requires completed revenue and washes for the same dates and positive washes.'),
    revenuePct: coverage(revenuePct, 'Requires complete revenue from the first day of the goal month and an existing monthly goal.'),
  }
}
