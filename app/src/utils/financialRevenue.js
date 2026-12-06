import { revenueCents, revenueMonthStart, shiftDate, usesReportedMtd } from './budgetRevenue.js'
import { periodDays, selectMetricParts } from './metricAuthority.js'
import { posMetric } from './posPerformance.js'

const validCents = value => Number.isSafeInteger(value) && value >= 0
export const revenuePartDays = periodDays

// Work in cents and in explicit coverage intervals. Cumulative values are
// indivisible: never add daily rows from inside an already selected interval.
export function selectFinancialRevenue({ location, range, checkpoints = [], records = [], entries = [],
  budgetSnapshot, includeProvisional = false, useBudgetMtd = false }) {
  const { start, end } = range
  if (!start || !end || end < start) return []
  const manual = new Map()
  const manualMtd = new Map()
  for (const row of entries) {
    if (row.location_id !== location.id) continue
    const day = shiftDate(row.entry_date, -1)
    if (day < start || day > end) continue
    manual.set(day, revenueCents(row.yesterday_total_revenue))
    const amount = revenueCents(row.mtd_revenue_actual)
    const month = revenueMonthStart(day)
    if (useBudgetMtd && location.show_budget_tracking && usesReportedMtd(row.entry_date) && amount != null && (!manualMtd.has(month) || day >= manualMtd.get(month).end)) {
      manualMtd.set(month, { start: month, end: day, value: amount, source: 'Budget Tracker MTD' })
    }
  }
  if (budgetSnapshot && location.show_budget_tracking && useBudgetMtd) {
    const { amount, throughDate, source } = budgetSnapshot
    const value = revenueCents(amount)
    if (['reported MTD', 'verified balance', 'automatic'].includes(source) &&
      throughDate >= start && throughDate <= end && value != null) {
      const month = revenueMonthStart(throughDate)
      if (!manualMtd.has(month) || manualMtd.get(month).end <= throughDate) {
        manualMtd.set(month, { start: month, end: throughDate, value, source: 'Budget Tracker MTD' })
      }
    }
  }

  return selectMetricParts({ location, range, checkpoints, records, includeProvisional,
    budget: manual, budgetSnapshots: manualMtd, dailySource: location => location === 'DRB' ? 'DRB GSR' : 'Micrologic daily financial',
    read: row => {
      const value = row.document ? posMetric(row, 'total') : row.total_cents
      return validCents(value) ? value : undefined
    },
  })
}

export function summarizeFinancialRevenue(parts, expected) {
  return {
    revenue: parts.length ? parts.reduce((total, part) => total + part.value, 0) / 100 : null,
    coverage: { days: parts.reduce((total, part) => total + revenuePartDays(part), 0), expected,
      sources: [...new Set(parts.map(part => part.source))] },
  }
}
