import { lastCompletedBusinessDate } from './budgetRevenue.js'

// A common cutoff keeps cross-site comparisons on the same completed dates.
export function completedReportRange(range, locations, now = new Date()) {
  const end = locations.reduce((cutoff, site) => {
    const closed = lastCompletedBusinessDate(site.timezone, now)
    return closed < cutoff ? closed : cutoff
  }, range.end)
  return { ...range, end }
}
