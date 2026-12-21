import { siteInRange } from '../utils/siteClock'
import { useLocation } from 'react-router-dom'
import DashboardRatings from '../components/DashboardRatings'
import { dashboardView, dashboardHeading, dashboardScope } from '../utils/dashboardViews.js'
import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { useDarkModeCtx } from '../contexts/DarkModeContext'
import NavBar from '../components/NavBar'
import DashboardPerformance from '../components/DashboardPerformance'
import { loadCompanyReportingLocations } from '../utils/dashboardMtdRead'
import { needsDailyLogs } from '../utils/reportReads.js'
import DateSelector, { fmtDateRange, loadSavedDateRange, saveDateRange } from '../components/DateSelector'
import { MarketMultiSelect, ShopMultiSelect } from '../components/FilterControls'
import TeamSalesTable from '../components/TeamSalesTable'
import { fetchEmployeeLogs } from '../utils/employeePerformance.js'
import DailyTrendsSection from '../components/DailyTrendsSection'
import DayOfWeekSection from '../components/DayOfWeekSection'
import DowntimeSection from '../components/DowntimeSection'
import AreaManagerOverview from '../components/AreaManagerOverview'
import HomeCompliance from '../components/HomeCompliance'
import '../styles/boldPages.css'
import '../styles/dashboardOverview.css'

// ── Layout persistence ────────────────────────────────────────────────────────

const DEFAULT_SECTIONS = [
  { id: 'site_health', label: 'Site Health' },
  { id: 'network',   label: "Today's Performance" },
  { id: 'sites',     label: 'MTD Performance' },
  { id: 'team',      label: 'Team Sales' },
  { id: 'daily',     label: 'Daily Trends' },
  { id: 'dow',       label: 'Day of Week' },
  { id: 'downtime',  label: 'Downtime' },
]

function readPreference(key, fallback) {
  try {
    return localStorage.getItem(key) ?? (fallback && localStorage.getItem(fallback))
  } catch { return null }
}

function loadLayout(account) {
  try {
    const raw = readPreference('tm_insights_layout:' + account, 'tm_insights_layout')
    if (raw) {
      const saved = JSON.parse(raw)
      if (Array.isArray(saved)) {
        const available = new Map(DEFAULT_SECTIONS.map(s => [s.id, s]))
        const restored = []
        for (const section of saved) {
          if (!available.has(section?.id)) continue
          restored.push({ ...available.get(section.id), visible: section.visible !== false })
          available.delete(section.id)
        }
        return [...restored, ...[...available.values()].map(d => ({ ...d, visible: true }))]
      }
    }
  } catch {}
  return DEFAULT_SECTIONS.map(d => ({ ...d, visible: true }))
}

// ── Shared UI ─────────────────────────────────────────────────────────────────

function ChevronIcon({ open }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={`w-4 h-4 transition-transform duration-200 ${open ? '' : '-rotate-90'}`}>
      <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd"/>
    </svg>
  )
}

// Keep the saved expansion state in the page so collapsed reports don't start reads.
function loadExpandedSections(account) {
  return Object.fromEntries(DEFAULT_SECTIONS.map(({ id }) => {
    try {
      const saved = readPreference(`tm_section_open_${id}:${account}`, `tm_section_open_${id}`)
      // Signing in now opens Home. Do not fetch historical reports until
      // requested, while respecting the existing saved expansion choices.
      return [id, saved == null ? id === 'network' : saved === 'true']
    } catch { return [id, id === 'network'] }
  }))
}

