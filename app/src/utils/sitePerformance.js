import { revenueCents, revenueMonthStart, shiftDate } from './budgetRevenue.js'
import { budgetPerformanceRow } from './budgetPerformanceSource.js'
import { toDayTotals } from './insightsHelpers.js'
import { membershipTiers, validCount } from './dailyLogCounts.js'
import { drbLocationCodes } from './dailyPosImport.js'
import { buildPosPerformance, posMetric, posRatioInputs } from './posPerformance.js'

const posCounts = { tw: 'washes', mw: 'redemptions', ms: 'memberships', opp: 'opportunities' }
const posMoney = { revenue: 'total', retailRevenue: 'retail', memberRevenue: 'member' }
const ratios = { p_mix: 'soldMix', conversion: 'conversion', retailMix: 'retailMix', redeemMix: 'redeemMix' }
const metrics = [...Object.keys(posCounts), ...Object.keys(posMoney), ...Object.keys(ratios), 'retailWashes', 'penetration']
const mixedDefinitionMetrics = new Set(['opp', 'conversion'])
const unverifiedDrbMetrics = new Set([...mixedDefinitionMetrics, 'retailMix'])
const posOnlyMetrics = new Set(['tw', 'mw', 'ms', 'opp', 'conversion', 'retailWashes', 'penetration', 'p_mix'])
const money = new Set(Object.keys(posMoney))
const count = value => validCount(value) ? Number(value) : null
const sum = values => values.length ? values.reduce((a, b) => a + b, 0) : null

function posValues(record) {
  const values = {}
  for (const [key, field] of Object.entries({ ...posCounts, ...posMoney })) {
    const value = posMetric(record, field)
    if (Number.isSafeInteger(value)) values[key] = value
  }
  for (const [key, field] of Object.entries(ratios)) {
    const { n, d, usable } = posRatioInputs(record, field)
    if (usable) values[key] = [n, d]
  }
  if (Number.isSafeInteger(values.tw) && Number.isSafeInteger(values.mw) &&
    values.mw >= 0 && values.tw >= values.mw) {
    values.retailWashes = values.tw - values.mw
    values.penetration = [values.mw, values.tw]
  }
  return values
}

function fallbackCounts(row) {
  if (!row) return {}
  return {
    tw: count(row.total_washes), mw: count(row.member_washes), ms: count(row.memberships_sold),
    opp: count(row.opportunities), p_mix: [row.better + row.best, row.memberships_sold],
    conversion: [row.memberships_sold, count(row.opportunities)],
  }
}

function budgetValues(entry, prefix, date, location) {
  return fallbackCounts(budgetPerformanceRow(entry, prefix, date, location))
}

const usable = value => Array.isArray(value)
  ? value.every(Number.isSafeInteger) && (value[1] > 0 || value[0] === 0)
  : Number.isSafeInteger(value)

