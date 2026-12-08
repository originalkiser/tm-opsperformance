import useBudgetReport from './useBudgetReport'
import useSitePerformanceSources from './useSitePerformanceSources'
import { completedBudgetReportPeriod } from '../utils/budgetReportRows'
import { buildSitePerformance } from '../utils/sitePerformance'

// The Reports table and AM evidence share source selection and metric construction.
export default function useSitePerformanceReportData(locations, scoringLocations, range, canReadPos, completedThrough = null, storeReporting = false) {
  const { reportingDate, businessDate, supported } = completedBudgetReportPeriod(range, scoringLocations.length ? scoringLocations : locations, undefined, completedThrough)
  const report = useBudgetReport(scoringLocations, supported ? reportingDate : null, storeReporting)
  const sources = useSitePerformanceSources(locations, range, canReadPos, supported && !report.error, true)
  const sites = !sources || (supported && report.loading) ? null : buildSitePerformance({
    ...sources, locations, range, includeProvisional: true, budgetRows: report.rows, budgetMode: supported ? 'mtd' : 'daily',
    entries: supported && !report.error ? report.entries : sources.entries,
    membershipEntries: sources.entries, openingMemberships: sources.openingMemberships,
  })
  return { report, sources, sites, reportingDate, businessDate, supported }
}
