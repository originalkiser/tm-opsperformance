import { completedReportRange } from '../utils/completedReportRange.js'
import ReportInformation from './ReportInformation'
import useReportNetMembers from '../hooks/useReportNetMembers'
import useBudgetReport from '../hooks/useBudgetReport'
import useSitePerformanceSources from '../hooks/useSitePerformanceSources'
import { usePosMembershipReport } from '../hooks/usePosMembershipReport'
import { PerformanceTable } from './SiteMetricTable'
import { fmtDateRange } from './DateSelector'
import TmLoader from './TmLoader'
import { budgetReportPeriod } from '../utils/budgetReportRows.js'
import { POS_START } from '../utils/posImportStorage.js'
import { isPosReportingLocation } from '../utils/posPerformance.js'
import { membershipCoverage, topMembershipSeller } from '../utils/posMembership.js'
import { buildSitePerformance, summarizeSitePerformance } from '../utils/sitePerformance.js'

export default function SitePerformanceReport({ locations, scoringLocations, dateRange, canReadPos }) {
  const cutoff = completedReportRange(dateRange, locations)
  const scoringCutoff = completedReportRange(cutoff, scoringLocations)
  const { reportingDate, businessDate, supported: budgetSupported } = budgetReportPeriod(scoringCutoff)
  // Budget rankings are only comparable when the full scoring pool has the same cutoff.
  const supported = budgetSupported && businessDate === cutoff.end
  const range = cutoff
  const report = useBudgetReport(scoringLocations, supported ? reportingDate : null)
  const sources = useSitePerformanceSources(locations, range, canReadPos, supported && !report.error)
  const net = useReportNetMembers(locations, range, supported ? reportingDate : null)
  const posStart = range.start < POS_START ? POS_START : range.start
  const sellerLocations = canReadPos ? locations.filter(isPosReportingLocation) : []
  const membership = usePosMembershipReport(sellerLocations, posStart, range.end, true)

  if (range.end < range.start) return <p className="text-sm text-gray-500">No completed business dates in this period.</p>
  if (!locations.length) return <p className="text-sm">No locations match the selected filters.</p>
  if (!sources || (supported && report.loading)) return <div className="flex justify-center py-12"><TmLoader /></div>

  const sites = buildSitePerformance({ ...sources, locations, range, budgetRows: report.rows,
    entries: supported && !report.error ? report.entries : sources.entries })
  const imported = sites.reduce((total, site) => total + site.imported, 0)
  const expected = sites.reduce((total, site) => total + site.expected, 0)
  const sellers = Object.fromEntries(sites.map(site => {
    const id = site.location.id
    const leader = topMembershipSeller((membership?.result?.people || []).filter(person => person.location_id === id))
    const coverage = membershipCoverage((membership?.result?.coverage || []).filter(day => day.loc === id))
    return [id, leader && { ...leader, ...coverage, provisional: coverage.provisional || coverage.verified < site.expected }]
  }))
  return <>
    <p className="text-xs mb-1 text-gray-500">Business dates {fmtDateRange(range.start, range.end)} · {imported} of {expected} location-days imported.</p>
    <ReportInformation>
    {supported ? <p className="text-gray-500">Morning reporting entry: {reportingDate}. MTD covers through {businessDate}. Budget scores and ranks use all eligible sites.</p>
      : <p className="text-gray-500">Budget scores and ranks are available for month-based reporting periods.</p>}
    <p className="text-gray-500">* Partial coverage. † Includes Budget Tracker or Daily Log fallback. Revenue per car requires complete, matched revenue and vehicle counts. Retail Washes subtracts member redemptions from matching POS vehicle counts. DRB opportunities, conversion, and Retail P-Mix are unavailable pending denominator reconciliation. Budget rankings use the separate Budget Tracker score. Google Reviews (period) uses dated Daily Logs. MTD Reviews Snapshot shows the latest dated Budget Tracker entry.</p>
    </ReportInformation>
    {[...sources.errors, report.error, report.goalError, net.error, membership?.error].filter(Boolean)
      .map(message => <p key={message} role="status" className="mb-2 text-xs text-amber-800 dark:text-amber-300">{message}</p>)}
    <PerformanceTable tableId="reports-sites" source={{ totals: [], notes: [], sites, sellers }}
      netMembers={net.values} locations={locations} dateRange={range} budgetRows={supported ? report.rows : undefined} />
    <details className="mt-3 text-xs">
      <summary className="cursor-pointer font-semibold">Source details</summary>
      {sites.map(site => {
        const { coverage } = summarizeSitePerformance([site])
        return <div className="mt-2" key={site.location.id}>
          <strong>{site.location.name}</strong> · {site.imported}/{site.expected} imported
          {site.financial > 0 && ` · ${site.financial} financial warnings`}
          {site.incomplete > 0 && ` · ${site.incomplete} incomplete imports`}
          {site.provisional > 0 && ` · ${site.provisional} provisional tender results`}
          {site.revenueProvisional > 0 && ` · ${site.revenueProvisional} unsupported revenue results`}
          {site.unclassified > 0 && ` · ${site.unclassified} unclassified results`}
          {site.calculated > 0 && ` · ${site.calculated} calculated wash counts`}
          {site.missing.length > 0 && <p className="break-words">Missing POS dates: {site.missing.join(', ')}</p>}
          <p>Total revenue: {coverage.revenue.days}/{site.expected} days · {coverage.revenue.sources.join(', ') || 'Unavailable'}</p>
          {site.reviewThrough && <p>Budget Tracker reviews through {site.reviewThrough}</p>}
        </div>
      })}
    </details>
  </>
}