// Select one input per metric and location-day. A cumulative fallback may
// replace a whole prefix only when it cannot overlap a supported POS input.
export function buildSitePerformance({ locations, range, records, goals, entries, logs, budgetRows }) {
  const current = new Map()
  for (const record of records) {
    const key = record.location_id + ':' + record.business_date
    if (!current.has(key) || record.revision > current.get(key).revision) current.set(key, record)
  }
  const pos = buildPosPerformance(locations, [...current.values()], goals, range.start, range.end)
  const selectedLogs = logs.filter(row => row.log_date >= range.start && row.log_date <= range.end)
  const daily = toDayTotals(selectedLogs, locations)
  // Daily Log rollups use zero internally for blank fields. Keep track of
  // which inputs were actually recorded before treating those zeros as data.
  const logFields = new Map()
  const fields = ['total_washes', 'member_washes', 'memberships_sold', 'opportunities', 'google_reviews', ...membershipTiers]
  for (const row of selectedLogs) {
    const key = row.location_id + ':' + row.log_date
    const present = logFields.get(key) ?? new Set()
    for (const field of fields) if (validCount(row[field])) present.add(field)
    logFields.set(key, present)
  }
  return pos.rows.map(site => {
    const location = site.location
    const code = location.site_code?.split('-')[0]
    const drb = drbLocationCodes.has(code)
    const opportunityDefinition = drb ? 'DRB POS' : code ? 'Micrologic POS' : null
    const budget = budgetRows.find(row => row.loc.id === location.id)
    const days = new Map(site.records.map(record => [record.business_date, posValues(record)]))
    const logDays = new Map(daily.filter(row => row.location_id === location.id).map(row => [row.log_date, row]))
    const entryDays = new Map()
    for (const entry of entries.filter(row => row.location_id === location.id)) {
      const date = shiftDate(entry.entry_date, -1)
      if (date >= range.start && date <= range.end) entryDays.set(date, entry)
    }

    const activityThrough = budget?.entry && shiftDate(budget.entry.entry_date, -1)
    const revenueThrough = budget?.rev.reported.throughDate
    const snapshot = budgetValues(budget?.entry, 'mtd', activityThrough, location)
    snapshot.revenue = revenueCents(budget?.rev.reported.amount)
    const parts = Object.fromEntries(metrics.map(key => [key, []]))
    const restricted = key => opportunityDefinition && posOnlyMetrics.has(key)
    const cumulativeThrough = Object.fromEntries(metrics.map(key => {
      const through = key === 'revenue' ? revenueThrough : activityThrough
      // A first-day MTD entry can disagree with the explicitly dated daily
      // fields. Use daily inputs for single-day and custom reports.
      const eligible = !restricted(key) && range.preset !== 'custom' && usable(snapshot[key]) && through > range.start && through <= range.end &&
        range.start === revenueMonthStart(through) &&
        !site.records.some(record => record.business_date <= through && usable(days.get(record.business_date)?.[key]))
      return [key, eligible ? through : null]
    }))
    for (let date = range.start; date <= range.end; date = shiftDate(date, 1)) {
      const imported = days.get(date) || {}
      const entry = entryDays.get(date)
      const manual = budgetValues(entry, 'yesterday', date, location)
      manual.revenue = revenueCents(entry?.yesterday_total_revenue)
      const log = fallbackCounts(logDays.get(date))
      const present = logFields.get(location.id + ':' + date)
      if (present) {
        const tiers = membershipTiers.some(field => present.has(field))
        if (!present.has('total_washes')) log.tw = null
        if (!present.has('member_washes')) log.mw = null
        if (!tiers && !present.has('memberships_sold')) log.ms = null
        if (!(tiers && log.tw != null && log.mw != null) && !present.has('opportunities')) log.opp = null
        if (!present.has('better') && !present.has('best')) log.p_mix = null
        if (log.ms == null || log.opp == null) log.conversion = null
      }
      for (const key of metrics) {
        // Historical DRB opportunity values count the Basic Washes base.
        // Power BI comparison confirms that base is total vehicles, not eligible opportunities.
        if (drb && unverifiedDrbMetrics.has(key)) continue
        const through = cumulativeThrough[key]
        if (through && date <= through) {
          if (date === range.start) parts[key].push({ start: date, end: through, value: snapshot[key], source: 'Budget Tracker' })
        } else {
          const [value, source] = usable(imported[key]) ? [imported[key], 'POS']
            : restricted(key) ? [null, null]
              : usable(manual[key]) ? [manual[key], 'Budget Tracker'] : [log[key], 'Daily Log']
          if (usable(value)) parts[key].push({ start: date, end: date, value, source })
        }
      }
    }
    const datedEntries = [...entryDays].sort(([a], [b]) => b.localeCompare(a))
    const latestEntry = datedEntries.find(([, entry]) => count(entry.current_reviews) != null)
    const balance = datedEntries.find(([, entry]) => count(entry.mtd_membership_actual) != null)
    const rating = datedEntries.find(([, entry]) => entry.current_rating != null && entry.current_rating !== '')
    const reviewValues = [...logDays.values()].filter(log => logFields.get(location.id + ':' + log.log_date)?.has('google_reviews'))
      .map(log => count(log.google_reviews)).filter(value => value != null)
    return { ...site, parts, opportunityDefinition, unverifiedOpportunities: drb,
      reviews: sum(reviewValues), reviewDays: reviewValues.length, reviewSnapshot: count(latestEntry?.[1].current_reviews),
      reviewThrough: latestEntry?.[0],
      members: count(balance?.[1].mtd_membership_actual), membersThrough: balance?.[0], rating: rating?.[1].current_rating ?? null }
  })
}

