import { reportThresholdStatus } from './metricColors.js'
import { budgetMonthStart, revenueMonthStart, shiftDate } from './budgetRevenue.js'
import { scoreBudgetLocations } from './budgetScoring.js'
import { reportedRevenuePace } from './budgetRevenueReporting.js'
import { yesterdayMetrics, mtdMetrics, membershipStatus, membershipPace, toDateStr } from './budgetMath.js'
import { reportCash, reportMetricFormatting } from './budgetReportFormatting.js'
import { commonReportingToday } from './budgetPerformanceSource.js'
import { revenueDisplayPlan } from './budgetDisplay.js'

// Report filters are business dates. Budget entries are keyed by the following morning.
// A range that runs past the last completed business date is reported through that date.
export function budgetReportPeriod(range, today = toDateStr(new Date())) {
  const completed = shiftDate(today, -1)
  const future = !range || range.end > completed
  const businessDate = future ? completed : range.end
  const reportingDate = shiftDate(businessDate, 1)
  const month = revenueMonthStart(businessDate)
  const supported = reportingDate <= today && budgetMonthStart(reportingDate) === month
    && (!range || (range.start === month && !['today', 'yesterday'].includes(range.preset) && (future || range.preset !== 'custom')))
  return { reportingDate, businessDate, supported }
}

// completedThrough: latest completed official (DVT) business date, when DVT is the source.
export function completedBudgetReportPeriod(range, locations, now = new Date(), completedThrough = null) {
  let today = commonReportingToday(locations, now)
  if (completedThrough && completedThrough < shiftDate(today, -1)) today = shiftDate(completedThrough, 1)
  const period = budgetReportPeriod(range, today)
  if (completedThrough && range?.start === revenueMonthStart(period.businessDate)
      && !['today', 'yesterday'].includes(range.preset)) {
    return budgetReportPeriod({ ...range, preset: 'month_to_date' }, today)
  }
  return period
}

export function buildBudgetReportRows({ locations, targets, entries: dailyEntries, balances: startingBalances, dailyGoals, financialMtd, financialDaily }, reportingDate) {
  const month = budgetMonthStart(reportingDate)
  const entries = dailyEntries.filter(e => e.entry_date >= month && e.entry_date <= reportingDate)
  const scoring = scoreBudgetLocations({ locations, targets, entries, balances: startingBalances, dailyGoals, financialMtd, financialDaily }, reportingDate)
  return scoring.rows.map(scoringResult => {
    const loc = scoringResult.loc
    const target = scoringResult.target
    const entry  = entries.filter(e => e.location_id === loc.id).sort((a, b) => b.entry_date.localeCompare(a.entry_date))[0]
    const yst    = yesterdayMetrics(entry, loc)
    const mtd    = mtdMetrics(entry, loc)
    const day = financialDaily?.get(loc.id)
    if (day?.conversion) {
      const [sales, opportunities] = day.conversion.value
      yst.conversion = opportunities > 0 ? sales / opportunities : null
    }
    if (day?.p_mix) {
      const [premium, sales] = day.p_mix.value
      yst.pmix = sales > 0 ? premium / sales : null
    }
    const official = scoringResult.financialInputs
    if (official?.conversion) {
      const [sales, opportunities] = official.conversion.value
      mtd.conversion = opportunities > 0 ? sales / opportunities : null
    }
    if (official?.p_mix) {
      const [premium, sales] = official.p_mix.value
      mtd.pmix = sales > 0 ? premium / sales : sales === 0 ? 0 : null
    }
    const revenue = scoringResult.revenueResult
    const historicalRevenue = scoringResult.historicalRevenue
    const rev    = reportedRevenuePace(revenue, historicalRevenue, target?.revenue_goal, reportingDate, dailyGoals, loc.id)
    const mem    = membershipStatus(official?.dvt ? official.dvt.members.value : entry?.mtd_membership_actual, target?.membership_goal, reportingDate)
    const memPace = official?.dvt
      ? membershipPace(official.dvt.members.value, official.dvt.nm.opening, target?.membership_daily_growth, reportingDate)
      : membershipPace(entry?.mtd_membership_actual, target?.starting_members, target?.membership_daily_growth, reportingDate)
    const plan = revenueDisplayPlan(revenue, historicalRevenue, target?.revenue_goal, reportingDate, dailyGoals, loc.id)
    const formatting = reportMetricFormatting(entry, target, loc, reportingDate, plan, rev.reported)
    if (official?.conversion || official?.p_mix) {
      if (!formatting.mtdAvailable) {
        if (!official.conversion) mtd.conversion = null
        if (!official.p_mix) mtd.pmix = null
      }
      formatting.mtdAvailable = true
      if (official.conversion) formatting.mtdConversion = reportThresholdStatus(
        mtd.conversion, 'conv_yellow', loc.metric_thresholds, official.conversion.complete !== false && official.conversion.through === shiftDate(reportingDate, -1))
      if (official.p_mix) formatting.mtdPmix = reportThresholdStatus(
        mtd.pmix, 'pmix_green', loc.metric_thresholds, official.p_mix.complete !== false && official.p_mix.through === shiftDate(reportingDate, -1))
    }
    if (day?.conversion || day?.p_mix) {
      if (!formatting.yesterdayAvailable) {
        if (!day.conversion) yst.conversion = null
        if (!day.p_mix) yst.pmix = null
      }
      formatting.yesterdayAvailable = true
      if (day.conversion) formatting.yesterdayConversion = reportThresholdStatus(yst.conversion, 'conv_yellow', loc.metric_thresholds, day.conversion.complete)
      if (day.p_mix) formatting.yesterdayPmix = reportThresholdStatus(yst.pmix, 'pmix_green', loc.metric_thresholds, day.p_mix.complete)
    }
    if (official?.dvt) {
      mtd.conversion = official.dvt.conversion.value
      mtd.plansSold = official.dvt.ms.value
      mtd.pmix = official.dvt.p_mix.value
      formatting.mtdPmix = reportThresholdStatus(mtd.pmix, 'pmix_green', loc.metric_thresholds, official.dvt.p_mix.status === 'complete')
      formatting.membershipOnTrack = official.dvt.nm.status !== 'complete' ? null
        : membershipPace(official.dvt.members.value, official.dvt.nm.opening, target?.membership_daily_growth, reportingDate).onTrack
      formatting.mtdAvailable = true
      formatting.mtdConversion = reportThresholdStatus(mtd.conversion, 'conv_yellow', loc.metric_thresholds, official.dvt.conversion.status === 'complete')
    }
    if (day?.dvt) {
      yst.conversion = day.dvt.conversion.value
      yst.pmix = day.dvt.p_mix.value
      formatting.yesterdayPmix = reportThresholdStatus(yst.pmix, 'pmix_green', loc.metric_thresholds, day.dvt.p_mix.status === 'complete')
      formatting.yesterdayAvailable = true
      formatting.yesterdayConversion = reportThresholdStatus(yst.conversion, 'conv_yellow', loc.metric_thresholds, day.dvt.conversion.status === 'complete')
    }
    const cash = reportCash(entry, reportingDate)
    // Other metrics can fall back to an older entry. Attribution belongs to this morning only.
    const completedBy = entry?.entry_date === reportingDate ? entry.completed_by_name : null
    return { loc, target, entry, completedBy, official: official?.dvt, yst, mtd, rev, mem, memPace, score: scoringResult.score, rank: scoringResult.rank, scoringResult, revenue, historicalRevenue, plan, formatting, cash }
  })
}
