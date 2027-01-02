import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import ChecklistForm from '../components/ChecklistForm'
import { useAuth } from '../contexts/AuthContext'
import useSitePerformanceReportData from '../hooks/useSitePerformanceReportData'
import { supabase } from '../lib/supabase'
import { shiftDate } from '../utils/budgetRevenue'
import { weeklyPeriodStart } from '../utils/checklistRules'
import { complianceStatusLabels } from '../utils/checklistCompliance'
import { dailyEntryRows, fetchDailyEntryCompliance } from '../utils/dailyEntryCompliance'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { summarizeOfficialPerformance, dvtMetricCoverage } from '../utils/dvtMetricAuthority'
import { summarizeSitePerformance } from '../utils/sitePerformance'
import { fetchEmployeeLogs } from '../utils/employeePerformance'
import { hourlyEntryIssues } from '../utils/hourlyEntryIssues'
import { control, readCompliance, timeLabel } from './areaManagerCompliance'

const checklistLabels = { opening: 'Opening', midday: 'Mid-Day', closing: 'Closing', weekly: 'Manager Administrative', weekly_pm: 'PM' }

export const evidenceLabels = {
  '': 'None', shifts: 'Opening, Mid-Day and Closing checklists', entries: 'Budget Tracker and Ownership Log',
  performance: 'Site performance', prior_performance: 'Previous-day site performance', admin: 'Manager Administrative Checklist', pm: 'PM Checklist',
}

export default function AreaComplianceEvidence({ source, ...props }) {
  const [open, setOpen] = useState(false)
  if (!source) return null
  return <details className="mt-2 rounded border border-slate-300 p-2" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">{evidenceLabels[source]}</summary>
    {open && <Evidence source={source} {...props} />}
  </details>
}

function Evidence({ source, assignment, sites, cadence, period, localToday }) {
  if (!sites.length || period > localToday) return <p>Evidence is unavailable for this period.</p>
  if (source === 'performance' || source === 'prior_performance') {
    const start = source === 'prior_performance' ? shiftDate(period, -1) : period
    const through = cadence === 'monthly' ? shiftDate(nextMonth(period), -1) : cadence === 'weekly' ? shiftDate(period, 6) : start
    return <Performance sites={sites} range={{ start, end: through < localToday ? through : localToday }}
      hourlyDate={source === 'prior_performance' && cadence === 'daily' ? start : null} />
  }
  if (source === 'entries') return <Entries sites={sites} period={period} />
  return <Checklists source={source} assignment={assignment} sites={sites} cadence={cadence} period={period} />
}

