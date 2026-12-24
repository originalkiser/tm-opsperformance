import ReportLinks from './ReportLinks'
import AmEntryLinks from './AmEntryLinks'
import { BriefingBell, BriefingBanner } from '../leadership/BriefingAlerts'
import ManagerViewSwitch from './ManagerViewSwitch'
import HelpPanel from './HelpPanel'
import { useEffect, useRef, useState } from 'react'
import tmLogo from '../assets/trademark-badge.webp'
import { Link, useLocation } from 'react-router-dom'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { useDarkModeCtx } from '../contexts/DarkModeContext'
import SettingsModal from './SettingsModal'
import TargetsBell from './TargetsBell'
import { resourceAccess } from '../utils/resourceLibrary'
import { useChecklistAccess } from '../hooks/useChecklistAccess'
import '../styles/dashboardNavigation.css'

const sectionIcons = {
  home: 'M3 10l9-7 9 7v11h-6v-7H9v7H3z',
  market: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z M9 3v15 M15 6v15',
  location: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0z M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  ratings: 'M3 21v-7h6v7H3z M9 21V4h6v17H9z M15 21V9h6v12h-6z',
  '/employees': 'M15 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0z M4 21v-2a6 6 0 0 1 6-5.5h3A6 6 0 0 1 19 19v2',
  '/manager-scorecard': 'M4 20V4h16v16z M8 15v-3 M12 15V8 M16 15v-5',
  '/weekly-labor-planner': 'M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4 M7 14h3 M14 14h3 M7 17h3',
  '/checklists': 'M3 6l2 2 4-5 M12 6h9 M3 16l2 2 4-5 M12 16h9',
  '/am-entry/leadership': 'M3 4h18v14H9l-6 4z M7 9h10 M7 13h6',
  '/admin': 'M3 6h4 M11 6h10 M7 4h4v4H7z M3 12h10 M17 12h4 M13 10h4v4h-4z M3 18h4 M11 18h10 M7 16h4v4H7z',
  signout: 'M10 4H4v16h6 M9 12h12 M16 7l5 5-5 5',
  menu: 'M3 5h18 M3 12h18 M3 19h18',
  close: 'M5 5l14 14 M5 19L19 5',
  moon: 'M20.8 14A9 9 0 1 1 10 3.2 7 7 0 0 0 20.8 14z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0z M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.4 1.4 M17.6 17.6L19 19 M19 5l-1.4 1.4 M6.4 17.6L5 19',
  company: 'M3 3h7v8H3z M14 3h7v5h-7z M3 15h7v6H3z M14 12h7v9h-7z',
  '/': 'M8 5H5v16h14V5h-3 M8 3h8v4H8z M9 12h6 M9 16h4',
  '/maintenance': 'M14 4a6 6 0 0 0-4 7l-7 7a2.2 2.2 0 0 0 3 3l7-7a6 6 0 0 0 7-8l-4 4-3-3 3-4z',
  '/resources': 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18',
  '/reports': 'M3 3v18h18 M8 16v-5 M13 16V5 M18 16V8',
  '/am-entry': 'M3 21v-2a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v2 M13.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 4a4 4 0 0 1 0 7 M18 15a4 4 0 0 1 3 4v2',
  '/pos-import-center': 'M12 16V3 M7 8l5-5 5 5 M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5',
}

function DashboardIcon({ path }) {
  return <svg aria-hidden="true" className="tm-dashboard-icon" width="19" height="19" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={path} />
  </svg>
}

const overview = [
  { view: 'home', label: 'Home' },
  { view: 'company', label: 'Company overview' },
  { view: 'market', label: 'Market dashboard' },
  { view: 'location', label: 'Location dashboard' },
  { view: 'ratings', label: 'Performance ratings' },
]
const smallScreen = '(max-width: 1023px)'

