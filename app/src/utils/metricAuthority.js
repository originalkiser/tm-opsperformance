import { isDrbLocation } from './dailyPosImport.js'
import { currentProvisionalCheckpoints } from './posMtd.js'
import { shiftDate } from './budgetRevenue.js'

export const periodDays = ({ start, end }) => (Date.parse(end) - Date.parse(start)) / 86400000 + 1

// The metric reader returns undefined for absent data and null for an
// authoritative but unresolved metric. Neither is a numeric zero.
export function selectMetricParts({ location, range, checkpoints = [], records = [], includeProvisional = false,
  read, budget = new Map(), logs = new Map(), budgetSnapshots = new Map(), dailySource, budgetDailyWithoutPos = true }) {
  const { start, end } = range
  if (!start || !end || end < start) return []
  const system = isDrbLocation(location) ? 'DRB' : 'Micrologic'
  const sameSite = row => row.location_id === location.id && (!row.system || row.system === system)
  const eligible = checkpoints.filter(row => sameSite(row) && row.period_end >= start && row.period_end <= end && read(row) !== undefined)
  const pending = includeProvisional ? new Set(currentProvisionalCheckpoints(eligible)) : new Set()
  const daily = new Map(), cumulative = new Map()
  const official = row => row.status === 'completed' || row.status === 'daily'
  for (const row of eligible.filter(row => official(row) || pending.has(row)).sort((a, b) =>
    a.period_end.localeCompare(b.period_end) || a.batch_id - b.batch_id || Number(official(a)) - Number(official(b)))) {
    const value = read(row)
    const provisional = row.status === 'provisional' ? ' (provisional)' : ''
    if (row.period_kind === 'daily') {
      daily.set(row.period_end, { value, provisional, source: (system === 'DRB' ? 'DRB GSR' : 'Micrologic daily financial') + provisional })
    } else if (row.month_start >= start) {
      cumulative.set(row.month_start, { start: row.month_start, end: row.period_end, value, source: system + ' financial MTD' + provisional })
    }
  }

  const latest = new Map()
  for (const row of records.filter(sameSite)) {
    const previous = latest.get(row.business_date)
    if (!previous || row.revision > previous.revision) latest.set(row.business_date, row)
  }
  for (const [date, row] of latest) {
    if (date < start || date > end) continue
    const value = read(row)
    if (value !== undefined && (!daily.has(date) || daily.get(date).provisional)) {
      daily.set(date, { value, source: dailySource?.(system) ?? (system === 'DRB' ? 'DRB GSR' : row.system ? 'Micrologic daily financial' : 'POS') })
    }
  }

  const allowBudgetDaily = budgetDailyWithoutPos || daily.size > 0 || cumulative.size > 0
  const parts = []
  for (let date = start; date <= end; date = shiftDate(date, 1)) {
    const manual = budgetSnapshots.get(date)
    const usableSnapshot = manual && manual.end <= end &&
      ![...daily.keys()].some(day => day >= date && day <= manual.end) &&
      ![...cumulative.values()].some(part => part.start <= manual.end && part.end >= date)
    const snapshot = cumulative.get(date) ?? (usableSnapshot ? manual : null)
    if (snapshot) {
      if (snapshot.value !== null) parts.push(snapshot)
      else parts.unresolved = true
      date = snapshot.end
      continue
    }
    const imported = daily.get(date)
    const value = imported ? imported.value : (allowBudgetDaily ? budget.get(date) : undefined) ?? logs.get(date)
    if (imported && value === null) parts.unresolved = true
    if (value != null) parts.push({ start: date, end: date, value,
      source: imported?.source ?? (allowBudgetDaily && budget.has(date) ? 'Budget Tracker' : 'Daily Log') })
  }
  return parts
}
