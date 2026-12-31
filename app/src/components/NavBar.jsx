import PreviousPage from './PreviousPage'
import { createPortal } from 'react-dom'
import { ReportMenu } from './ReportLinks'
import { usePayrollAccess } from './WeeklyPayroll'
import useOfficialDvtAccess from '../hooks/useOfficialDvtAccess'
import { useComplianceAccess } from '../hooks/useComplianceAccess'
import { sectionPath, reviewPath, sectionFor } from '../leadership/amNavigation.js'
import { sectionsFor } from '../utils/reportNavigation.js'
import { currentGroup, workspaceGroups, workspaceDestinations, searchWorkspace } from '../utils/workspaceNavigation.js'
import { savedEntryLocation, rememberEntryLocation } from '../utils/locationAccess.js'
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
import ReturnToActionCenter from './ReturnToActionCenter'
import { resourceAccess } from '../utils/resourceLibrary'
import { useChecklistAccess } from '../hooks/useChecklistAccess'
import '../styles/dashboardNavigation.css'

const sectionIcons = {
  home: 'M3 10l9-7 9 7v11h-6v-7H9v7H3z',
  market: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z M9 3v15 M15 6v15',
  location: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0z M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  ratings: 'M3 21v-7h6v7H3z M9 21V4h6v17H9z M15 21V9h6v12h-6z',
  '/employees': 'M15 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0z M4 21v-2a6 6 0 0 1 6-5.5h3A6 6 0 0 1 19 19v2',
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
  '/manager-scorecard': 'M4 20V4h16v16z M8 15v-3 M12 15V8 M16 15v-5',
  '/am-entry': 'M3 21v-2a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v2 M13.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 4a4 4 0 0 1 0 7 M18 15a4 4 0 0 1 3 4v2',
  '/pos-import-center': 'M12 16V3 M7 8l5-5 5 5 M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5',
}

function DashboardIcon({ path }) {
  return <svg aria-hidden="true" className="tm-dashboard-icon" width="19" height="19" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={path} />
  </svg>
}

const smallScreen = '(max-width: 1023px)'

