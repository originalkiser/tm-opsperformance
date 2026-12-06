import { revenueCents, revenueMonthStart, shiftDate, usesReportedMtd } from './budgetRevenue.js'
import { isDrbLocation } from './dailyPosImport.js'
import { currentProvisionalCheckpoints } from './posMtd.js'
import { posMetric } from './posPerformance.js'

const validCents = value => Number.isSafeInteger(value) && value >= 0
export const revenuePartDays = ({ start, end }) => (Date.parse(end) - Date.parse(start)) / 86400000 + 1

// Work in cents and in explicit coverage intervals. Cumulative values are
// indivisible: never add daily rows from inside an already selected interval.
export function selectFinancialRevenue({ location, range, checkpoints = [], records = [], entries = [],
  budgetSnapshot, includeProvisional = false, useBudgetMtd = false }) {
  const { start, end } = range
  if (!start || !end || end < start) return []
  const system = isDrbLocation(location) ? 'DRB' : 'Micrologic'
  const sameSite = row => row.location_id === location.id && (!row.system || row.system === system)
  const eligible = checkpoints.filter(row => sameSite(row) && row.period_end >= start && row.period_end <= end &&
    validCents(posMetric(row, 'total')))
  const pending = includeProvisional ? new Set(currentProvisionalCheckpoints(eligible)) : new Set()
  const pos = new Map()
  const monthly = new Map()
  const official = row => row.status === 'completed' || row.status === 'daily'
  for (const row of eligible.filter(row => official(row) || pending.has(row)).sort((a, b) =>
    a.period_end.localeCompare(b.period_end) || a.batch_id - b.batch_id || Number(official(a)) - Number(official(b)))) {
    if (row.period_kind === 'daily') {
      pos.set(row.period_end, { value: posMetric(row, 'total'), status: row.status })
    } else if (row.month_start >= start) {
      monthly.set(row.month_start, row)
    }
  }
  const daily = new Map()
  for (const row of records.filter(sameSite)) {
    const previous = daily.get(row.business_date)
    if (!previous || row.revision > previous.revision) daily.set(row.business_date, row)
  }
  for (const [date, row] of daily) {
    const value = row.document ? posMetric(row, 'total') : row.total_cents
    // A confirmed daily financial checkpoint can supersede a saved daily row.
    if (date >= start && date <= end && validCents(value) && (!pos.has(date) || pos.get(date).status === 'provisional')) {
      pos.set(date, { value, status: 'daily' })
    }
  }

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

  const parts = []
  for (let date = start; date <= end; date = shiftDate(date, 1)) {
    const checkpoint = monthly.get(date)
    if (checkpoint) {
      parts.push({ start: date, end: checkpoint.period_end, value: posMetric(checkpoint, 'total'),
        source: system + ' financial MTD' + (checkpoint.status === 'provisional' ? ' (provisional)' : '') })
      date = checkpoint.period_end
      continue
    }
    const budget = manualMtd.get(date)
    if (budget && ![...pos.keys()].some(day => day >= date && day <= budget.end)) {
      parts.push(budget)
      date = budget.end
      continue
    }
    const imported = pos.get(date)
    const value = imported?.value ?? manual.get(date)
    if (validCents(value)) parts.push({ start: date, end: date, value,
      source: imported ? (system === 'DRB' ? 'DRB GSR' : 'Micrologic daily financial') +
        (imported.status === 'provisional' ? ' (provisional)' : '') : 'Budget Tracker' })
  }
  return parts
}

export function summarizeFinancialRevenue(parts, expected) {
  return {
    revenue: parts.length ? parts.reduce((total, part) => total + part.value, 0) / 100 : null,
    coverage: { days: parts.reduce((total, part) => total + revenuePartDays(part), 0), expected,
      sources: [...new Set(parts.map(part => part.source))] },
  }
}
