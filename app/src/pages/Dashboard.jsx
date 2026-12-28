import { shiftDate } from '../utils/budgetRevenue.js'
import { useInitialLocation, useRememberLocation } from '../hooks/useEntryLocation'
import { Link, useLocation } from 'react-router-dom'
import { canLeaveDailyLog } from '../utils/dailyLogValidation.js'
import PreviewReadOnly from '../components/PreviewReadOnly'
import '../styles/siteEntryColors.css'
import LocationRepair from '../components/LocationRepair'
import { entryLocationOptions, resolveEntryLocation } from '../utils/locationAccess'
import { useState, useEffect, useRef } from 'react'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import NavBar from '../components/NavBar'
import DateSelector, { computeDateRange, fmtDateRange, loadSavedDateRange, saveDateRange } from '../components/DateSelector'
import LocationSelector from '../components/LocationSelector'
import DailyLogTable from '../components/DailyLogTable'
import EmployeeSummary from '../components/EmployeeSummary'
import MonthlyRollup from '../components/MonthlyRollup'
import DailyHuddle from '../components/DailyHuddle'
import DailySnapshot from '../components/DailySnapshot'
import BudgetTrackingSection from '../components/BudgetTrackingSection'
import OwnershipLogSection from '../components/OwnershipLogSection'
import { shopTotals } from '../utils/logMath'
import { morningEntryStatus } from '../utils/morningStatus'
import { isDayComplete } from '../utils/budgetDailyFields'

const formatTimeSlot = (ts) => {
  if (!ts) return null
  const h = parseInt(ts.split(':')[0])
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12 = h > 12 ? h - 12 : h === 0 ? 12 : h
  return `${h12}:00 ${ampm}`
}

function todayStr(timeZone) {
  return new Date().toLocaleDateString('sv-SE',{timeZone:timeZone || 'America/Chicago'})
}

