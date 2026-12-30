import { latestSubmission } from '../utils/siteHealth'
import { checklistTimestamp } from '../utils/checklistRules'
import DailyLogComparison from './DailyLogComparison'
import ZeroWashAlerts from './ZeroWashAlerts'
import { useSiteDowntime } from '../hooks/useSiteDowntime.js'
import { downtimeBySlot, entireSite } from '../utils/siteDowntime.js'
import '../styles/hourlyDowntime.css'
import { dateAction, siteDay, watchHourlyDate } from '../utils/hourlyDate.js'
import SharedHour from './SharedHour'
import { checkpointChanges, salesWithoutOpportunities } from '../utils/sharedSales.js'
import { withUpdateWork } from '../utils/applicationUpdate.js'
import { cumulativeLogWarnings, confirmCumulativeLeave } from '../utils/dailyLogValidation.js'
import DailyLogRevenueGoal from './DailyLogRevenueGoal'
import { loadDailyLogEmployees, resolvePastedEmployee, dailyLogPersistence } from '../utils/dailyLogEmployees.js'
import { netMemberStyle, netMembersCls } from '../utils/netMemberColors'
import { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react'
import { supabase } from '../lib/supabase'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import EmployeeSelect from './EmployeeSelect'
import TmLoader from './TmLoader'
import DowntimeModal from './DowntimeModal'
import PlansLostInput from './PlansLostInput'
import { plansLost, dailyNetMembers, runningNetMembers, hasLegacyNet, parsePlansLost, isLossAnchor } from '../utils/dailyMemberships'
import { runningDailyCounts } from '../utils/dailyLogCounts'
import { shopTotals } from '../utils/logMath'
import { fmtNum } from '../utils/format'
import { pmixCls, convCls, pmixTotalsCls, convTotalsCls } from '../utils/metricColors'

function fmtElapsed(seconds) {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export const TIME_SLOTS = [
  { label: '8:00 AM',  value: '08:00:00' },
  { label: '9:00 AM',  value: '09:00:00' },
  { label: '10:00 AM', value: '10:00:00' },
  { label: '11:00 AM', value: '11:00:00' },
  { label: '12:00 PM', value: '12:00:00' },
  { label: '1:00 PM',  value: '13:00:00' },
  { label: '2:00 PM',  value: '14:00:00' },
  { label: '3:00 PM',  value: '15:00:00' },
  { label: '4:00 PM',  value: '16:00:00' },
  { label: '5:00 PM',  value: '17:00:00' },
  { label: '6:00 PM',  value: '18:00:00' },
  { label: '7:00 PM',  value: '19:00:00' },
  { label: '8:00 PM',  value: '20:00:00' },
]

const timeLabel = slot => {
  const hour = Number(slot.slice(0, 2))
  return `${hour % 12 || 12}:${slot.slice(3, 5)} ${hour >= 12 ? 'PM' : 'AM'}`
}

const COLUMN_DEFS = [
  { key: 'total_washes',   label: 'Total\nWashes'   },
  { key: 'member_washes',  label: 'Member\nWashes'  },
  { key: 'basic',          label: 'Basic'            },
  { key: 'good',           label: 'Good'             },
  { key: 'better',         label: 'Better'           },
  { key: 'best',           label: 'Best'             },
  { key: 'reactivations',  label: 'Reactivations'    },
  { key: 'net_members',    label: 'Net\nMembers'     },
]

const ALL_KEYS = COLUMN_DEFS.map(c => c.key)
const savedColumnOrder = value => {
  if (!Array.isArray(value)) return null
  const order = value.filter(key => key !== 'google_reviews')
  return order.length === ALL_KEYS.length && ALL_KEYS.every(key => order.includes(key)) ? order : null
}


const toInt = (v) => Math.max(0, parseInt(v) || 0)

const emptyRow = (locationId, logDate, timeSlot, splitIndex = 0) =>
  ALL_KEYS.reduce((acc, f) => ({ ...acc, [f]: '' }), {
    location_id: locationId,
    log_date: logDate,
    time_slot: timeSlot,
    split_index: splitIndex,
    employee_name: '',
  })

const compute = (row, formula = 'detailed') => {
  const basic  = toInt(row.basic)
  const good   = toInt(row.good)
  const better = toInt(row.better)
  const best   = toInt(row.best)
  const tw     = toInt(row.total_washes)
  const mw     = toInt(row.member_washes)

  const memberships_sold = basic + good + better + best
  const opportunities    =
    formula === 'simple'
      ? Math.max(0, tw - mw)
      : Math.max(0, tw - mw + memberships_sold)

  const p_mix =
    memberships_sold > 0
      ? ((better + best) / memberships_sold * 100).toFixed(1) + '%'
      : ''
  const conversion =
    opportunities > 0
      ? (memberships_sold / opportunities * 100).toFixed(1) + '%'
      : ''

  return { memberships_sold, opportunities, p_mix, conversion }
}

const rowHasData = (row) =>
  row.wash_total_entered === true || row.plans_lost_today != null || row.employee_name?.trim() || ALL_KEYS.some(f => toInt(row[f]) > 0)

// Loss-only anchor records have database-default zeros, not hourly activity.
const hasHourlyActivity = row => {
  if (row.wash_total_entered === true) return true
  if (row.employee_name?.trim() || row.net_members_legacy ||
      (row.net_members != null && row.net_members !== '' && Number(row.net_members) !== 0)) return true
  const fields = ALL_KEYS.filter(key => key !== 'net_members')
  if (isLossAnchor(row) && row.plans_lost_today != null && row.id &&
      !fields.some(key => Number(row[key]) > 0)) return false
  return fields.some(key => row[key] != null && String(row[key]).trim() !== '')
}

const MAX_HISTORY = 30

// Parse "8:00 AM" / "1:00 PM" → "08:00:00" / "13:00:00"
const parseTimeToSlot = (str) => {
  if (!str) return null
  const m = str.match(/(\d+):(\d+)\s*(AM|PM)/i)
  if (!m) return null
  let h = parseInt(m[1])
  const ampm = m[3].toUpperCase()
  if (ampm === 'PM' && h !== 12) h += 12
  if (ampm === 'AM' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${m[2].padStart(2, '0')}:00`
}

// RFC-4180-style TSV parser — handles quoted fields with embedded newlines/tabs
const parseTSV = (text) => {
  const rows = []
  let row = [], cell = '', inQuotes = false, i = 0
  while (i < text.length) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 2; continue }
      if (ch === '"') { inQuotes = false }
      else { cell += ch }
    } else {
      if (ch === '"') { inQuotes = true }
      else if (ch === '\t') { row.push(cell); cell = '' }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++
        row.push(cell); cell = ''
        if (row.some(c => c.trim())) rows.push(row)
        row = []
      } else { cell += ch }
    }
    i++
  }
  if (cell || row.length) { row.push(cell); if (row.some(c => c.trim())) rows.push(row) }
  return rows
}

// ── Paste Data Modal ─────────────────────────────────────────────────────────

function PasteModal({ onClose, onApply }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')

  const handleApply = () => {
    const result = onApply(text)
    if (result?.error) { setError(result.error); return }
    onClose()
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative max-w-xl w-full mx-4 bg-white dark:bg-tm-dark-card rounded-xl shadow-2xl p-5 z-10">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-brand font-bold text-sm text-tm-blue dark:text-tm-dark-text">Paste Table Data</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:hover:text-white text-xl leading-none">×</button>
        </div>
        <p className="text-xs text-gray-500 dark:text-tm-dark-muted mb-3 font-brand">
          Copy the table from your spreadsheet and paste it below. Must include a header row with column names (Name, Time, Total Washes, etc.).
        </p>
        <textarea
          autoFocus
          className="w-full h-44 border border-gray-200 dark:border-tm-dark-border rounded-lg p-2 text-xs font-mono bg-gray-50 dark:bg-tm-dark-surface dark:text-tm-dark-text focus:outline-none focus:ring-2 focus:ring-tm-teal resize-none"
          placeholder="Paste table data here (Ctrl+V)…"
          value={text}
          onChange={e => { setText(e.target.value); setError('') }}
        />
        {error && <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-brand">{error}</p>}
        <div className="flex justify-end gap-2 mt-3">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded border border-gray-200 dark:border-tm-dark-border text-xs font-brand text-gray-600 dark:text-tm-dark-muted hover:bg-gray-50 dark:hover:bg-tm-dark-surface transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleApply}
            disabled={!text.trim()}
            className="px-4 py-1.5 rounded bg-tm-blue text-white text-xs font-brand hover:bg-tm-navy disabled:opacity-40 transition-colors"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main component ───────────────────────────────────────────────────────────

export default function DailyLogTable({
  locationId,
  locationName,
  locationEmail,
  siteZone, dailyVisible = true, onToday, reviewDay, onReview, dateGuard,
  selectedDate,
  canEdit,
  opportunitiesFormula = 'detailed',
  onRowsChange,
  profile,
  metricThresholds,
  downtimeEnabled = false,
}) {
  const editor = useRef(null)
  const checkDate = useRef(() => false)
  const [today, setToday] = useState(() => siteDay(siteZone))
  const [approved, setApproved] = useState(() =>
    dailyVisible && canEdit && selectedDate < today && reviewDay === today ? today : null)
  const [sharing, setSharing] = useState(null)
  const [validationSaveWarning, setValidationSaveWarning] = useState(false)
  const cumulativeWarningsRef = useRef([])
  const [lossDraft, setLossDraft] = useState(null)
  const [lossStatus, setLossStatus] = useState('')
  const [lossError, setLossError] = useState('')
  const [logLoaded, setLogLoaded] = useState(false)
  const lossRevision = useRef(0)
  const [rows, setRows]       = useState(TIME_SLOTS.map(s => emptyRow(locationId, selectedDate, s.value)))
  const [employees, setEmps]  = useState([])
  const [rosterLoading, setRosterLoading] = useState(true)
  const [rosterError, setRosterError] = useState('')
  const rosterRequest = useRef(0)
  const [saveStatus, setSaveStatus] = useState('idle') // 'idle' | 'saving' | 'saved'
  const [saveError, setSaveError]   = useState(null)
  const [viewMode, setViewMode] = useState(() => {
    const saved = localStorage.getItem('tm_daily_view_mode')
    if (saved) return saved
    return typeof window !== 'undefined' && window.innerWidth < 768 ? 'card' : 'table'
  })
  const [cardHour, setCardHour] = useState(() => {
    const h = Number(new Intl.DateTimeFormat('en-US', {
      timeZone: siteZone || 'America/Chicago', hour: '2-digit', hourCycle: 'h23',
    }).format(new Date()))
    const target = `${String(Math.min(20, Math.max(8, h))).padStart(2, '0')}:00:00`
    return TIME_SLOTS.find(s => s.value === target)?.value ?? TIME_SLOTS[0].value
  })
  const [reorderMode, setReorderMode] = useState(false)
  const [draggedIdx, setDraggedIdx]   = useState(null)
  // Storage indices of split rows explicitly removed via "×" this session —
  // keeps a cleared-but-unsaved split row from lingering in the display list.
  const [removedSplitIndices, setRemovedSplitIndices] = useState(() => new Set())
  const [showPasteModal, setShowPasteModal] = useState(false)
  const [copyFeedback, setCopyFeedback]     = useState(false)

  // Column order — scoped per role
  const roleKey = `tm_col_order_${profile?.role || 'default'}`
  const [columnOrder, setColumnOrder] = useState(() => {
    try {
      const saved = savedColumnOrder(JSON.parse(localStorage.getItem(roleKey)))
      if (saved) return saved
    } catch {}
    return [...ALL_KEYS]
  })

  // ── Downtime state ───────────────────────────────────────────────────────────
  const downtime = useSiteDowntime([locationId], selectedDate)
  const currentDay = selectedDate === today
  const activeDowntime = currentDay ? downtime.active : null
  const siteDown = entireSite(activeDowntime)
  const hourlyEditable = canEdit && !siteDown && !(currentDay && (downtime.pending || downtime.unavailable))
  const [downtimeElapsed,         setDowntimeElapsed]         = useState(0)
  const [downtimeReasons,         setDowntimeReasons]         = useState([])
  const [showDowntimeModal,       setShowDowntimeModal]       = useState(false)
  const [modalEvent, setModalEvent] = useState(null)
  const [downtimeModalMode,       setDowntimeModalMode]       = useState('start')
  const { updateProfileSettings, managerPreview } = useAuth()
  const [washRevision, refreshWashes] = useState(0)
  const [washHours, setWashHours] = useState([])
  const [suggestedStart, suggestStart] = useState('')
  const pendingVerification = dailyVisible && washHours.some(item => !item.answer)
  const profileSyncedRef = useRef(false)

  // Sync column order from profile settings when profile loads (cross-device)
  useEffect(() => {
    if (profileSyncedRef.current || !profile) return
    profileSyncedRef.current = true
    const profileOrder = savedColumnOrder(profile.settings?.[roleKey])
    if (profileOrder) {
      setColumnOrder(profileOrder)
      localStorage.setItem(roleKey, JSON.stringify(profileOrder))
    }
  }, [profile])

  const logRequest = useRef(0)
  const logLoadedRef = useRef(false)
  logLoadedRef.current = logLoaded
  const rowsRef      = useRef(rows)
  rowsRef.current    = rows
  const batchTimer  = useRef(null)
  const persistence = useRef(null)
  const mounted = useRef(true)
  const pendingWrites = useRef(0)
  const dirtySet    = useRef(new Set())
  const savedTimer  = useRef(null)
  const historyRef   = useRef([])

  const locationIdRef = useRef(locationId)
  const dateRef       = useRef(selectedDate)
  const canEditRef    = useRef(canEdit)
  const formulaRef    = useRef(opportunitiesFormula)
  const tableContainerRef = useRef(null)

  useEffect(() => { locationIdRef.current = locationId },        [locationId])
  useEffect(() => { dateRef.current = selectedDate },            [selectedDate])
  useEffect(() => { canEditRef.current = canEdit },              [canEdit])
  useEffect(() => { formulaRef.current = opportunitiesFormula }, [opportunitiesFormula])

  useEffect(() => { onRowsChange?.(rows) }, [rows])

  useEffect(() => {
    fetchData()
    fetchEmployees()
    historyRef.current = []
    setRemovedSplitIndices(new Set())
    return () => { logRequest.current++ }
  }, [locationId, selectedDate])

  // Downtime: fetch reasons when location changes
  useEffect(() => {
    if (!downtimeEnabled) return
    fetchDowntimeReasons()
  }, [locationId, downtimeEnabled])

  useEffect(() => {
    if (!showDowntimeModal) return
    if (downtimeModalMode === 'end' ? modalEvent !== activeDowntime?.id : !!activeDowntime) setShowDowntimeModal(false)
  }, [showDowntimeModal, downtimeModalMode, modalEvent, activeDowntime?.id])

  // Downtime: live elapsed-time ticker
  useEffect(() => {
    if (!activeDowntime) { setDowntimeElapsed(0); return }
    const startMs = new Date(activeDowntime.started_at).getTime()
    const tick = () => setDowntimeElapsed(Math.floor((Date.now() - startMs) / 1000))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [activeDowntime])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(batchTimer.current)
      clearTimeout(savedTimer.current)
      const dirty = [...dirtySet.current]
      dirtySet.current.clear()
      if (dirty.length) flushSave()
    }
  }, [])

  useEffect(() => {
    const warn = event => {
      if (dirtySet.current.size || pendingWrites.current || (canEditRef.current && cumulativeWarningsRef.current.length)) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  useEffect(() => {
    let position = { state: window.history?.state, url: window.location?.href }, restoring = false
    const allowed = () => !canEditRef.current || confirmCumulativeLeave(cumulativeWarningsRef.current, window.confirm.bind(window))
    const leave = event => { if (!allowed()) event.preventDefault() }
    const click = event => {
      const link = event.target.closest('a[href]')
      const navButton = event.target.closest('nav') && event.target.closest('button')
      if ((link || navButton && ['Site Entry','My Dashboard','Sign Out'].includes(navButton.textContent.trim())) && !allowed()) { event.preventDefault(); event.stopImmediatePropagation() }
    }
    const back = event => {
      if (restoring) { restoring = false; return }
      if (!allowed()) {
        event.stopImmediatePropagation()
        const delta = position.state?.idx - window.history?.state?.idx
        if (Number.isFinite(delta) && delta) { restoring = true; window.history.go(delta) }
        else window.history?.replaceState(position.state, '', position.url)
      } else position = { state: window.history?.state, url: window.location?.href }
    }
    window.addEventListener('daily-log-before-leave', leave)
    window.addEventListener('popstate', back, true)
    // Some test/embedded contexts have no document; the browser always does.
    if (typeof document !== 'undefined') document.addEventListener('click', click, true)
    return () => { window.removeEventListener('daily-log-before-leave', leave); window.removeEventListener('popstate', back, true); if (typeof document !== 'undefined') document.removeEventListener('click', click, true) }
  }, [])

  const fetchEmployees = async () => {
    const request = ++rosterRequest.current
    const scope = locationIdRef.current
    setRosterLoading(true)
    setRosterError('')
    // Never leave selections from an earlier location visible during a request.
    setEmps([])
    try {
      const active = await loadDailyLogEmployees(supabase, scope)
      if (request === rosterRequest.current && scope === locationIdRef.current) setEmps(active)
    } catch {
      if (request === rosterRequest.current) setRosterError('Roster could not load.')
    } finally {
      if (request === rosterRequest.current) setRosterLoading(false)
    }
  }

  useEffect(() => {
    const refresh = () => fetchEmployees()
    window.addEventListener('focus', refresh)
    return () => { rosterRequest.current++; window.removeEventListener('focus', refresh) }
  }, [])

  const hydrateRow = (existing, timeSlot, splitIndex) => {
    if (!existing) return emptyRow(locationId, selectedDate, timeSlot, splitIndex)
    const hasData = existing.plans_lost_today != null || hasHourlyActivity(existing)
    if (!hasData && !Number(existing.google_reviews)) return emptyRow(locationId, selectedDate, timeSlot, splitIndex)
    return {
      ...existing,
      ...ALL_KEYS.reduce((acc, f) => ({ ...acc, [f]: existing[f] ?? '' }), {}),
      total_washes: existing.wash_total_entered || Number(existing.total_washes) > 0 ? existing.total_washes : '',
      split_index: splitIndex,
      employee_name: existing.employee_name ?? '',
      _savedEmployeeName: existing.employee_name ?? '',
      _recordedEmployeeName: existing.employee_name ?? '',
    }
  }

  const fetchData = async () => {
    const request = ++logRequest.current
    setLogLoaded(false)
    const { data, error } = await supabase
      .from('daily_logs')
      .select('*')
      .eq('location_id', locationId)
      .eq('log_date', selectedDate)

    if (request !== logRequest.current) return
    if (error) { setLossError('Daily Log could not load. Reopen this date to retry.'); return }
    persistence.current = dailyLogPersistence(supabase, locationId, selectedDate, (key, saved, intent) => {
      const next = rowsRef.current.map(row => {
        if (`${row.time_slot}|${row.split_index ?? 0}` !== key) return row
        const name = intent && row.employee_name === (intent.employee_name ?? '') ? saved?.employee_name ?? '' : row.employee_name
        return { ...row, id: saved?.id, updated_at: saved?.updated_at, employee_name: name, _savedEmployeeName: saved?.employee_name ?? '',
          _recordedEmployeeName: row._recordedEmployeeName ?? intent?.employee_name ?? '',
          ...(saved?.plans_lost_today != null ? { plans_lost_today: saved.plans_lost_today } : {}) }
      })
      rowsRef.current = next
      setRows(next)
    })
    persistence.current.load(data || [])
    setLossDraft(plansLost(data || []))
    setLogLoaded(true)
    // Base row (split_index 0) for every hour, in fixed TIME_SLOTS order —
    // storage indices 0-12 always hold these, everything else relies on it.
    const baseRows = TIME_SLOTS.map(slot => {
      const existing = data?.find(d => d.time_slot === slot.value && (d.split_index ?? 0) === 0)
      return hydrateRow(existing, slot.value, 0)
    })

    // Any "split hour" rows (split_index > 0) get appended after the base 13,
    // in whatever order — display order is derived separately from these.
    const splitRows = (data || [])
      .filter(d => (d.split_index ?? 0) > 0)
      .sort((a, b) => a.time_slot.localeCompare(b.time_slot) || a.split_index - b.split_index)
      .map(d => hydrateRow(d, d.time_slot, d.split_index))

    setRemovedSplitIndices(new Set(splitRows.flatMap((row, index) =>
      Number(row.google_reviews) && !rowHasData(row) && !Number(row.net_members)
        ? [baseRows.length + index] : [])))
    setRows([...baseRows, ...splitRows])
  }

  // ── Downtime helpers ─────────────────────────────────────────────────────────

  const fetchDowntimeReasons = async () => {
    try {
      const { data } = await supabase
        .from('downtime_reasons')
        .select('*')
        .eq('is_active', true)
        .order('sort_order')
      setDowntimeReasons(data || [])
    } catch {}
  }

  const handleStartDowntime = async ({ started_at, scope, downtime_type, reason, details }) => {
    const { data } = await supabase
      .from('downtime_logs')
      .insert({ location_id: locationIdRef.current, started_at, scope: scope || null, downtime_type, reason, details, site_email: locationEmail || null, status: 'active', started_by: profile?.id })
      .select()
      .single()
    if (!data) return false
    downtime.update(data)
    suggestStart('')
    setShowDowntimeModal(false)
  }

  // The Jotform post happens server-side (submit-downtime-jotform edge function) so it
  // doesn't depend on this user's permissions or network. If it fails, the reason is
  // recorded on the downtime and an admin can resend it from Reports → Downtime.
  const sendToJotform = async (downtimeId) => {
    const { data, error } = await supabase.functions.invoke('submit-downtime-jotform', {
      body: { downtime_log_id: downtimeId },
    })
    if (error || data?.ok === false) {
      setSaveError("Downtime ended, but it couldn't be sent to Jotform yet. An admin can resend it from Reports → Downtime.")
      setTimeout(() => setSaveError(null), 10000)
    }
  }

  const handleEndDowntime = async ({ ended_at, resolution_notes, corrective_action_needed, corrective_action }) => {
    const downtimeId = activeDowntime.id
    const { error: updateError } = await supabase.from('downtime_logs').update({
      ended_at,
      resolution_notes:         resolution_notes         || null,
      corrective_action_needed: corrective_action_needed ?? null,
      corrective_action:        corrective_action        || null,
      status:    'resolved',
      ended_by:  profile?.id,
      updated_at: new Date().toISOString(),
    }).eq('id', downtimeId).eq('status', 'active').select('id').single()
    if (updateError) return false
    downtime.update({ ...activeDowntime, ended_at, status: 'resolved' })
    setShowDowntimeModal(false)
    if (!updateError) sendToJotform(downtimeId)
  }

  const handleCancelDowntime = async () => {
    const { error } = await supabase.from('downtime_logs').update({
      status:       'cancelled',
      cancelled_at: new Date().toISOString(),
      cancelled_by: profile?.id,
      updated_at:   new Date().toISOString(),
    }).eq('id', activeDowntime.id).eq('status', 'active').select('id').single()
    if (error) return false
    downtime.update({ ...activeDowntime, status: 'cancelled' })
    setShowDowntimeModal(false)
  }

  const openStartDowntime = () => { setDowntimeModalMode('start'); setShowDowntimeModal(true) }
  const openEndDowntime   = () => { setModalEvent(activeDowntime.id); setDowntimeModalMode('end');   setShowDowntimeModal(true) }

  // ── Save / delete ────────────────────────────────────────────────────────────

  const stageSave = (row, forceDelete = false) => {
    if (!row || !persistence.current) return
    const { memberships_sold, opportunities } = compute(row, formulaRef.current)
    persistence.current.stage(row, !forceDelete && rowHasData(row) ? {
      location_id: locationIdRef.current, log_date: dateRef.current,
      time_slot: row.time_slot, split_index: row.split_index ?? 0,
      total_washes: toInt(row.total_washes),
      ...(row.wash_total_entered != null ? { wash_total_entered: row.wash_total_entered } : {}),
      member_washes: toInt(row.member_washes), basic: toInt(row.basic), good: toInt(row.good),
      better: toInt(row.better), best: toInt(row.best),
      ...(formulaRef.current !== 'simple' ? { reactivations: toInt(row.reactivations) } : {}),
      memberships_sold, opportunities,
    } : null)
  }
  const doSave = useCallback(async () => {
    if (!canEditRef.current || !logLoadedRef.current) return false
    try {
      const warnings = cumulativeLogWarnings(rowsRef.current, { locationId: locationIdRef.current, date: dateRef.current, isCheckpoint: hasHourlyActivity })
      if (mounted.current) setValidationSaveWarning(warnings.length > 0)
      pendingWrites.current++
      await withUpdateWork(() => persistence.current?.flush())
      if (mounted.current) refreshWashes(n => n + 1)
      setSaveError(null)
      return true
    } catch (error) {
      setSaveError(`Checkpoint not saved: ${error.message}. Reload this date if it changed in another session.`)
      if (!mounted.current && window.dispatchEvent) window.dispatchEvent(new CustomEvent('daily-log-save-error', {
        detail: { userId: profile?.id, date: selectedDate, message: error.message },
      }))
      return false
    } finally {
      pendingWrites.current = Math.max(0, pendingWrites.current - 1)
    }
  }, [])
  const flushSave = doSave
  const scheduleBatch = useCallback((indices) => {
    indices.forEach(i => { dirtySet.current.add(i); stageSave(rowsRef.current[i]) })
    clearTimeout(batchTimer.current)
    batchTimer.current = setTimeout(async () => {
      if (!dirtySet.current.size) return
      dirtySet.current.clear()
      setSaveStatus('saving')
      const ok = await doSave()
      setSaveStatus(ok ? 'saved' : 'idle')
      clearTimeout(savedTimer.current)
      savedTimer.current = setTimeout(() => setSaveStatus('idle'), 2000)
    }, 2500)
  }, [doSave])

  // ── Undo ─────────────────────────────────────────────────────────────────────

  const undo = useCallback(() => {
    if (!hourlyEditable || !historyRef.current.length) return
    const entry = historyRef.current[historyRef.current.length - 1]
    const snapshot = entry.map(row => isLossAnchor(row) ? { ...row, plans_lost_today: plansLost(rowsRef.current) } : row)
    historyRef.current = historyRef.current.slice(0, -1)

    const current       = rowsRef.current
    snapshot.forEach((row, i) => {
      if (current[i] && !entry.employeeChanges?.includes(i)) row.employee_name = current[i].employee_name
      if (current[i]?.id) { row.id = current[i].id; row._savedEmployeeName = current[i]._savedEmployeeName }
    })
    const changedIndices = snapshot
      .map((_, i) => i)
      .filter(i => JSON.stringify(snapshot[i]) !== JSON.stringify(current[i]))

    // Undoing an "add split" shrinks the array — any dropped row that had
    // already been saved needs its DB row deleted too, or it'll silently
    // reappear next time the table refetches.
    const droppedRows = current.slice(snapshot.length)

    rowsRef.current = snapshot
    setRows(snapshot)

    if (changedIndices.length) scheduleBatch(changedIndices)
    droppedRows.forEach(r => stageSave(r, true))
    if (droppedRows.length) { dirtySet.current.add(-1); scheduleBatch([]) }

    // Undoing a "remove split" (×) restores the row's data here, but it was
    // also hidden from display via removedSplitIndices — un-hide it now that
    // it has data again, or it'd be saved but invisible until next refetch.
    setRemovedSplitIndices(prev => {
      const revived = changedIndices.filter(i => rowHasData(snapshot[i]))
      if (!revived.length) return prev
      const next = new Set(prev)
      revived.forEach(i => next.delete(i))
      return next
    })
  }, [scheduleBatch, hourlyEditable])

  useEffect(() => {
    const handler = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey && !e.target.closest('dialog, [data-plans-lost], [role="combobox"]')) {
        e.preventDefault()
        if (checkDate.current()) undo()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [undo])

  // ── Edit handlers ────────────────────────────────────────────────────────────

  const update = (index, field, value) => {
    if (!hourlyEditable) return
    const snapshot = rowsRef.current.map(r => ({ ...r }))
    if (field === 'employee_name') snapshot.employeeChanges = [index]
    historyRef.current = [...historyRef.current.slice(-(MAX_HISTORY - 1)), snapshot]
    // Update ref immediately so saves triggered synchronously after onChange see the new value
    if (field === 'net_members') return
    const next = [...rowsRef.current]
    next[index] = { ...next[index], [field]: value }
    if (field === 'total_washes') next[index].wash_total_entered = value !== '' && Number.isSafeInteger(Number(value)) && Number(value) >= 0
    rowsRef.current = next
    setRows(next)
    scheduleBatch([index])
  }

  // ── Split hour ───────────────────────────────────────────────────────────────
  // Lets one hour hold more than one row (e.g. an 8:00-8:15 / 8:15-9:00 shift
  // change), each with its own cumulative totals — employeeDeltasByDay diffs
  // consecutive rows chronologically, so splitting an hour just gives it two
  // data points to diff instead of one. New rows are always appended to the
  // END of the storage array so no other row's index ever shifts.

  const addSplit = (timeSlotValue) => {
    if (!hourlyEditable) return
    if (!logLoaded || rowsRef.current.some((r, i) => r.time_slot === timeSlotValue && !removedSplitIndices.has(i))) return
    historyRef.current = [
      ...historyRef.current.slice(-(MAX_HISTORY - 1)),
      rowsRef.current.map(r => ({ ...r })),
    ]
    const forSlot       = rowsRef.current.filter(r => r.time_slot === timeSlotValue)
    const nextSplitIndex = Math.max(0, ...forSlot.map(r => r.split_index ?? 0)) + 1
    const next = [...rowsRef.current, emptyRow(locationId, selectedDate, timeSlotValue, nextSplitIndex)]
    rowsRef.current = next
    setRows(next)
    setCardHour(`${timeSlotValue}:${nextSplitIndex}`)
  }

  const applyShared = (second, result) => {
    const current = rowsRef.current
    const row = current[sharing]
    if (!hourlyEditable || !logLoaded || !row || result.error) return
    const snapshot = current.map(r => ({ ...r }))
    historyRef.current = [...historyRef.current.slice(-(MAX_HISTORY - 1)), snapshot]
    const existing = pairedIndex(sharing)
    const split = 1 + Math.max(...current.filter(r => r.time_slot === row.time_slot).map(r => r.split_index ?? 0))
    const closing = { ...emptyRow(locationId, selectedDate, row.time_slot, split), ...result.closing,
      employee_name: second, reactivations: row.reactivations }
    const next = [...current]
    const last = existing ?? current.length
    if (existing != null) snapshot.employeeChanges = [last]
    next[last] = existing == null ? closing : { ...current[last], ...result.closing, employee_name: second }
    next[sharing] = { ...row, ...result.first }
    next[last].wash_total_entered = true
    next[sharing].wash_total_entered = true
    rowsRef.current = next
    setRows(next)
    persistence.current.protectClosing(row, next[last])
    scheduleBatch([last, sharing])
    setSharing(null)
    setCardHour(`${row.time_slot}:${next[last].split_index}`)
  }

  const removeSplit = (index) => {
    if (!hourlyEditable) return
    const slot = rowsRef.current[index].time_slot
    if (groupInfo[slot]?.count > 1 && rowHasData(rowsRef.current[index]) &&
        !window.confirm('Remove this entry and its running totals? To keep the closing totals and reassign sales, cancel and choose Review shared hour.')) return
    const snapshot = rowsRef.current.map(r => ({ ...r }))
    snapshot.employeeChanges = [index]
    historyRef.current = [...historyRef.current.slice(-(MAX_HISTORY - 1)), snapshot]
    const next = [...rowsRef.current]
    const { time_slot, split_index, id, google_reviews } = next[index]
    next[index] = { ...emptyRow(locationId, selectedDate, time_slot, split_index), id, google_reviews }
    rowsRef.current = next
    setRows(next)
    setRemovedSplitIndices(prev => new Set(prev).add(index))
    setCardHour(time_slot.slice(0, 2) + ':00:00')
    scheduleBatch([index])
  }

  const saveImmediately = () => { if (dirtySet.current.size) scheduleBatch([]) }

  // ── Arrow key navigation ─────────────────────────────────────────────────────

  const handleCellKeyDown = (e, rowIdx, colIdx) => {
    const deltas = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (!deltas[e.key]) return
    e.preventDefault()
    const [dr, dc] = deltas[e.key]
    tableContainerRef.current
      ?.querySelector(`[data-row="${rowIdx + dr}"][data-col="${colIdx + dc}"]`)
      ?.focus()
  }

  // ── Copy table as image ───────────────────────────────────────────────────────

  const copyTableAsImage = async () => {
    const SCALE    = 2
    const BANNER_H = 36
    const HEADER_H = 40
    const ROW_H    = 24
    const PAD      = 6
    const FONT     = `-apple-system, "Segoe UI", Arial, sans-serif`

    const KEY_W = {
      employee_name: 175, _time: 64,
      total_washes: 54, member_washes: 60,
      basic: 44, good: 44, better: 44, best: 44, reactivations: 78, net_members: 54,
      _ms: 74, _opp: 72, _pmix: 55, _conv: 64,
    }

    const imgCols = [
      { key: 'employee_name', label: 'Name',              align: 'left'   },
      { key: '_time',         label: 'Time ending',       align: 'center' },
      ...orderedCols.map(c => ({ key: c.key, label: c.label, align: 'center' })),
      { key: '_ms',   label: 'Memberships\nSold', align: 'center', accent: 'teal'   },
      { key: '_opp',  label: 'Opportunities',     align: 'center', accent: 'teal'   },
      { key: '_pmix', label: 'P-Mix',             align: 'center', accent: 'orange' },
      { key: '_conv', label: 'Conversion',        align: 'center', accent: 'orange' },
    ]

    const cw     = (col) => KEY_W[col.key] || 54
    const totalW = imgCols.reduce((s, c) => s + cw(c), 0)
    const totalH = BANNER_H + HEADER_H + displayRows.length * ROW_H + ROW_H

    const canvas = document.createElement('canvas')
    canvas.width  = totalW * SCALE
    canvas.height = totalH * SCALE
    const ctx = canvas.getContext('2d')
    ctx.scale(SCALE, SCALE)

    const C = {
      navyBg: '#1B3A5C', tealBg: '#4DBDB5', orangeBg: '#D97706',
      white: '#FFFFFF', navyText: '#0F2740', bodyText: '#1F2937',
      timeText: '#6B7280', blueText: '#1E3A8A',
      rowAlt: '#EEF9F8', rowNorm: '#FFFFFF',
      tealCell: '#CBF0EC',
      totRow: '#C0E8E3', totTeal: '#9FD9D4',
      grid: '#D1D5DB', border: '#9CA3AF',
    }

    const th = metricThresholds
    const pmixBg    = (v) => { const n = parseFloat(v); const g = th?.pmix_green ?? 60; return !isNaN(n) && n >= g ? '#DCFCE7' : '#FFF3E8' }
    const pmixFg    = (v) => { const n = parseFloat(v); const g = th?.pmix_green ?? 60; return !isNaN(n) && n >= g ? '#166534' : '#92400E' }
    const pmixTotBg = (v) => { const n = parseFloat(v); const g = th?.pmix_green ?? 60; return !isNaN(n) && n >= g ? '#BBF7D0' : '#FED7AA' }
    const convBg    = (v) => { const n = parseFloat(v); const r = th?.conv_red ?? 7, y = th?.conv_yellow ?? 10; if (isNaN(n)) return '#FFF3E8'; if (n < r) return '#FEE2E2'; if (n < y) return '#FEF9C3'; return '#DCFCE7' }
    const convFg    = (v) => { const n = parseFloat(v); const r = th?.conv_red ?? 7, y = th?.conv_yellow ?? 10; if (isNaN(n)) return '#92400E'; if (n < r) return '#991B1B'; if (n < y) return '#854D0E'; return '#166534' }
    const convTotBg = (v) => { const n = parseFloat(v); const r = th?.conv_red ?? 7, y = th?.conv_yellow ?? 10; if (isNaN(n)) return '#FED7AA'; if (n < r) return '#FECACA'; if (n < y) return '#FEF08A'; return '#BBF7D0' }

    const fillText = (text, x, y, align) => {
      ctx.textAlign     = align === 'left' ? 'left' : 'center'
      ctx.textBaseline  = 'middle'
      ctx.fillText(String(text), x, y)
    }

    // ── Banner ──
    const dateLabel = new Date(selectedDate + 'T00:00:00').toLocaleDateString('en-US', {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
    })
    ctx.fillStyle = C.navyBg
    ctx.fillRect(0, 0, totalW, BANNER_H)
    ctx.fillStyle = C.white
    ctx.font      = `bold 13px ${FONT}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(locationName || '', PAD + 2, BANNER_H / 2)
    ctx.font      = `12px ${FONT}`
    ctx.textAlign = 'right'
    ctx.fillStyle = '#7DD4CF'
    ctx.fillText(dateLabel, totalW - PAD - 2, BANNER_H / 2)

    // ── Header ──
    let x = 0
    imgCols.forEach(col => {
      const w = cw(col)
      ctx.fillStyle = col.accent === 'teal' ? C.tealBg : col.accent === 'orange' ? C.orangeBg : C.navyBg
      ctx.fillRect(x, BANNER_H, w, HEADER_H)

      ctx.fillStyle = col.accent === 'teal' ? C.navyText : C.white
      ctx.font      = `bold 10px ${FONT}`
      const lines   = col.label.split('\n')
      const lineH   = 13
      const startY  = BANNER_H + HEADER_H / 2 - (lines.length - 1) * lineH / 2
      lines.forEach((line, li) => {
        fillText(line, col.align === 'left' ? x + PAD : x + w / 2, startY + li * lineH, col.align)
      })
      x += w
    })

    // ── Data rows ──
    displayRows.forEach(({ row }, i) => {
      const y    = BANNER_H + HEADER_H + i * ROW_H
      const alt  = i % 2 === 0
      const { memberships_sold, opportunities, p_mix, conversion } = compute(reportCounts.get(row) ?? row, opportunitiesFormula)
      const slotLabel = timeLabel(row.time_slot)
      const ordinal   = i - groupInfo[row.time_slot].first + 1
      const vals = {
        employee_name: row.employee_name || '',
        _time:  ordinal > 1 ? `${slotLabel} (${ordinal})` : slotLabel,
        ...orderedCols.reduce((a, c) => ({ ...a, [c.key]: String(c.key === 'net_members' ? displayNet(row) : row[c.key] ?? '') }), {}),
        _ms:   memberships_sold > 0 ? String(memberships_sold) : '',
        _opp:  opportunities > 0 ? String(opportunities) : '',
        _pmix: p_mix       || '',
        _conv: conversion  || '',
      }

      let cx = 0
      imgCols.forEach(col => {
        const w   = cw(col)
        const val = vals[col.key]
        let cellBg, cellFg
        if (col.key === '_pmix') {
          cellBg = pmixBg(val); cellFg = pmixFg(val)
        } else if (col.key === '_conv') {
          cellBg = convBg(val); cellFg = convFg(val)
        } else {
          cellBg = col.accent === 'teal' ? C.tealCell : alt ? C.rowAlt : C.rowNorm
          cellFg = col.accent === 'teal' ? C.blueText : col.key === '_time' ? C.timeText : C.bodyText
        }
        const netStyle = col.key === 'net_members' ? netMemberStyle(val) : null
        if (netStyle) { cellBg = netStyle.background; cellFg = netStyle.color }
        ctx.fillStyle = cellBg
        ctx.fillRect(cx, y, w, ROW_H)

        if (val) {
          ctx.fillStyle = cellFg
          ctx.font = `${col.key === 'employee_name' ? '500' : '400'} 10px ${FONT}`
          fillText(val, col.align === 'left' ? cx + PAD : cx + w / 2, y + ROW_H / 2, col.align)
        }
        cx += w
      })
    })

    // ── Totals row ──
    const totY  = BANNER_H + HEADER_H + displayRows.length * ROW_H
    const totVs = {
      employee_name: 'Totals', _time: '',
      ...orderedCols.reduce((a, c) => ({ ...a, [c.key]: c.key === 'net_members' && calculatedNet !== null ? String(calculatedNet) : fmtNum(totals[c.key]) }), {}),
      _ms:   fmtNum(totComputed.memberships_sold),
      _opp:  fmtNum(totComputed.opportunities),
      _pmix: totComputed.p_mix       || '',
      _conv: totComputed.conversion  || '',
    }
    let tx = 0
    imgCols.forEach(col => {
      const w   = cw(col)
      const val = totVs[col.key]
      let cellBg, cellFg
      if (col.key === '_pmix') {
        cellBg = pmixTotBg(val); cellFg = pmixFg(val)
      } else if (col.key === '_conv') {
        cellBg = convTotBg(val); cellFg = convFg(val)
      } else {
        cellBg = col.accent === 'teal' ? C.totTeal : C.totRow
        cellFg = C.blueText
      }
      const netStyle = col.key === 'net_members' ? netMemberStyle(val) : null
      if (netStyle) { cellBg = netStyle.background; cellFg = netStyle.color }
      ctx.fillStyle = cellBg
      ctx.fillRect(tx, totY, w, ROW_H)
      if (val) {
        ctx.fillStyle = cellFg
        ctx.font      = `bold 10px ${FONT}`
        fillText(val, col.align === 'left' ? tx + PAD : tx + w / 2, totY + ROW_H / 2, col.align)
      }
      tx += w
    })

    // ── Grid lines ──
    ctx.strokeStyle = C.grid
    ctx.lineWidth   = 0.5
    // Vertical — run full height but skip inside the banner
    let gx = 0
    imgCols.forEach(col => {
      ctx.beginPath(); ctx.moveTo(gx, BANNER_H); ctx.lineTo(gx, totalH); ctx.stroke()
      gx += cw(col)
    })
    ctx.beginPath(); ctx.moveTo(gx, BANNER_H); ctx.lineTo(gx, totalH); ctx.stroke()
    // Horizontal — banner bottom + header bottom + each row
    const hLines = [
      BANNER_H,
      BANNER_H + HEADER_H,
      ...Array.from({ length: displayRows.length }, (_, i) => BANNER_H + HEADER_H + (i + 1) * ROW_H),
      totalH,
    ]
    hLines.forEach(gy => {
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(totalW, gy); ctx.stroke()
    })
    ctx.strokeStyle = C.border
    ctx.lineWidth   = 1
    ctx.strokeRect(0.5, 0.5, totalW - 1, totalH - 1)

    // ── Copy to clipboard ──
    canvas.toBlob(async (blob) => {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      } catch {
        // Fallback: TSV text
        const headerRow = ['Name', 'Time ending', ...orderedCols.map(c => c.label.replace('\n', ' ')), 'Memberships Sold', 'Opportunities', 'P-Mix', 'Conversion']
        const dataRows = displayRows.map(({ row }, i) => {
          const { memberships_sold, opportunities, p_mix, conversion } = compute(reportCounts.get(row) ?? row, opportunitiesFormula)
          const slotLabel = timeLabel(row.time_slot)
          const ordinal   = i - groupInfo[row.time_slot].first + 1
          return [
            row.employee_name || '', ordinal > 1 ? `${slotLabel} (${ordinal})` : slotLabel,
            ...orderedCols.map(col => String(col.key === 'net_members' ? displayNet(row) : row[col.key] ?? '')),
            memberships_sold > 0 ? memberships_sold : '',
            opportunities > 0 ? opportunities : '',
            p_mix || '', conversion || '',
          ].join('\t')
        })
        await navigator.clipboard.writeText([headerRow.join('\t'), ...dataRows].join('\n'))
      }
      setCopyFeedback(true)
      setTimeout(() => setCopyFeedback(false), 2000)
    }, 'image/png')
  }

  // ── Paste from table ──────────────────────────────────────────────────────────

  const applyPaste = (text) => {
    if (!hourlyEditable) return { error: 'Hourly entry is locked.' }
    const parsed = parseTSV(text)
    if (parsed.length < 2) return { error: 'No data rows found — paste must include a header row and at least one data row.' }

    // Normalize headers: strip quotes, collapse whitespace
    const headers = parsed[0].map(h => h.replace(/[\n\r\s]+/g, ' ').trim().toLowerCase())
    const timeIdx = headers.findIndex(h => h === 'time' || h === 'time ending')
    if (timeIdx < 0) return { error: 'No "Time" column found. Make sure the header row is included.' }

    const FIELD_MAP = {
      'name': 'employee_name',
      'total washes': 'total_washes',
      'member washes': 'member_washes',
      'basic': 'basic',
      'good': 'good',
      'better': 'better',
      'best': 'best',
      'reactivations': 'reactivations',
      // Net Members are daily calculated values; never import hourly losses.
    }
    const colMap = {}
    headers.forEach((h, i) => { if (FIELD_MAP[h]) colMap[i] = FIELD_MAP[h] })

    const snapshot = rowsRef.current.map(r => ({ ...r }))
    const next = [...rowsRef.current]
    let updated = 0
    try { parsed.slice(1).forEach(cells => {
      const slot = parseTimeToSlot(cells[timeIdx]?.trim())
      if (!slot) return
      if (!TIME_SLOTS.some(s => s.value.slice(0, 2) === slot.slice(0, 2))) return
      if (!['00', '15', '30', '45'].includes(slot.slice(3, 5))) throw new Error('Use quarter-hour times.')
      const ordinal = Number(cells[timeIdx].match(/\((?:split )?(\d+)\)/i)?.[1] ?? 1)
      const matches = next.map((r, i) => ({ r, i })).filter(({ r, i }) => r.time_slot === slot && !removedSplitIndices.has(i))
        .sort((a, b) => a.r.split_index - b.r.split_index)
      let slotIdx = matches[ordinal - 1]?.i
      if (slotIdx == null) {
        if (ordinal !== matches.length + 1) throw new Error('Paste split entries in order.')
        const split = 1 + Math.max(0, ...next.filter(r => r.time_slot === slot).map(r => r.split_index))
        slotIdx = next.push(emptyRow(locationId, selectedDate, slot, split)) - 1
      }
      const updatedRow = { ...next[slotIdx] }
      Object.entries(colMap).forEach(([ci, field]) => {
        // blank cells paste as empty string — toInt treats '' as 0
        if (field === 'employee_name') {
          const name = cells[ci]?.trim() ?? ''
          if (name && name !== updatedRow.employee_name && (rosterLoading || rosterError)) throw new Error('Load the active roster before pasting employee names.')
          updatedRow[field] = resolvePastedEmployee(name, updatedRow.employee_name, employees)
        } else {
          updatedRow[field] = cells[ci]?.trim() ?? ''
          if (field === 'total_washes') updatedRow.wash_total_entered = /^\d+$/.test(updatedRow[field])
        }
      })
      next[slotIdx] = updatedRow
      updated++
    })

    } catch (error) { return { error: error.message } }
    if (!updated) return { error: 'No matching time slots found (e.g. "8:00 AM", "1:00 PM").' }

    snapshot.employeeChanges = next.flatMap((row, i) => row.employee_name !== snapshot[i]?.employee_name ? [i] : [])
    historyRef.current = [...historyRef.current.slice(-(MAX_HISTORY - 1)), snapshot]
    rowsRef.current = next
    setRows(next)
    scheduleBatch(next.flatMap((row, idx) => JSON.stringify(row) !== JSON.stringify(snapshot[idx]) ? [idx] : []))
  }

  // ── Column order ─────────────────────────────────────────────────────────────

  const persistColumnOrder = (newOrder) => {
    setColumnOrder(newOrder)
    localStorage.setItem(roleKey, JSON.stringify(newOrder))
    updateProfileSettings({ [roleKey]: newOrder })
  }

  const toggleViewMode = () => {
    const next = viewMode === 'table' ? 'card' : 'table'
    setViewMode(next)
    localStorage.setItem('tm_daily_view_mode', next)
  }

  // ── Derived ──────────────────────────────────────────────────────────────────

  const orderedCols = columnOrder
    .map(key => COLUMN_DEFS.find(c => c.key === key))
    .filter(Boolean)
    // Reactivations is only meaningful for shops using the Detailed opportunities formula
    .filter(c => c.key !== 'reactivations' || opportunitiesFormula !== 'simple')

  const lastSubmission = latestSubmission(rows)
  const reportRows = rows.filter((row, index) => !removedSplitIndices.has(index) || Number(row.google_reviews))
  const reportCounts = runningDailyCounts(reportRows)
  const runningNets = runningNetMembers(reportRows, opportunitiesFormula)
  const calculatedNet = dailyNetMembers(reportRows, opportunitiesFormula)
  const legacyNet = hasLegacyNet(rows) && plansLost(rows) === null
  const displayNet = row => hasHourlyActivity(row)
    ? runningNets.get(row) ?? (legacyNet ? row.net_members ?? '' : '')
    : ''
  const changeLoss = async value => {
    setLossDraft(value)
    const parsed = parsePlansLost(value)
    if (parsed === null || !canEdit || !logLoaded) return
    const revision = ++lossRevision.current
    setRows(previous => previous.map(row => isLossAnchor(row) ? { ...row, plans_lost_today: parsed } : row))
    setLossStatus('Saving…'); setLossError('')
    try {
      pendingWrites.current++
      await persistence.current.loss(parsed)
      if (revision === lossRevision.current) setLossStatus('Saved')
    } catch (error) {
      if (revision === lossRevision.current) { setLossStatus(''); setLossError(`Not saved: ${error.message}. Edit the value to retry.`) }
      if (!mounted.current && window.dispatchEvent) window.dispatchEvent(new CustomEvent('daily-log-save-error', {
        detail: { userId: profile?.id, date: selectedDate, message: error.message },
      }))
    } finally { pendingWrites.current = Math.max(0, pendingWrites.current - 1) }
  }
  const lossInput = <PlansLostInput value={lossDraft} onChange={changeLoss} disabled={!canEdit || !logLoaded}
    status={lossStatus} error={lossError} />
  const latestRow   = shopTotals(reportRows, opportunitiesFormula)
  const totals      = latestRow ?? {}
  const totComputed = latestRow ? compute(latestRow, opportunitiesFormula) : {}

  const cardSlotIdx = Math.max(0, rows.findIndex(row => ((row.split_index ?? 0) > 0
    ? `${row.time_slot}:${row.split_index}` : row.time_slot) === cardHour))
  const cardRow     = rows[cardSlotIdx >= 0 ? cardSlotIdx : 0] ?? emptyRow(locationId, selectedDate, cardHour)
  const cardComputed = compute(reportCounts.get(cardRow) ?? cardRow, opportunitiesFormula)

  const rowBg = (i) => i % 2 === 0
    ? 'bg-[#f0f9f8] dark:bg-tm-dark-row-alt'
    : 'bg-white dark:bg-tm-dark-surface'

  // Table View's actual on-screen row order: base rows in TIME_SLOTS order,
  // with any split-hour rows sorted in right after the hour they belong to.
  // storageIndex is what update()/saveImmediately()/etc. still key off of —
  // only rendering and keyboard nav use the row's position in this list.
  const displayRows = rows
    .map((row, storageIndex) => ({ row, storageIndex }))
    .filter(({ storageIndex }) => !removedSplitIndices.has(storageIndex))
    .sort((a, b) =>
      a.row.time_slot.localeCompare(b.row.time_slot) ||
      (a.row.split_index ?? 0) - (b.row.split_index ?? 0)
    )

  const downSlots = downtimeBySlot(downtime.events, selectedDate, siteZone, displayRows.map(({ row }) => row.time_slot))
  const cardDown = downSlots.get(cardRow.time_slot)
  const cumulativeWarnings = cumulativeLogWarnings(rows, { locationId, date: selectedDate, isCheckpoint: row => !removedSplitIndices.has(rows.indexOf(row)) && hasHourlyActivity(row) })
  cumulativeWarningsRef.current = cumulativeWarnings
  const warningsFor = (index, field) => cumulativeWarnings.filter(w => w.index === index && w.fields.includes(field))
  const fieldWarning = (index, field) => {
    const warnings = warningsFor(index, field)
    if (!warnings.length) return null
    const previous = warnings[0].previousIndex == null ? 0 : rows[warnings[0].previousIndex]?.[field]
    const display = value => value == null || String(value).trim() === '' ? 'blank (saved as 0)' : String(value)
    return <span id={`cumulative-${index}-${field}`} title={warnings.map(w => w.message).join(' ')} className="block text-xs leading-snug p-1 font-semibold text-amber-950 dark:text-amber-100 whitespace-normal">⚠ Previous {display(previous)} → current {display(rows[index][field])}. {warnings.some(w => w.fields.length === 2) ? 'Member gain exceeds total gain.' : 'Review cumulative count.'} See warning above.</span>
  }

  // Per-hour group bounds/size, and each row's 1-based position within its
  // hour's group (1 = the base row, 2 = the first split, ...) — drives the
  // group outline and the
  // "(2)"/"(3)" suffix on split rows.
  const groupInfo = {}
  let groupParity = -1
  let lastGroupSlot = null
  displayRows.forEach(({ row }, pos) => {
    if (row.time_slot !== lastGroupSlot) { groupParity++; lastGroupSlot = row.time_slot }
    const g = (groupInfo[row.time_slot] ??= { first: pos, last: pos, count: 0, parity: groupParity })
    g.last = pos
    g.count++
  })

  const pairedIndex = index => {
    const group = groupInfo[rows[index]?.time_slot]
    return group?.count === 2 ? displayRows[group.last].storageIndex : null
  }
  const partner = sharing == null ? null : pairedIndex(sharing)
  const endRow = rows[partner ?? sharing]
  const flagged = salesWithoutOpportunities(reportRows, opportunitiesFormula)
  const timeActions = (row, index, label) => {
    if (washHours.some(item => item.day === selectedDate && item.ending === row.time_slot.slice(0,5))) label += ' ⚠'
    const hour = row.time_slot.slice(0, 2)
    const choices = ['15','30','45'].map(m => `${hour}:${m}:00`)
      .filter(slot => !groupInfo[slot])
    const group = groupInfo[row.time_slot]
    const single = group?.count === 1
    const pair = group?.count === 2
    if (!hourlyEditable || (!choices.length && !single && !pair)) return <span>{label}</span>
    return <select aria-label={`Time options for ${label}`} value="" disabled={!logLoaded}
      className="max-w-32 rounded border border-current/20 bg-transparent px-1 py-1 text-xs dark:bg-tm-dark-card"
      onChange={e => {
        const choice = e.target.value
        if (choice === 'share') setSharing(displayRows[group.first].storageIndex)
        else if (choices.includes(choice)) addSplit(choice)
      }}>
      <option value="">{label}</option>
      {choices.map(slot => <option key={slot} value={slot}>Add {timeLabel(slot)}</option>)}
      {(single || pair) && <option value="share">{pair ? 'Review shared hour' : 'Shared Hour'}</option>}
    </select>
  }

  // ── Render ───────────────────────────────────────────────────────────────────

  const unfinished = () => dirtySet.current.size || pendingWrites.current ||
    saveError || (logLoaded && lossError) || saveStatus === 'saving' || lossStatus === 'Saving…' ||
    cumulativeWarningsRef.current.length || sharing != null || showPasteModal ||
    pendingVerification || showDowntimeModal || reorderMode || (lossDraft != null && parsePlansLost(lossDraft) === null)

  useLayoutEffect(() => {
    if (dateGuard) dateGuard.current = () => {
      if (dirtySet.current.size || pendingWrites.current || saveStatus === 'saving' || lossStatus === 'Saving…')
        return 'Daily Log is saving. Please try again when it finishes.'
      if (saveError || (logLoaded && lossError) || (lossDraft != null && parsePlansLost(lossDraft) === null))
        return 'Resolve the Daily Log save error before switching days.'
      if (sharing != null || showPasteModal || showDowntimeModal || reorderMode || (pendingVerification && !locked))
        return 'Finish the open Daily Log task before switching days.'
    }
    checkDate.current = () => {
      if (!dailyVisible) return false
      const day = siteDay(siteZone)
      const action = dateAction({ selected: selectedDate, previous: today, today: day,
        approved, busy: unfinished() || !onToday })
      if (day !== today) {
        setToday(day)
        setApproved(null)
        onReview?.(null)
        if (action === 'advance') onToday(day)
        return false
      }
      return action === 'current' || action === 'confirmed'
    }
    if (!dailyVisible || !canEdit) setApproved(null)
    else checkDate.current()
  })
  useLayoutEffect(() => watchHourlyDate(editor.current, () => checkDate.current()), [])

  const otherDay = selectedDate !== today
  const locked = otherDay && canEdit && approved !== today
  return (
    <>
    {dailyVisible && canEdit && !managerPreview && logLoaded && (
      <ZeroWashAlerts key={locationId + selectedDate} site={locationId} day={selectedDate}
        name={locationName} zone={siteZone} revision={washRevision} items={washHours} setItems={setWashHours}
        paused={locked || showDowntimeModal || showPasteModal || sharing != null || saveStatus === 'saving'}
        report={currentDay && downtimeEnabled && !activeDowntime ? start => {
          suggestStart(start)
          openStartDowntime()
        } : null} />
    )}
    {otherDay && (
      <div role="alert" className="sticky top-0 z-[100] mb-3 rounded-lg border-2 border-amber-600 bg-amber-100 p-3 text-sm text-amber-950">
        <strong>Daily Log for {selectedDate || 'an invalid date'}. Today at {locationName} is {today}.</strong>
        {canEdit && <p>{locked ? 'Editing is locked. Confirm the date before making corrections.' : 'Changes will save to the date shown above.'}</p>}
        {unfinished() ? <p>Finish or resolve pending changes before switching days.</p> :
          onToday && <button type="button" className="mt-2 mr-3 rounded bg-slate-900 px-3 py-2 text-white"
            onClick={() => { if (!unfinished()) onToday(siteDay(siteZone)) }}>Go to today</button>}
        {locked && selectedDate && <button type="button" className="mt-2 rounded border border-amber-900 px-3 py-2 font-bold"
          onClick={() => {
            if (today === siteDay(siteZone) && window.confirm(`Edit the Daily Log for ${selectedDate} at ${locationName}? Changes save to the displayed date. Editing stays on for past dates at this site until you finish, leave Daily Log or the local day changes. Today is ${today}.`)) {
              setApproved(today)
              if (selectedDate < today) onReview?.(today)
            }
          }}>Edit selected date</button>}
        {!locked && canEdit && onReview && selectedDate < today &&
          <button type="button" className="mt-2 rounded border border-amber-900 px-3 py-2 font-bold"
            onClick={() => {
              const reason = dateGuard?.current?.()
              if (reason) return window.alert(reason)
              setApproved(null)
              onReview(null)
            }}>Finish editing past dates</button>}
      </div>
    )}
    {dailyVisible && selectedDate && selectedDate < today && logLoaded &&
      <DailyLogComparison locationId={locationId} date={selectedDate} profileId={profile?.id}
        includeReactivations={opportunitiesFormula !== 'simple'}
        counts={reportRows.some(row => row.wash_total_entered || ALL_KEYS.some(key => key !== 'net_members' && toInt(row[key]) > 0))
          ? { ...[...reportCounts.values()].at(-1), memberships_sold: totComputed.memberships_sold ?? 0 } : null} />}
    <div ref={editor} className={locked ? 'isolate' : undefined} inert={locked ? '' : undefined} data-update-log-warning={canEdit && cumulativeWarnings.length > 0 || undefined} data-update-error={!!saveError || !!lossError || undefined} data-update-save={saveStatus === 'saving' || lossStatus === 'Saving…' || undefined}
      data-update-block={pendingVerification || sharing != null || !logLoaded || showPasteModal || showDowntimeModal || reorderMode || undefined}>
      {lastSubmission && <p className="mb-2 text-xs">Last submitted {checklistTimestamp(lastSubmission, siteZone)}</p>}
      {/* ── Downtime active banner ───────────────────────────────────────────── */}
      {activeDowntime && (
        <div className="mb-3 rounded-xl bg-red-600 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-md">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="shrink-0 relative flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-60" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-white" />
            </span>
            <div className="min-w-0">
              <div className="font-brand font-bold text-sm tracking-wide leading-none">{siteDown ? 'Site Down · Hourly entry locked' : activeDowntime.scope + ' downtime'}</div>
              <div className="text-red-200 text-xs font-brand mt-0.5 truncate">
                {activeDowntime.reason && `${activeDowntime.reason} · `}
                Started {new Date(activeDowntime.started_at).toLocaleTimeString('en-US', { timeZone: siteZone || 'America/Chicago', hour: 'numeric', minute: '2-digit' })}
              </div>
            </div>
            <div className="font-mono font-bold text-xl tracking-widest ml-2 shrink-0">
              {fmtElapsed(downtimeElapsed)}
            </div>
          </div>
          {canEdit && (
            <button
              onClick={openEndDowntime}
              style={{ boxShadow: '0 0 16px 4px rgba(20,184,166,0.5)' }}
              className="shrink-0 px-4 py-2 rounded-lg bg-tm-teal text-tm-navy font-brand font-bold text-xs tracking-wide hover:brightness-110 transition-all whitespace-nowrap"
            >
              End Downtime
            </button>
          )}
        </div>
      )}

      {downtime.unavailable && <p role="alert" className="mb-2 text-sm font-bold text-red-700 dark:text-red-300">
        Downtime status unavailable. {currentDay && 'Hourly entry paused. '}Retrying automatically.
      </p>}
      {downSlots.size > 0 && <p className="mb-2 text-xs font-semibold text-red-800 dark:text-red-200">
        Site downtime (local time) · {[...new Set(downSlots.values())].join(' · ')}
      </p>}

      {/* Toolbar */}
      <div className="tm-entry-log-toolbar flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={toggleViewMode}
            className="px-3 py-1.5 rounded-md border border-tm-teal/40 text-tm-blue dark:text-tm-teal bg-white dark:bg-tm-dark-surface hover:bg-tm-sky/20 dark:hover:bg-tm-teal/10 transition-colors font-brand text-xs font-semibold tracking-wide"
          >
            {viewMode === 'table' ? '≡ Switch to Card View' : '⊞ Switch to Table View'}
          </button>
          {canEdit && (
            <button
              onClick={() => { if (!canEdit || confirmCumulativeLeave(cumulativeWarningsRef.current, window.confirm.bind(window))) window.location.hash = '/employees' }}
              className="px-3 py-1.5 rounded-md border border-gray-200 dark:border-tm-dark-border text-gray-600 dark:text-tm-dark-muted bg-white dark:bg-tm-dark-surface hover:border-tm-teal hover:text-tm-blue dark:hover:text-tm-teal transition-colors font-brand text-xs font-semibold"
            >
              ✎ Employees
            </button>
          )}
          {canEdit && viewMode === 'table' && (
            <button
              onClick={() => setReorderMode(r => !r)}
              className={`px-3 py-1.5 rounded-md border font-brand text-xs font-semibold transition-colors ${
                reorderMode
                  ? 'bg-tm-teal text-tm-navy border-tm-teal'
                  : 'border-gray-200 dark:border-tm-dark-border text-gray-600 dark:text-tm-dark-muted bg-white dark:bg-tm-dark-surface hover:border-tm-teal hover:text-tm-blue dark:hover:text-tm-teal'
              }`}
            >
              ⠿ Columns
            </button>
          )}
          <button
            onClick={copyTableAsImage}
            className="px-3 py-1.5 rounded-md border border-gray-200 dark:border-tm-dark-border text-gray-600 dark:text-tm-dark-muted bg-white dark:bg-tm-dark-surface hover:border-tm-teal hover:text-tm-blue dark:hover:text-tm-teal transition-colors font-brand text-xs font-semibold"
          >
            {copyFeedback ? '✓ Copied!' : '⎘ Copy'}
          </button>
          {hourlyEditable && (
            <button
              onClick={() => setShowPasteModal(true)}
              className="px-3 py-1.5 rounded-md border border-gray-200 dark:border-tm-dark-border text-gray-600 dark:text-tm-dark-muted bg-white dark:bg-tm-dark-surface hover:border-tm-teal hover:text-tm-blue dark:hover:text-tm-teal transition-colors font-brand text-xs font-semibold"
            >
              ⎗ Paste Data
            </button>
          )}
          {downtimeEnabled && currentDay && hourlyEditable && !activeDowntime && (
            <button
              onClick={openStartDowntime}
              className="px-3 py-1.5 rounded-md border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 bg-white dark:bg-tm-dark-surface hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors font-brand text-xs font-semibold"
            >
              ▼ Start Downtime
            </button>
          )}
        </div>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-3">
          {hourlyEditable && historyRef.current.length > 0 && (
            <span className="text-xs text-gray-400 dark:text-tm-dark-muted font-brand select-none">
              Ctrl+Z · {historyRef.current.length} step{historyRef.current.length !== 1 ? 's' : ''}
            </span>
          )}
          <DailyLogRevenueGoal locationId={locationId} businessDate={selectedDate} />
        </div>
      </div>

      {hourlyEditable && sharing != null && rows[sharing] && <SharedHour
        row={endRow} firstName={rows[sharing].employee_name} label={timeLabel(rows[sharing].time_slot)} employees={employees}
        interval={checkpointChanges(reportRows.filter(r => partner == null || r !== rows[sharing])).get(endRow)}
        existing={partner == null ? null : checkpointChanges(reportRows).get(endRow).change} formula={opportunitiesFormula}
        onApply={applyShared} onClose={() => setSharing(null)} />}
      {hourlyEditable && <p className="mb-2 text-xs">Enter running totals through the selected local time. If you open at 8 AM, leave 8 AM blank and enter the first hour at 9 AM. Use the time menu for 15-minute handoffs. For two sellers, enter one employee and the closing totals, then choose Shared Hour.</p>}
      {flagged.length > 0 && <p role="alert" className="mb-2 rounded-lg bg-amber-100 p-2 text-sm text-amber-950">
        Sales without opportunities · {flagged.map(r => (r.employee_name || 'Unassigned') + ' at ' + timeLabel(r.time_slot)).join(', ')}. Check running totals and seller names. Affected sellers are unranked in Team Sales until corrected.
      </p>}
      {saveError && (
        <div className="mb-2 px-3 py-2 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-xs rounded-lg">
          {saveError}
        </div>
      )}

      {cumulativeWarnings.length > 0 && <div role="alert" aria-label="Cumulative Daily Log warnings" className="mb-3 rounded-lg border-2 border-amber-600 dark:border-amber-400 bg-amber-50 dark:bg-amber-950 p-3 text-amber-950 dark:text-amber-100">
        <p className="font-bold">⚠ Cumulative data needs review · {cumulativeWarnings.length} warning{cumulativeWarnings.length === 1 ? '' : 's'}</p>
        <p className="text-sm">{validationSaveWarning ? 'Save attempted with cumulative warnings. ' : ''}Existing autosave continues; these warnings do not correct values. Review this entry or an earlier checkpoint. Later checkpoints are rechecked automatically.</p>
        <ul className="mt-2 space-y-2 text-sm">{cumulativeWarnings.map((warning, index) => <li key={index}>
          <button type="button" className="font-semibold underline" onClick={() => {
            const row = rows[warning.index]
            setCardHour((row.split_index ?? 0) > 0 ? `${row.time_slot}:${row.split_index}` : row.time_slot)
            setTimeout(() => document.getElementById(`daily-log-${viewMode}-${warning.index}-${warning.fields[0]}`)?.focus(), 0)
          }}>Review {warning.checkpoint}</button>: {warning.message}
        </li>)}</ul>
      </div>}

      {/* ── Card View ─────────────────────────────────────────────────────────── */}
      {viewMode === 'card' && (
        <div className="max-w-md mx-auto" data-hour-down={cardDown || undefined}>
          {cardDown && <div className="tm-down-label">Site Down · {cardDown}</div>}
          {/* Time + Employee header */}
          <div className="tm-entry-hour-card bg-gray-50 dark:bg-tm-dark-card border border-gray-200 dark:border-tm-dark-border rounded-xl px-3 pt-3 pb-3 mb-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-brand font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide mb-1">
                  Time ending
                </label>
                <select
                  className="border border-gray-300 dark:border-tm-dark-border rounded-lg px-2 py-2 text-sm font-brand bg-white dark:bg-tm-dark-surface text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-2 focus:ring-tm-teal w-full"
                  value={cardHour}
                  onChange={e => setCardHour(e.target.value)}
                >
                  {displayRows.map(({ row }) => {
                    const split = row.split_index ?? 0
                    const value = split > 0 ? `${row.time_slot}:${split}` : row.time_slot
                    const label = timeLabel(row.time_slot)
                    return <option key={value} value={value}>{label}{downSlots.has(row.time_slot) ? ' · Site Down' : ''}{groupInfo[row.time_slot].count > 1 ? ` (${displayRows.findIndex(d => d.row === row) - groupInfo[row.time_slot].first + 1})` : ''}</option>
                  })}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-brand font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide mb-1">
                  Employee
                </label>
                {hourlyEditable ? (
                  <div className="border border-gray-300 dark:border-tm-dark-border rounded-lg px-2 py-1.5 bg-white dark:bg-tm-dark-surface min-h-[38px] flex items-center">
                    <EmployeeSelect
                      value={cardRow.employee_name}
                      onChange={v => update(cardSlotIdx, 'employee_name', v)}
                      employees={employees}
                      loading={rosterLoading} error={rosterError} onRefresh={fetchEmployees} disabled={!logLoaded}
                      align="right"
                    />
                  </div>
                ) : (
                  <span className="text-sm font-brand text-gray-700 dark:text-tm-dark-text">
                    {cardRow.employee_name || '—'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {hourlyEditable && <div className="mb-3 text-sm">Time options {timeActions(cardRow, cardSlotIdx, timeLabel(cardRow.time_slot))}</div>}
          {/* Input grid */}
          <div className="grid grid-cols-2 gap-3 mb-4">
            {[
              'total_washes',
              'member_washes',  'basic',
              'good',           'better',
              'best',           ...(opportunitiesFormula !== 'simple' ? ['reactivations'] : []),
              'net_members',
            ].map(field => {
              const def = COLUMN_DEFS.find(c => c.key === field)
              return (
                <div
                  key={field}
                  data-entry-metric={field}
                  className={`tm-entry-metric-card border border-gray-100 dark:border-tm-dark-border rounded-xl p-3 shadow-sm ${field === 'net_members' ? netMembersCls(displayNet(cardRow)) : 'bg-white dark:bg-tm-dark-surface'} ${warningsFor(cardSlotIdx, field).length ? '!border-amber-600 dark:!border-amber-400 ring-2 ring-amber-500' : ''}`}
                >
                  <label className="block text-[10px] font-brand font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide mb-1 whitespace-pre-line leading-tight">
                    {def?.label ?? field}
                  </label>
                  <input
                    id={`daily-log-card-${cardSlotIdx}-${field}`}
                    aria-label={`${def?.label.replace(/\n/g, ' ')} at ${cardHour}`}
                    aria-invalid={warningsFor(cardSlotIdx, field).length > 0}
                    aria-describedby={warningsFor(cardSlotIdx, field).length ? `cumulative-${cardSlotIdx}-${field}` : undefined}
                    type="number"
                    min={field === 'net_members' ? undefined : 0}
                    placeholder={field === 'net_members' ? '—' : '0'}
                    className={`w-full text-2xl font-semibold bg-transparent border-none outline-none focus:bg-white dark:focus:bg-tm-dark-card rounded transition-colors min-h-[48px] disabled:cursor-default placeholder:text-gray-300 dark:placeholder:text-tm-dark-muted/40 ${field === 'net_members' ? 'text-inherit' : 'text-gray-800 dark:text-tm-dark-text'} ${warningsFor(cardSlotIdx, field).length ? '!bg-amber-50 !text-amber-950 dark:!bg-amber-950 dark:!text-amber-100' : ''}`}
                    value={field === 'net_members' ? displayNet(cardRow) : cardRow[field]}
                    disabled={!hourlyEditable || !logLoaded || field === 'net_members'}
                    onChange={e => update(cardSlotIdx, field, e.target.value)}
                    onBlur={() => saveImmediately(cardSlotIdx)}
                  />
                  {fieldWarning(cardSlotIdx, field)}
                </div>
              )
            })}
          </div>

          {/* Computed stats */}
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'Memberships Sold', value: cardComputed.memberships_sold || '—' },
              { label: 'Opportunities',    value: cardComputed.opportunities    || '—' },
              { label: 'P-Mix',            value: cardComputed.p_mix            || '—' },
              { label: 'Conversion',       value: cardComputed.conversion       || '—' },
            ].map(({ label, value }) => (
              <div
                key={label}
                className="bg-tm-sky/20 dark:bg-tm-teal/10 border border-tm-sky/40 dark:border-tm-teal/20 rounded-xl p-3"
              >
                <div className="text-[10px] font-brand font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide mb-1">
                  {label}
                </div>
                <div className="text-2xl font-bold text-tm-blue dark:text-tm-teal font-brand">
                  {value}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {viewMode !== 'table' && <div className="my-3 max-w-xs">{lossInput}<p className={`text-sm rounded p-2 ${netMembersCls(calculatedNet ?? (legacyNet ? totals.net_members : null))}`}>Daily Net Members: {calculatedNet ?? (legacyNet ? totals.net_members : '—')}</p></div>}
      {/* ── Table View ────────────────────────────────────────────────────────── */}
      {viewMode === 'table' && (
        <div ref={tableContainerRef} className="overflow-x-auto">
          <table className="w-full border-collapse text-xs min-w-[1100px]">
            <thead>
              <tr className="bg-tm-blue dark:bg-tm-navy text-white">
                <th className="px-2 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold text-left">
                  Name
                </th>
                <th className="px-2 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold text-center">
                  Time ending
                </th>
                {orderedCols.map((col, colIdx) => (
                  <th
                    key={col.key}
                    draggable={reorderMode}
                    onDragStart={() => setDraggedIdx(colIdx)}
                    onDragOver={e => e.preventDefault()}
                    onDrop={() => {
                      if (draggedIdx === null || draggedIdx === colIdx) return
                      const newOrder = [...columnOrder]
                      const [moved] = newOrder.splice(draggedIdx, 1)
                      newOrder.splice(colIdx, 0, moved)
                      persistColumnOrder(newOrder)
                      setDraggedIdx(null)
                    }}
                    onDragEnd={() => setDraggedIdx(null)}
                    className={`px-2 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold whitespace-pre-line leading-tight text-center transition-opacity
                      ${reorderMode ? 'cursor-grab select-none' : ''}
                      ${draggedIdx === colIdx ? 'opacity-40' : ''}
                    `}
                  >
                    {reorderMode && (
                      <span className="text-tm-teal/60 mr-1 text-[10px]">⠿</span>
                    )}
                    {col.key === 'net_members' && <div className="mb-2">{lossInput}</div>}
                    {col.label}
                  </th>
                ))}
                <th className="px-2 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold text-center bg-[#8ECFCB] dark:bg-tm-teal/30 text-tm-navy dark:text-tm-dark-text whitespace-pre-line leading-tight">
                  {'Memberships\nSold'}
                </th>
                <th className="px-2 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold text-center bg-[#8ECFCB] dark:bg-tm-teal/30 text-tm-navy dark:text-tm-dark-text">
                  Opportunities
                </th>
                <th className="px-2 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold text-center bg-orange-600">
                  P-Mix
                </th>
                <th className="px-2 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold text-center bg-orange-600">
                  Conversion
                </th>
              </tr>
            </thead>
            <tbody>
              {displayRows.map(({ row, storageIndex: i }, pos) => {
                const down = downSlots.get(row.time_slot)
                const slot = { label: timeLabel(row.time_slot) }
                const { memberships_sold, opportunities, p_mix, conversion } = compute(reportCounts.get(row) ?? row, opportunitiesFormula)
                const dim     = dirtySet.current.has(i) ? 'opacity-90' : ''
                const isSplit = (row.split_index ?? 0) > 0
                const g       = groupInfo[row.time_slot]
                const isLast  = g.last === pos
                const ordinal = pos - g.first + 1

                // A split hour's rows get a colored top/bottom outline plus a
                // colored left/right edge (on the first/last column) so the
                // whole group reads as one bracketed block.
                const grouped = g.count > 1
                const topCls    = grouped && pos === g.first ? "border-t-2 border-t-sky-400 dark:border-t-sky-500 [border-top-style:dashed]" : ''
                const bottomCls = grouped && isLast            ? "border-b-2 border-b-sky-400 dark:border-b-sky-500 [border-bottom-style:dashed]" : ''
                const leftCls   = grouped ? "border-l-2 border-l-sky-400 dark:border-l-sky-500 [border-left-style:dashed]" : ''
                const rightCls  = grouped ? "border-r-2 border-r-sky-400 dark:border-r-sky-500 [border-right-style:dashed]" : ''

                return (
                  <tr data-hour-down={down || undefined} title={down} key={`${row.time_slot}-${row.split_index ?? 0}`} className={`${rowBg(g.parity)} ${dim}`}>
                    <td className={`border border-gray-200 dark:border-tm-dark-border px-1 w-48 min-w-[11rem] ${topCls} ${bottomCls} ${leftCls}`}>
                      {hourlyEditable ? (
                        <EmployeeSelect
                          value={row.employee_name}
                          onChange={v => update(i, 'employee_name', v)}
                          employees={employees}
                          loading={rosterLoading} error={rosterError} onRefresh={fetchEmployees} disabled={!logLoaded}
                        />
                      ) : (
                        <span className="px-1 text-gray-700 dark:text-tm-dark-text">{row.employee_name}</span>
                      )}
                    </td>
                    <td className={`border border-gray-200 dark:border-tm-dark-border px-1.5 py-1.5 text-center font-medium text-gray-700 dark:text-tm-dark-muted w-28 whitespace-nowrap ${topCls} ${bottomCls}`}>
                      <div className="flex items-center justify-center gap-1 whitespace-nowrap">
                        {timeActions(row, i, slot.label + (ordinal > 1 ? ` (${ordinal})` : ''))}
                        {hourlyEditable && isSplit && (
                          <div className="relative group shrink-0">
                            <button
                              type="button"
                              onClick={() => removeSplit(i)}
                              className="text-red-400 hover:text-red-600 leading-none text-sm font-bold px-0.5"
                            >
                              ×
                            </button>
                            <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-tm-navy dark:bg-black text-white text-[10px] font-brand px-1.5 py-0.5 opacity-0 group-hover:opacity-100 transition-opacity z-20 shadow">
                              Remove this split
                            </span>
                          </div>
                        )}
                      </div>
                      {down && <div className="tm-down-label" aria-label={'Site Down ' + down}>Site Down</div>}
                    </td>
                    {orderedCols.map((col, colIdx) => (
                      <td key={col.key} className={`border border-gray-200 dark:border-tm-dark-border px-1 ${topCls} ${bottomCls} ${col.key === 'net_members' ? netMembersCls(displayNet(row)) : ''} ${warningsFor(i, col.key).length ? '!bg-amber-100 dark:!bg-amber-950 ring-2 ring-inset ring-amber-600 dark:ring-amber-400' : ''}`}>
                        <input
                          id={`daily-log-table-${i}-${col.key}`}
                          aria-label={`${col.label.replace(/\n/g, ' ')} at ${slot?.label}${isSplit ? ` split ${row.split_index}` : ''}`}
                          aria-invalid={warningsFor(i, col.key).length > 0}
                          aria-describedby={warningsFor(i, col.key).length ? `cumulative-${i}-${col.key}` : undefined}
                          type="number"
                          min={col.key === 'net_members' ? undefined : 0}
                          data-row={pos}
                          data-col={colIdx}
                          className={`w-full text-center py-1.5 bg-transparent focus:outline-none focus:bg-white dark:focus:bg-tm-dark-card rounded disabled:cursor-default transition-colors ${col.key === 'net_members' ? 'text-inherit' : 'text-gray-800 dark:text-tm-dark-text'} ${warningsFor(i, col.key).length ? '!bg-amber-50 !text-amber-950 dark:!bg-amber-950 dark:!text-amber-100' : ''}`}
                          value={col.key === 'net_members' ? displayNet(row) : row[col.key]}
                          disabled={!hourlyEditable || !logLoaded || col.key === 'net_members'}
                          onChange={e => update(i, col.key, e.target.value)}
                          onBlur={() => saveImmediately(i)}
                          onKeyDown={e => handleCellKeyDown(e, pos, colIdx)}
                        />
                        {fieldWarning(i, col.key)}
                      </td>
                    ))}
                    <td className={`border border-gray-200 dark:border-tm-dark-border px-2 py-1.5 text-center bg-tm-sky/30 dark:bg-tm-teal/10 text-tm-blue dark:text-tm-dark-text font-semibold font-brand ${topCls} ${bottomCls}`}>
                      {memberships_sold > 0 ? memberships_sold : ''}
                    </td>
                    <td className={`border border-gray-200 dark:border-tm-dark-border px-2 py-1.5 text-center bg-tm-sky/30 dark:bg-tm-teal/10 text-tm-blue dark:text-tm-dark-text font-semibold font-brand ${topCls} ${bottomCls}`}>
                      {opportunities > 0 ? opportunities : ''}
                    </td>
                    <td className={`border border-gray-200 dark:border-tm-dark-border px-2 py-1.5 text-center font-semibold ${pmixCls(p_mix, metricThresholds)} ${topCls} ${bottomCls}`}>
                      {p_mix}
                    </td>
                    <td className={`border border-gray-200 dark:border-tm-dark-border px-2 py-1.5 text-center font-semibold ${convCls(conversion, metricThresholds)} ${topCls} ${bottomCls} ${rightCls}`}>
                      {conversion}
                    </td>
                  </tr>
                )
              })}

              <tr className="bg-tm-sky/25 dark:bg-tm-teal/10 font-semibold border-t-2 border-tm-teal/50">
                <td className="border border-gray-300 dark:border-tm-dark-border px-2 py-1.5 font-brand dark:text-tm-dark-text">Totals</td>
                <td className="border border-gray-300 dark:border-tm-dark-border" />
                {orderedCols.map(col => (
                  <td key={col.key} className={`border border-gray-300 dark:border-tm-dark-border px-2 py-1.5 text-center font-brand ${col.key === 'net_members' ? netMembersCls(calculatedNet ?? (legacyNet ? totals.net_members : null)) : 'dark:text-tm-dark-text'}`}>
                    {col.key === 'net_members' ? (calculatedNet !== null ? calculatedNet.toLocaleString('en-US') : legacyNet ? fmtNum(totals.net_members) : '') : fmtNum(totals[col.key])}
                  </td>
                ))}
                <td className="border border-gray-300 dark:border-tm-dark-border px-2 py-1.5 text-center bg-tm-teal/20 dark:bg-tm-teal/10 text-tm-blue dark:text-tm-dark-text font-brand">
                  {fmtNum(totComputed.memberships_sold)}
                </td>
                <td className="border border-gray-300 dark:border-tm-dark-border px-2 py-1.5 text-center bg-tm-teal/20 dark:bg-tm-teal/10 text-tm-blue dark:text-tm-dark-text font-brand">
                  {fmtNum(totComputed.opportunities)}
                </td>
                <td className={`border border-gray-300 dark:border-tm-dark-border px-2 py-1.5 text-center font-semibold ${pmixTotalsCls(totComputed.p_mix, metricThresholds)}`}>
                  {totComputed.p_mix}
                </td>
                <td className={`border border-gray-300 dark:border-tm-dark-border px-2 py-1.5 text-center font-semibold ${convTotalsCls(totComputed.conversion, metricThresholds)}`}>
                  {totComputed.conversion}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* Paste Data Modal */}
      {showPasteModal && hourlyEditable && (
        <PasteModal
          onClose={() => setShowPasteModal(false)}
          onApply={applyPaste}
        />
      )}

      {/* Downtime Modal */}
      {showDowntimeModal && (downtimeModalMode === 'end' ? modalEvent === activeDowntime?.id : !activeDowntime) && (
        <DowntimeModal key={[locationId,selectedDate,siteZone].join(':')} siteZone={siteZone} account={profile?.id} site={locationId} date={selectedDate}
          suggestedStart={suggestedStart}
          mode={downtimeModalMode}
          reasons={downtimeReasons}
          activeDowntime={activeDowntime}
          onStart={handleStartDowntime}
          onEnd={handleEndDowntime}
          onCancel={handleCancelDowntime}
          onClose={() => { suggestStart(''); setShowDowntimeModal(false) }}
        />
      )}
    </div>
    </>
  )
}
