import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { DashboardSiteCard, DashboardSiteGrid } from './DashboardSiteCards'
import { fetchChecklistCompliance } from '../utils/checklistCompliance.js'
import { complianceDateRange, dashboardComplianceRows } from '../utils/dashboardCompliance.js'
import CompliancePanel from './CompliancePanel'
import { watchBudgetReport } from '../utils/budgetReportRefresh.js'

const statusLabels = { complete: 'Complete', pending: 'Pending', overdue: 'Overdue' }
const statusStyles = {
  complete: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  pending: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  overdue: 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
}

async function loadCompliance(range, allowed) {
  const checklist = await fetchChecklistCompliance(supabase, range)
  // Reports can return company-wide results. Keep only the selected sites
  // here, checking current market membership again on each refresh.
  if (!allowed) return { checklist, closures: checklist.closures }
  const locations = checklist.locations.filter(site => allowed.has(site.id) && allowed.get(site.id) === site.market)
  const ids = new Set(locations.map(site => site.id))
  const inScope = row => ids.has(row.location_id)
  return {
    checklist: {
      locations, submissions: checklist.submissions.filter(inScope), middayExcused: checklist.middayExcused?.filter(inScope),
      openingDue: checklist.openingDue?.filter(inScope),
      weekly_periods: checklist.weekly_periods?.filter(inScope), weekly_cycle_start: checklist.weekly_cycle_start,
    },
    closures: checklist.closures.filter(row => row.location_id === null || inScope(row)),
  }
}

export default function DashboardCompliance({ locations, account, assignedMarkets = [] }) {
  const [now, setNow] = useState(() => new Date())
  const [result, setResult] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const sites = locations.filter(site => !site.exclude_from_reporting)
  let range
  try { range = sites.length ? complianceDateRange(sites, now) : null } catch { /* Invalid time zones prevent a reliable snapshot. */ }
  const restricted = assignedMarkets.length > 0
  const scope = range && JSON.stringify([account, restricted, sites.map(site => [site.id, site.market]), range.start, range.end])
  useEffect(() => {
    if (!range) return
    const allowed = restricted ? new Map(sites.map(site => [site.id, site.market])) : null
    let active = true, busy = false
    const load = async () => {
      if (busy || document.visibilityState === 'hidden') return
      busy = true
      setNow(new Date())
      try {
        const data = await loadCompliance(range, allowed)
        if (active) setResult({ scope, data })
      } catch {
        if (active) setResult({ scope, error: true })
      } finally { busy = false }
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { active = false; stop() }
  }, [scope, refresh])

  const current = result?.scope === scope ? result : null
  const activeSites = restricted && current?.data ? current.data.checklist.locations : sites
  const rows = current?.data ? dashboardComplianceRows(activeSites, current.data, now) : []
  const completed = rows.reduce((sum, row) => sum + row.completed, 0)
  const expected = rows.reduce((sum, row) => sum + row.expected, 0)
  const late = rows.reduce((sum, row) => sum + row.tasks.filter(task => task.late).length, 0)
  const flagged = rows.some(row => row.tasks.some(task => task.status === 'overdue'))
  const summary = !activeSites.length ? 'No assigned sites selected'
    : !range || current?.error ? 'Site checklist status unavailable'
    : !current ? 'Loading site checklists…'
    : rows.some(row => row.unavailable) ? 'Incomplete site data'
      : expected ? `${completed}/${expected} site tasks complete` + (late ? ' · ' + late + ' submitted late' : '') : 'No required tasks'
  const label = assignedMarkets.length === 1 ? assignedMarkets[0] : 'Assigned markets'
  return <CompliancePanel id="dashboard-compliance" title="Compliance" summary={restricted ? label + ' · ' + summary : summary} flagged={flagged}
    storageKey={'tm_section_open_compliance:' + account} onRefresh={() => setRefresh(value => value + 1)}>
    {!activeSites.length ? <p className="mt-2 text-sm">No assigned locations match the current selection.</p>
      : !range || current?.error ? <p role="alert" className="mt-2 text-sm">Compliance unavailable. Verify site time zones, saved records, and the closure calendar.</p>
        : !current ? <p role="status" className="mt-2 text-sm">Loading compliance…</p>
          : <><p className="mt-1 text-xs">Site-local times · Late daily checklists count as complete.</p><DashboardSiteGrid>
            {rows.map(row => {
              const overdue = row.tasks.some(task => task.status === 'overdue')
              const status = overdue ? 'overdue' : row.completed === row.expected ? 'complete' : 'pending'
              const count = row.closed ? 'Closed' : row.unavailable ? 'Unavailable' : `${row.completed}/${row.expected}`
              return <DashboardSiteCard key={row.site.id} name={row.site.name} flagged={overdue}>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                  <span className="text-gray-400 dark:text-tm-dark-muted">{row.date}</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold tabular-nums text-gray-600 dark:text-tm-dark-text">{count}</span>
                    {!!row.tasks.length && <span className={`rounded px-2 py-0.5 font-semibold ${statusStyles[status]}`}>{statusLabels[status]}</span>}
                  </div>
                </div>
                {!!row.tasks.length && <details open className="text-xs">
                  <summary className="cursor-pointer text-gray-600 dark:text-tm-dark-text">Checklist details</summary>
                  <ul className="mt-2 space-y-1">
                    {row.tasks.map(task => <li key={task.task} className="flex flex-wrap items-center justify-between gap-1 border-t border-gray-100 py-1 dark:border-tm-dark-border">
                      <span>{task.label}{task.due && <span className="block opacity-75">Due {task.due}</span>}</span>
                      <span className="ml-auto flex flex-wrap items-center justify-end gap-2 tabular-nums">
                        {task.stamp || (task.status === 'complete' && 'Time unavailable')}
                        <span className={`rounded px-2 py-1 font-semibold ${task.late ? 'bg-amber-100 text-amber-900' : statusStyles[task.status]}`}>
                          {task.late ? 'Complete · Submitted late' : task.required ? statusLabels[task.status] : 'Completed early'}
                        </span>
                      </span>
                    </li>)}
                  </ul>
                </details>}
              </DashboardSiteCard>
            })}
          </DashboardSiteGrid></>}
  </CompliancePanel>
}
