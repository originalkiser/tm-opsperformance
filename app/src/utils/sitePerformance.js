import { completedCheckpointParts } from './posMtd.js'
import { selectMetricParts } from './metricAuthority.js'
import { selectFinancialRevenue, revenuePartDays } from './financialRevenue.js'
import { isDrbLocation } from './dailyPosImport.js'
import { revenueMonthStart, shiftDate } from './budgetRevenue.js'
import { budgetPerformanceRow } from './budgetPerformanceSource.js'
import { toDayTotals } from './insightsHelpers.js'
import { membershipTiers, validCount } from './dailyLogCounts.js'
import { buildPosPerformance, posMetric, posRatioInputs } from './posPerformance.js'

const posCounts = { tw: 'washes', mw: 'redemptions', ms: 'memberships', opp: 'opportunities', basic: 'basicSold', good: 'goodSold', better: 'betterSold', best: 'bestSold' }
const posMoney = { revenue: 'total', retailRevenue: 'retail', memberRevenue: 'member' }
const ratios = { p_mix: 'soldMix', conversion: 'conversion', retailMix: 'retailMix', redeemMix: 'redeemMix' }
const metrics = [...Object.keys(posCounts), ...Object.keys(posMoney), ...Object.keys(ratios)]
const activityMetrics = metrics.filter(key => key !== 'revenue')
const money = new Set(Object.keys(posMoney))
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
    basic: count(row.basic), good: count(row.good), better: count(row.better), best: count(row.best),
    opp: count(row.opportunities), p_mix: [row.better + row.best, row.memberships_sold],
    conversion: [row.memberships_sold, count(row.opportunities)],
  }
}

function budgetValues(entry, prefix, date, location) {
  const values = fallbackCounts(budgetPerformanceRow(entry, prefix, date, location))
  const tw = count(entry?.[prefix + '_washes']), mw = count(entry?.[prefix + '_redemptions'])
  if (tw != null && mw != null && mw <= tw) return { ...values, tw, mw }
  return values
}

const usable = value => Array.isArray(value)
  ? value.every(Number.isSafeInteger) && (value[1] > 0 || value[0] === 0)
  : Number.isSafeInteger(value)

