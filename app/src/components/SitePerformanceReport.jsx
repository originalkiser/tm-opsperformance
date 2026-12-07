import { useState } from 'react'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { readSitePerformanceDvt } from '../utils/dvtMetricAuthority'
import ReportInformation from './ReportInformation'
import useReportNetMembers from '../hooks/useReportNetMembers'
import useCompanySiteLayout from '../hooks/useCompanySiteLayout'
import useSitePerformanceReportData from '../hooks/useSitePerformanceReportData'
import { usePosMembershipReport } from '../hooks/usePosMembershipReport'
import { PerformanceTable } from './SiteMetricTable'
import { fmtDateRange } from './DateSelector'
import TmLoader from './TmLoader'
import { isDrbLocation } from '../utils/dailyPosImport.js'
import { POS_START } from '../utils/posImportStorage.js'
import { isPosReportingLocation } from '../utils/posPerformance.js'
import { membershipCoverage, topMembershipSeller } from '../utils/posMembership.js'
import { summarizeSitePerformance } from '../utils/sitePerformance.js'

export default function SitePerformanceReport({ locations, scoringLocations, dateRange, canReadPos }) {
  const companyLayout = useCompanySiteLayout()
  const { profile } = useAuth()
  const range = dateRange
  const { data: authority, error: authorityError, refresh } = useSitePerformanceDvt(locations, range, profile?.id)
  const [changingSource, setChangingSource] = useState(false)
  const [changeFailed, setChangeFailed] = useState(false)
  const official = authority?.enabled ? authority : null
  const latestCompleted = official && [...official.byId.values()].map(site => site.completed_through).filter(Boolean).sort().at(-1)
  async function changeSource() {
    const enable = !authority.enabled
    if (!window.confirm(enable ? 'Use Official DVT for supported performance reports?'
      : 'Restore the previous source for supported performance reports?')) return
    setChangingSource(true)
    setChangeFailed(false)
    try {
      await readSitePerformanceDvt(supabase, [locations[0].id], { start: range.end, end: range.end }, enable)
    } catch {
      setChangeFailed(true)
    } finally {
      refresh()
      setChangingSource(false)
    }
  }
  const { report, sources, sites, reportingDate, businessDate, supported } =
    useSitePerformanceReportData(locations, scoringLocations, range, canReadPos)
  const net = useReportNetMembers(locations, range, supported ? reportingDate : null)
  const posStart = range.start < POS_START ? POS_START : range.start
  const sellerLocations = canReadPos ? locations.filter(isPosReportingLocation) : []
  const membership = usePosMembershipReport(sellerLocations, posStart, range.end, true)

  if (!locations.length) return <p className="text-sm">No locations match the selected filters.</p>
  if (authorityError) return <p role="alert" className="text-sm">Site Performance reporting source could not be loaded.{' '}
    <button type="button" className="underline" onClick={refresh}>Retry</button>
  </p>
  if (!sites || !authority || changingSource) return <div className="flex justify-center py-12"><TmLoader /></div>

  const imported = sites.reduce((total, site) => total + site.imported, 0)
  const expected = sites.reduce((total, site) => total + site.expected, 0)
  const sellers = Object.fromEntries(sites.map(site => {
    const id = site.location.id
    const leader = topMembershipSeller((membership?.result?.people || []).filter(person => person.location_id === id))
    const coverage = membershipCoverage((membership?.result?.coverage || []).filter(day => day.loc === id), { attributionOnly: isDrbLocation(site.location) })
    return [id, leader && { ...leader, ...coverage, provisional: coverage.provisional || coverage.verified < site.expected }]
  }))
  return <>
    <p className="text-xs mb-1 text-gray-500">Business dates {fmtDateRange(range.start, range.end)}{!official && ` · ${imported} of ${expected} location-days imported`}.</p>
    {official && <p role="status" className="mb-2 text-sm">
      Official DVT · Publication <time dateTime={official.source_at}>{new Date(official.source_at).toLocaleString()}</time>
      {' · Latest completed business date '}{latestCompleted || 'unavailable'}
    </p>}
    {canReadPos && authority.can_manage && <details className="mb-2 text-sm">
      <summary className="cursor-pointer">Site Performance reporting source · {official ? 'Official DVT' : 'Legacy'}</summary>
      <p className="my-1">This setting applies to supported performance reports and exports. DVT publication history is independent.</p>
      <button type="button" className="rounded border px-3 py-2 font-semibold" onClick={changeSource}>
        {official ? 'Restore legacy reporting sources' : 'Enable Official DVT reporting'}
      </button>
      {changeFailed && <p role="alert">The reporting source change could not be confirmed. Check the current setting before retrying.</p>}
    </details>}
    <ReportInformation>
    {supported ? <p className="text-gray-500">Morning reporting entry: {reportingDate}. Scores and ranks use completed data through {businessDate} across all eligible sites.</p>
      : <p className="text-gray-500">Budget scores and ranks are available for month-based reporting periods.</p>}
    {official ? <p className="text-gray-500">Official DVT supplies revenue, washes, sales, conversion and active-member balances.
      Completed totals exclude provisional values. Coverage appears in the table and exports. Published monthly totals cover whole months when complete daily values are unavailable.
      Revenue per car requires complete DVT revenue and washes over the same dates. Percentage of the monthly revenue goal uses complete DVT revenue from the first day of the goal month. Scores and ranks use official reporting inputs where available and keep the existing scoring rules. Columns marked legacy retain their established sources.</p>
      : <p className="text-gray-500">DRB site metrics use the saved General Sales Report. ARM Plans Sold supplies membership sales, conversion and sales P-Mix. DRB employee attribution is separate. Total Revenue uses supported POS checkpoints and daily financial reports first, with Budget Tracker revenue as a fallback. Compatible checkpoints cover their full period once. Other Budget-enabled sites use Budget Tracker for shared non-revenue metrics when no supported checkpoint exists. The table includes provisional financials through the selected dates when available. Each location shows its latest financial date. * Partial coverage. † Includes Budget Tracker or Daily Log data. Revenue per car requires matching revenue and wash dates. Retail Washes subtracts member washes from total washes on matching dates. Net New Daily Members divides net membership change by days through the latest dated balance. Member Growth % divides that change by the opening active membership balance.</p>}
    </ReportInformation>
    {[...sources.errors, report.error, report.goalError, net.error, membership?.error].filter(Boolean)
      .map(message => <p key={message} role="status" className="mb-2 text-xs text-amber-800 dark:text-amber-300">{message}</p>)}
    <PerformanceTable companyLayout={companyLayout} tableId="reports-sites" source={{ totals: [], notes: [], sites, sellers, dvt: official }}
      netMembers={net.values} locations={locations} dateRange={range} budgetRows={supported ? report.rows : undefined} />
    <details className="mt-3 text-xs">
      <summary className="cursor-pointer font-semibold">{official ? 'Other source details' : 'Source details'}</summary>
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
          {!official && <p>Total revenue: {coverage.revenue.days}/{site.expected} days · {coverage.revenue.sources.join(', ') || 'Unavailable'}</p>}
          {site.reviewThrough && <p>Budget Tracker reviews through {site.reviewThrough}</p>}
        </div>
      })}
    </details>
  </>
}
