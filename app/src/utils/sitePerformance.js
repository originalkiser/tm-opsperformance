import { completedCheckpointParts, confirmedDailyRows, currentProvisionalCheckpoints } from './posMtd.js'
import { isDrbLocation } from './dailyPosImport.js'
import { revenueCents, revenueMonthStart, shiftDate } from './budgetRevenue.js'
import { budgetPerformanceRow } from './budgetPerformanceSource.js'
import { toDayTotals } from './insightsHelpers.js'
import { membershipTiers, validCount } from './dailyLogCounts.js'
import { buildPosPerformance, posMetric, posRatioInputs } from './posPerformance.js'

const posCounts = { tw: 'washes', mw: 'redemptions', ms: 'memberships', opp: 'opportunities' }
const posMoney = { revenue: 'total', retailRevenue: 'retail', memberRevenue: 'member' }
const ratios = { p_mix: 'soldMix', conversion: 'conversion', retailMix: 'retailMix', redeemMix: 'redeemMix' }
const metrics = [...Object.keys(posCounts), ...Object.keys(posMoney), ...Object.keys(ratios)]
const money = new Set(Object.keys(posMoney))
const budgetMetrics = new Set(['tw', 'mw', 'ms', 'opp', 'p_mix', 'conversion', 'revenue'])
const count = value => validCount(value) ? Number(value) : null
const sum = values => values.length ? values.reduce((a, b) => a + b, 0) : null

