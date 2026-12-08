import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { DashboardSiteCard, DashboardSiteGrid } from './DashboardSiteCards'
import { fetchChecklistCompliance } from '../utils/checklistCompliance.js'
import { complianceDateRange, dashboardComplianceRows } from '../utils/dashboardCompliance.js'

const OPEN_STORAGE_KEY = 'tm_section_open_compliance'

const statusLabels = { complete: 'Complete', pending: 'Pending', overdue: 'Overdue' }
const statusStyles = {
  complete: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  pending: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  overdue: 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
}

async function loadCompliance(range) {
  const [checklist, calendar] = await Promise.all([
    fetchChecklistCompliance(supabase, range),
    supabase.rpc('pos_import_center_coverage_report', { p_start: range.start, p_end: range.end }),
  ])
  if (calendar.error || !Array.isArray(calendar.data?.closures)) {
    throw new Error('Closure records could not be verified.')
  }
  return { checklist, closures: calendar.data.closures }
}

export default function DashboardCompliance({ locations }) {
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(OPEN_STORAGE_KEY) === 'true' } catch { return false }
  })
  const toggle = () => {
    const next = !open
    setOpen(next)
    try { localStorage.setItem(OPEN_STORAGE_KEY, String(next)) } catch {}
  }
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
  const expected = rows.reduce((sum, row) => sum + row.expected, 0)
  return <section aria-labelledby="dashboard-compliance" className="tm-dashboard-section bg-white dark:bg-tm-dark-surface rounded-xl shadow-md dark:border dark:border-tm-dark-border overflow-hidden">
    <button type="button" aria-expanded={open} aria-controls="dashboard-compliance-body" onClick={toggle}
      className="tm-dashboard-section-heading w-full flex items-center justify-between px-5 py-3.5 hover:bg-gray-50 dark:hover:bg-tm-dark-card transition-colors">
      <div className="flex flex-wrap items-center gap-3 text-left">
        <span id="dashboard-compliance" className="tm-dashboard-section-badge text-white text-xs font-brand font-bold px-2 py-1 rounded tracking-widest bg-tm-blue">COMPLIANCE</span>
        <span className="tm-dashboard-section-subtitle text-sm text-gray-500 dark:text-tm-dark-muted">
          {rows.length ? `${completed}/${expected} network tasks complete` : 'Site checklist compliance'}
        </span>
      </div>
      <span className="tm-dashboard-section-chevron text-gray-400 dark:text-tm-dark-muted">
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={`w-4 h-4 transition-transform duration-200 ${open ? '' : '-rotate-90'}`}>
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd"/>
        </svg>
      </span>
    </button>
    <div id="dashboard-compliance-body" hidden={!open} className="tm-dashboard-section-body px-4 pb-5 pt-4 sm:px-5 border-t border-gray-100 dark:border-tm-dark-border">
    {open && <>
    <div className="flex justify-end">
      <button type="button" className="rounded border px-3 py-1 text-xs font-semibold dark:border-tm-dark-border" onClick={() => setRefresh(value => value + 1)}>Refresh</button>
    </div>
    {!sites.length ? <p className="mt-2 text-sm">No reporting locations in this selection.</p>
      : !range || current?.error ? <p role="alert" className="mt-2 text-sm">Compliance unavailable. Verify site time zones, saved records, and the closure calendar.</p>
        : !current ? <p role="status" className="mt-2 text-sm">Loading compliance…</p>
          : <DashboardSiteGrid>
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
                {!!row.tasks.length && <details className="text-xs">
                  <summary className="cursor-pointer text-gray-600 dark:text-tm-dark-text">Checklist details</summary>
                  <ul className="mt-2 space-y-1">
                    {row.tasks.map(task => <li key={task.task} className="flex items-center justify-between gap-2">
                      <span>{task.label}</span><span className={`shrink-0 rounded px-2 py-1 font-semibold ${statusStyles[task.status]}`}>{task.required ? statusLabels[task.status] : 'Completed early'}</span>
                    </li>)}
                  </ul>
                </details>}
              </DashboardSiteCard>
            })}
          </DashboardSiteGrid>}
    </>}
    </div>
  </section>
}
