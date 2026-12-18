import { useState } from 'react'

export default function CompliancePanel({ id, title, summary, flagged, storageKey, onRefresh, children }) {
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(storageKey) === 'true' } catch { return false }
  })
  const toggle = () => {
    const next = !open
    setOpen(next)
    try { localStorage.setItem(storageKey, String(next)) } catch {}
  }
  return <section aria-labelledby={id} className="tm-dashboard-section tm-compliance-card bg-white dark:bg-tm-dark-surface rounded-xl shadow-md dark:border dark:border-tm-dark-border overflow-hidden">
    <button type="button" aria-expanded={open} aria-controls={id + '-body'} onClick={toggle}
      className="tm-dashboard-section-heading w-full flex items-center justify-between px-5 py-3.5 hover:bg-gray-50 dark:hover:bg-tm-dark-card transition-colors">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-left">
        <span id={id} className="tm-dashboard-section-badge text-white text-xs font-brand font-bold px-2 py-1 rounded tracking-widest bg-tm-blue">{title}</span>
        <span className="tm-dashboard-section-subtitle text-sm" data-flagged={flagged || undefined}>
          {summary}
        </span>
      </div>
      <span className="tm-dashboard-section-chevron text-gray-400 dark:text-tm-dark-muted">
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={`w-4 h-4 transition-transform duration-200 ${open ? '' : '-rotate-90'}`}>
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd"/>
        </svg>
      </span>
    </button>
    <div id={id + '-body'} hidden={!open} className="tm-dashboard-section-body px-4 pb-5 pt-4 sm:px-5 border-t border-gray-100 dark:border-tm-dark-border">
      {open && <>
        <div className="flex justify-end">
          <button type="button" className="min-h-9 rounded border px-3 py-1 text-xs font-semibold dark:border-tm-dark-border" onClick={onRefresh}>Refresh</button>
        </div>
        {children}
      </>}
    </div>
  </section>
}
