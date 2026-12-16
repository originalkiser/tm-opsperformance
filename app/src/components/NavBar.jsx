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

export default function NavBar() {
  const { profile, signOut, managerPreview, maintenance } = useAuth()
  const { pathname } = useLocation()
  const isManager = profile?.role === 'admin'
  const [showSettings, setShowSettings] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [, setAppearance, appearance = 'system'] = useDarkModeCtx()
  const menu = useRef(null)
  const menuTrigger = useRef(null)

  function closeMenu(restoreFocus = false) {
    if (!menu.current?.open) return
    menu.current.open = false
    if (restoreFocus) menuTrigger.current?.focus()
  }

  useEffect(() => {
    const panel = menu.current
    if (panel?.open) {
      const hadFocus = panel.contains(document.activeElement)
      panel.open = false
      if (hadFocus) menuTrigger.current?.focus()
    }
  }, [pathname])

  const item = 'tm-nav-item inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-2.5 text-sm font-semibold'
  const primary = [
    { path: '/insights', label: 'Dashboard' },
    { path: '/', label: 'Site Entry', children: ['/employees', '/weekly-labor-planner', '/checklists', ...(!isManager ? ['/am-entry/leadership'] : [])] },
    ...(maintenance && !managerPreview ? [{ path: '/maintenance', label: 'Maintenance' }] : []),
    ...(resourceAccess(profile) ? [{ path: '/resources', label: 'Resources', children: ['/resources/help'] }] : []),
    ...(isManager || (!managerPreview && profile?.role === 'store' && profile.is_active === true && !profile.deleted_at) ? [
      { path: '/reports', label: 'Reports', children: ['/pos-performance', '/checklist-compliance', '/reports/compliance/area-manager'] },
    ] : []),
    ...(isManager ? [
      { path: '/am-entry', label: 'AM Entry', children: ['/am-entry/leadership'] },
    ] : []),
    ...(isManager && profile.is_active === true && !profile.deleted_at ? [
      { path: '/pos-import-center', label: 'Import Center', children: ['/import-center/online-cancellations', '/import-center/monthly-budget', '/daily-pos-import', '/sales-reconciliation'] },
    ] : []),
  ]
  const adminPage = pathname === '/admin'

  return (
    <>
      <nav aria-label="Main navigation" className="tm-app-nav tm-navy-controls relative z-40 border-b border-tm-teal/20 bg-tm-navy text-white dark:bg-tm-dark-nav">
        <div className="mx-auto flex min-h-14 max-w-screen-2xl flex-wrap items-center gap-x-2 px-3 sm:px-5 lg:flex-nowrap lg:gap-x-3">
          <Link to="/" className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg">
            <img src={tmLogo} alt="Trademark Car Wash" width="2048" height="1230" className="h-9 w-auto sm:h-10" />
            <span className="hidden font-brand text-sm font-bold sm:inline">TM Operations</span>
          </Link>

          <div aria-label="Primary sections" className="order-last flex w-full min-w-0 items-center gap-1 overflow-x-auto py-1 lg:order-none lg:w-auto">
            {primary.map(({ path, label, children }) => <Link key={path} to={path} className={item}
              aria-current={pathname === path ? 'page' : children?.includes(pathname) ? 'location' : undefined}>{label}</Link>)}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {isManager && <TargetsBell />}
            {!isManager && <BriefingBell />}
            <details ref={menu} className="relative" onKeyDown={event => {
              if (event.key === 'Escape' && !showHelp && !showSettings) {
                event.preventDefault()
                closeMenu(true)
              }
            }}>
              <summary ref={menuTrigger} className={`${item} tm-nav-summary cursor-pointer border ${adminPage ? 'border-tm-teal text-tm-teal' : 'border-white/30'}`}>
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="mr-2 h-4 w-4">
                  <path d="M3 5h14M3 10h14M3 15h14" />
                </svg>
                Menu
              </summary>

              <div className="tm-nav-panel absolute right-0 top-full mt-2 grid w-80 max-w-[calc(100vw-1.5rem)] gap-3 rounded-xl border border-tm-teal/40 bg-tm-navy p-3 shadow-xl dark:bg-tm-dark-nav">
                {isManager && <Link to="/admin" className={item} aria-current={adminPage ? 'page' : undefined}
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
      </nav>
      {pathname === "/insights" && !isManager && <BriefingBanner />}
      {showHelp && <HelpPanel onClose={() => setShowHelp(false)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
    </>
  )
}
