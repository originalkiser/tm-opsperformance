import { membershipTiers, runningDailyCounts, validCount, hasCount } from './dailyLogCounts.js'

const fields = ['total_washes', 'member_washes', ...membershipTiers]
const sales = counts => membershipTiers.reduce((sum, key) => sum + counts[key], 0)
const opportunities = (counts, formula) => counts.total_washes - counts.member_washes +
  (formula === 'simple' ? 0 : sales(counts))

// Work from the same carried-forward counters as the employee rollup.
export function checkpointChanges(rows) {
  let previous = Object.fromEntries(fields.map(key => [key, 0]))
  const result = new Map()
  for (const [row, current] of runningDailyCounts(rows, fields)) {
    const change = Object.fromEntries(fields.map(key => [key, current[key] - previous[key]]))
    result.set(row, { previous, current, change })
    previous = current
  }
  return result
}

// One shop day at a time. Check before aggregation so later traffic cannot
// conceal a sale without opportunities at a specific checkpoint.
export function salesWithoutOpportunities(rows, formula) {
  return [...checkpointChanges(rows)].filter(([, { change }]) =>
    membershipTiers.some(key => change[key] > 0) && opportunities(change, formula) <= 0
  ).map(([row]) => row)
}

// Two ordered cumulative readings preserve the closing counters and the next
// checkpoint's baseline. Only the first reading is an allocation.
export function allocateSharedSales(row, interval, formula, assigned, extraToSecond = false) {
  const { previous, current, change } = interval
  if (fields.some(key => (hasCount(row[key]) && !validCount(row[key])) || change[key] < 0) ||
      !validCount(row.total_washes) || Number(row.total_washes) !== current.total_washes ||
      (current.member_washes && Number(row.member_washes) !== current.member_washes) ||
      change.member_washes > change.total_washes)
    return { error: 'Check the cumulative wash, member and sales counts before sharing.' }
  const total = opportunities(change, formula)
  if (!total) return { error: 'Enter the closing counts for this interval first. There are no new opportunities to share.' }
  const first = { ...current }
  let secondSales = 0
  for (const key of membershipTiers) {
    const count = assigned[key] ?? 0
    if (!validCount(count) || Number(count) > change[key])
      return { error: 'Assign whole sales within each tier’s available count.' }
    secondSales += Number(count)
    first[key] -= Number(count)
  }
  const firstSales = sales(change) - secondSales
  if (firstSales + secondSales > total) return { error: 'Sales exceed opportunities. Check the closing counts.' }
  // An odd opportunity goes to the selected seller unless that would leave
  // someone fewer opportunities than confirmed sales.
  const half = extraToSecond ? Math.floor(total / 2) : Math.ceil(total / 2)
  const firstOpp = Math.max(firstSales, Math.min(half, total - secondSales))
  const retail = firstOpp - (formula === 'simple' ? 0 : firstSales)
  const members = Math.floor(change.member_washes / 2)
  first.member_washes = previous.member_washes + members
  first.total_washes = previous.total_washes + members + retail
  return { first, closing: current, firstSales, secondSales, firstOpp, secondOpp: total - firstOpp, total }
}
