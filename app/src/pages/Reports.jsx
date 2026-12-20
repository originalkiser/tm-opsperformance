import { PayrollReport, usePayrollAccess } from '../components/WeeklyPayroll'
import { needsDailyLogs } from '../utils/reportReads.js'
import RevenueImpact from '../components/RevenueImpact'
import CustomerReviews from './CustomerReviews'
import OnlineCancellationReport from '../components/OnlineCancellationReport'
import '../styles/reportsColors.css'
import { fetchEmployeeLogs } from '../utils/employeePerformance.js'
import { useState, useEffect, useMemo, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { useDarkModeCtx } from '../contexts/DarkModeContext'
import NavBar from '../components/NavBar'
import ChecklistCompliance from './ChecklistCompliance'
import { AreaManagerCompliance, useComplianceAccess } from './AreaManagerCompliance'
import TmLoader from '../components/TmLoader'
import DateSelector, { fmtDateRange, loadSavedDateRange, saveDateRange } from '../components/DateSelector'
import { MarketMultiSelect, ShopMultiSelect } from '../components/FilterControls'
import NetworkDayView from '../components/NetworkDayView'
import { loadCompanyReportingLocations } from '../utils/dashboardMtdRead'
import SitePerformanceReport from '../components/SitePerformanceReport'
import SitePeriodComparison from '../components/SitePeriodComparison'
import TeamSalesTable from '../components/TeamSalesTable'
import DailyTrendsSection from '../components/DailyTrendsSection'
import DayOfWeekSection from '../components/DayOfWeekSection'
import MonthlyRollup from '../components/MonthlyRollup'
import DailySnapshot from '../components/DailySnapshot'
import DowntimeSection from '../components/DowntimeSection'
import BudgetTrackingReport from '../components/BudgetTrackingReport'
import { adminDestination } from '../utils/administration.js'
import OwnershipLogReport from '../components/OwnershipLogReport'
import OwnershipScorecardSection from '../components/OwnershipScorecardSection'
import { supabase as supabaseClient } from '../lib/supabase'

const todayStr = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ── Sidebar items ─────────────────────────────────────────────────────────────

const REPORTS = [
  { id: 'revenue_impact', label: 'Revenue Impact', filterNeeds: { date: 'range' } },
  { id: 'customer_reviews', label: 'Customer Reviews', filterNeeds: {} },
  { id: 'weekly_payroll', label: 'Weekly Payroll', filterNeeds: {} },
  { id: 'online_cancellations', label: 'Cancellations', filterNeeds: { date: 'range' } },
  {
    id:    'network',
    label: 'Network Day View',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path d="M10 12a2 2 0 100-4 2 2 0 000 4z"/>
        <path fillRule="evenodd" d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.064 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z" clipRule="evenodd"/>
      </svg>
    ),
    filterNeeds: { date: 'single', markets: true, shops: true },
  },
  {
    id:    'sites',
    label: 'Site Performance',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path d="M3 4a1 1 0 011-1h12a1 1 0 011 1v2a1 1 0 01-1 1H4a1 1 0 01-1-1V4zM3 10a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H4a1 1 0 01-1-1v-6zM14 9a1 1 0 00-1 1v6a1 1 0 001 1h2a1 1 0 001-1v-6a1 1 0 00-1-1h-2z"/>
      </svg>
    ),
    filterNeeds: { date: 'range', markets: true, shops: true },
  },
  {
    id:    'team',
    label: 'Team Sales',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path d="M9 6a3 3 0 11-6 0 3 3 0 016 0zM17 6a3 3 0 11-6 0 3 3 0 016 0zM12.93 17c.046-.327.07-.66.07-1a6.97 6.97 0 00-1.5-4.33A5 5 0 0119 16v1h-6.07zM6 11a5 5 0 015 5v1H1v-1a5 5 0 015-5z"/>
      </svg>
    ),
    filterNeeds: { date: 'range', markets: true, shops: true },
  },
  {
    id:    'daily',
    label: 'Daily Trends',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path fillRule="evenodd" d="M3 3a1 1 0 000 2v8a2 2 0 002 2h2.586l-1.293 1.293a1 1 0 101.414 1.414L10 15.414l2.293 2.293a1 1 0 001.414-1.414L12.414 15H15a2 2 0 002-2V5a1 1 0 100-2H3zm11 4a1 1 0 10-2 0v4a1 1 0 102 0V7zm-3 1a1 1 0 10-2 0v3a1 1 0 102 0V8zM8 9a1 1 0 00-2 0v2a1 1 0 102 0V9z" clipRule="evenodd"/>
      </svg>
    ),
    filterNeeds: { date: 'range', markets: true, shops: true },
  },
  {
    id:    'dow',
    label: 'Day of Week',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path fillRule="evenodd" d="M6 2a1 1 0 00-1 1v1H4a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V6a2 2 0 00-2-2h-1V3a1 1 0 10-2 0v1H7V3a1 1 0 00-1-1zm0 5a1 1 0 000 2h8a1 1 0 100-2H6z" clipRule="evenodd"/>
      </svg>
    ),
    filterNeeds: { date: 'range', markets: true, shops: true },
  },
  {
    id:    'snapshot',
    label: 'Daily Snapshot',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path fillRule="evenodd" d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm2 6a1 1 0 011-1h6a1 1 0 110 2H7a1 1 0 01-1-1zm1 3a1 1 0 100 2h6a1 1 0 100-2H7z" clipRule="evenodd"/>
      </svg>
    ),
    filterNeeds: { date: 'single', markets: false, shops: 'single' },
  },
  {
    id:    'monthly',
    label: 'Monthly Rollup',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path d="M2 11a1 1 0 011-1h2a1 1 0 011 1v3a1 1 0 01-1 1H3a1 1 0 01-1-1v-3zM8 7a1 1 0 011-1h2a1 1 0 011 1v7a1 1 0 01-1 1H9a1 1 0 01-1-1V7zM14 4a1 1 0 011-1h2a1 1 0 011 1v10a1 1 0 01-1 1h-2a1 1 0 01-1-1V4z"/>
      </svg>
    ),
    filterNeeds: { date: 'range', markets: false, shops: 'single' },
  },
  {
    id:    'downtime',
    label: 'Downtime',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clipRule="evenodd"/>
      </svg>
    ),
    filterNeeds: { date: 'range', markets: true, shops: true },
  },
  {
    id:    'budget',
    label: 'Budget Tracking',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path d="M4 4a2 2 0 00-2 2v8a2 2 0 002 2h12a2 2 0 002-2V6a2 2 0 00-2-2H4zm0 2h12v2H4V6zm0 4h12v4H4v-4z"/>
        <path d="M10 12a2 2 0 100-4 2 2 0 000 4z"/>
      </svg>
    ),
    requiresToggle: 'show_budget_tracking',
    filterNeeds: { date: false, markets: false, shops: false },
  },
  {
    id:    'ownership_log',
    label: 'Ownership Log',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path fillRule="evenodd" d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm6 5a1 1 0 10-2 0v3.586l-1.293-1.293a1 1 0 10-1.414 1.414l3 3a1 1 0 001.414 0l3-3a1 1 0 00-1.414-1.414L10 12.586V9z" clipRule="evenodd"/>
      </svg>
    ),
    requiresToggle: 'show_ownership_tools',
    filterNeeds: { date: false, markets: false, shops: false },
  },
  {
    id:    'ownership_scorecard',
    label: 'Ownership Scorecard',
    icon:  (
      <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
        <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.286 3.958a1 1 0 00.95.69h4.162c.969 0 1.371 1.24.588 1.81l-3.367 2.446a1 1 0 00-.363 1.118l1.287 3.957c.3.922-.755 1.688-1.538 1.118l-3.367-2.446a1 1 0 00-1.176 0l-3.367 2.446c-.783.57-1.838-.196-1.538-1.118l1.287-3.957a1 1 0 00-.363-1.118L2.075 9.385c-.783-.57-.38-1.81.588-1.81h4.163a1 1 0 00.95-.69l1.286-3.958z"/>
      </svg>
    ),
    requiresToggle: 'show_ownership_tools',
    filterNeeds: { date: false, markets: false, shops: false },
  },
]

