import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDisplayAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { watchBudgetReport } from '../utils/budgetReportRefresh.js'
import { loadAreaRows } from '../utils/dashboardAreaCompliance.js'
import { timingLabels } from '../leadership/areaManagerComplianceScoring.js'
import CompliancePanel from './CompliancePanel'
import DashboardCompliance from './DashboardCompliance'
import { DashboardSiteCard, DashboardSiteGrid } from './DashboardSiteCards'

export const reviewStatuses = {
  complete: 'Signed', late: 'Signed · Late', draft: 'Draft', pending: 'Pending',
  overdue: 'Overdue', weekend: 'Optional', pto: 'PTO · Optional',
}

export function reviewStatusStyle(status) {
  switch (status) {
    case 'complete': return 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'
    case 'overdue': return 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200'
    case 'late': return 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'
    default: return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
  }
}

function ReviewCard({ row, mine }) {
  return <DashboardSiteCard name={row.name + (mine ? ' (you)' : '')} flagged={row.status === 'overdue'}>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="font-semibold">{row.market}</span>
      <time dateTime={row.date}>{row.date}</time>
    </div>
    <div className="my-2 flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className={'rounded px-2 py-1 font-semibold ' + reviewStatusStyle(row.status)}>{reviewStatuses[row.status]}</span>
      {row.tasks.length > 0 && <span className="tabular-nums">{row.expected ? row.completed + '/' + row.expected + ' credited' : 'All N/A'}</span>}
    </div>
    {row.submitted && <p className="text-xs">Submitted {row.submitted}</p>}
    {row.tasks.length > 0 && <details className="text-xs">
      <summary className="cursor-pointer py-1">Checklist details</summary>
      <ul className="divide-y dark:divide-tm-dark-border">
        {row.tasks.map(task => <li key={task.id} className="flex items-start justify-between gap-2 py-2">
          <span className="min-w-0 break-words">{task.label}{task.completed && <span className="block">{task.completed}</span>}</span>
          <span className="shrink-0 font-semibold">{task.status === 'saved' ? 'Saved' : !row.required && task.status !== 'na' ? (row.status === 'complete' ? 'Completed' : 'Optional') : timingLabels[task.status]}</span>
        </li>)}
      </ul>
    </details>}
    <Link to="/am-entry/leadership/compliance" state={{ complianceAssignment: row.assignmentId, complianceDate: row.date }}
      className="mt-1 inline-flex min-h-10 items-center text-sm font-semibold text-[var(--overview-accent)] underline">
      {mine ? 'Open my checklist' : 'View checklist'}
    </Link>
  </DashboardSiteCard>
}

export function AreaPanel({ account, rows, reviewer, onRefresh }) {
  const [choice, setChoice] = useState('')
  const markets = [...new Set((rows || []).map(row => row.market))].sort()
  const market = reviewer && markets.includes(choice) ? choice : ''
  const visible = (rows || []).filter(row => !market || row.market === market)
  const required = visible.filter(row => row.required)
  const signed = required.filter(row => ['complete', 'late'].includes(row.status)).length
  const overdue = required.filter(row => row.status === 'overdue').length
  // Markets can be on different local dates. Keep optional signatures
  // separate so they never offset a missed weekday or add a requirement.
  const optionalSigned = visible.filter(row => !row.required && row.status === 'complete').length
  const parts = []
  if (market) parts.push(market)
  if (required.length) parts.push(signed + '/' + required.length + (required.length === 1 ? ' review signed' : ' reviews signed'))
  if (overdue) parts.push(overdue + ' overdue')
  if (optionalSigned) parts.push(optionalSigned + (optionalSigned === 1 ? ' optional review signed' : ' optional reviews signed'))
  else if (!required.length) parts.push(visible.some(row => row.status === 'pto') ? 'Optional today · PTO' : 'Weekend reviews are optional')
  const summary = !rows ? 'Review status unavailable' : !visible.length ? 'No reviews found' : parts.join(' · ')
  return <CompliancePanel id="dashboard-area-compliance" title="Area Manager Daily Market Review" summary={summary} flagged={overdue > 0}
    storageKey={'tm_section_open_am_compliance:' + account} onRefresh={onRefresh}>
    {!rows ? <p role="alert">Unable to verify daily reviews. Select Refresh to try again.</p>
      : !visible.length ? <p role="status">No daily reviews were found for your assignments today.</p>
        : <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="max-w-prose text-sm my-2">Today’s review includes yesterday’s entries and checklists. Sign by 6:00 PM market local time Monday through Friday. Cards show saved progress. Only signed reviews count toward compliance. Weekends and scheduled PTO are optional.</p>
            {reviewer && markets.length > 1 && <label className="flex max-w-full flex-wrap items-center gap-2 text-sm">Review market
              <select className="min-h-10 max-w-full rounded border bg-transparent px-2 dark:bg-tm-dark-card"
                value={market} onChange={event => setChoice(event.target.value)}>
                <option value="">All markets</option>
                {markets.map(value => <option key={value}>{value}</option>)}
              </select>
            </label>}
          </div>
          <DashboardSiteGrid>
            {visible.map(row => <ReviewCard key={row.assignmentId} row={row} mine={account === row.accountId} />)}
          </DashboardSiteGrid>
        </>}
  </CompliancePanel>
}

