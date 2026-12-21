import { Link, useLocation } from 'react-router-dom'
import { useDisplayAuth } from '../contexts/AuthContext'
import { sectionsFor } from '../utils/reportNavigation.js'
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
  return <div id="report-sections" className="tm-am-links" role="group" aria-label="Report sections">
    {sections.map(({ id, label }) => {
      const current = selected === id ? 'page' : undefined
      if (reports) return <button key={id} type="button" className="tm-rail-link text-left" aria-current={current}
        onClick={() => { reports.choose(id); close() }}>{label}</button>
      return <Link key={id} to="/reports" state={{ report: id }} className="tm-rail-link"
        aria-current={current} onClick={close}>{label}</Link>
    })}
  </div>
}
