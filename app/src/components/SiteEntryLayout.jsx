import { NavLink, Outlet } from 'react-router-dom'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { useChecklistAccess } from '../hooks/useChecklistAccess'
import NavBar from './NavBar'
import '../styles/reportsColors.css'

export default function SiteEntryLayout() {
  const { profile } = useAuth()
  const canUseChecklists = useChecklistAccess()
  const showStaffTools = ['admin', 'store'].includes(profile?.role)
  const sections = [
    { path: '/', label: 'Daily Entry' },
    ...(showStaffTools ? [
      { path: '/employees', label: 'Employees' },
      { path: '/weekly-labor-planner', label: 'Weekly Labor Planner' },
    ] : []),
    ...(canUseChecklists ? [{ path: '/checklists', label: 'Manager Checklists' }] : []),
    ...(profile?.role === 'store' && profile.is_active === true ? [{ path: '/am-entry/leadership', label: 'Leadership Briefings' }] : []),
  ]

  return <div className="tm-site-entry-shell min-h-screen bg-tm-cream dark:bg-tm-dark-bg">
    <div className="labor-no-print"><NavBar /></div>
    <div className="tm-reports-layout flex min-h-[calc(100vh-3.5rem)] print:block print:min-h-0">
      <aside className="tm-reports-sidebar labor-no-print w-48 shrink-0 border-r lg:w-52">
        <p className="tm-reports-sidebar-toggle hidden items-center border-b px-4 font-brand font-bold sm:flex">Site Entry</p>
        <nav aria-label="Site Entry" className="tm-reports-navigation">
          {sections.map(({ path, label }) => <NavLink key={path} to={path} end
            className="tm-reports-nav-item flex w-full items-center whitespace-nowrap px-3 py-2 font-brand text-xs font-semibold">
            {label}
          </NavLink>)}
        </nav>
      </aside>
      <div className="tm-site-entry-content min-w-0 flex-1"><Outlet /></div>
    </div>
  </div>
}
