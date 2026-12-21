import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useDisplayAuth } from '../contexts/AuthContext'
import { sectionsFor, orderedReports, moveReport } from '../utils/reportNavigation.js'
import { usePayrollAccess } from './WeeklyPayroll'

const shortcuts = {
  '/pos-performance': 'sites',
  '/customer-reviews': 'customer_reviews',
  '/checklist-compliance': 'checklist_compliance',
  '/reports/compliance/area-manager': 'checklist_compliance',
}

export default function ReportLinks({ reports, close }) {
  const { pathname } = useLocation()
  const { profile, locations = [], managerPreview, maintenance } = useDisplayAuth()
  const payrollScope = usePayrollAccess(reports || managerPreview ? null : profile?.id)
  const sections = reports?.sections ?? sectionsFor({
    profile, managerPreview, maintenance, payrollScope,
    locations: locations.filter(site => !site.exclude_from_reporting),
  })
  const selected = reports?.selected ?? shortcuts[pathname]
  return <ReportMenu key={profile?.id} account={profile?.id} sections={sections} selected={selected} reports={reports} close={close} />
}

export function ReportMenu({ account, sections: available, selected, reports, close }) {
  const storageKey = 'tm_report_order:' + account
  const [order, setOrder] = useState(() => {
    try { return account ? JSON.parse(localStorage.getItem(storageKey)) : null }
    catch { return null }
  })
  const [editing, setEditing] = useState(false)
  const [warning, setWarning] = useState(false)
  const sections = orderedReports(available, order)
  function save(next) {
    setOrder(next)
    try {
      if (next) localStorage.setItem(storageKey, JSON.stringify(next))
      else localStorage.removeItem(storageKey)
      setWarning(false)
    } catch { setWarning(true) }
  }
  return <div id="report-sections" className="tm-am-links" role="group" aria-label="Report sections">
    {account && sections.length > 1 && <div className="flex items-center justify-between px-1 text-xs font-semibold">
      <button type="button" className="min-h-9 px-1 underline underline-offset-2" aria-pressed={editing}
        onClick={() => setEditing(value => !value)}>{editing ? 'Done' : 'Reorder reports'}</button>
      {editing && <button type="button" className="min-h-9 px-1 underline underline-offset-2" onClick={() => save(null)}>Reset order</button>}
    </div>}
    {warning && <p role="alert" className="p-1 text-xs">This browser couldn’t save your report order.</p>}
    {sections.map(({ id, label }, index) => {
      if (editing) return <div key={id} className="flex items-center gap-1 py-1 pl-1 text-xs">
        <span className="min-w-0 flex-1 break-words">{label}</span>
        {[-1, 1].map(step => <button key={step} type="button" disabled={!sections[index + step]}
          className="h-11 w-11 shrink-0 rounded border text-base disabled:opacity-30 lg:h-8 lg:w-8"
          aria-label={'Move ' + label + (step < 0 ? ' up' : ' down')}
          onClick={() => save(moveReport(sections, index, step, order))}>{step < 0 ? '↑' : '↓'}</button>)}
      </div>
      const current = selected === id ? 'page' : undefined
      if (reports) return <button key={id} type="button" className="tm-rail-link text-left" aria-current={current}
        onClick={() => { reports.choose(id); close() }}>{label}</button>
      return <Link key={id} to="/reports" state={{ report: id }} className="tm-rail-link"
        aria-current={current} onClick={close}>{label}</Link>
    })}
  </div>
}
