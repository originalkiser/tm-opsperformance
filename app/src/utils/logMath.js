import { dailyNetMembers, plansLost, membershipSnapshot } from './dailyMemberships.js'
import { runningDailyCounts } from './dailyLogCounts.js'
export { chronoCompare } from './dailyLogCounts.js'
const toInt = (v) => Math.max(0, parseInt(v) || 0)

const FIELDS = [
  'total_washes', 'member_washes',
  'basic', 'good', 'better', 'best', 'net_members',
]
const cumulativeFields = FIELDS.filter(field => field !== 'net_members')

/**
 * Returns the latest time-slot row that has any data entered for a shop day.
 * Cumulative values grow through the day, so the latest filled-in time slot
 * always holds the highest (most complete) totals — this is the day total.
 */
export function shopTotals(rows, formula = 'detailed') {
  if (!rows || !rows.length) return null
  const latest = membershipSnapshot(rows)
  const net = dailyNetMembers(rows, formula)
  if (net === null) return latest ?? null
  return { ...(latest || rows[0]), net_members: net }
}

/**
 * Takes ALL rows for a shop-day (any employee mix).
 * Sorts chronologically, then diffs each row against the PREVIOUS row
 * (regardless of who entered it), attributing each delta to that row's employee.
 *
 * Employee names are matched case-insensitively — "Chris", "chris", and "CHRIS"
 * all accumulate into a single entry keyed by the first-seen capitalization.
 */
export function employeeDeltasByDay(allDayRows) {
  const sorted = [...runningDailyCounts(allDayRows, cumulativeFields)].map(([row, counts]) => ({ ...row, ...counts }))
  const result    = {}   // lowercase key → accumulated deltas
  const canonical = {}   // lowercase key → first-seen display name

  sorted.forEach((row, idx) => {
    const raw = row.employee_name?.trim()
    if (!raw) return
    const key = raw.toLowerCase()
    if (!canonical[key]) canonical[key] = raw

    const prev = sorted[idx - 1]
    if (!result[key]) {
      result[key] = FIELDS.reduce((a, f) => ({ ...a, [f]: 0 }), {})
    }
    FIELDS.forEach(f => {
      if (f === 'net_members' && plansLost(allDayRows) !== null) { result[key][f] = null; return }
      const curr  = toInt(row[f])
      const prior = prev ? toInt(prev[f]) : 0
      result[key][f] += Math.max(0, curr - prior)
    })
  })

  // Re-key by canonical (first-seen) display name
  return Object.fromEntries(
    Object.entries(result).map(([key, data]) => [canonical[key], data])
  )
}

/**
 * Takes ALL rows for a shop-day, sorted chronologically, and diffs each row
 * against the PREVIOUS row (regardless of employee) to get what actually
 * happened during that time slot's hour — rows are cumulative running totals,
 * so this is the only correct way to get an hourly figure.
 */
export function hourlyDeltasByDay(allDayRows) {
  const sorted = [...runningDailyCounts(allDayRows)].map(([row, counts]) => ({ ...row, ...counts }))
  return sorted.map((row, idx) => {
    const prev = sorted[idx - 1]
    const delta = (f) => Math.max(0, toInt(row[f]) - (prev ? toInt(prev[f]) : 0))
    return {
      time_slot:     row.time_slot,
      // A handoff at 08:15 and the 09:00 closing reading both belong to 08:00–09:00.
      hourEnding: Number(row.time_slot.slice(0, 2)) + (Number(row.time_slot.slice(3, 5)) ? 1 : 0),
      total_washes:  delta('total_washes'),
      member_washes: delta('member_washes'),
      basic:         delta('basic'),
      good:          delta('good'),
      better:        delta('better'),
      best:          delta('best'),
    }
  })
}