export default function NavBar({ workspace, amAccess, reports } = {}) {
  const { profile, signOut, managerPreview, maintenance } = useAuth()
  const { pathname, search } = useLocation()
  const dashboard = pathname === '/insights'
  const railKey = profile?.id ? `tm_dashboard_rail:${profile.id}` : null
  const [compact, setCompact] = useState(() => {
    try { return !!railKey && localStorage.getItem(railKey) === 'compact' }
    catch { return false }
  })
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(smallScreen).matches)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const inAmEntry = pathname === '/am-entry' || pathname?.startsWith('/am-entry/')
  const inReports = pathname === '/reports' || pathname?.startsWith('/reports/')
    || ['/pos-performance', '/checklist-compliance', '/customer-reviews'].includes(pathname)
  const [openGroup, setOpenGroup] = useState(inAmEntry ? 'am' : inReports ? 'reports' : null)
  const amOpen = openGroup === 'am'
  const reportsOpen = openGroup === 'reports'
  const reportGroup = useRef(null)
  const amGroup = useRef(null)
  useEffect(() => {
    if (inAmEntry || inReports) setOpenGroup(inAmEntry ? 'am' : 'reports')
  }, [inAmEntry, inReports, pathname, search])
  useEffect(() => {
    if (openGroup && (!mobile || drawerOpen)) {
      const group = amOpen ? amGroup : reportGroup
      group.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [openGroup, amOpen, mobile, drawerOpen, compact])
  const drawer = useRef(null)
  const menu = useRef(null)
  const menuTrigger = useRef(null)
  const [showSettings, setShowSettings] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [dark, setAppearance, appearance = 'system'] = useDarkModeCtx()
  const canUseChecklists = useChecklistAccess()
  const isManager = profile?.role === 'admin' && !managerPreview
  const isGM = profile?.role === 'store'
  const active = profile?.is_active === true && !profile.deleted_at
  const canCompare = active && !managerPreview && (isManager || isGM)

  function closeMenu(restoreFocus = false) {
    if (!menu.current?.open) return
    menu.current.open = false
    if (restoreFocus) menuTrigger.current?.focus()
  }

  function toggleRail() {
    closeMenu()
    if (mobile) {
      drawer.current.showModal()
      setDrawerOpen(true)
      return
    }
    setCompact(!compact)
    try { if (railKey) localStorage.setItem(railKey, compact ? 'expanded' : 'compact') }
    catch { /* Keep the control usable when browser storage is disabled. */ }
  }

  useEffect(() => {
    if (typeof window === 'undefined') return
    const media = window.matchMedia(smallScreen)
    const resize = () => {
      drawer.current?.close()
      setDrawerOpen(false)
      setMobile(media.matches)
    }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])

  useEffect(() => {
    closeMenu(menu.current?.contains(document.activeElement))
    drawer.current?.close()
  }, [pathname, search])

  const views = overview.filter(item => item.view !== 'ratings' || canCompare)
  const view = new URLSearchParams(search).get('view')
  const selected = views.some(item => item.view === view) ? view : 'home'
  const groups = [
    { label: 'Overview', links: views.map(({ view, label }) => ({
      path: view === 'home' ? '/insights' : '/insights?view=' + view, label, view,
    })) },
    { label: 'Operations', links: [
      { path: '/', label: 'Site Entry' },
      ...(isManager || isGM ? [
        { path: '/employees', label: 'Employees' },
        { path: '/weekly-labor-planner', label: 'Weekly Labor Planner' },
      ] : []),
      ...(active && !managerPreview && (isGM || isManager) ? [{ path: '/manager-scorecard', label: isGM ? 'My Scorecard' : 'Site Manager Scorecard' }] : []),
      ...(canUseChecklists ? [{ path: '/checklists', label: 'Manager Checklists', children: ['/management-audits/monthly-site-assessment', '/management-audits/quarterly-safety-audit'] }] : []),
      ...(isGM && active ? [{ path: '/am-entry/leadership', label: 'Leadership Briefings' }] : []),
      ...(maintenance && !managerPreview ? [{ path: '/maintenance', label: 'Maintenance' }] : []),
      ...(resourceAccess(profile) ? [{ path: '/resources', label: 'Resources', children: ['/resources/help'] }] : []),
    ] },
    { label: 'Management', links: [
      ...(isManager || canCompare ? [{ path: '/reports', label: 'Reports', children: ['/pos-performance', '/checklist-compliance', '/reports/compliance/area-manager', '/customer-reviews'] }] : []),
      ...(isManager && active ? [{ path: '/am-entry', label: 'Leadership Workspace' }] : []),
      ...(isManager && active ? [{ path: '/pos-import-center', label: 'Import Center', children: ['/import-center/online-cancellations', '/import-center/monthly-budget', '/import-center/weekly-payroll', '/import-center/official-dvt', '/daily-pos-import', '/sales-reconciliation'] }] : []),
      ...(isManager ? [{ path: '/admin', label: 'Administration', children: ['/admin/area-manager-compliance'] }] : []),
    ] },
  ]

  const toggleLabel = mobile ? 'Open navigation' : compact ? 'Expand navigation' : 'Collapse navigation'
  const themeLabel = dark ? 'Switch to light mode' : 'Switch to dark mode'
  const item = 'tm-nav-item inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-2.5 text-sm font-semibold'
  const logo = <Link to="/" className="tm-nav-brand" onClick={() => drawer.current?.close()}>
    <img src={tmLogo} alt="Trademark Car Wash" width="2048" height="1230" />
    <span>TM Operations</span>
  </Link>
  const rail = <div className="tm-rail-content">
    <div className="tm-rail-head">
      {logo}
      {mobile && <button type="button" className="tm-nav-icon" aria-label="Close navigation" onClick={() => drawer.current.close()}>
        <DashboardIcon path={sectionIcons.close} />
      </button>}
    </div>
    <nav aria-label="Primary sections" className="tm-rail-sections">
      {groups.filter(group => group.links.length).map(group => <div role="group" aria-label={group.label} key={group.label}>
        <h2>{group.label}</h2>
        {group.links.map(({ path, label, children, view }) => {
          const current = view ? dashboard && view === selected : pathname === path
          if (path === '/am-entry' || path === '/reports') {
            const isReports = path === '/reports'
            const groupId = isReports ? 'report-sections' : 'am-entry-sections'
            const iconOnly = compact && !mobile
            const expanded = (isReports ? reportsOpen : amOpen) && !iconOnly
            return <div key={path} ref={isReports ? reportGroup : amGroup}>
              <button type="button" className="tm-rail-link tm-am-parent" aria-label={label}
                title={iconOnly ? label : undefined} aria-expanded={expanded}
                aria-current={(isReports ? inReports : inAmEntry) ? 'location' : undefined}
                aria-controls={expanded ? groupId : undefined}
                onClick={() => {
                  if (iconOnly) toggleRail()
                  setOpenGroup(expanded ? null : isReports ? 'reports' : 'am')
                }}>
                <DashboardIcon path={sectionIcons[path]} /><span>{label}</span>
                {!iconOnly && <svg className="ml-auto shrink-0" width="16" height="16" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d={expanded ? 'M5 12l5-5 5 5' : 'M5 8l5 5 5-5'} />
                </svg>}
              </button>
              {expanded && (isReports
                ? <ReportLinks reports={reports} close={() => drawer.current?.close()} />
                : <AmEntryLinks workspace={workspace} access={amAccess} close={() => drawer.current?.close()} />)}
            </div>
          }
          return <Link key={path} to={path} className="tm-rail-link" title={!mobile && compact ? label : undefined}
            onClick={() => drawer.current?.close()} aria-label={label}
            aria-current={current ? 'page' : children?.includes(pathname) ? 'location' : undefined}>
            <DashboardIcon path={sectionIcons[view || path]} /><span>{label}</span>
          </Link>
        })}
      </div>)}
    </nav>
    <div className="tm-rail-footer">
      <button type="button" className="tm-rail-link" aria-label="Sign Out" title={compact ? 'Sign Out' : undefined} onClick={() => {
        drawer.current?.close()
        signOut()
      }}>
        <DashboardIcon path={sectionIcons.signout} /><span>Sign Out</span>
      </button>
    </div>
  </div>

  return (
    <>
      <div className="tm-app-nav" data-rail={compact && !mobile ? 'compact' : 'expanded'}>
        <div className="tm-top-bar">
          <button type="button" className="tm-nav-icon tm-rail-toggle" aria-controls="tm-dashboard-links"
            aria-expanded={mobile ? drawerOpen : !compact} aria-label={toggleLabel}
            title={toggleLabel} onClick={toggleRail}>
            <DashboardIcon path={sectionIcons.menu} />
          </button>
          {mobile ? logo : <strong>Trademark Car Wash</strong>}
          <span className="tm-account-name">{managerPreview ? 'Manager View · Read-only' : profile?.name}</span>
          <div className="tm-nav-account">
            <button className="tm-nav-icon" type="button" aria-label={themeLabel} title={themeLabel}
              onClick={() => setAppearance(dark ? 'light' : 'dark')}>
              <DashboardIcon path={dark ? sectionIcons.sun : sectionIcons.moon} />
            </button>
            {isManager && <TargetsBell />}
            {!isManager && <BriefingBell />}
            <details ref={menu} className="relative" onKeyDown={event => {
              if (event.key === 'Escape' && !showHelp && !showSettings) {
                event.preventDefault()
                closeMenu(true)
              }
            }}>
              <summary ref={menuTrigger} className={`${item} tm-nav-summary cursor-pointer border border-gray-300 dark:border-tm-dark-border`}>
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="mr-2 h-4 w-4">
                  <path d="M5 7l5 5 5-5" />
                </svg>
                Menu
              </summary>

              <div className="tm-nav-panel tm-navy-controls text-white absolute right-0 top-full mt-2 grid w-80 max-w-[calc(100vw-1.5rem)] gap-3 rounded-xl border border-tm-teal/40 bg-tm-navy p-3 shadow-xl dark:bg-tm-dark-nav">
                {isManager && <Link to="/admin" className={item}
                  onClick={event => {
                    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) closeMenu(true)
                  }}>Administration</Link>}

                <div className={`grid gap-2 ${isManager ? 'border-t border-white/20 pt-3' : ''}`}>
                  {profile?.name && <p className="break-words px-3 text-sm text-tm-sky">{profile.name}</p>}
                  <ManagerViewSwitch />
                  <label className="flex items-center justify-between gap-2 px-3 text-sm font-semibold">
                    Appearance
                    <select aria-label="Appearance" value={appearance} onChange={event => setAppearance(event.target.value)}
                      className="tm-focus min-h-11 rounded-md border border-tm-teal/40 bg-tm-navy px-2 text-sm text-white">
                      <option value="system">System</option>
                      <option value="light">Light</option>
                      <option value="dark">Dark</option>
                    </select>
                  </label>
                  <div className="flex flex-wrap gap-1">
                    <button type="button" aria-haspopup="dialog" onClick={() => setShowSettings(true)} className={item}>Settings</button>
                    <button type="button" aria-haspopup="dialog" onClick={() => setShowHelp(true)} className={item}>Help</button>
                    <button type="button" onClick={signOut} className={item}>Sign Out</button>
                  </div>
                </div>
              </div>
            </details>
          </div>
        </div>
        {mobile ?
          <dialog id="tm-dashboard-links" aria-label="Main navigation" className="tm-rail" ref={drawer}
            onClose={() => setDrawerOpen(false)} onClick={event => {
              if (event.target === event.currentTarget) event.currentTarget.close()
            }}>
            {rail}
          </dialog> :
          <aside id="tm-dashboard-links" className="tm-rail" aria-label="Main navigation">{rail}</aside>}
      </div>
      {dashboard && !isManager && <BriefingBanner />}
      {showHelp && <HelpPanel onClose={() => setShowHelp(false)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
    </>
  )
}
