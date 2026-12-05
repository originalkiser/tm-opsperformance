import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { addChecklistDays, fetchChecklistCompliance } from '../utils/checklistCompliance.js'
import { complianceDateRange, dashboardComplianceRows } from '../utils/dashboardCompliance.js'

const statusLabels = { complete: 'Complete', pending: 'Pending', overdue: 'Overdue', none: 'Not due yet' }
const statusStyles = {
  complete: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  pending: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  overdue: 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
  none: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
}

async function loadCompliance(range) {
  const [checklist, templates, calendar] = await Promise.all([
    fetchChecklistCompliance(supabase, { ...range, start: addChecklistDays(range.start, -8) }),
    supabase.from('checklist_templates').select('key'),
    supabase.rpc('pos_import_center_coverage_report', { p_start: range.start, p_end: range.end }),
  ])
  if (templates.error || calendar.error || !Array.isArray(templates.data) || !Array.isArray(calendar.data?.closures)) {
    throw new Error('Checklist templates or closure records could not be verified.')
  }
  return { checklist, templateKeys: templates.data.map(row => row.key), closures: calendar.data.closures }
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
      loadCompliance(range).then(data => {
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
          : <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map(row => <li key={row.site.id} className="rounded-lg border border-slate-200 p-3 dark:border-tm-dark-border">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-semibold">{row.site.name}</span>
                <span className="font-semibold tabular-nums">{row.closed ? 'Closed' : row.unavailable ? 'Unavailable' : `${row.completed}/${row.tasks.length}`}</span>
              </div>
              <p className="text-xs text-[var(--tm-muted)]">{row.date}</p>
              {!!row.tasks.length && <ul className="mt-2 space-y-1 text-xs">
                {row.tasks.map(task => <li key={task.task} className="flex items-center justify-between gap-2">
                  <span>{task.label}{task.period && <span className="block text-[var(--tm-muted)]">Week of {task.period}</span>}</span><span className={`rounded px-2 py-1 font-semibold ${statusStyles[task.status]}`}>{statusLabels[task.status]}</span>
                </li>)}
              </ul>}
            </li>)}
          </ul>}
  </section>
}
