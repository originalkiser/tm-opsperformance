import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { DashboardSiteCard, DashboardSiteGrid } from './DashboardSiteCards'
import { fetchChecklistCompliance } from '../utils/checklistCompliance.js'
import { complianceDateRange, dashboardComplianceRows } from '../utils/dashboardCompliance.js'

const statusLabels = { complete: 'Complete', pending: 'Pending', overdue: 'Overdue', none: 'Not due yet' }
const statusStyles = {
  complete: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  pending: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  overdue: 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
  none: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
}

async function loadCompliance(locations, range) {
  const ids = locations.map(site => site.id)
  const [checklist, budgets, ownership, calendar] = await Promise.all([
    fetchChecklistCompliance(supabase, range),
    supabase.from('budget_daily_entries').select('*').in('location_id', ids).gte('entry_date', range.start).lte('entry_date', range.end),
    supabase.from('ownership_log_entries').select('location_id,log_date,submitted_at').in('location_id', ids).gte('log_date', range.start).lte('log_date', range.end),
    supabase.rpc('pos_import_center_coverage_report', { p_start: range.start, p_end: range.end }),
  ])
  if ([budgets, ownership, calendar].some(result => result.error) ||
      !Array.isArray(calendar.data?.closures) || !Array.isArray(budgets.data) || !Array.isArray(ownership.data)) {
    throw new Error('Saved completion or closure records could not be verified.')
  }
  return { checklist, budgets: budgets.data, ownership: ownership.data, closures: calendar.data.closures }
}

export default function DashboardCompliance({ locations }) {
  const [now, setNow] = useState(() => new Date())
  const [result, setResult] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const sites = locations.filter(site => !site.exclude_from_reporting)
  let range
  try { range = sites.length ? complianceDateRange(sites, now) : null } catch { /* Invalid time zones prevent a reliable snapshot. */ }
  const scope = range && `${sites.map(site => site.id).sort().join(',')}:${range.start}:${range.end}`
  useEffect(() => {
    if (!range) return
    let active = true, generation = 0
    const load = () => {
      const request = ++generation
      setNow(new Date())
      loadCompliance(sites, range).then(data => {
        if (active && request === generation) setResult({ scope, data })
      }).catch(() => {
        if (active && request === generation) setResult({ scope, error: true })
      })
    }
    load()
    const timer = setInterval(load, 60000)
    return () => { active = false; clearInterval(timer) }
  }, [scope, refresh])

  const current = result?.scope === scope ? result : null
  const rows = current?.data ? dashboardComplianceRows(sites, current.data, now) : []
  const completed = rows.reduce((sum, row) => sum + row.completed, 0)
  const expected = rows.reduce((sum, row) => sum + row.tasks.length, 0)
  return <section aria-labelledby="dashboard-compliance" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-tm-dark-border dark:bg-tm-dark-surface">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="dashboard-compliance" className="font-brand text-base font-bold text-tm-navy dark:text-tm-teal">Compliance</h2>
      {!!rows.length && <span className="text-sm font-semibold tabular-nums">{completed}/{expected} network tasks complete</span>}
      <button type="button" className="rounded border px-3 py-1 text-xs font-semibold dark:border-tm-dark-border" onClick={() => setRefresh(value => value + 1)}>Refresh</button>
    </header>
    {!sites.length ? <p className="mt-2 text-sm">No reporting locations in this selection.</p>
      : !range || current?.error ? <p role="alert" className="mt-2 text-sm">Compliance unavailable. Verify site time zones, saved records, and the closure calendar.</p>
        : !current ? <p role="status" className="mt-2 text-sm">Loading compliance…</p>
          : <DashboardSiteGrid>
            {rows.map(row => {
              const overdue = row.tasks.some(task => task.status === 'overdue')
              const status = overdue ? 'overdue' : row.completed === row.tasks.length ? 'complete' : 'pending'
              const count = row.closed ? 'Closed' : row.unavailable ? 'Unavailable' : `${row.completed}/${row.tasks.length}`
              return <DashboardSiteCard key={row.site.id} name={row.site.name} flagged={overdue}>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                  <span className="text-gray-400 dark:text-tm-dark-muted">{row.date}</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold tabular-nums text-gray-600 dark:text-tm-dark-text">{count}</span>
                    {!!row.tasks.length && <span className={`rounded px-2 py-0.5 font-semibold ${statusStyles[status]}`}>{statusLabels[status]}</span>}
                  </div>
                </div>
                {!!row.tasks.length && <details className="text-xs">
                  <summary className="cursor-pointer text-gray-600 dark:text-tm-dark-text">Checklist details</summary>
                  <ul className="mt-2 space-y-1">
                    {row.tasks.map(task => <li key={task.task} className="flex items-center justify-between gap-2">
                      <span>{task.label}</span><span className={`shrink-0 rounded px-2 py-1 font-semibold ${statusStyles[task.status]}`}>{statusLabels[task.status]}</span>
                    </li>)}
                  </ul>
                </details>}
              </DashboardSiteCard>
            })}
          </DashboardSiteGrid>}
  </section>
}