export default function NavBar({ workspace, amAccess, reports, entry } = {}) {
  const { profile, signOut, managerPreview, impersonating, maintenance, user, locations = [] } = useAuth()
  const { pathname = '/', search, state } = useLocation()
  const dashboard = pathname === '/insights'
  const actionCenter = pathname === '/action-center'
  const railKey = profile?.id ? `tm_dashboard_rail:${profile.id}` : null
  const [compact, setCompact] = useState(() => {
    try { return !!railKey && localStorage.getItem(railKey) === 'compact' }
    catch { return false }
  })
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(smallScreen).matches)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const query = new URLSearchParams(search)
  const current = currentGroup(pathname, query)
  const [openGroup, setOpenGroup] = useState(current)
  const [term, setTerm] = useState('')
  const [actionSlot, setActionSlot] = useState(null)
  const finder = useRef(null)
  const expandedGroup = useRef(null)
  const iconOnly = compact && !mobile
  useEffect(() => { setOpenGroup(current) }, [current, pathname, search])
  useEffect(() => {
    if (!iconOnly && (!mobile || drawerOpen)) {
      const node = expandedGroup.current
      const selected = node?.querySelector('[aria-current="page"]')
      const target = selected || node
      target?.scrollIntoView({ block: 'nearest' })
    }
  }, [openGroup, mobile, drawerOpen, iconOnly])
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

  const account = !managerPreview && user?.id
  const [saved, setSaved] = useState(() => savedEntryLocation(locations, account))
  useEffect(() => { if (entry) setSaved(entry.id) }, [entry])
  const site = locations.find(row => row.id === (entry ? entry.id : saved)) ||
    (locations.length === 1 ? locations[0] : null)
  const canPick = isManager && active && locations.length > 1
  const canSetDefault = !['/', '/employees', '/weekly-labor-planner', '/checklists'].includes(pathname)
  const searchable = !!active && (isManager || isGM)
  const [finding, setFinding] = useState(false)
  const permissions = useComplianceAccess(!amAccess && isManager && active && (finding || openGroup === 'Leadership'))
  const payroll = usePayrollAccess((finding || ['Import Center','Reports','Workforce'].includes(openGroup)) &&
    !managerPreview && active ? profile.id : null)
  const dvt = useOfficialDvtAccess(isManager && active && (finding || openGroup === 'Import Center') ? profile.id : null)
  const available = isManager || canCompare ? reports?.sections ?? sectionsFor({
    profile, managerPreview, maintenance, payrollScope: payroll,
    locations: locations.filter(row => !row.exclude_from_reporting),
  }) : []
  const groups = workspaceGroups({
    manager: isManager, gm: isGM, active, preview: managerPreview, impersonating, maintenance,
    checklists: canUseChecklists, resources: resourceAccess(profile), reports: available,
    review: (amAccess ?? permissions).visible && { label: 'Area Manager Daily Market Review', path: reviewPath },
    weekDate: workspace?.date ?? state?.weekDate, locked: workspace?.locked,
    payroll: payroll === 'super', dvt, site,
  })
  const reportId = reports?.selected || ({ '/customer-reviews': 'customer_reviews',
    '/checklist-compliance': 'checklist_compliance', '/reports/compliance/area-manager': 'checklist_compliance',
  })[pathname]
  function isSelected(item) {
    if (item.report) return item.report === reportId
    if (item.board) return item.board === (state?.board || 'To do')
    if (item.tab) return item.tab === entry?.tab
    if (dashboard) return item.path === '/insights?view=' + query.get('view')
    if (pathname === '/am-entry/leadership' && isManager)
      return item.path === sectionPath(workspace?.tab ?? sectionFor(search))
    if (pathname === '/admin' && query.has('category')) return item.path === '/admin?category=' + query.get('category')
    return item.path === pathname && !(pathname === '/' && entry?.tab)
  }
  const group = groups.find(row => row.label === current)
  const selected = group && workspaceDestinations(group).find(isSelected)
  const title = actionCenter ? 'Action Center' : selected?.label || group?.label || 'Home'
  const [meetingsOpen, setMeetingsOpen] = useState(!!selected?.parent)
  useEffect(() => {
    if (selected?.parent) setMeetingsOpen(true)
  }, [selected?.path])
  const results = finding ? searchWorkspace([
    { label: 'Workspace', items: [{ label: 'Home', path: '/insights' },
      ...(managerPreview ? [] : [{ label: 'Action Center', path: '/action-center', disabled: workspace?.locked }])] }, ...groups,
  ], term) : []
  function closeNavigation() {
    drawer.current?.close()
    finder.current?.close()
  }
  useEffect(() => {
    if (!finding) return
    const results = finder.current?.querySelector('.tm-find-list')
    if (results) results.scrollTop = 0
  }, [term, finding])

  function openSearch() {
    closeMenu()
    drawer.current?.close()
    setTerm('')
    setFinding(true)
    finder.current.showModal()
    finder.current.querySelector('input').focus()
  }
  useEffect(() => {
    if (!searchable || typeof window === 'undefined') return
    function shortcut(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' &&
        !event.defaultPrevented && !document.querySelector('dialog[open]:not(.tm-rail)')) {
        event.preventDefault()
        openSearch()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [searchable])

  function destination(item, selected = false) {
    const key = (item.group || '') + item.label
    const text = <span>{item.label}{item.group && <small>{item.group}</small>}</span>
    const props = { className: 'tm-rail-link', 'aria-current': selected ? 'page' : undefined }
    if (item.disabled) return <span key={key} {...props} aria-disabled="true">{text}</span>
    if ((item.report && reports) || (item.tab && entry?.choose && pathname === '/')) {
      return <button type="button" key={key} {...props} onClick={() => {
        closeNavigation()
        if (item.tab) entry.choose(item.tab)
        else reports.choose(item.report)
      }}>{text}</button>
    }
    return <Link key={key} {...props} to={item.path} state={item.state} onClick={closeNavigation}>{text}</Link>
  }

  function meetingSpace(item) {
    return <div key={item.label}>
      <button type="button" className="tm-rail-link tm-am-parent" aria-expanded={meetingsOpen}
        aria-controls="meeting-space-links" onClick={() => setMeetingsOpen(open => !open)}>
        <span>{item.label}</span><span aria-hidden="true" className="tm-chevron">›</span>
      </button>
      <div id="meeting-space-links" className="tm-am-links tm-meeting-links" hidden={!meetingsOpen}
        role="group" aria-label={item.label}>
        {item.items.map(child => destination(child, current === 'Leadership' && isSelected(child)))}
      </div>
    </div>
  }

  function category(row) {
    const expanded = !iconOnly && openGroup === row.label
    const id = 'nav-' + row.label.replaceAll(' ', '-')
    return <div key={row.label} ref={expanded ? expandedGroup : null}>
      <button type="button" className="tm-rail-link tm-am-parent" aria-label={row.label}
        title={iconOnly ? row.label : undefined} aria-expanded={expanded}
        aria-current={current === row.label ? 'location' : undefined}
        aria-controls={expanded ? id : undefined} onClick={() => {
          if (iconOnly) toggleRail()
          setOpenGroup(expanded ? '' : row.label)
        }}>
        <DashboardIcon path={sectionIcons[row.icon]} /><span>{row.label}</span>
        {!iconOnly && <span aria-hidden="true" className="tm-chevron">›</span>}
      </button>
      {expanded && <div id={id}>
        {row.label === 'Reports' ?
          <ReportMenu key={profile?.id} account={profile?.id} sections={available} selected={reportId}
            reports={reports} close={closeNavigation} /> :
          <div className="tm-am-links" role="group" aria-label={row.label + ' sections'}>
            {row.items.map(item => item.items ? meetingSpace(item)
              : destination(item, current === row.label && isSelected(item)))}
            {row.label === 'Leadership' && workspace?.locked && <p>Finish your current task to switch sections.</p>}
          </div>}
      </div>}
    </div>
  }

  function actionLink(count, open) {
    if (!actionSlot || !searchable || managerPreview) return null
    const props = { className: 'tm-rail-link', title: 'Action Center', 'aria-label': 'Action Center, ' + count + ' notifications' }
    const content = <>
      <DashboardIcon path="M3 14L6 4H18L21 14V20H3ZM3 14H9L10 16H14L15 14H21" />
      <span>Action Center</span>{count > 0 && <span className="tm-action-count">{count}</span>}
    </>
    // An open meeting keeps its unsaved work on screen, so show the bell instead of leaving.
    return createPortal(workspace?.locked
      ? <button type="button" {...props} onClick={() => { closeNavigation(); open() }}>{content}</button>
      : <Link {...props} to="/action-center" aria-current={actionCenter ? 'page' : undefined} onClick={closeNavigation}>{content}</Link>, actionSlot)
  }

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
      {!iconOnly && locations.length > 0 && (entry || canSetDefault) && <div className="tm-entry-choice">
        {canPick ? <label>{entry ? 'Location' : 'Site Entry location'}
          <select value={site?.id || ''} onChange={event => {
            const next = locations.find(row => row.id === event.target.value)
            if (!next) return
            if (entry) entry.change(next.id)
            else {
              rememberEntryLocation(account, next)
              setSaved(next.id)
            }
          }}>
            {!site && <option value="" disabled>Choose location</option>}
            {locations.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label> : site?.name}
      </div>}
      <Link to="/insights" className="tm-rail-link" title="Home" aria-label="Home"
        aria-current={dashboard && !current ? 'page' : undefined} onClick={closeNavigation}>
        <DashboardIcon path={sectionIcons.home} /><span>Home</span>
      </Link>
      <div ref={setActionSlot} />
      {[false, true].map(manage => {
        const rows = groups.filter(row => row.manage === manage)
        const label = manage ? 'Manage' : 'Workspace'
        return rows.length > 0 && <div role="group" key={label} aria-label={label}>
          <h2>{label}</h2>{rows.map(category)}
        </div>
      })}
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
          <PreviousPage entry={entry} reports={reports} workspace={workspace} />
          {mobile ? logo : <div className="tm-crumb">{current && title !== current && <span>{current} › </span>}<strong>{title}</strong></div>}
          {searchable && <button className="tm-find" type="button" aria-label="Search workspace"
            title="Search workspace (Ctrl or Command + K)" onClick={openSearch}>
            <DashboardIcon path="M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15 15l6 6" />
            <span>Search workspace</span>
          </button>}
          <span className="tm-account-name">{managerPreview ? 'Manager View · Read-only' : profile?.name}</span>
          <div className="tm-nav-account">
            <button className="tm-nav-icon" type="button" aria-label={themeLabel} title={themeLabel}
              onClick={() => setAppearance(dark ? 'light' : 'dark')}>
              <DashboardIcon path={dark ? sectionIcons.sun : sectionIcons.moon} />
            </button>
            {isManager && <TargetsBell actionLink={actionLink} locked={workspace?.locked} />}
            {!isManager && <BriefingBell actionLink={actionLink} />}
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
        {searchable && <dialog ref={finder} className="tm-finder" aria-label="Search workspace"
          onClose={() => setFinding(false)} onClick={event => {
            if (event.target === event.currentTarget) event.currentTarget.close()
          }}>
          <div>
            <div className="tm-find-head">
              <input type="search" value={term} placeholder="Find a page or report" aria-label="Find a page or report"
                onChange={event => setTerm(event.target.value)} onKeyDown={event => {
                  if (event.key === 'Enter') finder.current.querySelector('.tm-rail-link:not([aria-disabled])')?.click()
                }} />
              <button type="button" onClick={closeNavigation}>Close</button>
            </div>
            {finding && <div className="tm-find-list">
              {results.map(item => destination(item))}
              {!results.length && <p role="status">No matching pages</p>}
            </div>}
          </div>
        </dialog>}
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
      <ReturnToActionCenter />
      {showHelp && <HelpPanel onClose={() => setShowHelp(false)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
    </>
  )
}