export function buildSitePerformance({ locations, range, records, goals, entries, logs, budgetRows, budgetMode, checkpoints = [], includeProvisional = false, membershipEntries = [], openingMemberships = [], revenueRecords }) {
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
    const budget = budgetRows.find(row => row.loc.id === location.id)
    const drb = isDrbLocation(location)
    const usesBudget = !drb && budgetMode && location.show_budget_tracking && !location.exclude_from_reporting
    const usesBudgetMtd = usesBudget && budgetMode === 'mtd'
    const logDays = new Map(daily.filter(row => row.location_id === location.id).map(row => [row.log_date, row]))
    const entryDays = new Map()
    for (const entry of entries.filter(row => row.location_id === location.id)) {
      const date = shiftDate(entry.entry_date, -1)
      if (date >= range.start && date <= range.end) entryDays.set(date, entry)
    }

    const activityThrough = budget?.entry && shiftDate(budget.entry.entry_date, -1)
    const snapshot = budgetValues(budget?.entry, 'mtd', activityThrough, location)
    const manualByMetric = Object.fromEntries(activityMetrics.map(key => [key, new Map()]))
    const logByMetric = Object.fromEntries(activityMetrics.map(key => [key, new Map()]))
    for (let date = range.start; date <= range.end; date = shiftDate(date, 1)) {
      const entry = entryDays.get(date)
      const manual = budgetValues(entry, 'yesterday', date, location)
      const log = fallbackCounts(logDays.get(date))
      const present = logFields.get(location.id + ':' + date)
      if (present) {
        const tiers = membershipTiers.some(field => present.has(field))
        if (!present.has('total_washes')) log.tw = null
        if (!present.has('member_washes')) log.mw = null
        if (!tiers && !present.has('memberships_sold')) log.ms = null
        for (const tier of membershipTiers) if (!present.has(tier)) log[tier] = null
        if (!(tiers && log.tw != null && log.mw != null) && !present.has('opportunities')) log.opp = null
        if (!present.has('better') && !present.has('best')) log.p_mix = null
        if (log.ms == null || log.opp == null) log.conversion = null
      }
      for (const key of activityMetrics) {
        // DRB site membership and conversion never use an attribution export
        // or a fallback count as the authoritative GSR numerator.
        if (drb) continue
        if (usable(manual[key])) manualByMetric[key].set(date, manual[key])
        if (!usesBudget && usable(log[key])) logByMetric[key].set(date, log[key])
      }
    }
    const valuesByRecord = new Map()
    const readValues = record => {
      if (!valuesByRecord.has(record)) valuesByRecord.set(record, posValues(record))
      return valuesByRecord.get(record)
    }
    const parts = Object.fromEntries(activityMetrics.map(key => {
      const budgetSnapshots = new Map()
      if (!drb && usable(snapshot[key]) && activityThrough >= range.start && activityThrough <= range.end &&
        range.start === revenueMonthStart(activityThrough) &&
        (usesBudgetMtd || range.preset !== 'custom' && activityThrough > range.start)) {
        budgetSnapshots.set(range.start, { start: range.start, end: activityThrough, value: snapshot[key], source: 'Budget Tracker' })
      }
      return [key, selectMetricParts({
        location, range, checkpoints, records: site.records, includeProvisional,
        budget: manualByMetric[key], logs: logByMetric[key], budgetSnapshots, budgetDailyWithoutPos: !usesBudgetMtd,
        read: record => {
          if (drb && record.business_date && record.validation !== 'validated') return undefined
          const value = readValues(record)[key]
          if (value !== undefined) return value
          // An explicitly unclassified imported population cannot acquire a
          // premium mix from a manual entry for that same period.
          const classified = { p_mix: 'unclassifiedSold', redeemMix: 'unclassifiedRedeemed' }[key]
          return classified && posMetric(record, classified) > 0 ? null : undefined
        },
      })]
    }))
    parts.revenue = selectFinancialRevenue({
      location, range, records: revenueRecords ?? records, checkpoints, includeProvisional,
      entries: membershipEntries.length ? membershipEntries : entries,
      budgetSnapshot: budget?.rev.reported, useBudgetMtd: budgetMode === 'mtd',
    })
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

// Checkpoints can cover several days while their counterpart consists of daily
// records. Compare only contiguous blocks with the same start and end.
function matchedParts(left, right, valid = () => true) {
  const byDate = (a, b) => a.start.localeCompare(b.start)
  left = [...left].sort(byDate)
  right = [...right].sort(byDate)
  const pairs = []
  let i = 0, j = 0
  while (i < left.length && j < right.length) {
    if (left[i].start < right[j].start) { i++; continue }
    if (right[j].start < left[i].start) { j++; continue }
    const start = left[i].start
    let a = i, b = j
    while (left[a].end !== right[b].end) {
      if (left[a].end < right[b].end) {
        if (left[a + 1]?.start !== shiftDate(left[a].end, 1)) break
        a++
      } else {
        if (right[b + 1]?.start !== shiftDate(right[b].end, 1)) break
        b++
      }
    }
    if (left[a].end !== right[b].end) {
      if (left[a].end < right[b].end) i = a + 1
      else j = b + 1
      continue
    }
    const x = left.slice(i, a + 1), y = right.slice(j, b + 1)
    const first = sum(x.map(part => part.value)), second = sum(y.map(part => part.value))
    if (valid(first, second)) pairs.push({ first, second, start, end: left[a].end, parts: [...x, ...y] })
    i = a + 1
    j = b + 1
  }
  return pairs
}

const periodDays = revenuePartDays

export function summarizeSitePerformance(sites, { partialMembership = false } = {}) {
  const values = {}, coverage = {}
  const expected = sites.reduce((total, site) => total + site.expected, 0)
  for (const key of metrics) {
    const parts = sites.flatMap(site => site.parts[key])
    const actual = parts.map(part => part.value)
    const days = parts.reduce((total, part) => total + periodDays(part), 0)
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
  }).sort().join(',')
  values.rpc = values.tw > 0 && values.revenue != null && sites.every(site =>
    coveredDates(site.parts.revenue) === coveredDates(site.parts.tw)) ? values.revenue / values.tw : null
  coverage.rpc = { ...coverage.revenue, sources: [...new Set([...coverage.revenue.sources, ...coverage.tw.sources])] }
  const matched = (left, right, valid = () => true) => sites.flatMap(site => matchedParts(site.parts[left], site.parts[right], valid))
  const pairedCoverage = pairs => ({
    days: pairs.reduce((total, pair) => total + periodDays(pair), 0), expected,
    sources: [...new Set(pairs.flatMap(pair => pair.parts.map(part => part.source)))],
  })
  const washes = matched('tw', 'mw', (total, member) => total >= member)
  values.retailWashes = sum(washes.map(pair => pair.first - pair.second))
  const totalWashes = sum(washes.map(pair => pair.first))
  values.penetration = totalWashes > 0 ? sum(washes.map(pair => pair.second)) / totalWashes : null
  coverage.retailWashes = coverage.penetration = pairedCoverage(washes)
  const growth = sites.map(site => site.membershipGrowth)
  const first = growth[0]
  const knownGrowth = partialMembership ? growth.filter(Boolean)
    : first && growth.every(row => row?.through === first.through && row.start === first.start) ? growth : []
  if (knownGrowth.length) {
    const days = knownGrowth.reduce((total, row) => total + periodDays({ start: row.start, end: row.through }), 0)
    const net = sum(knownGrowth.map(row => row.net))
    const startingMembers = sum(knownGrowth.map(row => row.startingMembers))
    values.netNewDaily = sum(knownGrowth.map(row => row.net / periodDays({ start: row.start, end: row.through })))
    values.memberGrowthPct = startingMembers > 0 ? net / startingMembers : null
    values.growthThrough = partialMembership ? null : first.through
    for (const key of ['netNewDaily', 'memberGrowthPct']) {
      coverage[key] = { days, expected, sources: ['Budget Tracker'] }
    }
  }
  values.target = sum(sites.map(site => site.target).filter(value => value != null))
  const targetsComplete = sites.every(site => site.targetComplete)
  coverage.target = { days: sites.reduce((n, site) => n + site.targets.length, 0), expected, sources: ['Budget Tracker'] }
  coverage.comparison = { ...coverage.revenue, days: Math.min(coverage.revenue.days, coverage.target.days) }
  values.comparison = targetsComplete && coverage.revenue.days === expected && values.target > 0
    ? (values.revenue - values.target) / values.target : null
  const plan = sites.flatMap(site => matchedParts(site.parts.revenue, site.targetParts ?? []))
  const matchedGoal = sum(plan.map(pair => pair.second))
  values.availablePlanComparison = matchedGoal > 0 ? (sum(plan.map(pair => pair.first)) / 100 - matchedGoal) / matchedGoal : null
  coverage.availablePlanComparison = pairedCoverage(plan)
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

export function siteActivityRows(sites, { includeReviews = true } = {}) {
  const fields = { tw: 'total_washes', mw: 'member_washes', ms: 'memberships_sold', opp: 'opportunities',
    basic: 'basic', good: 'good', better: 'better', best: 'best', conversion: 'checkpointConversion', p_mix: 'checkpointPmix' }
  return sites.flatMap(site => {
    const rows = new Map()
    for (const [metric, field] of Object.entries(fields)) {
      for (const part of site.parts[metric]) {
        const key = part.start + ':' + part.end
        if (!rows.has(key)) rows.set(key, { location_id: site.location.id, log_date: part.end,
          time_slot: '23:59:00', skipConversion: true, skipPmix: true })
        rows.get(key)[field] = part.value
      }
    }
    const result = [...rows.values()]
    const reviewDate = site.reviewThrough || site.parts.tw.at(-1)?.end || site.parts.ms.at(-1)?.end
    if (includeReviews && site.reviews != null && reviewDate) {
      const existing = result.find(row => row.log_date === reviewDate)
      if (existing) existing.google_reviews = site.reviews
      else result.push({ location_id: site.location.id, log_date: reviewDate,
        time_slot: '23:59:00', google_reviews: site.reviews, skipConversion: true, skipPmix: true })
    }
    return result
  })
}

// Existing score weights and readiness rules consume the selected financial
// inputs. Preserve the Budget calculation when there is no imported evidence.
export function selectedFinancialInputs(sites) {
  return new Map(sites.map(site => [site.location.id, Object.fromEntries(
    Object.entries(site.parts).flatMap(([key, parts]) => {
      if (!parts.some(part => !/Budget Tracker|Daily Log/.test(part.source))) {
        return parts.unresolved && key in ratios ? [[key, { value: [0, 0], complete: false, source: 'Unresolved POS data' }]] : []
      }
      const value = key in ratios ? [sum(parts.map(part => part.value[0])), sum(parts.map(part => part.value[1]))]
        : sum(parts.map(part => part.value))
      const through = parts.map(part => part.end).sort().at(-1)
      const complete = parts.reduce((n, part) => n + periodDays(part), 0) === site.expected
      return [[key, { value, through, complete, source: [...new Set(parts.map(part => part.source))].join(', ') }]]
    }),
  )]))
}