export function summarizeSitePerformance(sites) {
  const values = {}, coverage = {}
  const expected = sites.reduce((total, site) => total + site.expected, 0)
  const opportunityDefinitions = new Set(sites.map(site => site.opportunityDefinition).filter(Boolean))
  const unverifiedOpportunities = sites.some(site => site.unverifiedOpportunities)
  for (const key of metrics) {
    const parts = sites.flatMap(site => site.parts[key])
    const actual = parts.map(part => part.value)
    const days = parts.reduce((total, part) => total + (Date.parse(part.end) - Date.parse(part.start)) / 86400000 + 1, 0)
    coverage[key] = { days, expected, sources: [...new Set(parts.map(part => part.source))] }
    if ((mixedDefinitionMetrics.has(key) && opportunityDefinitions.size > 1) ||
      (unverifiedOpportunities && unverifiedDrbMetrics.has(key))) {
      values[key] = null
    } else if (key in ratios || key === 'penetration') {
      const denominator = sum(actual.map(pair => pair[1]))
      values[key] = denominator > 0 ? sum(actual.map(pair => pair[0])) / denominator : null
    } else {
      const total = sum(actual)
      values[key] = total != null && money.has(key) ? total / 100 : total
    }
  }
  // Divide totals only if revenue and wash coverage describe the same days
  // at each site. An unmatched partial numerator can inflate RPC.
  const coveredDates = parts => parts.flatMap(({ start, end }) => {
    const dates = []
    for (let date = start; date <= end; date = shiftDate(date, 1)) dates.push(date)
    return dates
  }).join(',')
  const matchedRevenue = site => coveredDates(site.parts.revenue) === coveredDates(site.parts.tw) &&
    (site.opportunityDefinition == null || site.parts.tw.every(wash =>
      site.parts.revenue.some(revenue => revenue.start === wash.start && revenue.end === wash.end && revenue.source === wash.source)))
  values.rpc = values.tw > 0 && values.revenue != null && sites.every(matchedRevenue) &&
    (!opportunityDefinitions.size || (coverage.tw.days === expected && coverage.revenue.days === expected)) ? values.revenue / values.tw : null
  coverage.rpc = { ...coverage.revenue, sources: [...new Set([...coverage.revenue.sources, ...coverage.tw.sources])] }
  values.target = sum(sites.map(site => site.target).filter(value => value != null))
  const targetsComplete = sites.every(site => site.targetComplete)
  coverage.target = { days: sites.reduce((n, site) => n + site.targets.length, 0), expected, sources: ['Budget Tracker'] }
  coverage.comparison = { ...coverage.revenue, days: Math.min(coverage.revenue.days, coverage.target.days) }
  values.comparison = targetsComplete && coverage.revenue.days === expected && values.target > 0
    ? (values.revenue - values.target) / values.target : null
  values.gr = sum(sites.map(site => site.reviews).filter(value => value != null))
  coverage.gr = { days: sites.reduce((total, site) => total + site.reviewDays, 0), expected, sources: ['Daily Log'] }
  // Different sites can have different snapshot dates. Do not aggregate them.
  values.reviewSnapshot = sites.length === 1 ? sites[0].reviewSnapshot : null
  return { ...values, coverage }
}
