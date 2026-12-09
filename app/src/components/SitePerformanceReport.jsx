import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { completedDvtRange, dvtMetricCoverage, sitePerformanceDvtMetrics } from '../utils/dvtMetricAuthority'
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

export default function SitePerformanceReport({ locations, scoringLocations, dateRange, canReadPos, storeReporting = false }) {
  const companyLayout = useCompanySiteLayout()
  const { profile } = useAuth()
  const { data: official, error: authorityError, refresh } = useSitePerformanceDvt(locations, dateRange, profile?.id)
  const range = completedDvtRange(dateRange, official)
  const latestCompleted = official?.completed_through
  const hasDates = !!latestCompleted && range.start <= range.end
  const { report, sources, sites, supported } = useSitePerformanceReportData(
    hasDates ? locations : [], scoringLocations, range, canReadPos, latestCompleted, storeReporting, true,
  )
  const posStart = range.start < POS_START ? POS_START : range.start
  const sellerLocations = hasDates && canReadPos && posStart <= range.end ? locations.filter(isPosReportingLocation) : []
  const membership = usePosMembershipReport(sellerLocations, posStart, range.end, true)

  if (!locations.length) return <p className="text-sm">No locations match the selected filters.</p>
  if (authorityError) return <p role="alert" className="text-sm">Site Performance reporting source could not be loaded.{' '}
    <button type="button" className="underline" onClick={refresh}>Retry</button>
  </p>
  if (!official || (hasDates && !sites)) return <div className="flex justify-center py-12"><TmLoader /></div>

  const sellers = Object.fromEntries((sites || []).map(site => {
    const id = site.location.id
    const leader = topMembershipSeller((membership?.result?.people || []).filter(person => person.location_id === id))
    const coverage = membershipCoverage((membership?.result?.coverage || []).filter(day => day.loc === id), { attributionOnly: isDrbLocation(site.location) })
    return [id, leader && { ...leader, ...coverage, provisional: coverage.provisional || coverage.verified < site.expected }]
  }))
  const errors = [...(sources?.errors ?? []), report.error, report.goalError, membership?.error].filter(Boolean)
  return <>
    <p className="mb-2 text-sm text-[var(--tm-muted)]">
      {hasDates && <>{fmtDateRange(range.start, range.end)} · </>}
      {latestCompleted && <>Latest completed DVT business date <time dateTime={latestCompleted}>{latestCompleted}</time></>}
      {official.review_through && <> · Latest review <time dateTime={official.review_through}>{official.review_through}</time></>}
    </p>
    {hasDates ? <PerformanceTable companyLayout={companyLayout} tableId="reports-sites"
      source={{ totals: [], notes: [], sites, sellers, dvt: official }}
      netMembers={{}} locations={locations} dateRange={range} budgetRows={supported ? report.rows : undefined} />
      : <p className="text-sm">No completed DVT business dates in the selected period.</p>}
    {hasDates && <details className="mt-3 text-xs">
      <summary className="cursor-pointer font-semibold">Source details</summary>
      <p>Official DVT publication {new Date(official.source_at).toLocaleString()}</p>
      {errors.map(message => <p key={message}>{message}</p>)}
      {locations.map(site => <details key={site.id} className="mt-2">
        <summary className="cursor-pointer">{site.name}</summary>
        <dl className="ml-3">
          {Object.entries(sitePerformanceDvtMetrics(official.byId.get(site.id), range)).map(([key, metric]) => (
            <div key={key}><dt className="inline font-semibold">{key}</dt>{' '}<dd className="inline">{dvtMetricCoverage(metric)}</dd></div>
          ))}
        </dl>
      </details>)}
    </details>}
  </>
}