function Section({ id, badge, badgeCls, subtitle, children, open, onToggle }) {
  return (
    <div data-section={id} className="tm-dashboard-section bg-white dark:bg-tm-dark-surface rounded-xl shadow-md dark:border dark:border-tm-dark-border overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="tm-dashboard-section-heading w-full flex items-center justify-between px-5 py-3.5 hover:bg-gray-50 dark:hover:bg-tm-dark-card transition-colors"
      >
        <div className="flex flex-wrap items-center gap-3 text-left">
          <span className={`tm-dashboard-section-badge text-white text-xs font-brand font-bold px-2 py-1 rounded tracking-widest ${badgeCls}`}>{badge}</span>
          <span className="tm-dashboard-section-subtitle text-sm text-gray-500 dark:text-tm-dark-muted">{subtitle}</span>
        </div>
        <span className="tm-dashboard-section-chevron text-gray-400 dark:text-tm-dark-muted">
          <ChevronIcon open={open} />
        </span>
      </button>
      {open && (
        <div className="tm-dashboard-section-body px-4 pb-5 pt-4 sm:px-5 border-t border-gray-100 dark:border-tm-dark-border">
          {children}
        </div>
      )}
    </div>
  )
}

// ── Customize panel ───────────────────────────────────────────────────────────

function CustomizePanel({ layout, name, firstName, onSave, onClose }) {
  const [nickname, setNickname] = useState(name)
  const [local, setLocal] = useState(layout.map(s => ({ ...s })))

  const move = (idx, dir) => {
    const next = [...local]
    const swap = idx + dir
    if (swap < 0 || swap >= next.length) return
    ;[next[idx], next[swap]] = [next[swap], next[idx]]
    setLocal(next)
  }

  const toggleVisible = (idx) => {
    const next = [...local]
    next[idx] = { ...next[idx], visible: !next[idx].visible }
    setLocal(next)
  }

  return (
    <div data-update-block className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose} onKeyDown={event => { if (event.key === 'Escape') onClose() }}>
      <div
        role="dialog" aria-modal="true" aria-label="Customize home" className="bg-white dark:bg-tm-dark-card rounded-xl shadow-2xl border border-gray-200 dark:border-tm-dark-border w-full max-w-sm mx-4 p-5 max-h-[90dvh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-brand font-bold text-tm-blue dark:text-tm-teal text-base tracking-wide">Customize home</h3>
          <button aria-label="Close" onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:hover:text-white transition-colors">
            <svg viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
              <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd"/>
            </svg>
          </button>
        </div>

        <label className="block text-sm font-semibold">
          Welcome name
          <input autoFocus className="tm-greeting-input" value={nickname} placeholder={firstName || 'First name'}
            maxLength={32} onChange={event => setNickname(event.target.value)} />
        </label>
        <p className="text-xs text-[var(--tm-muted)] mb-4">Leave blank to use your first name. Preferences stay in this browser for your account.</p>
        <p className="text-sm font-semibold mb-1">Home sections</p>
        <p className="text-xs text-[var(--tm-muted)] mb-3">Use the arrows to reorder sections and the eye to show or hide them.</p>

        <div className="space-y-2">
          {local.map((s, idx) => (
            <div
              key={s.id}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border transition-colors ${
                s.visible
                  ? 'border-gray-200 dark:border-tm-dark-border bg-gray-50 dark:bg-tm-dark-surface'
                  : 'border-dashed border-gray-200 dark:border-tm-dark-border bg-white dark:bg-tm-dark-bg opacity-50'
              }`}
            >
              {/* Visibility toggle */}
              <button
                onClick={() => toggleVisible(idx)}
                className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors flex-shrink-0 ${
                  s.visible
                    ? 'bg-tm-teal/20 text-tm-teal hover:bg-tm-teal/30'
                    : 'bg-gray-100 dark:bg-tm-dark-card text-gray-300 dark:text-tm-dark-muted hover:bg-gray-200'
                }`}
                aria-label={`${s.visible ? 'Hide' : 'Show'} ${s.label}`}
                title={s.visible ? 'Hide section' : 'Show section'}
              >
                {s.visible
                  ? <svg viewBox="0 0 16 16" fill="currentColor" className="w-4 h-4"><path d="M10.5 8a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z"/><path d="M0 8s3-5.5 8-5.5S16 8 16 8s-3 5.5-8 5.5S0 8 0 8zm8 3.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z"/></svg>
                  : <svg viewBox="0 0 16 16" fill="currentColor" className="w-4 h-4"><path d="M13.359 11.238C15.06 9.72 16 8 16 8s-3-5.5-8-5.5a7.028 7.028 0 00-2.79.588l.77.771A5.944 5.944 0 018 2.5c2.12 0 3.879 1.168 5.168 2.457A13.134 13.134 0 0114.828 8c-.058.087-.122.183-.195.288-.335.48-.83 1.12-1.465 1.755-.165.165-.337.328-.517.486l.708.709z"/><path d="M11.297 9.176a3.5 3.5 0 00-4.474-4.474l.823.823a2.5 2.5 0 012.829 2.829l.822.822zm-2.943 1.299l.822.822a3.5 3.5 0 01-4.474-4.474l.823.823a2.5 2.5 0 002.829 2.829z"/><path d="M3.35 5.47c-.18.16-.353.322-.518.487A13.134 13.134 0 001.172 8l.195.288c.335.48.83 1.12 1.465 1.755C4.121 11.332 5.881 12.5 8 12.5c.716 0 1.39-.133 2.02-.36l.77.772A7.029 7.029 0 018 13.5C3 13.5 0 8 0 8s.939-1.721 2.641-3.238l.708.709zm10.296 8.884l-12-12 .708-.708 12 12-.708.708z"/></svg>
                }
              </button>

              <span className="flex-1 text-sm font-brand text-gray-700 dark:text-tm-dark-text truncate">{s.label}</span>

              {/* Reorder arrows */}
              <div className="flex flex-col gap-0.5">
                <button
                  onClick={() => move(idx, -1)}
                  disabled={idx === 0}
                  className="p-0.5 rounded text-gray-400 hover:text-tm-blue dark:hover:text-tm-teal disabled:opacity-20 disabled:cursor-not-allowed transition-colors"
                  aria-label={`Move ${s.label} up`} title="Move up"
                >
                  <svg viewBox="0 0 16 16" fill="currentColor" className="w-3.5 h-3.5">
                    <path fillRule="evenodd" d="M8 3.293L3.146 8.146a.5.5 0 01-.707-.707l5-5a.5.5 0 01.707 0l5 5a.5.5 0 01-.707.707L8 3.293z" clipRule="evenodd"/>
                  </svg>
                </button>
                <button
                  onClick={() => move(idx, 1)}
                  disabled={idx === local.length - 1}
                  className="p-0.5 rounded text-gray-400 hover:text-tm-blue dark:hover:text-tm-teal disabled:opacity-20 disabled:cursor-not-allowed transition-colors"
                  aria-label={`Move ${s.label} down`} title="Move down"
                >
                  <svg viewBox="0 0 16 16" fill="currentColor" className="w-3.5 h-3.5">
                    <path fillRule="evenodd" d="M8 12.707l4.854-4.853a.5.5 0 01.707.707l-5 5a.5.5 0 01-.707 0l-5-5a.5.5 0 01.707-.707L8 12.707z" clipRule="evenodd"/>
                  </svg>
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 mt-5">
          <button
            onClick={onClose}
            className="px-4 py-1.5 text-sm font-brand text-gray-500 dark:text-tm-dark-muted hover:text-gray-700 dark:hover:text-white transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={() => { onSave(local, nickname.trim()); onClose() }}
            className="px-4 py-1.5 text-sm font-brand font-semibold bg-tm-teal text-tm-navy rounded-lg hover:brightness-110 transition-colors"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

async function fetchDowntime(client, ids, range, signal) {
  if (!ids.length) return []
  const { data, error } = await client.from('downtime_logs').select('*')
    .in('location_id', ids)
    .gte('started_at', range.start + 'T00:00:00+14:00')
    .lte('started_at', range.end + 'T23:59:59.999999-12:00')
    .order('started_at', { ascending: false })
    .abortSignal(signal)
  if (error) throw error
  return data || []
}

// Both readers use assigned operational locations, never company-wide reporting access.
// A changed scope must immediately hide old rows, even before effect cleanup runs.
function useSectionRows(enabled, profile, locations, dateRange, read) {
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)
  const ids = locations.map(site => site.id).sort()
  const scope = enabled ? JSON.stringify([profile?.id, profile?.role, ids, dateRange.start, dateRange.end, revision]) : null
  useEffect(() => {
    setResult(null)
    if (!scope) return
    const controller = new AbortController()
    const { signal } = controller
    read(supabase, ids, dateRange, signal).then(rows => {
      if (!signal.aborted) setResult({ scope, rows })
    }).catch(() => {
      if (!signal.aborted) setResult({ scope, error: true })
    })
    return () => controller.abort()
  }, [scope, read])
  const current = result?.scope === scope ? result : null
  return { rows: current?.rows, error: current?.error, retry: () => setRevision(n => n + 1) }
}

function sectionStatus(state, label) {
  if (state.error) return <p role="alert" className="tm-form-error">
    Could not load {label}. <button type="button" className="underline" onClick={state.retry}>Retry</button>
  </p>
  return !state.rows && <p role="status" className="text-sm text-[var(--tm-muted)]">Loading {label}…</p>
}

export default function Insights() {
  const { locations: allLocations, profile, managerPreview } = useAuth()
  const { search } = useLocation()
  const view = dashboardView(search, profile, managerPreview)
  const home = view === 'home'
  const account = profile?.id + (managerPreview ? ':preview' : '')
  const [preferredName, setPreferredName] = useState(() => readPreference('tm_welcome:' + account) || '')
  const [marketChoice, setMarketChoice] = useState(() => readPreference('tm_market_dashboard:' + account))
  const [locationChoice, setLocationChoice] = useState(() => readPreference('tm_location_dashboard:' + account))
  const [period, setPeriod] = useState('today')
  const [preferencesError, setPreferencesError] = useState(false)
  const remember = (key, value) => {
    try { localStorage.setItem(key + ':' + account, value) }
    catch { setPreferencesError(true) }
  }

  const locations = useMemo(
    () => allLocations.filter(l => !l.exclude_from_reporting),
    [allLocations],
  )
  // Store company reporting is separate from existing assigned operational locations.
  const companyRead = profile?.role === 'store'
  const [companyLocations, setCompanyLocations] = useState([])
  const [companyError, setCompanyError] = useState(null)
  useEffect(() => {
    if (!companyRead) return
    let live = true
    setCompanyLocations([])
    setCompanyError(null)
    loadCompanyReportingLocations(supabase).then(sites => {
      if (live) setCompanyLocations(sites)
    }).catch(error => { if (live) setCompanyError(error.message) })
    return () => { live = false }
  }, [companyRead, profile?.id])
  const reportingLocations = companyRead ? companyLocations : locations
  const [dark] = useDarkModeCtx()

  const [ratingMarkets, setRatingMarkets] = useState(null)
  const [ratingSites, setRatingSites] = useState(null)
  const [selectedShops, setSelectedShops]     = useState(null)
  const [trendLocIds, setTrendLocIds]         = useState(null)
  const [selectedMarkets, setSelectedMarkets] = useState(() => {
    try {
      const raw = readPreference('tm_reporting_market_filter:' + account, 'tm_reporting_market_filter')
      if (!raw) return null
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : null
    } catch { return null }
  })
  const [dateRange, setDateRange] = useState(() => loadSavedDateRange('tm_insights_date_range'))
  const [layout, setLayout]       = useState(() => loadLayout(account))
  const [showCustomize, setShowCustomize] = useState(false)

  useEffect(() => {
    setShowCustomize(false)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [view])

  const [expanded, setExpanded] = useState(() => loadExpandedSections(account))
  const toggleSection = id => {
    const next = !expanded[id]
    setExpanded(previous => ({ ...previous, [id]: next }))
    remember(`tm_section_open_${id}`, String(next))
  }
  const openSections = home ? layout.filter(section => section.visible && expanded[section.id]) : []
  // One verified, paginated Daily Log read for all three history sections.
  const history = useSectionRows(openSections.some(s => needsDailyLogs(s.id)), profile, locations, dateRange, fetchEmployeeLogs)
  const downtime = useSectionRows(openSections.some(s => s.id === 'downtime'), profile, locations, dateRange, fetchDowntime)
  const historyStatus = sectionStatus(history, 'Daily Logs')

  const scope = useMemo(() => dashboardScope(view, reportingLocations, profile?.location_id, marketChoice, locationChoice),
    [view, reportingLocations, profile?.location_id, marketChoice, locationChoice])
  const { markets } = scope
  const marketLocations = useMemo(() => selectedMarkets === null
    ? locations
    : locations.filter(l => selectedMarkets.includes(l.market)), [locations, selectedMarkets])

  useEffect(() => { setSelectedShops(null) }, [selectedMarkets])

  useEffect(() => {
    if (trendLocIds === null) return
    const visibleIds = (selectedShops === null
      ? marketLocations
      : marketLocations.filter(l => selectedShops.includes(l.id))
    ).map(l => l.id)
    const pruned = trendLocIds.filter(id => visibleIds.includes(id))
    if (pruned.length !== trendLocIds.length) {
      setTrendLocIds(pruned.length ? pruned : null)
    }
  }, [selectedShops, selectedMarkets])

  const handleDateRangeChange = (newRange) => {
    setDateRange(newRange)
    saveDateRange('tm_insights_date_range', newRange)
  }

  const handleLayoutSave = (newLayout, name) => {
    setLayout(newLayout)
    setPreferredName(name)
    remember('tm_insights_layout', JSON.stringify(newLayout))
    remember('tm_welcome', name)
  }

  const visibleLocations = useMemo(() => selectedShops === null
    ? marketLocations
    : marketLocations.filter(l => selectedShops.includes(l.id)), [marketLocations, selectedShops])

  // Stable row references prevent unrelated section updates from reloading
  // employee mappings and deleted downtime events in the child reports.
  const visibleIds = useMemo(() => new Set(visibleLocations.map(l => l.id)), [visibleLocations])
  const logs = useMemo(() => (history.rows ?? []).filter(r => visibleIds.has(r.location_id)), [history.rows, visibleIds])
  const downtimeLogs = useMemo(() => (downtime.rows ?? []).filter(r => visibleIds.has(r.location_id) && siteInRange(r,locations,dateRange)), [downtime.rows, visibleIds,locations,dateRange])
  const trendLogs = useMemo(() => trendLocIds === null ? logs : logs.filter(r => trendLocIds.includes(r.location_id)), [logs, trendLocIds])

  const filterMarkets = view === 'ratings' ? ratingMarkets : selectedMarkets
  const filterSites = view === 'ratings' ? ratingSites : selectedShops
  const reportingMarketLocations = useMemo(() => filterMarkets === null
    ? reportingLocations : reportingLocations.filter(l => filterMarkets.includes(l.market)), [reportingLocations, filterMarkets])
  const performanceLocations = useMemo(() => !home && view !== 'ratings' ? scope.visible : filterSites === null
    ? reportingMarketLocations : reportingMarketLocations.filter(l => filterSites.includes(l.id)),
  [home, view, scope.visible, filterSites, reportingMarketLocations])

  const rangeLabel = fmtDateRange(dateRange.start, dateRange.end)

  const isManager = profile?.role === 'admin'
  const active = profile?.is_active === true && !profile.deleted_at

  const SECTION_CFG = {
    ...(active && (isManager || profile.role === 'store') ? {
      site_health: {
        content: <div className="tm-accountability">
          {isManager && <AreaManagerOverview locations={visibleLocations} />}
          <HomeCompliance key={account} filteredLocations={visibleLocations} />
        </div>,
      },
    } : {}),
    network: {
      badge: "Today's Performance", badgeCls: 'bg-tm-blue',
      subtitle: 'Current business day at each site',
      content: (
        <div>
          <DashboardPerformance locations={performanceLocations} daily />
        </div>
      ),
    },
    sites: {
      badge: 'MTD Performance', badgeCls: 'bg-tm-blue',
      subtitle: 'Completed business days',
      content: (
        <div>
          <DashboardPerformance locations={performanceLocations} companyRead={companyRead} />
        </div>
      ),
    },
    team: {
      badge: 'Team Member Sales', badgeCls: 'bg-[#1A3555]',
      subtitle: rangeLabel,
      content: historyStatus || (
        <div className="mt-3">
          <TeamSalesTable data={logs} dataComplete={!!history.rows} locations={visibleLocations} dateRange={dateRange} />
        </div>
      ),
    },
    daily: {
      badge: 'Daily Trends', badgeCls: 'bg-orange-600',
      subtitle: rangeLabel,
      content: historyStatus || (
        <div className="mt-3">
          <DailyTrendsSection
            logs={trendLogs}
            dark={dark}
            locations={visibleLocations}
            selected={trendLocIds}
            onSelectedChange={setTrendLocIds}
            dateRange={dateRange}
          />
        </div>
      ),
    },
    dow: {
      badge: 'Day of Week', badgeCls: 'bg-tm-teal text-tm-navy',
      subtitle: rangeLabel,
      content: historyStatus || (
        <div className="mt-3">
          <DayOfWeekSection
            logs={logs}
            locations={visibleLocations}
            dark={dark}
            dateRange={dateRange}
          />
        </div>
      ),
    },
    downtime: {
      badge: 'Downtime Events', badgeCls: 'bg-red-600',
      subtitle: rangeLabel,
      content: sectionStatus(downtime, 'downtime events') || (
        <DowntimeSection
          logs={downtimeLogs}
          locations={visibleLocations}
          dark={dark}
          dateRange={dateRange}
          isAdmin={profile?.role === 'admin'}
          onRefresh={downtime.retry}
        />
      ),
    },
  }

  return (
    <div className="tm-bold-page tm-dashboard-page min-h-screen bg-tm-cream dark:bg-tm-dark-bg transition-colors">
      <NavBar />
      <div className="tm-insights-content">

      <div className="tm-dashboard-toolbar relative z-30 lg:sticky">
        <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center justify-between gap-x-5 gap-y-3 px-4 pb-3 pt-5 sm:px-6">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="tm-home-intro">
              <h1>{dashboardHeading(view, profile?.name, preferredName)}</h1>
              <p>{view === 'location' ? scope.location?.market : view === 'market' ? scope.market : 'Trademark Car Wash'}
                {' · '}{performanceLocations.length} {performanceLocations.length === 1 ? 'location' : 'locations'}
              </p>
            </div>
            {home && <button
              onClick={() => setShowCustomize(true)}
              className="tm-dashboard-customize flex items-center gap-1.5 px-3 py-1.5 text-xs font-brand font-semibold rounded-lg border border-gray-200 dark:border-tm-dark-border bg-white dark:bg-tm-dark-surface text-gray-500 dark:text-tm-dark-muted hover:text-tm-blue hover:border-tm-teal dark:hover:text-white shadow-sm transition-colors"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4">
                <path d="M1 5h4m4 0h10M1 15h10m4 0h4" /><circle cx="7" cy="5" r="2" /><circle cx="13" cy="15" r="2" />
              </svg>
              Customize
            </button>}
            {!home && view !== 'ratings' && <div className="tm-period-picker" role="group" aria-label="Performance period">
              <button type="button" aria-pressed={period === 'today'} onClick={() => setPeriod('today')}>Today</button>
              <button type="button" aria-pressed={period === 'mtd'} onClick={() => setPeriod('mtd')}>Month to date</button>
            </div>}
          </div>
          {view === 'market' && markets.length > 0 && <label className="tm-scope-choice">Market
            <select value={scope.market} onChange={event => {
              setMarketChoice(event.target.value)
              remember('tm_market_dashboard', event.target.value)
            }}>
              {markets.map(market => <option key={market}>{market}</option>)}
            </select>
          </label>}
          {view === 'location' && scope.location && <label className="tm-scope-choice">Location
            <select value={scope.location.id} onChange={event => {
              setLocationChoice(event.target.value)
              remember('tm_location_dashboard', event.target.value)
            }}>
              {reportingLocations.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
            </select>
          </label>}
          {(home || view === 'ratings') && <div className="tm-overview-filters flex min-w-0 flex-wrap items-center gap-2">
            {markets.length > 0 && (
              <MarketMultiSelect
                markets={markets}
                selected={filterMarkets}
                onChange={v => {
                  if (!home) {
                    setRatingMarkets(v)
                    setRatingSites(null)
                    return
                  }
                  setSelectedMarkets(v)
                  remember('tm_reporting_market_filter', JSON.stringify(v))
                }}
              />
            )}
            {reportingMarketLocations.length > 1 && (
              <ShopMultiSelect locations={reportingMarketLocations} selected={filterSites} onChange={home ? setSelectedShops : setRatingSites} />
            )}
            {home && <>
              <DateSelector siteZone={visibleLocations.length===1 ? visibleLocations[0].timezone : undefined} dateRange={dateRange} onChange={handleDateRangeChange} />
              <p className="text-xs text-[var(--tm-muted)]">Dates apply to Team Sales, trends and downtime.</p>
            </>}
          </div>}
        </div>
      </div>

      <main className="mx-auto max-w-screen-2xl px-4 pb-8 pt-1 sm:px-6">
        {companyError && <p role="alert" className="text-red-600 dark:text-red-400 mb-3">{companyError}</p>}
        {preferencesError && <p role="status">Browser storage is unavailable. Your changes apply to this visit only.</p>}
        {view === 'ratings' ? (
          reportingLocations.length ? <DashboardRatings locations={performanceLocations} scoringLocations={reportingLocations} />
            : !companyError && <p role="status">No locations available for ratings.</p>
        ) : !home ? (
          <DashboardPerformance key={period} companyOverview={view === 'company'} locations={performanceLocations} daily={period === 'today'} companyRead={companyRead} />
        ) : <div className="space-y-4">
          {!layout.some(s => s.visible && SECTION_CFG[s.id]) && <p>Choose Customize to add sections to your home screen.</p>}
          {layout.filter(s => s.visible).map(s => {
            const cfg = SECTION_CFG[s.id]
            if (!cfg) return null
            // Site Health manages its own collapsible card (default closed,
            // with an always-visible summary line), so it skips the generic
            // Section wrapper.
            if (s.id === 'site_health') return <div key={s.id}>{cfg.content}</div>
            return (
              <Section key={s.id} id={s.id} open={expanded[s.id]} onToggle={() => toggleSection(s.id)}
                  badge={cfg.badge} badgeCls={cfg.badgeCls} subtitle={cfg.subtitle}>
                {cfg.content}
              </Section>
            )
          })}
        </div>}
      </main>
      </div>

      {showCustomize && (
        <CustomizePanel
          layout={layout.filter(section => !!SECTION_CFG[section.id]).map(section => section.id === 'site_health'
            ? { ...section, label: isManager ? 'Site Health & Compliance' : 'Compliance' } : section)}
          name={preferredName}
          firstName={profile?.name?.trim().split(/\s+/)[0]}
          onSave={(updated, name) => {
            // Keep hidden role-only preferences in place on shared devices.
            let next = 0
            handleLayoutSave(layout.map(section => SECTION_CFG[section.id] ? updated[next++] : section), name)
          }}
          onClose={() => setShowCustomize(false)}
        />
      )}
    </div>
  )
}