export function posValues(record) {
  const values = {}
  for (const [key, field] of Object.entries({ ...posCounts, ...posMoney })) {
    const value = posMetric(record, field)
    if (Number.isSafeInteger(value)) values[key] = value
  }
  for (const [key, field] of Object.entries(ratios)) {
    const { n, d, usable } = posRatioInputs(record, field)
    if (usable) values[key] = [n, d]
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

// Reports → Site Performance can opt into Budget Tracker for shared metrics.
// Other consumers retain the existing POS-first source selection.
export function buildSitePerformance({ locations, range, records, goals, entries, logs, budgetRows, budgetMode, checkpoints = [], includeProvisional = false, membershipEntries = [], openingMemberships = [] }) {
  const checkpointParts = completedCheckpointParts(checkpoints, locations, range.start, range.end, metrics, posValues, includeProvisional)
  const current = new Map()
  for (const record of records) {
    const key = record.location_id + ':' + record.business_date
    if (!current.has(key) || record.revision > current.get(key).revision) current.set(key, record)
  }
  const confirmed = [...confirmedDailyRows(checkpoints), ...(includeProvisional ? currentProvisionalCheckpoints(checkpoints)
    .filter(row => row.period_kind === 'daily') : [])]
  const confirmedDates = new Set(confirmed.map(row => row.location_id + ':' + row.period_end))
  for (const row of confirmed) {
    const key = row.location_id + ':' + row.period_end
    if (!current.has(key)) current.set(key, { ...row, business_date: row.period_end, validation: 'validated' })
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
    const budget = budgetRows.find(row => row.loc.id === location.id)
    const drb = isDrbLocation(location)
    const usesBudget = !drb && budgetMode && location.show_budget_tracking && !location.exclude_from_reporting
    const usesBudgetMtd = usesBudget && budgetMode === 'mtd'
    const days = new Map(site.records.filter(record => !drb || record.system === 'DRB' && record.validation === 'validated')
      .map(record => [record.business_date, posValues(record)]))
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
    const siteCheckpoints = checkpointParts.get(location.id) ?? {}
    const parts = Object.fromEntries(metrics.map(key => [key, (siteCheckpoints[key] ?? []).flatMap(segment => segment.data)]))
    const cumulativeThrough = Object.fromEntries(metrics.map(key => {
      const through = key === 'revenue' ? revenueThrough : activityThrough
      if (drb || siteCheckpoints[key]?.length) return [key, null]
      if (usesBudget && budgetMetrics.has(key)) {
        // Use the reported checkpoint once, even on the first day of a month.
        return [key, usesBudgetMtd && usable(snapshot[key]) && through >= range.start && through <= range.end ? through : null]
      }
      // A first-day MTD entry can disagree with the explicitly dated daily
      // fields. Use daily inputs for single-day and custom reports.
      const eligible = range.preset !== 'custom' && usable(snapshot[key]) && through > range.start && through <= range.end &&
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
        if (siteCheckpoints[key]?.some(segment => date >= segment.start && date <= segment.end)) continue
        const through = cumulativeThrough[key]
        if (through && date <= through) {
          if (date === range.start) parts[key].push({ start: date, end: through, value: snapshot[key], source: 'Budget Tracker' })
        } else if (drb || confirmedDates.has(location.id + ':' + date) && imported[key] != null) {
          if (key === 'conversion' ? imported[key] != null : usable(imported[key])) parts[key].push({ start: date, end: date, value: imported[key], source: (drb ? 'DRB GSR' : 'Micrologic daily financial') +
              (current.get(location.id + ':' + date)?.status === 'provisional' ? ' (provisional)' : '') })
        } else if (usesBudget && budgetMetrics.has(key)) {
          if (!usesBudgetMtd && usable(manual[key])) {
            parts[key].push({ start: date, end: date, value: manual[key], source: 'Budget Tracker' })
          }
        } else {
          const [value, source] = usable(imported[key]) ? [imported[key], 'POS']
            : usable(manual[key]) ? [manual[key], 'Budget Tracker'] : [log[key], 'Daily Log']
          if (usable(value)) parts[key].push({ start: date, end: date, value, source })
        }
      }
    }
    const datedEntries = [...entryDays].sort(([a], [b]) => b.localeCompare(a))
    const latestEntry = datedEntries.find(([, entry]) => count(entry.current_reviews) != null)
    const balance = datedEntries.find(([, entry]) => count(entry.mtd_membership_actual) != null)
    const rating = datedEntries.find(([, entry]) => entry.current_rating != null && entry.current_rating !== '')
    const reviews = latestEntry ? count(latestEntry[1].current_reviews)
      : sum([...logDays.values()].filter(log => logFields.get(location.id + ':' + log.log_date)?.has('google_reviews'))
        .map(log => count(log.google_reviews)).filter(value => value != null))
    const memberEntry = usesBudgetMtd ? budget?.entry : balance?.[1]
    const ratingEntry = usesBudgetMtd ? budget?.entry : rating?.[1]
    const financialThrough = Object.values(parts).flat()
      .filter(part => /financial|DRB GSR/.test(part.source) && part.value != null)
      .map(part => part.end).sort().at(-1)
    const provisionalFinancial = Object.values(parts).flat().some(part => part.source.includes('(provisional)'))
    const unclassifiedSold = includeProvisional ? checkpoints.filter(row => row.location_id === location.id &&
      row.month_start >= range.start && row.period_end <= range.end && row.status !== 'daily')
      .sort((a, b) => b.period_end.localeCompare(a.period_end) || b.batch_id - a.batch_id)[0]?.document.metrics.unclassifiedSold : null
    // Morning Budget entries report the membership balance through the prior business date.
    const opening = count(openingMemberships.find(row => row.location_id === location.id)?.starting_members)
    const prior = membershipEntries.find(row => row.location_id === location.id && row.entry_date === range.start)
    const startingMembers = opening ?? count(prior?.mtd_membership_actual)
    const closing = membershipEntries.filter(row => row.location_id === location.id &&
      row.entry_date > range.start && row.entry_date <= shiftDate(range.end, 1) &&
      count(row.mtd_membership_actual) != null).sort((a, b) => b.entry_date.localeCompare(a.entry_date))[0]
    const membershipGrowth = startingMembers != null && closing ? {
      startingMembers, net: count(closing.mtd_membership_actual) - startingMembers,
      start: range.start, through: shiftDate(closing.entry_date, -1),
    } : null
    return { ...site, parts, membershipGrowth, showFinancialCutoff: includeProvisional, financialThrough, provisionalFinancial, unclassifiedSold, reviews, reviewThrough: latestEntry?.[0],
      members: count(memberEntry?.mtd_membership_actual), membersThrough: usesBudgetMtd ? activityThrough : balance?.[0],
      rating: ratingEntry?.current_rating === '' ? null : ratingEntry?.current_rating ?? null }
  })
}

export function summarizeSitePerformance(sites) {
  const values = {}, coverage = {}
  const expected = sites.reduce((total, site) => total + site.expected, 0)
  for (const key of metrics) {
    const parts = sites.flatMap(site => site.parts[key])
    const actual = parts.map(part => part.value)
    const days = parts.reduce((total, part) => total + (Date.parse(part.end) - Date.parse(part.start)) / 86400000 + 1, 0)
    coverage[key] = { days, expected, sources: [...new Set(parts.map(part => part.source))] }
    if (key in ratios) {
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
  values.rpc = values.tw > 0 && values.revenue != null && sites.every(site =>
    coveredDates(site.parts.revenue) === coveredDates(site.parts.tw)) ? values.revenue / values.tw : null
  coverage.rpc = { ...coverage.revenue, sources: [...new Set([...coverage.revenue.sources, ...coverage.tw.sources])] }
  const matchedWashes = sites.filter(site => site.parts.tw.length &&
    coveredDates(site.parts.tw) === coveredDates(site.parts.mw))
  const retail = matchedWashes.map(site => ({
    site, value: sum(site.parts.tw.map(part => part.value)) - sum(site.parts.mw.map(part => part.value)),
  })).filter(row => row.value >= 0)
  values.retailWashes = sum(retail.map(row => row.value))
  coverage.retailWashes = {
    days: retail.reduce((total, { site }) => total + coveredDates(site.parts.tw).split(',').length, 0),
    expected, sources: [...new Set(retail.flatMap(({ site }) => [...site.parts.tw, ...site.parts.mw].map(part => part.source)))],
  }

  const growth = sites.map(site => site.membershipGrowth)
  const first = growth[0]
  if (first && growth.every(row => row?.through === first.through && row.start === first.start)) {
    const days = (Date.parse(first.through) - Date.parse(first.start)) / 86400000 + 1
    const net = sum(growth.map(row => row.net))
    const startingMembers = sum(growth.map(row => row.startingMembers))
    values.netNewDaily = net / days
    values.memberGrowthPct = startingMembers > 0 ? net / startingMembers : null
    values.growthThrough = first.through
    for (const key of ['netNewDaily', 'memberGrowthPct']) {
      coverage[key] = { days: days * sites.length, expected, sources: ['Budget Tracker'] }
    }
  }
  values.target = sum(sites.map(site => site.target).filter(value => value != null))
  const targetsComplete = sites.every(site => site.targetComplete)
  coverage.target = { days: sites.reduce((n, site) => n + site.targets.length, 0), expected, sources: ['Budget Tracker'] }
  coverage.comparison = { ...coverage.revenue, days: Math.min(coverage.revenue.days, coverage.target.days) }
  values.comparison = targetsComplete && coverage.revenue.days === expected && values.target > 0
    ? (values.revenue - values.target) / values.target : null
  values.gr = sum(sites.map(site => site.reviews).filter(value => value != null))
  return { ...values, coverage }
}

export function checkpointInputs(checkpoints, locations, start, end) {
  const selected = completedCheckpointParts(checkpoints, locations, start, end, metrics, posValues)
  return new Map([...selected].map(([id, parts]) => [id, Object.fromEntries(
    Object.entries(parts).map(([key, [segment]]) => {
      const contiguous = []
      let next = segment.start
      for (const part of segment.data) {
        if (part.start !== next) break
        contiguous.push(part)
        next = shiftDate(part.end, 1)
      }
      const amounts = contiguous.map(part => part.value)
      const value = key in ratios
        ? [sum(amounts.map(pair => pair[0])), sum(amounts.map(pair => pair[1]))]
        : sum(amounts)
      return [key, { value, through: contiguous.at(-1).end, source: contiguous[0].source }]
    })
  )]))
}

export function applyDashboardCheckpoints(rows, checkpoints) {
  const fieldNames = { tw: 'total_washes', mw: 'member_washes', ms: 'memberships_sold', opp: 'opportunities' }
  const result = rows.map(row => {
    const selected = checkpoints.get(row.location_id)
    if (!selected) return row
    const remaining = { ...row, skipConversion: !!selected.conversion, skipPmix: !!selected.p_mix,
      mtdOriginalSales: row.memberships_sold, mtdOriginalOpportunities: row.opportunities }
    for (const [key, field] of Object.entries(fieldNames)) {
      if (selected[key]) remaining[field] = null
    }
    return remaining
  })
  for (const [location_id, selected] of checkpoints) {
    result.push({ location_id, checkpoint: true, checkpointConversion: selected.conversion?.value,
      checkpointPmix: selected.p_mix?.value, skipConversion: true, skipPmix: true,
      ...Object.fromEntries(Object.entries(fieldNames).map(([key, field]) => [field, selected[key]?.value])) })
  }
  return result
}