export const reportSections = [
  { id: 'sites', label: 'Site Performance', views: ['sites', 'budget'] },
  { id: 'team', label: 'Team Performance', views: ['team', 'monthly'] },
  { id: 'daily', label: 'Performance Trends', views: ['daily', 'dow', 'snapshot', 'network'] },
  { id: 'downtime', label: 'Downtime', views: ['downtime'] },
  { id: 'revenue_impact', label: 'Revenue Impact', icon: '$', views: ['revenue_impact'] },
  { id: 'ownership_scorecard', label: 'Ownership Scorecard', views: ['ownership_scorecard', 'ownership_log'] },
  { id: 'customer_reviews', label: 'Customer Reviews', views: ['customer_reviews'], icon: '★' },
  { id: 'weekly_payroll', label: 'Weekly Payroll', icon: '◷', views: ['weekly_payroll'] },
  { id: 'online_cancellations', label: 'Cancellations', views: ['online_cancellations'] },
  { id: 'checklist_compliance', label: 'Compliance', views: ['checklist_compliance', 'daily_entry_compliance', 'area_manager_compliance'], icon: '✓' },
]

// ── Snapshot data fetcher ─────────────────────────────────────────────────────

function useSnapshotRows(locationId, date) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!locationId || !date) return
    setLoading(true)
    supabaseClient
      .from('daily_logs')
      .select('*')
      .eq('location_id', locationId)
      .eq('log_date', date)
      .order('time_slot')
      .then(({ data }) => {
        setRows(data || [])
        setLoading(false)
      })
  }, [locationId, date])

  return { rows, loading }
}

