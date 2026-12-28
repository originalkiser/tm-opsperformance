import { validCount } from './dailyLogCounts.js'

// BF excludes free/discounted washes. Neither local opportunities formula
// captures those exclusions, so comparing opportunities or conversion is unsafe.
const fields = [
  ['H', 'Total washes', 'total_washes'],
  ['G', 'Member washes', 'member_washes'],
  ['CR', 'Memberships sold', 'memberships_sold'],
  ['CM', 'Basic', 'basic'],
  ['CN', 'Good', 'good'],
  ['CO', 'Better', 'better'],
  ['CP', 'Best', 'best'],
  ['CS', 'Reactivations', 'reactivations'],
]

export function compareDailyLog(authority, locationId, date, counts, includeReactivations = true) {
  const site = authority?.enabled && authority.byId.get(locationId)
  if (!site || date < site.takeover || date > site.cutoff ||
      date > (site.completed_through ?? authority.completed_through)) return null
  const period = site.periods.find(p => p.date === date && p.grain === 'daily' && !p.provisional)
  if (!period) return null
  const rows = []
  let checked = 0
  const applicable = includeReactivations ? fields : fields.filter(([key]) => key !== 'CS')
  for (const [key, label, field] of applicable) {
    const value = period.values?.[key]
    if (period.invalid?.includes(key) || !validCount(value)) continue
    checked++
    const dvt = Number(value)
    const log = validCount(counts?.[field]) ? Number(counts[field]) : null
    if (log !== dvt && (log !== null || dvt > 0)) {
      rows.push({ label, log, dvt, difference: log === null ? null : log - dvt })
    }
  }
  return checked ? { rows, checked, partial: checked < applicable.length } : null
}
