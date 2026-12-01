import useReportNetMembers from '../hooks/useReportNetMembers'
import { shiftDate } from '../utils/budgetRevenue.js'
import useBudgetReport from '../hooks/useBudgetReport'
import { PerformanceTable } from './SiteMetricTable'
import { toDayTotals } from '../utils/insightsHelpers.js'
import TmLoader from './TmLoader'
import { budgetReportPeriod } from '../utils/budgetReportRows.js'
import { budgetPerformanceRow } from '../utils/budgetPerformanceSource.js'

export default function SitePerformanceReport({ data, locations, scoringLocations, dateRange }) {
  const { reportingDate, businessDate, supported } = budgetReportPeriod(dateRange)
  const report = useBudgetReport(scoringLocations, supported ? reportingDate : null)
  const range = { ...dateRange, end: dateRange.preset === 'month_to_date' ? businessDate : dateRange.end }
  const net = useReportNetMembers(locations, range, supported ? reportingDate : null)
  const logs = data.filter(row => row.log_date >= range.start && row.log_date <= range.end)
  const netNote = <>{net.error && <p role="alert" className="text-sm text-red-600">{net.error}</p>}<p className="text-xs mb-3 text-gray-500">Net Members: {supported ? 'MTD through the selected business date' : 'latest daily balance within the selected dates'}; each value shows its last supported date.</p></>
  if (range.end < range.start) return <p className="text-sm text-gray-500">No completed business dates in this month yet.</p>
  if (!supported) {
    const source = { totals: toDayTotals(logs, locations), notes: [], active: false }
    return <>{netNote}<p className="text-xs mb-3 text-gray-500">Showing Daily Log activity for the selected business dates. Monthly Budget targets, scores and rankings are available for month-based reporting periods.</p><PerformanceTable tableId="reports-sites" netMembers={net.values} source={source} locations={locations} dateRange={range} /></>
  }
  if (report.loading) return <div className="flex justify-center py-12"><TmLoader /></div>
  if (report.error) return <p role="alert" className="text-red-600">{report.error}</p>
  const legacyLocations = locations.filter(l => !l.show_budget_tracking)
  const legacyIds = new Set(legacyLocations.map(l => l.id))
  // Budget sites contribute only their MTD snapshot, never overlapping Daily Logs.
  const legacy = toDayTotals(logs.filter(r => legacyIds.has(r.location_id)), legacyLocations)
  const visibleIds = new Set(locations.map(l => l.id))
  const budgetRows = report.rows.filter(r => visibleIds.has(r.loc.id))
  const notes = budgetRows.map(row => {
    const through = row.entry ? shiftDate(row.entry.entry_date, -1) : null
    const complete = !row.formatting.stale && row.formatting.mtdAvailable
    const message = !through || !row.formatting.mtdAvailable ? 'Budget Tracking MTD unavailable.'
      : complete ? 'Budget Tracking MTD through ' + through + '.'
      : 'Budget Tracking MTD through ' + through + '; expected ' + businessDate + '.'
    return { id: row.loc.id, name: row.loc.name, complete, through, message }
  })
  const snapshots = budgetRows.map((row, index) => budgetPerformanceRow(row.entry, 'mtd', notes[index].through, row.loc)).filter(Boolean)
  const source = { active: budgetRows.length > 0, cutoff: businessDate, totals: [...legacy, ...snapshots], notes }
  return <>{netNote}{report.goalError && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">{report.goalError}</p>}<p className="text-xs mb-3 text-gray-500">Morning reporting entry: {reportingDate}. MTD covers through {businessDate}, matching Budget Tracking. Rankings use all accessible eligible Budget sites; site/market filters only hide rows. Non-Budget and excluded sites have no Budget score.</p><PerformanceTable tableId="reports-sites" netMembers={net.values} source={source} locations={locations} dateRange={{ ...range, end: businessDate }} budgetRows={budgetRows} /></>
}
