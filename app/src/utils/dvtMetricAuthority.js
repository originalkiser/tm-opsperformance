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

const reportingMetrics = {
  ...dvtRevenueAndWashMetrics,
  penetration: { column: 'G', denominator: 'H' },
  ms: { column: 'CR' },
  cancellations: { column: 'CT' },
  declines: { column: 'CU' },
  reactivations: { column: 'CS' },
  opportunities: { column: 'BF' },
  conversion: { column: 'CR', denominator: 'BF', dailyRate: 'CV' },
  p_mix: { column: 'CO', secondColumn: 'CP', denominator: 'CR' },
  retailMix: { column: 'BU', secondColumn: 'BV', denominator: 'BW' },
  redeemMix: { column: 'DN', secondColumn: 'DO', denominator: 'BX' },
}

const dateMax = (a, b) => a > b ? a : b
const dateMin = (a, b) => a < b ? a : b
const nextMonth = value => {
  const [year, month] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
}
const decimal = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?$/
const hasValue = value => typeof value === 'string' && decimal.test(value) && Number.isFinite(Number(value))

function exactSum(values) {
  if (!values.length) return null
  const parts = values.map(value => {
    const [mantissa, exponent = '0'] = value.toLowerCase().split('e')
    const [whole, fraction = ''] = mantissa.split('.')
    return { digits: BigInt(whole + fraction), scale: fraction.length - Number(exponent) }
  })
  const scale = Math.max(0, ...parts.map(part => part.scale))
  const amount = parts.reduce((total, part) => total + part.digits * 10n ** BigInt(scale - part.scale), 0n)
  if (amount === 0n) return 0
  return Number(`${amount}e-${scale}`)
}

export function summarizeDvtMetric(site, range, metric) {
  const definition = reportingMetrics[metric]
  if (!site || !definition) return { value: null, status: 'unavailable', coveredDays: 0, expectedDays: null }
  const start = dateMax(range.start, site.takeover)
  const end = site.closed ? dateMin(range.end, site.cutoff) : range.end
  const expectedDays = start <= end ? periodDays({ start, end }) : 0
  if (!expectedDays) return { value: null, status: 'unavailable', coveredDays: 0, expectedDays: 0 }
  const { column, secondColumn, denominator, dailyRate } = definition
  const publishedRate = dailyRate && range.start === range.end
  const columns = [column, secondColumn, denominator, publishedRate ? dailyRate : null].filter(Boolean)
  const usable = period => columns.every(key => hasValue(period?.values[key]))
  const bottom = [], pendingBottom = []
  const add = (period, values, denominators) => {
    values.push(period.values[publishedRate ? dailyRate : column])
    if (secondColumn) values.push(period.values[secondColumn])
    if (denominator) denominators.push(period.values[denominator])
  }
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
    const completeDaily = days.every(period => !period?.provisional && usable(period))
    // A month-end total is usable only when its entire interval is in scope.
    // If selected, it replaces all of that month's daily slices for this metric.
    if (!completeDaily && first === month && last === monthEnd && monthEnd <= site.cutoff
        && monthly && !monthly.provisional && usable(monthly)) {
      add(monthly, selected, bottom)
      monthlyDays += days.length
      coveredDays += days.length
      continue
    }
    const hasMonthly = monthly && !monthly.provisional && usable(monthly)
    for (const period of days) {
      if (!usable(period)) {
        if (columns.some(key => period?.invalid?.includes(key))) unavailableDays++
        else if (hasMonthly) monthOnlyDays++
        else missingDays++
      } else if (period.provisional) add(period, provisional, pendingBottom)
      else {
        add(period, selected, bottom)
        coveredDays++
      }
    }
  }
  const provisionalDays = denominator ? pendingBottom.length : provisional.length
  const status = coveredDays === expectedDays ? 'complete'
    : coveredDays ? 'partial'
    : provisionalDays ? 'provisional'
    : unavailableDays || monthOnlyDays ? 'unavailable' : 'missing'
  const rate = (top, base) => base !== null && base !== 0 ? top / base : null
  const total = exactSum(selected), units = exactSum(bottom)
  const pending = exactSum(provisional), pendingUnits = exactSum(pendingBottom)
  const numerator = publishedRate && units != null ? Number(daily.get(range.start).values[column]) : total
  const provisionalNumerator = publishedRate && pendingUnits != null ? Number(daily.get(range.start).values[column]) : pending
  return { value: denominator && !publishedRate ? rate(total, units) : total, status, coveredDays, expectedDays, monthlyDays, monthOnlyDays, missingDays, unavailableDays,
    provisionalValue: denominator && !publishedRate ? rate(pending, pendingUnits) : pending,
    provisionalDays,
    ...(denominator ? { numerator, denominator: units, provisionalNumerator, provisionalDenominator: pendingUnits } : {}) }
}

