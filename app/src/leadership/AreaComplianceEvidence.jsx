import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import ChecklistForm from '../components/ChecklistForm'
import { useAuth } from '../contexts/AuthContext'
import useSitePerformanceSources from '../hooks/useSitePerformanceSources'
import { supabase } from '../lib/supabase'
import { shiftDate } from '../utils/budgetRevenue'
import { complianceStatusLabels } from '../utils/checklistCompliance'
import { dailyEntryRows, fetchDailyEntryCompliance } from '../utils/dailyEntryCompliance'
import { buildSitePerformance, summarizeSitePerformance } from '../utils/sitePerformance'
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
    return <Performance sites={sites} range={{ start, end: through < localToday ? through : localToday }} />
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
        const entry = cell.key === 'ownership' ? data.ownership.find(value => value.location_id === row.site.id) : null
        return <li key={cell.key}>{cell.label} · {complianceStatusLabels[cell.displayStatus]}
          {entry?.submitted_at && ` · Submitted ${timeLabel(entry.submitted_at, row.site.timezone)}`}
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

function Checklists({ source, assignment, sites, cadence, period }) {
  const [records, setRecords] = useState(null)
  const [record, setRecord] = useState(null)
  const [error, setError] = useState('')
  const { user } = useAuth()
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
      <ul>{keys.map(key => {
        const row = records.find(value => value.location_id === site.id && value.template_key === key)
        return <li key={key}>{checklistLabels[key]} · {row?.submitted_at ? `Submitted ${timeLabel(row.submitted_at, site.timezone)}` : row ? 'In progress' : 'No saved record'}
          {row?.can_open && row.submitted_at && <button className={control + ' ml-2'} onClick={() => open(row.id)}>Open record and photos</button>}
        </li>
      })}</ul>
    </div>)}
    {record && <ChecklistForm key={record.id} initial={record} user={user} previewReadOnly
      locationLabel={sites.find(site => site.id === record.location_id)?.name} onClose={() => setRecord(null)} />}
  </div>
}

function Performance({ sites, range }) {
  const { profile } = useAuth()
  const sources = useSitePerformanceSources(sites, range, false, false, false, true)
  if (!sources) return <p role="status">Loading site performance…</p>
  const rows = buildSitePerformance({ ...sources, locations: sites, range, budgetRows: [] })
  const number = value => value == null ? '—' : value.toLocaleString()
  return <div className="space-y-2 py-2">
    <p>Business dates {range.start}–{range.end} · {sources.errors.length ? 'Some sources are unavailable.' : 'Available site reporting sources.'}</p>
    {rows.map(row => {
      const metrics = summarizeSitePerformance([row])
      return <div className="border-b p-2" key={row.location.id}>
        <strong>{row.location.name}</strong> · Washes {number(metrics.tw)} · Memberships {number(metrics.ms)}
        {' · '}Conversion {metrics.conversion == null ? '—' : (100 * metrics.conversion).toFixed(1) + '%'}
        {metrics.coverage.tw.sources.length > 0 && <p className="text-sm">{metrics.coverage.tw.sources.join(', ')}</p>}
        {profile?.role === 'admin'
          ? <Link className="underline" to="/reports" state={{ report: 'sites', locationId: row.location.id, dateRange: range }}>Open Site Performance</Link>
          : <Link className="underline" to="/insights">Open Dashboard</Link>}
      </div>
    })}
  </div>
}