function nextMonth(period) {
  const date = new Date(period + 'T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + 1)
  return date.toISOString().slice(0, 10)
}

function Entries({ sites, period }) {
  const { profile } = useAuth()
  const allowedSites = sites.filter(site => profile?.role === 'admin' || site.id === profile?.location_id)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const range = { start: period, end: period }
  useEffect(() => {
    let active = true
    fetchDailyEntryCompliance(supabase, allowedSites, range).then(result => {
      if (active) setData(result)
    }).catch(failure => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [sites, period, profile?.id, profile?.role, profile?.location_id])

  return <div className="space-y-2 py-2">
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading saved entries…</p>}
    {data && dailyEntryRows(data, range).map(row => <div key={row.site.id} className="border-b p-2">
      <strong>{row.site.name}</strong>
      <ul>{row.cells.map(cell => {
        const ownership = cell.key === 'ownership'
        const entry = (ownership ? data.ownership : data.budget).find(value => value.location_id === row.site.id)
        const timestamp = ownership ? entry?.submitted_at : entry?.updated_at
        const localTimestamp = timestamp && new Intl.DateTimeFormat('sv-SE', { timeZone: row.site.timezone,
          year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(timestamp))
        const recordedBeforeCutoff = localTimestamp && localTimestamp < period + ' 10:00'
        const cutoff = ownership ? recordedBeforeCutoff ? 'On time' : 'Late'
          : recordedBeforeCutoff ? 'Saved complete before cutoff' : 'First completion time unverified'
        return <li key={cell.key}>{cell.label} · {complianceStatusLabels[cell.displayStatus]}
          {cell.status === 'submitted' && <>{' · '}{timestamp ? cutoff : 'First completion time unverified'}</>}
          {timestamp && ` · ${ownership ? 'Submitted' : 'Last saved'} ${timeLabel(timestamp, row.site.timezone)}`}
        </li>
      })}</ul>
    </div>)}
    {allowedSites.length < sites.length && <p className="text-sm">Some market sites require existing Daily Entry access to view their records.</p>}
    <p className="text-sm">Budget Tracker status reflects saved fields. Verify first completion time from the supporting record where available.</p>
    {profile?.role === 'admin'
      ? <Link className="underline" to="/reports" state={{ report: 'daily_entry_compliance' }}>Open Daily Entry compliance</Link>
      : <Link className="underline" to="/">Open Site Entry</Link>}
  </div>
}

export function Checklists({ source, assignment, sites, cadence, period }) {
  const [records, setRecords] = useState(null)
  const [record, setRecord] = useState(null)
  const [error, setError] = useState('')
  const { user, profile, managerPreview } = useAuth()
  const keys = source === 'shifts' ? ['opening', 'midday', 'closing'] : [source === 'pm' ? 'weekly_pm' : 'weekly']
  useEffect(() => {
    let active = true
    readCompliance({ mode: 'support', assignment: assignment.id, cadence, date: period }).then(result => {
      if (active) setRecords(result)
    }).catch(failure => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [assignment.id, cadence, period])
  async function open(id) {
    setError('')
    const { data, error: failure } = await supabase.from('checklist_submissions').select('*').eq('id', id).single()
    if (failure) setError('This supporting record is unavailable to your account.')
    else setRecord(data)
  }
  return <div className="space-y-2 py-2">
    {error && <p role="alert">{error}</p>}
    {!records && !error && <p role="status">Loading checklist records…</p>}
    {records && sites.map(site => <div key={site.id} className="border-b p-2">
      <strong>{site.name}</strong>
      <ul>{keys.flatMap(key => {
        const dates = source === 'shifts' ? [key === 'opening' ? period : shiftDate(period, -1)]
          : [...new Set([weeklyPeriodStart(shiftDate(period, -5)), weeklyPeriodStart(shiftDate(period, 2))])]
        return dates.map(recordDate => {
          const row = records.find(value => value.location_id === site.id && value.template_key === key && value.period_date === recordDate)
          return <li key={key + recordDate}>{checklistLabels[key]} · {recordDate} · {row?.submitted_at ? `Submitted ${timeLabel(row.submitted_at, site.timezone)}` : row ? 'In progress' : 'No saved record'}
            {row?.can_open && row.submitted_at && <button className={control + ' ml-2'} onClick={() => open(row.id)}>Open record and photos</button>}
          </li>
        })
      })}</ul>
    </div>)}
    {record && <ChecklistForm key={record.id} initial={record} user={user} previewReadOnly
      reviewSubmittedPhotos={profile?.role === 'admin' && profile.is_active && !profile.deleted_at &&
        user?.id === profile.id && !managerPreview && sites.some(site => site.id === record.location_id) &&
        records?.some(row => row.id === record.id && row.can_open && row.submitted_at != null)}
      locationLabel={sites.find(site => site.id === record.location_id)?.name} onClose={() => setRecord(null)} />}
  </div>
}

// undefined while loading, null when the entries could not be read.
function useHourlyEntries(sites, date) {
  const ids = date ? sites.map(site => site.id).sort().join(',') : ''
  const key = ids + ':' + date
  const [state, setState] = useState(null)
  useEffect(() => {
    if (!ids) return
    let active = true
    fetchEmployeeLogs(supabase, ids.split(','), { start: date, end: date })
      .then(rows => { if (active) setState({ key, rows }) })
      .catch(() => { if (active) setState({ key, rows: null }) })
    return () => { active = false }
  }, [key])
  return state?.key === key ? state.rows : undefined
}

export function HourlyEntryStatus({ rows, site, date }) {
  if (rows === undefined) return <p className="text-sm">Checking hourly entries…</p>
  if (rows === null) return <p className="text-sm">Hourly entries could not be checked.</p>
  const issues = hourlyEntryIssues(rows, site, date)
  if (!issues) return <p className="text-sm">No hourly entries saved</p>
  if (!issues.length) return <p className="text-sm">✓ No hourly entry errors found</p>
  return <details className="my-1 rounded border border-amber-600 bg-amber-50 p-2 text-sm text-amber-950 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100">
    <summary className="cursor-pointer font-semibold">⚠ {issues.length} hourly entry {issues.length === 1 ? 'error' : 'errors'}</summary>
    <ul className="mt-1 list-disc space-y-1 pl-5">{issues.map((issue, index) =>
      <li key={index}><strong>{issue.checkpoint}</strong> · {issue.message}</li>)}</ul>
  </details>
}

function Performance({ sites, range, hourlyDate }) {
  const { profile } = useAuth()
  const visibleSites = sites.filter(site => profile?.role === 'admin' || site.id === profile?.location_id)
  const { sources, report, sites: rows } = useSitePerformanceReportData(visibleSites,
    visibleSites.filter(site => site.show_budget_tracking), range, profile?.role === 'admin')
  const authority = useSitePerformanceDvt(visibleSites, range, profile?.id)
  const hourly = useHourlyEntries(visibleSites, hourlyDate)
  if (!visibleSites.length) return <p>Some market sites require existing Site Performance access.</p>
  if (authority.error) return <p role="alert">The performance reporting source is unavailable.</p>
  if (!rows || !authority.data) return <p role="status">Loading site performance…</p>
  const number = value => value == null ? '—' : value.toLocaleString()
  return <div className="space-y-2 py-2">
    <p>Business dates {range.start}–{range.end} · {sources?.errors.length || report.error ? 'Some sources are unavailable.' : 'Site Performance reporting sources.'}</p>
    {visibleSites.length < sites.length && <p>Some market sites require existing Site Performance access.</p>}
    {rows.map(row => {
      const official = authority.data.enabled ? summarizeOfficialPerformance(authority.data, [row.location.id], range) : null
      const legacy = summarizeSitePerformance([row])
      const metrics = official ? Object.fromEntries(Object.entries(official).map(([key, metric]) => [key, metric.value])) : legacy
      return <div className="border-b p-2" key={row.location.id}>
        <strong>{row.location.name}</strong> · Washes {number(metrics.tw)} · Memberships {number(metrics.ms)}
        {' · '}Conversion {metrics.conversion == null ? '—' : (100 * metrics.conversion).toFixed(1) + '%'}
        {official ? <p className="text-sm">{dvtMetricCoverage(official.tw)}</p>
          : legacy.coverage.tw.sources.length > 0 && <p className="text-sm">{legacy.coverage.tw.sources.join(', ')}</p>}
        {hourlyDate && <HourlyEntryStatus rows={hourly} site={visibleSites.find(site => site.id === row.location.id)} date={hourlyDate} />}
        {profile?.role === 'admin'
          ? <Link className="underline" to="/reports" state={{ report: 'sites', locationId: row.location.id, dateRange: range }}>Open Site Performance</Link>
          : <Link className="underline" to="/insights">Open Dashboard</Link>}
      </div>
    })}
  </div>
}