// Home uses the AM service's Super Admin check, never the general Admin role.
// Site Health, company KPIs and existing Reports keep their own access rules.
export default function HomeCompliance({ filteredLocations }) {
  const { profile, locations, managerPreview } = useDisplayAuth()
  const id = profile?.is_active === true && !profile.deleted_at && ['admin', 'store'].includes(profile.role) ? profile.id : null
  const scope = id && !managerPreview ? id + ':' + profile.role : null
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision(value => value + 1)
  useEffect(() => {
    if (!scope) return
    let active = true, busy = false
    const load = async () => {
      if (busy || document.visibilityState === 'hidden') return
      busy = true
      try {
        const { data, error } = await supabase.rpc('read_area_manager_compliance', { payload: { mode: 'access' } })
        if (!active) return
        if (error || typeof data?.reviewer !== 'boolean' || typeof data.assigned !== 'boolean') throw Error()
        const reviewer = data.reviewer
        const visible = reviewer || data.assigned
        const rows = visible ? await loadAreaRows(supabase, { id, reviewer }).catch(() => null) : null
        if (active) setResult({ scope, reviewer, visible, rows })
      } catch {
        if (active) setResult({ scope, error: true })
      } finally { busy = false }
    }
    load()
    const stop = watchBudgetReport(load, { schedule: callback => setInterval(callback, 60000) })
    return () => { active = false; stop() }
  }, [scope, revision])

  if (!id) return null
  const current = scope && result?.scope === scope ? result : null
  // A GM's assigned location is independent of company-wide metric filters.
  const mine = profile.role === 'store' && profile.location_id
    ? locations.filter(site => site.id === profile.location_id && !site.exclude_from_reporting) : []
  // The daily report includes each active assignment even on weekends and
  // before any answers are saved. Home filters can only narrow that scope.
  const markets = profile.role === 'admin' && current?.visible && !current.reviewer
    ? [...new Set((current.rows ?? []).filter(row => row.accountId === id && row.market?.trim()).map(row => row.market))].sort()
    : []
  let sites = mine
  if (profile.role === 'admin' && current?.reviewer) sites = filteredLocations
  else if (markets.length) sites = filteredLocations.filter(site => !site.exclude_from_reporting && markets.includes(site.market))
  return <>
    {(sites.length > 0 || markets.length > 0) && <DashboardCompliance locations={sites} account={id} assignedMarkets={markets} />}
    {current?.error && <p role="alert" className="p-3 text-sm">Unable to verify compliance access. <button className="underline" type="button" onClick={refresh}>Retry</button></p>}
    {current?.visible && <AreaPanel key={scope} account={id} reviewer={current.reviewer} rows={current.rows} onRefresh={refresh} />}
  </>
}