// Report surfaces can opt into certified metrics individually after review.
// Reverting the source policy restores the existing reader. An official gap
// stays an official gap even when legacy data is available for comparison.
export function selectReportingMetric({ authority = 'legacy', metric, legacy, site, range }) {
  if (authority !== 'dvt' || !Object.hasOwn(reportingMetrics, metric)) return { ...legacy, source: 'legacy' }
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

// Report column keys are preserved for saved table layouts.
export const sitePerformanceDvtKeys = {
  revenue: 'revenue',
  retailRevenue: 'retailRevenue',
  memberRevenue: 'memberRevenue',
  ms: 'ms',
  conversion: 'conversion',
  p_mix: 'p_mix',
  opportunities: 'opportunities',
  cancellations: 'cancellations',
  declines: 'declines',
  reactivations: 'reactivations',
  tw: 'tw',
  mw: 'mw',
  penetration: 'penetration',
  opp: 'retailWashes',
  retailMix: 'retailMix',
  redeemMix: 'redeemMix',
}

export async function readSitePerformanceDvt(client, locations, { start, end }, enabled, dashboard = false) {
  const read = async (ids, setting) => {
    const { data, error } = await client.rpc(dashboard ? 'dashboard_dvt' : 'site_performance_dvt', {
      p_locations: ids, p_start: shiftDate(start, -1), p_end: end,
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
  const sites = pages.flatMap(page => page.sites ?? [])
  return { ...first, byId: new Map(sites.map(site => [site.location_id, site])),
    completed_through: first.completed_through ?? sites.map(site => site.completed_through).filter(Boolean).sort().at(-1) ?? null }
}

// Dates after the latest completed official business date are not published yet.
// They fall outside the reporting window; they are not missing days.
export function completedDvtRange(range, authority) {
  const through = authority?.completed_through
  return through && range.end > through ? { ...range, end: through } : range
}

export function sitePerformanceDvtMetrics(site, range) {
  const metrics = Object.fromEntries(Object.entries(sitePerformanceDvtKeys).map(([key, metric]) => {
    const result = selectReportingMetric({ authority: 'dvt', site, range, metric })
    return [key, { ...result, expectedDays: result.expectedDays ?? Math.max(0, periodDays(range)) }]
  }))
  return { ...metrics, ...dvtBalances(site, range), ...dvtReviews(site, range) }
}

const balanceFields = ['startingMembers', 'members', 'nm', 'netNewDaily', 'memberGrowthPct']

function dvtBalances(site, range) {
  const start = site ? dateMax(range.start, site.takeover) : range.start
  const through = site ? dateMin(range.end, site.completed_through ?? site.cutoff) : range.end
  const balance = date => {
    const records = site?.periods.filter(period => period.date === date && !period.provisional) ?? []
    const match = ['daily', 'monthly'].map(grain => records.find(record => record.grain === grain))
      .find(record => hasValue(record?.values.CX))
    return match ? Number(match.values.CX) : null
  }
  const opening = start <= through ? balance(shiftDate(start, -1)) : null
  const closing = start <= through ? balance(through) : null
  const net = opening == null || closing == null ? null : closing - opening
  const elapsed = start <= through ? periodDays({ start, end: through }) : 0
  const metric = value => ({ value, start, through, opening, closing, net, status: value == null ? 'unavailable' : through < range.end ? 'partial' : 'complete',
    reason: value == null ? 'Requires published active-member balances on the applicable dates.' : '' })
  return {
    startingMembers: metric(opening), members: metric(closing), nm: metric(net),
    netNewDaily: metric(net == null ? null : net / elapsed),
    memberGrowthPct: metric(net != null && opening > 0 ? net / opening : null),
  }
}

function dvtReviews(site, range) {
  const feed = site?.reviews
  const start = feed && dateMax(dateMax(range.start, feed.start), site.takeover)
  const end = feed && dateMin(dateMin(range.end, feed.end), site.closed ? site.cutoff : range.end)
  const coveredDays = start && start <= end ? periodDays({ start, end }) : 0
  let count = 0, stars = 0
  for (const [date, counts] of Object.entries(feed?.days ?? {})) {
    if (date < start || date > end) continue
    counts.forEach((n, index) => { count += n; stars += n * (index + 1) })
  }
  const common = { status: coveredDays ? 'complete' : 'unavailable', coveredDays, expectedDays: coveredDays,
    reviewCount: count, stars, through: coveredDays ? end : null }
  return {
    gr: { ...common, value: coveredDays ? count : null },
    rating: { ...common, value: count ? stars / count : null },
  }
}

export function combineSitePerformanceDvtMetrics(sites, { perSiteDaily = false } = {}) {
  return Object.fromEntries([...Object.keys(sitePerformanceDvtKeys), ...balanceFields, 'gr', 'rating'].map(key => {
    const results = sites.map(site => site[key])
    if (key === 'gr' || key === 'rating') {
      const sum = field => results.reduce((total, metric) => total + metric[field], 0)
      const coveredDays = sum('coveredDays'), expectedDays = sum('expectedDays')
      const count = sum('reviewCount')
      return [key, { coveredDays, expectedDays, value: key === 'gr' ? (coveredDays ? count : null) : (count ? sum('stars') / count : null),
        status: !coveredDays ? 'unavailable' : coveredDays === expectedDays ? 'complete' : 'partial' }]
    }
    if (balanceFields.includes(key)) {
      const matched = results.length > 0 && results.every(row => row.value != null && (key === 'startingMembers' || row.through === results[0].through) && (key === 'members' || row.start === results[0].start))
      const add = field => results.reduce((total, metric) => total + metric[field], 0)
      const value = !matched ? null
        : key === 'netNewDaily' && perSiteDaily ? (add('closing') - add('opening')) / (results.length * periodDays({ start: results[0].start, end: results[0].through }))
        : key === 'memberGrowthPct' ? add('net') / add('opening') : add('value')
      return [key, { value, through: matched ? results[0].through : null,
        status: !matched ? 'unavailable' : results.every(row => row.status === 'complete') ? 'complete' : 'partial',
        reason: matched ? '' : 'Requires comparable published balances for all selected sites.' }]
    }
    const count = field => results.reduce((total, metric) => total + (metric[field] ?? 0), 0)
    const sum = field => exactSum(results.flatMap(metric => metric[field] == null ? [] : [
      metric[field].toFixed(reportingMetrics[sitePerformanceDvtKeys[key]].currency ? 2 : 0),
    ]))
    const coveredDays = count('coveredDays')
    const expectedDays = count('expectedDays')
    const provisionalDays = count('provisionalDays')
    const status = results.length && results.every(metric => metric.status === 'complete') ? 'complete'
      : coveredDays ? 'partial' : provisionalDays ? 'provisional'
        : results.some(metric => metric.status === 'missing') ? 'missing' : 'unavailable'
    const ratio = (top, bottom) => {
      const n = sum(top), d = sum(bottom)
      return n == null || !d ? null : n / d
    }
    const weighted = !!reportingMetrics[sitePerformanceDvtKeys[key]].denominator
    return [key, { value: weighted ? ratio('numerator', 'denominator') : sum('value'),
      status, coveredDays, expectedDays, provisionalDays,
      provisionalValue: weighted ? ratio('provisionalNumerator', 'provisionalDenominator') : sum('provisionalValue'), monthlyDays: count('monthlyDays'), monthOnlyDays: count('monthOnlyDays'),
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
  return status + coverage + monthly + provisional + missing + unavailable + (metric.through ? ` · Through ${metric.through}` : '') + (metric.reason ? ` · ${metric.reason}` : '')
}

export function sitePerformanceDvtGoal(metrics, target, range) {
  const goal = Number(target?.revenue_goal)
  return Number.isFinite(goal) && goal > 0 && target.target_month === range.start
    && range.start.endsWith('-01') && range.start.slice(0, 7) === range.end.slice(0, 7)
    && metrics.revenue.status === 'complete' && metrics.revenue.coveredDays === periodDays(range)
    ? goal : null
}

export function sitePerformanceDvtPeriodTarget(metrics, siteGoals) {
  return siteGoals?.targetComplete && siteGoals.targets.length === metrics.revenue.expectedDays
    ? siteGoals.target : null
}

export function sitePerformanceDvtRatios(metrics, goal, periodTarget = null) {
  const { revenue, tw } = metrics
  const rpc = revenue.status === 'complete' && tw.status === 'complete'
    && revenue.coveredDays === tw.coveredDays && tw.value > 0 ? revenue.value / tw.value : null
  const revenuePct = revenue.status === 'complete' && goal > 0 ? revenue.value / goal : null
  const coverage = (value, reason) => ({ value, coveredDays: value == null ? 0 : revenue.coveredDays,
    expectedDays: revenue.expectedDays, status: value == null ? 'unavailable' : 'complete', reason: value == null ? reason : '' })
  return {
    rpc: coverage(rpc, 'Requires completed revenue and washes for the same dates and positive washes.'),
    comparison: coverage(revenue.status === 'complete' && periodTarget > 0 ? (revenue.value - periodTarget) / periodTarget : null,
      'Requires complete official revenue and a target for the same dates.'),
    revenuePct: coverage(revenuePct, 'Requires complete revenue from the first day of the goal month and an existing monthly goal.'),
  }
}

export function summarizeOfficialPerformance(authority, locationIds, range) {
  const effective = completedDvtRange(range, authority)
  const metrics = locationIds.map(id => sitePerformanceDvtMetrics(authority.byId.get(id), effective))
  const total = metrics.length === 1 ? metrics[0] : combineSitePerformanceDvtMetrics(metrics)
  return { ...total, ...sitePerformanceDvtRatios(total, null) }
}


export function officialDailyPerformance(authority, locationIds, requestedRange) {
  const range = completedDvtRange(requestedRange, authority)
  const days = new Map()
  for (const id of locationIds) {
    const site = authority.byId.get(id)
    const openings = new Map()
    for (const period of site?.periods ?? []) {
      if (!period.provisional && hasValue(period.values.CX)) {
        if (!openings.has(period.date)) openings.set(period.date, [])
        openings.get(period.date).push(period)
      }
    }
    for (const period of site?.periods ?? []) {
      if (period.grain !== 'daily' || period.date < range.start || period.date > range.end || period.provisional) continue
      if (!days.has(period.date)) days.set(period.date, new Map())
      const openingDate = shiftDate(period.date, -1)
      const opening = openings.get(openingDate) ?? []
      days.get(period.date).set(id, { ...site, periods: [...opening, period] })
    }
  }
  return new Map([...days].map(([date, byId]) => [
    date, summarizeOfficialPerformance({ byId }, locationIds, { start: date, end: date }),
  ]))
}
