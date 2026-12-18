import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDisplayAuth } from '../contexts/AuthContext'
import useBudgetReport from '../hooks/useBudgetReport'
import { completedBudgetReportPeriod } from '../utils/budgetReportRows'
import { budgetMonthStart, shiftDate } from '../utils/budgetRevenue'
import { SCORE_WEIGHTS } from '../utils/budgetScoring'
import BudgetScoreDetails from './BudgetScoreDetails'
import { InteractiveReportTable } from './ReportTableLayout'
import '../styles/dashboardRatings.css'

const categoryCount = Object.keys(SCORE_WEIGHTS).length
const supported = row => row.scoringResult.completeness.scoredCategories
const columns = [
  { key: 'location', label: 'Location', type: 'text', reportKey: true, width: 180, value: row => row.loc.name },
  { key: 'rank', label: 'Rank', type: 'number', width: 90, value: row => row.rank },
  { key: 'score', label: 'Score / 100', type: 'number', width: 270, value: row => row.score },
  { key: 'supported', label: 'Categories supported', type: 'number', width: 145, value: supported },
  { key: 'market', label: 'Market', type: 'text', width: 145, value: row => row.loc.market },
]

function Rankings({ pool, selected, storeReporting }) {
  // Score the same pool as Site Performance. Filter only after ranks have been assigned.
  const { reportingDate } = completedBudgetReportPeriod(null, pool)
  const report = useBudgetReport(pool, reportingDate, storeReporting, true)
  if (report.loading) return <p role="status">Loading rankings…</p>
  if (report.error) return <p role="alert">Unable to load rankings. <button type="button" className="underline" onClick={report.refresh}>Retry</button></p>
  const rows = report.rows.filter(row => selected.has(row.loc.id))
  if (!report.reportingDate || !rows.length) return <p role="status">No completed results for this reporting month.</p>
  const start = budgetMonthStart(report.reportingDate)
  const end = shiftDate(report.reportingDate, -1)
  return <>
    <header>
      <div>
        <h2>Month-to-date rankings</h2>
        <p><time dateTime={start}>{start}</time> through <time dateTime={end}>{end}</time> · Showing {rows.length} of {pool.length} ranked locations</p>
      </div>
      <Link to="/reports" state={{ report: 'sites', dateRange: { preset: 'month_to_date', start, end } }}>Open Site Performance</Link>
    </header>
    <p>Filters keep each location’s original rank. Select a score for details. Missing categories earn zero points.</p>
    {report.goalError && <p role="alert">{report.goalError}</p>}
    <InteractiveReportTable id="dashboard-ratings" label="Month-to-date rankings" columns={columns}
      rows={rows} defaultSort={{ col: 'rank', dir: 'asc' }} renderRow={row => <tr key={row.loc.id}>
        <th data-report-key scope="row">{row.loc.name}</th>
        <td data-report-number><strong>{row.rank ?? '—'}</strong></td>
        <td data-report-number>
          <BudgetScoreDetails compact result={row.scoringResult} />
          <div className="tm-rating-track" aria-hidden="true"><div style={{ width: `${row.score}%` }} /></div>
        </td>
        <td data-report-number>{supported(row)} / {categoryCount}</td>
        <td>{row.loc.market || '—'}</td>
      </tr>} />
  </>
}

export default function DashboardRatings({ locations = [], scoringLocations = [] }) {
  const { profile, managerPreview } = useDisplayAuth()
  // A background tab can be opened directly on ratings. Defer the initial fetch
  // until it is seen. Subsequent refreshes follow the shared report idle policy.
  const [seen, setSeen] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden')
  useEffect(() => {
    if (seen) return
    const show = () => { if (document.visibilityState !== 'hidden') setSeen(true) }
    document.addEventListener('visibilitychange', show)
    show()
    return () => document.removeEventListener('visibilitychange', show)
  }, [seen])
  if (!seen || managerPreview || !profile?.id || profile.is_active !== true || profile.deleted_at ||
      !['admin', 'store'].includes(profile.role)) return null
  const pool = scoringLocations.filter(site => site.show_budget_tracking && !site.exclude_from_reporting)
  const selected = new Set(locations.map(site => site.id))
  return <section className="tm-dashboard-ratings" aria-label="Performance ratings">
    {pool.some(site => selected.has(site.id))
      ? <Rankings key={`${profile.id}:${profile.role}`} pool={pool} selected={selected} storeReporting={profile.role === 'store'} />
      : <p>No locations with Budget Tracking match these filters.</p>}
  </section>
}