export default function Dashboard({ embedded = false } = {}) {
  const { profile, locations, managerPreview, previewSiteId, locationSelectionVersion, locationRepairMessage, repairingLocation } = useAuth()

  const initialLocation = useInitialLocation()
  const [selectedChoice, setSelectedLocationId] = useState(initialLocation)

  const [selectedMarket, setSelectedMarket] = useState(
    () => localStorage.getItem('tm_market_filter') || ''
  )

  const markets = [...new Set(locations.map(l => l.market).filter(Boolean))].sort()
  const filteredLocations = entryLocationOptions(profile, locations, selectedMarket)
  const selectedLocationId = resolveEntryLocation(filteredLocations, managerPreview ? previewSiteId : selectedChoice)
  const zone=locations.find(l=>l.id===selectedLocationId)?.timezone
  const [dateRange, setDateRange] = useState(() => {
    const range = loadSavedDateRange('tm_date_range')
    const daily = (localStorage.getItem('tm_active_tab') || 'daily') === 'daily'
    const day=todayStr(zone)
    return range.preset==='today' || (daily && (range.end<day || range.start>day)) ? {preset:'today',start:day,end:day} : range
  })

  const [selectedDate, setSelectedDate] = useState(() => {
    const saved = localStorage.getItem('tm_selected_date')
    const today = todayStr(zone)
    // If the saved date is in the past, always start on today so overnight
    // browsers don't carry yesterday's selection into the new day.
    if (saved && saved >= today && saved<=dateRange.end && dateRange.preset!=='today') return saved
    return today
  })

  const requested = useLocation().state?.entryTab
  const [activeTab, setActiveTab] = useState(() =>
    ['daily', 'monthly', 'snapshot', 'huddle', 'budget', 'ownership'].includes(requested)
      ? requested : localStorage.getItem('tm_active_tab') || 'daily'
  )
  const [liveData, setLiveData] = useState({ scope: null, rows: [] })
  const entryScope = `${selectedLocationId}:${selectedDate}`
  const liveRows = liveData.scope === entryScope ? liveData.rows : []

  const lastRepair = useRef(locationSelectionVersion)
  useEffect(() => {
    if (lastRepair.current === locationSelectionVersion) return
    lastRepair.current = locationSelectionVersion
    setSelectedLocationId(null)
    setSelectedMarket('')
  }, [locationSelectionVersion])

  useEffect(()=>{
    if (dateRange.preset==='today' && zone) {
      const day=todayStr(zone)
      if (day!==dateRange.start) {
        setDateRange({preset:'today',start:day,end:day})
        setSelectedDate(day)
      }
    }
  },[zone])

  // Persist selections
  useRememberLocation(selectedLocationId, true, {
    tab: activeTab,
    change(value) {
      if (value === selectedLocationId || !canLeaveDailyLog()) return
      if (!filteredLocations.some(row => row.id === value)) setSelectedMarket('')
      setSelectedLocationId(value)
    },
    choose(key) {
      if (key !== activeTab && canLeaveDailyLog()) setActiveTab(key)
    },
  })

  useEffect(() => {
    saveDateRange('tm_date_range', dateRange)
  }, [dateRange])

  useEffect(() => {
    localStorage.setItem('tm_selected_date', selectedDate)
  }, [selectedDate])

  useEffect(() => {
    localStorage.setItem('tm_active_tab', activeTab)
  }, [activeTab])

  // Clamp selectedDate within the current dateRange
  useEffect(() => {
    if (selectedDate < dateRange.start) {
      setSelectedDate(dateRange.start)
    } else if (selectedDate > dateRange.end) {
      setSelectedDate(dateRange.end)
    }
  }, [dateRange])

  const [review, setReview] = useState(null)
  const dateGuard = useRef(null)
  useEffect(() => {
    setReview(null)
  }, [activeTab, selectedLocationId, profile?.id, managerPreview, zone])

  const canChangeDay = () => {
    const reason = activeTab === 'daily' && dateGuard.current?.()
    if (reason) { window.alert(reason); return false }
    return canLeaveDailyLog()
  }

  const stepDay = offset => {
    const day = shiftDate(selectedDate, offset)
    const today = todayStr(zone)
    if ((offset > 0 && day > today) || !canChangeDay()) return
    if (day < dateRange.start || day > dateRange.end || dateRange.preset === 'today') {
      setDateRange({ preset: day === today ? 'today' : 'custom', start: day, end: day })
    }
    setSelectedDate(day)
  }

  const handleDateRangeChange = (newRange) => {
    if (!canChangeDay()) return
    const today = todayStr(zone)
    if (newRange.preset==='today') newRange={preset:'today',start:today,end:today}
    setDateRange(newRange)
    if (today >= newRange.start && today <= newRange.end) {
      setSelectedDate(today)
    } else if (today > newRange.end) {
      setSelectedDate(newRange.end)
    } else {
      setSelectedDate(newRange.start)
    }
  }

  const handleSelectedDateChange = (date) => {
    if (!date || (date !== selectedDate && !canChangeDay())) return
    setSelectedDate(date)
    localStorage.setItem('tm_selected_date', date)
  }

  // Today's Budget Tracking / Ownership Log entry status, for the tab indicators.
  const [entryStatus, setEntryStatus] = useState({ locationId: null, budget: false, ownership: false })
  const hasBudgetToday = entryStatus.locationId === selectedLocationId && entryStatus.budget
  const hasOwnershipToday = entryStatus.locationId === selectedLocationId && entryStatus.ownership
  const [statusNow, setStatusNow] = useState(new Date())
  const [statusRefreshKey, setStatusRefreshKey] = useState(0)

  useEffect(() => {
    const t = setInterval(() => setStatusNow(new Date()), 60000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    const loc = locations.find(l => l.id === selectedLocationId)
    if (!loc) return
    setEntryStatus({ locationId: loc.id, budget: false, ownership: false })
    let cancelled = false
    ;(async () => {
      if (loc.show_budget_tracking) {
        const { data } = await supabase.from('budget_daily_entries').select('*')
          .eq('location_id', loc.id).eq('entry_date', todayStr(loc.timezone)).maybeSingle()
        if (!cancelled) setEntryStatus(current => ({ ...current, budget: isDayComplete(data) }))
      }
      if (loc.show_ownership_tools) {
        const { data } = await supabase.from('ownership_log_entries').select('submitted_at')
          .eq('location_id', loc.id).eq('log_date', todayStr(loc.timezone)).maybeSingle()
        if (!cancelled) setEntryStatus(current => ({ ...current, ownership: !!data?.submitted_at }))
      }
    })()
    return () => { cancelled = true }
  }, [selectedLocationId, activeTab, statusRefreshKey])

  const location   = locations.find(l => l.id === selectedLocationId)
  useEffect(() => {
    if (location && ((['budget','huddle'].includes(activeTab) && !location.show_budget_tracking) ||
      (activeTab === 'ownership' && !location.show_ownership_tools))) setActiveTab('daily')
  }, [location, activeTab])
  const budgetStatus    = location?.show_budget_tracking ? morningEntryStatus(hasBudgetToday, location.timezone, statusNow) : null
  const ownershipStatus = location?.show_ownership_tools ? morningEntryStatus(hasOwnershipToday, location.timezone, statusNow) : null
  const latestHour = formatTimeSlot(shopTotals(liveRows)?.time_slot ?? null)
  const canEdit =
    profile?.role === 'admin' ||
    profile?.location_id === selectedLocationId

  const opportunitiesFormula = location?.opportunities_formula ?? 'detailed'
  const isManager = profile?.role === 'admin'

  const dayArrow = offset => activeTab === 'daily' && selectedLocationId && (
    <button type="button" aria-label={offset < 0 ? 'Previous day' : 'Next day'}
      disabled={!selectedDate || (offset > 0 && selectedDate >= todayStr(zone))}
      onClick={() => stepDay(offset)}
      className="h-10 w-10 shrink-0 rounded-md border border-slate-400 text-xl font-bold hover:bg-teal-600 hover:text-white disabled:opacity-40">
      {offset < 0 ? '←' : '→'}
    </button>
  )

  const headerDateLabel = activeTab === 'monthly'
    ? fmtDateRange(dateRange.start, dateRange.end)
    : new Date(selectedDate + 'T00:00:00').toLocaleDateString('en-US', {
        weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      })

  return (
    <div data-update-safe-view={!selectedLocationId || undefined} data-entry-tab={activeTab} className="tm-site-entry-page min-h-screen bg-tm-cream dark:bg-tm-dark-bg transition-colors">
      {!embedded && <NavBar />}

      <div className="max-w-screen-2xl mx-auto px-4 py-4">
        {(locationRepairMessage || repairingLocation || (profile?.role === 'store' && !locations.length)) && <LocationRepair />}
        <header className="tm-entry-title flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-brand font-bold">Site Entry</h1>
          {selectedLocationId && <Link className="rounded-md border px-3 py-2 text-sm font-semibold"
            to={'/weekly-labor-planner?site=' + encodeURIComponent(selectedLocationId)}
            onClick={event => { if (!canLeaveDailyLog()) event.preventDefault() }}>
            Weekly Labor Planner
          </Link>}
        </header>
        {/* Controls */}
        <div className="tm-entry-controls flex flex-wrap gap-3 items-center mb-4">
          {isManager && markets.length > 0 && (
            <select
              value={selectedMarket}
              onChange={e => {
                if (!canLeaveDailyLog()) return
                setSelectedMarket(e.target.value)
                localStorage.setItem('tm_market_filter', e.target.value)
              }}
              className="border border-gray-300 dark:border-tm-dark-border rounded-md px-3 py-1.5 text-sm bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-2 focus:ring-tm-teal font-brand"
            >
              <option value="">All Markets</option>
              {markets.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          )}

          {filteredLocations.length > 1 && (
            <LocationSelector
              locations={filteredLocations}
              value={selectedLocationId}
              onChange={value => { if (value === selectedLocationId || canLeaveDailyLog()) setSelectedLocationId(value) }}
            />
          )}

          {/* Date range selector */}
          <DateSelector siteZone={zone} dateRange={dateRange} onChange={handleDateRangeChange} />

          {/* Single-day picker — only for Daily Log and Snapshot tabs */}
          {activeTab !== 'monthly' && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-500 dark:text-tm-dark-muted font-brand hidden sm:block">Day:</span>
              {dayArrow(-1)}
              <input
                type="date"
                value={selectedDate}
                min={dateRange.start}
                max={dateRange.end}
                onChange={e => handleSelectedDateChange(e.target.value)}
                className="min-w-0 border border-gray-300 dark:border-tm-dark-border rounded-md px-2 py-1.5 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-2 focus:ring-tm-teal font-brand"
              />
              {dayArrow(1)}
            </div>
          )}
        </div>

        {!selectedLocationId ? (
          <div className="bg-white dark:bg-tm-dark-surface rounded-xl shadow p-16 text-center text-gray-400 dark:text-tm-dark-muted border border-transparent dark:border-tm-dark-border">
            <p className="text-lg font-medium font-brand">{locations.length ? 'Select a location to begin' : 'Your location is unavailable'}</p>
            {filteredLocations.length > 1 && <p className="text-sm mt-1">Use the dropdown above to choose your site</p>}
          </div>
        ) : (
          <div className="tm-entry-workspace bg-white dark:bg-tm-dark-surface rounded-xl shadow-md overflow-hidden dark:border dark:border-tm-dark-border">
            {/* Location header */}
            <div className="tm-entry-location-heading bg-tm-navy dark:bg-tm-dark-nav text-white px-4 py-2.5 flex items-center justify-between">
              <div className="tm-entry-location-label flex items-center gap-3">
                <span className="font-brand font-bold text-sm tracking-wide">
                  {location?.name}
                  {latestHour && activeTab !== 'monthly' && (
                    <span className="ml-1.5 font-normal text-tm-teal/80 text-xs">({latestHour})</span>
                  )}
                </span>
                {location?.market && (
                  <span className="text-xs bg-tm-blue/60 text-tm-sky px-2 py-0.5 rounded font-brand tracking-wide">
                    {location.market}
                  </span>
                )}
                {!canEdit && (
                  <span className="text-xs bg-tm-blue/70 text-tm-sky px-2 py-0.5 rounded font-brand tracking-wide">
                    View Only
                  </span>
                )}
              </div>
              <span className="tm-entry-date text-tm-teal text-xs font-brand">
                {headerDateLabel}
              </span>
            </div>

            {/* Tabs */}
            <div aria-label="Site entry views" className="tm-entry-tabs flex border-b border-gray-200 dark:border-tm-dark-border bg-gray-50 dark:bg-tm-dark-bg">
              {[
                { key: 'daily',     label: 'Daily Log'       },
                { key: 'snapshot',  label: 'Snapshot'        },
                ...(location?.show_budget_tracking ? [{ key:'huddle', label:'Daily Huddle' }] : []),
                { key: 'monthly',   label: 'Rollup'          },
                ...(location?.show_budget_tracking ? [{ key: 'budget',    label: 'Budget Tracking', status: budgetStatus    }] : []),
                ...(location?.show_ownership_tools ? [{ key: 'ownership', label: 'Ownership Log',   status: ownershipStatus }] : []),
              ].map(({ key, label, status }) => (
                <button
                  key={key}
                  data-entry-view={key}
                  aria-pressed={activeTab === key}
                  onClick={() => { if (key === activeTab || canLeaveDailyLog()) setActiveTab(key) }}
                  title={status === 'overdue' ? 'Overdue — by 10am local' : status === 'pending' ? 'Pending — by 10am local' : undefined}
                  className={`px-6 py-3 text-sm font-brand font-semibold transition-colors border-b-2 flex items-center gap-1.5 ${
                    activeTab === key
                      ? 'border-tm-blue dark:border-tm-teal text-tm-blue dark:text-tm-teal bg-white dark:bg-tm-dark-surface'
                      : 'border-transparent text-gray-500 dark:text-tm-dark-muted hover:text-gray-700 dark:hover:text-tm-dark-text'
                  }`}
                >
                  {label}
                  {(status === 'pending' || status === 'overdue') && (
                    <span className={`inline-block w-2 h-2 rounded-full ${status === 'overdue' ? 'bg-red-500' : 'bg-orange-400'}`} />
                  )}
                </button>
              ))}
            </div>

            {/* Remount forms on site changes so only drafts for the selected site are shown. */}
            <div key={selectedLocationId} data-entry-content="true" className="p-4">
              <div className={activeTab === 'daily' ? 'block' : 'hidden'}>
                <PreviewReadOnly>
                <DailyLogTable
                  key={`${selectedLocationId}:${selectedDate}`}
                  locationId={selectedLocationId}
                  locationName={location?.name}
                  locationEmail={location?.site_email}
                  siteZone={location?.timezone}
                  dateGuard={dateGuard}
                  reviewDay={review?.site === selectedLocationId && review?.user === profile?.id && !managerPreview && canEdit ? review.day : null}
                  onReview={day => setReview(day ? { day, site: selectedLocationId, user: profile?.id } : null)}
                  dailyVisible={activeTab === 'daily'}
                  onToday={day => {
                    setDateRange({ preset: 'today', start: day, end: day })
                    setSelectedDate(day)
                    setStatusRefreshKey(k => k + 1)
                  }}
                  selectedDate={selectedDate}
                  canEdit={canEdit}
                  opportunitiesFormula={opportunitiesFormula}
                  onRowsChange={rows => setLiveData({ scope: entryScope, rows })}
                  profile={profile}
                  metricThresholds={location?.metric_thresholds}
                  downtimeEnabled={!!location?.downtime_tracking_enabled}
                />
                </PreviewReadOnly>
                <div className="tm-entry-summary mt-8 pt-4 border-t border-gray-100 dark:border-tm-dark-border">
                  <EmployeeSummary
                    rows={liveRows}
                    opportunitiesFormula={opportunitiesFormula}
                    locationName={location?.name}
                    selectedDate={selectedDate}
                    metricThresholds={location?.metric_thresholds}
                  />
                </div>
              </div>

              <div className={activeTab === 'snapshot' ? 'block' : 'hidden'}>
                <DailySnapshot
                  rows={liveRows}
                  date={selectedDate}
                  locationName={location?.name}
                  opportunitiesFormula={opportunitiesFormula}
                  metricThresholds={location?.metric_thresholds}
                />
              </div>

              {activeTab === 'huddle' && selectedDate && location?.show_budget_tracking &&
                <DailyHuddle key={JSON.stringify([selectedLocationId, selectedDate, profile?.id, managerPreview])}
                  location={location} date={selectedDate} today={todayStr(zone)}
                  account={canEdit && !managerPreview ? profile?.id : null}
                  goToday={() => handleDateRangeChange({ preset:'today' })} />}

              <div className={activeTab === 'monthly' ? 'block' : 'hidden'}>
                <MonthlyRollup
                  locationId={selectedLocationId}
                  dateStart={dateRange.start}
                  dateEnd={dateRange.end}
                  budgetLocation={location}
                  opportunitiesFormula={opportunitiesFormula}
                  metricThresholds={location?.metric_thresholds}
                />
              </div>

              {location?.show_budget_tracking && (
                <div className={activeTab === 'budget' ? 'block' : 'hidden'}>
                  <PreviewReadOnly>
                  <BudgetTrackingSection
                    locations={location ? [location] : []}
                    allLocations={location ? [location] : []}
                    profile={managerPreview ? { ...profile, id: null } : profile}
                    initialTab="daily"
                    onSaved={() => setStatusRefreshKey(k => k + 1)}
                  />
                  </PreviewReadOnly>
                </div>
              )}

              {location?.show_ownership_tools && (
                <div className={activeTab === 'ownership' ? 'block' : 'hidden'}>
                  <PreviewReadOnly>
                  <OwnershipLogSection
                    locations={location ? [location] : []}
                    profile={managerPreview ? { ...profile, id: null } : profile}
                    onSaved={() => setStatusRefreshKey(k => k + 1)}
                  />
                  </PreviewReadOnly>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