// ── Single-shop selector ──────────────────────────────────────────────────────

function SingleShopSelect({ locations, value, onChange }) {
  return (
    <select
      value={value || ''}
      onChange={e => onChange(e.target.value || null)}
      className="border border-gray-300 dark:border-tm-dark-border rounded-md px-3 py-1.5 text-sm bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text hover:border-tm-teal focus:outline-none focus:ring-2 focus:ring-tm-teal transition-colors font-brand"
    >
      <option value="">Select site…</option>
      {locations.map(l => (
        <option key={l.id} value={l.id}>{l.name}</option>
      ))}
    </select>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function Reports() {
  const { locations: allLocations, profile, managerPreview, maintenance } = useAuth()
  const locations = useMemo(
    () => allLocations.filter(l => !l.exclude_from_reporting),
    [allLocations],
  )
  const [dark] = useDarkModeCtx()
  const complianceAccess = useComplianceAccess()

  // A "go to this report" link (e.g. from the Site Health card) arrives as
  // router state — { report, locationId } — and wins over the last-viewed
  // report/filter saved in localStorage.
  const routerLocation = useLocation()
  const jumpTo = routerLocation.state || null

  const [selectedReport, setActiveReport]   = useState(() => jumpTo?.report || localStorage.getItem('tm_reports_active') || 'sites')
  const [sidebarOpen,  setSidebarOpen]    = useState(true)
  const [logs,          setLogs]          = useState([])
  const [downtimeLogs,  setDowntimeLogs]  = useState([])
  const [loading,       setLoading]       = useState(false)

  const [teamLogState, setTeamLogState] = useState(null)
  const teamRequest = useRef(0)

  // Shared filters
  const [selectedShops,   setSelectedShops]   = useState(() => jumpTo?.locationId ? [jumpTo.locationId] : null)
  const [selectedMarkets, setSelectedMarkets] = useState(() => {
    // Jumping to a specific site should never be hidden by a stale market filter.
    if (jumpTo?.locationId) return null
    try {
      const raw = localStorage.getItem('tm_reports_market_filter')
      if (!raw) return null
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : null
    } catch { return null }
  })
  const [dateRange, setDateRange] = useState(() => jumpTo?.dateRange || loadSavedDateRange('tm_reports_date_range'))

  // Per-report single-shop state
  const [snapshotLocId,  setSnapshotLocId]  = useState(() => locations[0]?.id || null)
  const [monthlyLocId,   setMonthlyLocId]   = useState(() => locations[0]?.id || null)
  const [trendLocIds,    setTrendLocIds]    = useState(null)

  const payrollScope = usePayrollAccess(managerPreview ? null : profile?.id)
  const visibleReports = REPORTS.filter(r => r.id === 'weekly_payroll'
    ? !!payrollScope : !r.requiresToggle || locations.some(l => l[r.requiresToggle]))
  const compliance = { id: 'checklist_compliance', label: 'Checklist Compliance', filterNeeds: {} }
  const dailyEntry = { id: 'daily_entry_compliance', label: 'Daily Entry', filterNeeds: {} }
  const areaCompliance = { id: 'area_manager_compliance', label: 'Area Manager Daily Market Review', filterNeeds: {} }
  const availableReports = profile?.role === 'store'
    ? visibleReports.filter(view => (view.id === 'weekly_payroll' && !managerPreview && !maintenance && profile.location_id) || (view.id === 'revenue_impact' && maintenance && !managerPreview) || ['sites', 'online_cancellations', 'customer_reviews'].includes(view.id))
    : [...visibleReports, compliance, dailyEntry, ...(complianceAccess.visible ? [areaCompliance] : [])]
  const report = availableReports.find(r => r.id === selectedReport) || availableReports.find(r => r.id === 'sites') || availableReports[0]
  const activeReport = report.id
  const storePerformance = profile?.role === 'store' && profile.is_active === true && !profile.deleted_at && !managerPreview
  const [performanceScope, setPerformanceScope] = useState('all')
  const [companySites, setCompanySites] = useState(null)
  const [companySitesError, setCompanySitesError] = useState(false)
  const [companySitesRetry, setCompanySitesRetry] = useState(0)
  useEffect(() => {
    if (!storePerformance || activeReport !== 'sites') return
    let active = true
    setCompanySitesError(false)
    loadCompanyReportingLocations(supabase).then(sites => {
      if (active) setCompanySites({ profileId: profile.id, sites })
    }).catch(() => { if (active) setCompanySitesError(true) })
    return () => { active = false }
  }, [storePerformance, activeReport, profile?.id, companySitesRetry])
  const performanceSites = companySites?.profileId === profile?.id ? companySites?.sites : null
  const sections = reportSections.filter(section => availableReports.some(view => view.id === section.id))
  const section = sections.find(section => section.views.includes(activeReport))
  const sectionViews = section.views.map(id => availableReports.find(view => view.id === id)).filter(Boolean)
  const markets = [...new Set(locations.map(l => l.market).filter(Boolean))].sort()

  // Budget-Tracking / Ownership-Tools scoped location lists
  const budgetLocations    = locations.filter(l => l.show_budget_tracking)
  const ownershipLocations = locations.filter(l => l.show_ownership_tools)
  const canManageTargets   = profile?.role === 'admin'

  const marketLocations = selectedMarkets === null
    ? locations
    : locations.filter(l => selectedMarkets.includes(l.market))

  const visibleLocations = selectedShops === null
    ? marketLocations
    : marketLocations.filter(l => selectedShops.includes(l.id))

  const teamScope = `${locations.map(l => l.id).sort().join(',')}:${dateRange.start}:${dateRange.end}`

  // Fetch bulk log data for reports that need a date range
  useEffect(() => {
    if (!report.filterNeeds.date || report.filterNeeds.date === 'single') return
    if (report.filterNeeds.shops === 'single') return
    if (!locations.length) return
    if (activeReport === 'downtime') fetchDowntimeLogs()
    else if (needsDailyLogs(activeReport)) fetchLogs()
  }, [locations, dateRange, activeReport])

  const fetchLogs = async () => {
    setLoading(true)
    const locIds = locations.map(l => l.id)
    if (activeReport === 'team') {
      const request = ++teamRequest.current
      setTeamLogState(null)
      try {
        const rows = await fetchEmployeeLogs(supabaseClient, locIds, dateRange)
        if (request === teamRequest.current) setTeamLogState({ scope: teamScope, rows, complete: true })
      } catch {
        if (request === teamRequest.current) setTeamLogState({ scope: teamScope, rows: [], complete: false })
      } finally { if (request === teamRequest.current) setLoading(false) }
      return
    }
    const PAGE = 4000
    const all = []
    for (let from = 0; ; from += PAGE) {
      const { data } = await supabaseClient
        .from('daily_logs')
        .select('*')
        .in('location_id', locIds)
        .gte('log_date', dateRange.start)
        .lte('log_date', dateRange.end)
        .order('id')
        .range(from, from + PAGE - 1)
      if (data?.length) all.push(...data)
      if (!data || data.length < PAGE) break
    }
    setLogs(all)
    setLoading(false)
  }

  const fetchDowntimeLogs = async () => {
    setLoading(true)
    const locIds = locations.map(l => l.id)
    const { data } = await supabaseClient
      .from('downtime_logs')
      .select('*')
      .in('location_id', locIds)
      .gte('started_at', dateRange.start + 'T00:00:00')
      .lte('started_at', dateRange.end   + 'T23:59:59')
      .order('started_at', { ascending: false })
    setDowntimeLogs(data || [])
    setLoading(false)
  }

  const handleDateRangeChange = (newRange) => {
    setDateRange(newRange)
    saveDateRange('tm_reports_date_range', newRange)
  }

  const handleReportChange = (id) => {
    setActiveReport(id)
    localStorage.setItem('tm_reports_active', id)
  }

  const filterLogs = (allLogs) => {
    const locIds = visibleLocations.map(l => l.id)
    return allLogs.filter(r => locIds.includes(r.location_id))
  }

  const trendLogs = trendLocIds === null
    ? filterLogs(logs)
    : logs.filter(r => trendLocIds.includes(r.location_id))

  // Snapshot fetch
  const snapshotDate = dateRange.end
  const { rows: snapshotRows, loading: snapshotLoading } = useSnapshotRows(activeReport === 'snapshot' ? snapshotLocId : null, snapshotDate)
  const snapshotLoc = locations.find(l => l.id === snapshotLocId)

  // Monthly rollup loc
  const monthlyLoc = locations.find(l => l.id === monthlyLocId)

  const rangeLabel = fmtDateRange(dateRange.start, dateRange.end)

  return (
    <div data-report={report.id} className="tm-reports-page min-h-screen bg-tm-cream dark:bg-tm-dark-bg transition-colors flex flex-col">
      <NavBar />

      <div className="tm-reports-layout flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <aside
          className={`tm-reports-sidebar flex-shrink-0 transition-all duration-200 bg-white dark:bg-tm-dark-surface border-r border-gray-200 dark:border-tm-dark-border flex flex-col ${
            sidebarOpen ? 'w-52' : 'w-14'
          }`}
        >
          {/* Sidebar toggle */}
          <button
            aria-label={sidebarOpen ? 'Collapse report navigation' : 'Expand report navigation'}
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(o => !o)}
            className="tm-reports-sidebar-toggle flex items-center justify-between px-3 py-3 text-gray-400 dark:text-tm-dark-muted hover:text-tm-blue dark:hover:text-tm-teal transition-colors border-b border-gray-100 dark:border-tm-dark-border"
          >
            <span className={sidebarOpen ? 'font-brand font-bold' : 'sr-only'}>Reports</span>
            <svg viewBox="0 0 20 20" fill="currentColor" className={`w-4 h-4 transition-transform ${sidebarOpen ? '' : 'rotate-180'}`}>
              <path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd"/>
            </svg>
          </button>

          <nav aria-label="Reports" className="tm-reports-navigation flex-1 py-2 overflow-y-auto">
            {sections.map(r => (
              <button
                key={r.id}
                data-report-id={r.id}
                aria-pressed={section.id === r.id}
                onClick={() => handleReportChange(r.id)}
                className={`tm-reports-nav-item w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors font-brand text-sm group ${
                  section.id === r.id
                    ? 'bg-tm-sky/20 dark:bg-tm-teal/10 text-tm-blue dark:text-tm-teal border-r-2 border-tm-teal'
                    : 'text-gray-600 dark:text-tm-dark-muted hover:bg-gray-50 dark:hover:bg-tm-dark-card hover:text-tm-blue dark:hover:text-tm-teal'
                }`}
                title={!sidebarOpen ? r.label : undefined}
              >
                <span className="flex-shrink-0">{r.icon || visibleReports.find(view => view.id === r.id)?.icon}</span>
                {sidebarOpen && (
                  <span className="truncate text-xs font-semibold tracking-wide">{r.label}</span>
                )}
              </button>
            ))}
          </nav>
        </aside>

        {/* Main content */}
        <main className="tm-reports-main flex-1 overflow-y-auto">
          {/* Sticky filter bar */}
          <div className="tm-reports-toolbar report-toolbar sticky top-0 z-20 bg-tm-cream dark:bg-tm-dark-bg border-b border-gray-200 dark:border-tm-dark-border shadow-sm">
            <div className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="tm-reports-heading flex items-center gap-3">
                <h2 className="font-brand font-bold text-tm-blue dark:text-tm-teal text-base tracking-wide">
                  {section.label}
                </h2>
              </div>
              {sectionViews.length > 1 && (
                <div role="group" aria-label={section.label + ' views'} className="flex flex-wrap gap-2">
                  {sectionViews.map(view => <button key={view.id} type="button" aria-pressed={view.id === activeReport}
                    onClick={() => handleReportChange(view.id)}
                    className="min-h-11 rounded-md border border-slate-400 px-3 text-sm font-semibold text-white aria-pressed:bg-tm-teal aria-pressed:text-tm-navy">
                    {view.label}
                  </button>)}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {/* Single-shop picker (Snapshot / Monthly) */}
                {report.filterNeeds.shops === 'single' && report.id === 'snapshot' && (
                  <SingleShopSelect
                    locations={locations}
                    value={snapshotLocId}
                    onChange={v => { setSnapshotLocId(v); localStorage.setItem('tm_reports_snapshot_loc', v) }}
                  />
                )}
                {report.filterNeeds.shops === 'single' && report.id === 'monthly' && (
                  <SingleShopSelect
                    locations={locations}
                    value={monthlyLocId}
                    onChange={v => { setMonthlyLocId(v); localStorage.setItem('tm_reports_monthly_loc', v) }}
                  />
                )}
                {/* Multi-filters */}
                {!(storePerformance && activeReport === 'sites') && report.filterNeeds.markets && markets.length > 0 && (
                  <MarketMultiSelect
                    markets={markets}
                    selected={selectedMarkets}
                    onChange={v => {
                      setSelectedMarkets(v)
                      setSelectedShops(null)
                      localStorage.setItem('tm_reports_market_filter', JSON.stringify(v))
                    }}
                  />
                )}
                {!(storePerformance && activeReport === 'sites') && report.filterNeeds.shops === true && marketLocations.length > 1 && (
                  <ShopMultiSelect locations={marketLocations} selected={selectedShops} onChange={setSelectedShops} />
                )}
                {storePerformance && activeReport === 'sites' && <label className="flex flex-wrap items-center gap-2">
                  <span>Location scope</span>
                  <select value={performanceScope} onChange={event => setPerformanceScope(event.target.value)}
                    className="min-h-11 rounded border bg-white px-2 text-slate-900 dark:bg-tm-dark-card dark:text-tm-dark-text">
                    <option value="all">All Sites</option>
                    <option value="mine">My Location</option>
                  </select>
                </label>}
                {activeReport !== 'weekly_payroll' && !section.views.includes('checklist_compliance') && <DateSelector
                  dateRange={dateRange}
                  includeYesterday
                  includePosWeeks={report.id === 'sites'}
                  onChange={handleDateRangeChange}
                />}
              </div>
            </div>
          </div>

          {/* Report content */}
          <div className="tm-reports-content px-3 py-2">
            {activeReport === 'revenue_impact' && <RevenueImpact key={profile.id} range={dateRange}
              initialSite={jumpTo?.impactSite} initialTab={jumpTo?.impactTab === 'Downtime' ? 'Downtime' : 'Combined'} />}
            {activeReport === 'customer_reviews' && <CustomerReviews embedded />}
            {activeReport === 'area_manager_compliance' && <AreaManagerCompliance key={complianceAccess.id} access={complianceAccess} report />}
            {activeReport === 'checklist_compliance' && <ChecklistCompliance embedded />}
            {activeReport === 'daily_entry_compliance' && <ChecklistCompliance key="daily-entry" embedded dailyEntry />}
            {/* Network Day View */}
            {activeReport === 'weekly_payroll' && !managerPreview && <PayrollReport
              key={profile.id + profile.role + profile.location_id} locations={locations} gm={profile.role === 'store'} />}
            {activeReport === 'online_cancellations' && <OnlineCancellationReport
              range={dateRange} accountId={profile?.id} />}
            {activeReport === 'network' && (
              <NetworkDayView locations={visibleLocations} date={dateRange.end} />
            )}

            {/* Site Performance */}
            {activeReport === 'sites' && (<>
              <div className="tm-report-card bg-white dark:bg-tm-dark-surface rounded-xl shadow-sm border border-gray-100 dark:border-tm-dark-border p-2.5">
                {storePerformance && !performanceSites ? (companySitesError
                  ? <p role="alert">Reporting locations could not be loaded. <button type="button" className="underline"
                    onClick={() => setCompanySitesRetry(value => value + 1)}>Retry</button></p>
                  : <TmLoader />)
                  : <SitePerformanceReport
                    locations={storePerformance ? (performanceScope === 'all' ? performanceSites : locations) : visibleLocations}
                    scoringLocations={storePerformance ? performanceSites.filter(site => site.show_budget_tracking) : budgetLocations}
                    dateRange={dateRange} storeReporting={storePerformance}
                    canReadPos={profile?.role === 'admin' && profile.is_active === true && !profile.deleted_at && !managerPreview} />}
              </div>
              {profile?.id && (!storePerformance || performanceSites) && <SitePeriodComparison
                key={profile.id} profileId={profile.id}
                locations={storePerformance ? performanceSites : locations}
                scoringLocations={storePerformance ? performanceSites.filter(site => site.show_budget_tracking) : budgetLocations}
                myLocationId={storePerformance ? profile.location_id : null}
                storeReporting={storePerformance}
                canReadPos={profile.role === 'admin' && profile.is_active === true && !profile.deleted_at && !managerPreview} />}
            </>)}

            {/* Team Sales */}
            {activeReport === 'team' && (
              loading ? <div className="flex justify-center py-12"><TmLoader /></div> : (
                <div className="tm-report-card bg-white dark:bg-tm-dark-surface rounded-xl shadow-sm border border-gray-100 dark:border-tm-dark-border p-2.5">
                  <p className="text-xs text-gray-400 dark:text-tm-dark-muted mb-1 font-brand">{rangeLabel}</p>
                  <TeamSalesTable data={filterLogs(teamLogState?.scope === teamScope ? teamLogState.rows : [])} dataComplete={teamLogState?.scope === teamScope && teamLogState.complete} locations={visibleLocations} dateRange={dateRange} />
                </div>
              )
            )}

            {/* Daily Trends */}
            {activeReport === 'daily' && (
              loading ? <div className="flex justify-center py-12"><TmLoader /></div> : (
                <div className="tm-report-card bg-white dark:bg-tm-dark-surface rounded-xl shadow-sm border border-gray-100 dark:border-tm-dark-border p-2.5">
                  <DailyTrendsSection
                    logs={trendLogs}
                    dark={dark}
                    locations={visibleLocations}
                    selected={trendLocIds}
                    onSelectedChange={setTrendLocIds}
                    dateRange={dateRange}
                  />
                </div>
              )
            )}

            {/* Day of Week */}
            {activeReport === 'dow' && (
              loading ? <div className="flex justify-center py-12"><TmLoader /></div> : (
                <div className="tm-report-card bg-white dark:bg-tm-dark-surface rounded-xl shadow-sm border border-gray-100 dark:border-tm-dark-border p-2.5">
                  <p className="text-xs text-gray-400 dark:text-tm-dark-muted mb-1 font-brand">{rangeLabel}</p>
                  <DayOfWeekSection
                    logs={filterLogs(logs)}
                    locations={visibleLocations}
                    dark={dark}
                    dateRange={dateRange}
                  />
                </div>
              )
            )}

            {/* Daily Snapshot */}
            {activeReport === 'snapshot' && (
              snapshotLoading ? <div className="flex justify-center py-12"><TmLoader /></div> : !snapshotLocId ? (
                <p className="text-gray-400 dark:text-tm-dark-muted text-sm py-6">Select a site above to view the snapshot.</p>
              ) : (
                <div className="tm-report-card bg-white dark:bg-tm-dark-surface rounded-xl shadow-sm border border-gray-100 dark:border-tm-dark-border p-2.5">
                  <DailySnapshot
                    rows={snapshotRows}
                    date={snapshotDate}
                    locationName={snapshotLoc?.name}
                    location={snapshotLoc}
                    opportunitiesFormula={snapshotLoc?.opportunities_formula}
                    metricThresholds={snapshotLoc?.metric_thresholds}
                  />
                </div>
              )
            )}

            {/* Monthly Rollup */}
            {activeReport === 'monthly' && (
              !monthlyLocId ? (
                <p className="text-gray-400 dark:text-tm-dark-muted text-sm py-6">Select a site above to view the monthly rollup.</p>
              ) : (
                <div className="tm-report-card bg-white dark:bg-tm-dark-surface rounded-xl shadow-sm border border-gray-100 dark:border-tm-dark-border p-2.5">
                  <MonthlyRollup
                    locationId={monthlyLocId}
                    dateStart={dateRange.start}
                    dateEnd={dateRange.end}
                    opportunitiesFormula={monthlyLoc?.opportunities_formula}
                    metricThresholds={monthlyLoc?.metric_thresholds}
                    budgetLocation={monthlyLoc}
                  />
                </div>
              )
            )}

            {/* Downtime */}
            {activeReport === 'downtime' && (
              loading ? <div className="flex justify-center py-12"><TmLoader /></div> : (
                <div className="tm-report-card bg-white dark:bg-tm-dark-surface rounded-xl shadow-sm border border-gray-100 dark:border-tm-dark-border p-2.5">
                  <p className="text-xs text-gray-400 dark:text-tm-dark-muted mb-2 font-brand">{rangeLabel}</p>
                  <DowntimeSection
                    logs={downtimeLogs.filter(r => visibleLocations.some(l => l.id === r.location_id))}
                    locations={visibleLocations}
                    dark={dark}
                    dateRange={dateRange}
                    isAdmin={profile?.role === 'admin'}
                    onRefresh={fetchDowntimeLogs}
                  />
                </div>
              )
            )}

            {/* Budget Tracking */}
            {activeReport === 'budget' && (
              <>
                {profile?.role === 'admin' && <Link to={adminDestination('cash-on-hand',
                  visibleLocations.length === 1 && budgetLocations.some(site => site.id === visibleLocations[0].id) ? visibleLocations[0].id : '')}
                  className="mb-3 inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-semibold">Manage Cash on Hand in Administration</Link>}
                <BudgetTrackingReport locations={budgetLocations} dateRange={dateRange} />
              </>
            )}

            {/* Ownership Log */}
            {activeReport === 'ownership_log' && (
              <OwnershipLogReport locations={ownershipLocations} />
            )}

            {/* Ownership Scorecard */}
            {activeReport === 'ownership_scorecard' && (
              <div>
                {canManageTargets && (
                  <p className="text-xs text-gray-400 dark:text-tm-dark-muted mb-3">
                    View only here — scores are entered on the <strong>AM Entry</strong> page.
                  </p>
                )}
                <OwnershipScorecardSection
                  locations={ownershipLocations}
                  canManage={false}
                />
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
