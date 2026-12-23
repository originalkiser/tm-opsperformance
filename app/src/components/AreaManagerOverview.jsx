import { siteStamp } from '../utils/checklistDeadlines.js'
import { localChecklistDate } from '../utils/checklistRules.js'
import { useSiteDowntime } from '../hooks/useSiteDowntime.js'
import { activeSite } from '../utils/siteDowntime.js'
import useBudgetPerformance from '../hooks/useBudgetPerformance'
import { currentMtdRange } from '../utils/dashboardPerformance.js'
import { agg } from '../utils/insightsHelpers.js'
import { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import TmLoader from './TmLoader'
import { DashboardSiteCard, DashboardSiteGrid } from './DashboardSiteCards'
import { DEFAULT_TIMEZONE, isCurrentlyOpen } from '../utils/operatingHours'
import { yesterdayMetrics, mtdMetrics, pct1 } from '../utils/budgetMath'
import { isDayComplete } from '../utils/budgetDailyFields'
import { morningEntryStatus, STATUS_LABEL } from '../utils/morningStatus'
import { ownershipLogStatus } from '../utils/ownershipLog'
import { formatSubmissionAge, hourlySubmissionStatus, readSiteHealthSubmissions } from '../utils/siteHealth.js'

const siteDay = (loc, now) => localChecklistDate(loc.timezone || DEFAULT_TIMEZONE, now)

const OPEN_STORAGE_KEY = 'tm_section_open_site_health'

function ChevronIcon({ open }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={`w-4 h-4 transition-transform duration-200 ${open ? '' : '-rotate-90'}`}>
      <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd"/>
    </svg>
  )
}

