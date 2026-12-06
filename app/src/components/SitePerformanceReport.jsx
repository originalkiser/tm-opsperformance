import ReportInformation from './ReportInformation'
import useReportNetMembers from '../hooks/useReportNetMembers'
import useBudgetReport from '../hooks/useBudgetReport'
import useCompanySiteLayout from '../hooks/useCompanySiteLayout'
import useSitePerformanceSources from '../hooks/useSitePerformanceSources'
import { usePosMembershipReport } from '../hooks/usePosMembershipReport'
import { PerformanceTable } from './SiteMetricTable'
import { fmtDateRange } from './DateSelector'
import TmLoader from './TmLoader'
import { completedBudgetReportPeriod } from '../utils/budgetReportRows.js'
import { isDrbLocation } from '../utils/dailyPosImport.js'
import { POS_START } from '../utils/posImportStorage.js'
import { isPosReportingLocation } from '../utils/posPerformance.js'
import { membershipCoverage, topMembershipSeller } from '../utils/posMembership.js'
import { buildSitePerformance, summarizeSitePerformance } from '../utils/sitePerformance.js'

export default function SitePerformanceReport({ locations, scoringLocations, dateRange, canReadPos }) {
  const companyLayout = useCompanySiteLayout()
  const { reportingDate, businessDate, supported } = completedBudgetReportPeriod(dateRange, scoringLocations.length ? scoringLocations : locations)
  const range = dateRange
  const report = useBudgetReport(scoringLocations, supported ? reportingDate : null)
  const sources = useSitePerformanceSources(locations, range, canReadPos, supported && !report.error, true)
  const net = useReportNetMembers(locations, range, supported ? reportingDate : null)
  const posStart = range.start < POS_START ? POS_START : range.start
  const sellerLocations = canReadPos ? locations.filter(isPosReportingLocation) : []
  const membership = usePosMembershipReport(sellerLocations, posStart, range.end, true)

  if (!locations.length) return <p className="text-sm">No locations match the selected filters.</p>
  if (!sources || (supported && report.loading)) return <div className="flex justify-center py-12"><TmLoader /></div>

  const sites = buildSitePerformance({ ...sources, locations, range, includeProvisional: true, budgetRows: report.rows, budgetMode: supported ? 'mtd' : 'daily',
    entries: supported && !report.error ? report.entries : sources.entries,
    membershipEntries: sources.entries, openingMemberships: sources.openingMemberships })
  const imported = sites.reduce((total, site) => total + site.imported, 0)
  const expected = sites.reduce((total, site) => total + site.expected, 0)
  const sellers = Object.fromEntries(sites.map(site => {
    const id = site.location.id
    const leader = topMembershipSeller((membership?.result?.people || []).filter(person => person.location_id === id))
    const coverage = membershipCoverage((membership?.result?.coverage || []).filter(day => day.loc === id), { attributionOnly: isDrbLocation(site.location) })
    return [id, leader && { ...leader, ...coverage, provisional: coverage.provisional || coverage.verified < site.expected }]
  }))
  return <>
    <p className="text-xs mb-1 text-gray-500">Business dates {fmtDateRange(range.start, range.end)} · {imported} of {expected} location-days imported.</p>
    <ReportInformation>
    {supported ? <p className="text-gray-500">Morning reporting entry: {reportingDate}. Scores and ranks use completed data through {businessDate} across all eligible sites.</p>
      : <p className="text-gray-500">Budget scores and ranks are available for month-based reporting periods.</p>}
    <p className="text-gray-500">DRB site metrics use the saved General Sales Report. ARM Plans Sold supplies membership sales, conversion and sales P-Mix. DRB employee attribution is separate. Total Revenue uses supported POS checkpoints and daily financial reports first, with Budget Tracker revenue as a fallback. Compatible checkpoints cover their full period once. Other Budget-enabled sites use Budget Tracker for shared non-revenue metrics when no supported checkpoint exists. The table includes provisional financials through the selected dates when available. Each location shows its latest financial date. * Partial coverage. † Includes Budget Tracker or Daily Log data. Revenue per car requires matching revenue and wash dates. Retail Washes subtracts member washes from total washes on matching dates. Net New Daily Members divides net membership change by days through the latest dated balance. Member Growth % divides that change by the opening active membership balance.</p>
    </ReportInformation>
    {[...sources.errors, report.error, report.goalError, net.error, membership?.error].filter(Boolean)
      .map(message => <p key={message} role="status" className="mb-2 text-xs text-amber-800 dark:text-amber-300">{message}</p>)}
    <PerformanceTable companyLayout={companyLayout} tableId="reports-sites" source={{ totals: [], notes: [], sites, sellers }}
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
          {site.unclassifiedSold > 0 && <p>Sold P-Mix is unavailable when the financial checkpoint includes unclassified membership sales.</p>}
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
