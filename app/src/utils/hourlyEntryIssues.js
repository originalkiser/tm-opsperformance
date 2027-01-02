import { hasDailyLogCheckpoint } from './dailyLogCounts.js'
import { checkpointLabel, cumulativeLogWarnings } from './dailyLogValidation.js'
import { salesWithoutOpportunities } from './sharedSales.js'

// The same checks the hourly Daily Log shows at Site Entry, for one shop day.
// Returns null when the site has no hourly entries to check.
export function hourlyEntryIssues(rows, site, date) {
  const day = rows.filter(row => row.location_id === site.id && row.log_date === date)
  if (!day.some(row => row.wash_total_entered === true || hasDailyLogCheckpoint(row))) return null
  return [
    ...cumulativeLogWarnings(day, { locationId: site.id, date }).map(({ checkpoint, message }) => ({ checkpoint, message })),
    ...salesWithoutOpportunities(day, site.opportunities_formula ?? 'detailed').map(row => ({
      checkpoint: checkpointLabel(row),
      message: `Sales without opportunities (${row.employee_name?.trim() || 'Unassigned'}). Check running totals and seller names.`,
    })),
  ]
}