// A badge that's also a link to the relevant report, for anything actionable.
function AlertBadge({ tone, onClick, children }) {
  const cls = tone === 'red'
    ? 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50'
    : tone === 'orange'
    ? 'bg-orange-100 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400 hover:bg-orange-200 dark:hover:bg-orange-900/50'
    : tone === 'green'
    ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
    : 'bg-gray-100 text-gray-500 dark:bg-tm-dark-card dark:text-tm-dark-muted'
  const Tag = onClick ? 'button' : 'span'
  return (
    <Tag
      onClick={onClick}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap transition-colors ${cls} ${onClick ? 'cursor-pointer underline decoration-dotted underline-offset-2' : ''}`}
    >
      {children}
    </Tag>
  )
}

function StatusBadge({ status, onClick }) {
  if (status === 'complete') return <AlertBadge tone="green">{STATUS_LABEL.complete}</AlertBadge>
  if (status === 'pending')  return <AlertBadge tone="orange" onClick={onClick}>{STATUS_LABEL.pending}</AlertBadge>
  if (status === 'overdue')  return <AlertBadge tone="red" onClick={onClick}>{STATUS_LABEL.overdue}</AlertBadge>
  return <AlertBadge tone="gray">{STATUS_LABEL.none}</AlertBadge>
}

export default function AreaManagerOverview({ locations }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(OPEN_STORAGE_KEY)
      return saved === 'true' // default closed unless the user previously opened it
    } catch { return false }
  })

  const [latestLogs, setLatestLogs]       = useState([]) // one daily_logs row per site (most recent update)
  const [budgetEntries, setBudgetEntries] = useState([]) // one budget_daily_entries row per site (most recent)
  const [ownershipToday, setOwnershipToday] = useState([]) // today's ownership_log_entries per site
  const [globalHours, setGlobalHours]     = useState(null)
  const [loading, setLoading]             = useState(true)
  const [now, setNow]                     = useState(new Date())

  const budgetLocations    = locations.filter(l => l.show_budget_tracking)
  const ownershipLocations = locations.filter(l => l.show_ownership_tools)

  const localDates = [...new Set(locations.map(loc => siteDay(loc, now)))].sort()
  const dateKey = locations.map(loc => siteDay(loc, now)).join(',')

  const toggle = () => {
    const next = !open
    setOpen(next)
    try { localStorage.setItem(OPEN_STORAGE_KEY, String(next)) } catch {}
  }

  // The collapsed alert counts use manual submissions. Fetch MTD conversion
  // only when the site cards that display it are visible.
  const showConversion = open && budgetLocations.length > 0
  const reporting = useBudgetPerformance([], showConversion ? locations : [],
    showConversion ? currentMtdRange(locations) : null, { gsrReporting: true })
  const goToReport = (report, locationId) => {
    navigate('/reports', { state: { report, locationId } })
  }

  useEffect(() => {
    let active = true
    fetchAll(() => active)
    return () => { active = false }
  }, [locations, dateKey])

  // Keep "time since last update" and the morning-status escalation current
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(t)
  }, [])

  const fetchAll = async isCurrent => {
    setLoading(true)
    const locIds = locations.map(l => l.id)
    if (!locIds.length) { setLoading(false); return }

    const queries = [
      readSiteHealthSubmissions(supabase, locations),
      supabase.from('app_settings').select('value').eq('key', 'operating_hours').maybeSingle(),
    ]
    if (budgetLocations.length) {
      queries.push(
        supabase.from('budget_daily_entries').select('*')
          .in('location_id', budgetLocations.map(l => l.id)).lte('entry_date', localDates.at(-1)).order('entry_date', { ascending: false }),
      )
    }
    if (ownershipLocations.length) {
      queries.push(
        supabase.from('ownership_log_entries').select('*')
          .in('location_id', ownershipLocations.map(l => l.id)).in('log_date', localDates),
      )
    }

    const results = await Promise.all(queries)
    if (!isCurrent()) return
    const [logs, { data: hours }] = results
    let idx = 2
    const budgetData = budgetLocations.length ? results[idx++].data : []
    const ownershipData = ownershipLocations.length ? results[idx++].data : []

    // Keep only the latest row per location for logs / budget entries
    const firstPerLoc = (rows) => {
      const seen = {}
      const days = new Map(locations.map(loc => [loc.id, siteDay(loc, now)]))
      ;(rows || []).forEach(r => {
        if (!seen[r.location_id] && r.entry_date <= days.get(r.location_id)) seen[r.location_id] = r
      })
      return Object.values(seen)
    }
    setLatestLogs(logs)
    setBudgetEntries(firstPerLoc(budgetData))
    setOwnershipToday(ownershipData || [])
    setGlobalHours(hours?.value || null)
    setLoading(false)
  }

  const rows = useMemo(() => {
    return locations.map(loc => {
      const today = siteDay(loc, now)
      const stamp = value => siteStamp(value, loc.timezone || DEFAULT_TIMEZONE, today)
      const lastLog = latestLogs.find(r => r.locationId === loc.id)
      const openNow = isCurrentlyOpen(loc, globalHours, now)
      const hourly = hourlySubmissionStatus(lastLog, openNow, now)

      let budget = null
      if (loc.show_budget_tracking) {
        const entry = budgetEntries.find(r => r.location_id === loc.id)
        const hasToday = entry?.entry_date === today && isDayComplete(entry)
        const status = morningEntryStatus(hasToday, loc.timezone, now)
        budget = { entry, status, saved: hasToday && stamp(entry.updated_at), yst: yesterdayMetrics(entry, loc), mtd: mtdMetrics(entry, loc) }
      }

      let ownership = null
      if (loc.show_ownership_tools) {
        const entry = ownershipToday.find(r => r.location_id === loc.id && r.log_date === today)
        ownership = { entry, submitted: stamp(entry?.submitted_at), status: ownershipLogStatus(entry, loc.timezone, now) }
      }

      const flagged = hourly.stale || budget?.status === 'overdue' || ownership?.status === 'overdue'
      return { loc, lastUpdate: stamp(lastLog?.updatedAt), hourly, budget, ownership, flagged }
    }).sort((a, b) => (b.flagged ? 1 : 0) - (a.flagged ? 1 : 0))
  }, [locations, latestLogs, budgetEntries, ownershipToday, globalHours, now])

  const downtime = useSiteDowntime(locations.map(loc => loc.id))
  const down = new Set(downtime.events.filter(activeSite).map(event => event.location_id))
  const flaggedCount = rows.filter(r => r.flagged).length

  return (
    <div className="tm-site-health-card bg-white dark:bg-tm-dark-surface rounded-xl shadow-md dark:border dark:border-tm-dark-border overflow-hidden">
      <button
        aria-expanded={open}
        onClick={toggle}
        className="tm-site-health-heading w-full flex items-center justify-between px-5 py-3.5 hover:bg-gray-50 dark:hover:bg-tm-dark-card transition-colors"
      >
        <div className="flex items-center gap-3">
          <span className="tm-dashboard-section-badge text-white text-xs font-brand font-bold px-2 py-1 rounded tracking-widest bg-red-600">Site Health</span>
          <span className="tm-dashboard-section-subtitle text-sm text-gray-500 dark:text-tm-dark-muted">Budget, ownership and hourly updates · Site-local times</span>
        </div>
        <span className="tm-dashboard-section-chevron text-gray-400 dark:text-tm-dark-muted"><ChevronIcon open={open} /></span>
      </button>

      {!loading && latestLogs.some(log => log.unavailable) && (
        <p role="status" className="px-5 pb-3 text-xs text-gray-500 dark:text-tm-dark-muted">Some hourly submission times could not be loaded.</p>
      )}

      {downtime.unavailable && <p role="status" className="px-5 pb-3 text-xs">Live downtime unavailable. Retrying automatically.</p>}
      {down.size > 0 && <div role="status" className="mx-5 mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-bold text-red-800 dark:bg-red-900/30 dark:text-red-200">
        Site Down · {rows.filter(r => down.has(r.loc.id)).map(r => r.loc.name).join(', ')}
      </div>}

      {/* Always visible, whether collapsed or not */}
      {!loading && flaggedCount > 0 && (
        <div className="px-5 pb-3">
          <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2 text-xs text-red-700 dark:text-red-400 font-brand font-semibold">
            {flaggedCount} {flaggedCount === 1 ? 'site needs' : 'sites need'} attention
          </div>
        </div>
      )}

      {open && (
        <div className="px-5 pb-5 pt-1 border-t border-gray-100 dark:border-tm-dark-border">
          {loading ? (
            <div className="flex justify-center py-12"><TmLoader /></div>
          ) : !locations.length ? (
            <div className="text-sm text-gray-400 dark:text-tm-dark-muted py-8 text-center">No sites to show.</div>
          ) : (
            <DashboardSiteGrid>
              {rows.map(r => (
                <DashboardSiteCard key={r.loc.id} flagged={r.flagged || down.has(r.loc.id)}
                  name={<span className="flex flex-wrap items-center justify-between gap-1">
                    <span>{r.loc.name}</span>
                    {down.has(r.loc.id) && <span className="rounded-full bg-red-700 px-2 py-0.5 text-xs font-bold text-white">Site Down</span>}
                  </span>}>
                  {/* Hourly update freshness */}
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs mb-1.5">
                    <span className="text-gray-400 dark:text-tm-dark-muted">Last update</span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-gray-600 dark:text-tm-dark-text">{r.hourly.unavailable ? 'Unavailable' : r.lastUpdate || '—'}</span>
                      {!r.hourly.stale && r.hourly.age !== null && (
                        <span className="text-gray-500 dark:text-tm-dark-muted">{formatSubmissionAge(r.hourly.age)} ago</span>
                      )}
                      {r.hourly.stale && (
                        <AlertBadge tone="red" onClick={() => goToReport('network', r.loc.id)}>
                          {r.hourly.age === null ? 'Missing' : `Stale (${formatSubmissionAge(r.hourly.age)})`}
                        </AlertBadge>
                      )}
                    </div>
                  </div>

                  {/* Budget Tracking */}
                  {r.budget && (
                    <div className="flex flex-wrap items-center justify-between gap-1 text-xs mb-1.5">
                      <span className="text-gray-400 dark:text-tm-dark-muted">Budget entry
                        {r.budget.saved && r.budget.entry.completed_by_name && <span className="block break-words">Completed by: {r.budget.entry.completed_by_name}</span>}
                        {r.budget.saved && <span className="block text-gray-600 dark:text-tm-dark-text">Saved {r.budget.saved}</span>}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {r.budget.entry && (
                          <span className="text-gray-600 dark:text-tm-dark-text">MTD Conv {reporting.authoritativeSites?.has(r.loc.id)
                            ? agg(reporting.totals.filter(row => row.location_id === r.loc.id)).conversion || '—'
                            : pct1(r.budget.mtd.conversion)}</span>
                        )}
                        <StatusBadge status={r.budget.status} onClick={() => goToReport('budget', r.loc.id)} />
                      </div>
                    </div>
                  )}

                  {/* Ownership Log */}
                  {r.ownership && (
                    <div className="flex items-center justify-between text-xs">
                      <span className="min-w-0 text-gray-400 dark:text-tm-dark-muted">Ownership post
                        {r.ownership.submitted && r.ownership.entry.completed_by_name && <span className="block break-words">Completed by: {r.ownership.entry.completed_by_name}</span>}
                        {r.ownership.submitted && <span className="block text-gray-600 dark:text-tm-dark-text">Submitted {r.ownership.submitted}</span>}
                      </span>
                      <StatusBadge status={r.ownership.status} onClick={() => goToReport('ownership_log', r.loc.id)} />
                    </div>
                  )}

                  {!r.budget && !r.ownership && (
                    <div className="text-[10px] text-gray-300 dark:text-tm-dark-muted italic mt-1">Budget Tracking / Ownership Tools not enabled for this site</div>
                  )}
                </DashboardSiteCard>
              ))}
            </DashboardSiteGrid>
          )}
        </div>
      )}
    </div>
  )
}
