import { useInitialLocation, useRememberLocation } from '../hooks/useEntryLocation'
import { AuditApprovalQueue } from '../components/AuditApproval'
import { CommentBadge } from '../components/CommentBadge'
import { useCommentCounts } from '../components/ChecklistComments'
import ChecklistDailyDue from '../components/ChecklistDailyDue'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import NavBar from '../components/NavBar'
import ChecklistAccessForm from '../components/ChecklistAccessForm'
import StoreQrCode from '../components/StoreQrCode'
import ChecklistOpenWork from '../components/ChecklistOpenWork'
import ChecklistWeeklyDue from '../components/ChecklistWeeklyDue'
import ChecklistSubmissionReview from '../components/ChecklistSubmissionReview'
import { validateWeeklyPeriods } from '../utils/checklistWeekly'
import { addChecklistDays } from '../utils/checklistCompliance'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { supabase, supabasePublicKey } from '../lib/supabase'
import { checklistPeriod, localChecklistDate, checklistTimestamp } from '../utils/checklistRules'
import { createChecklistTransport, findChecklistOccurrence } from '../utils/checklistAccess'
import { currentAudit } from '../utils/managementAudits'
import '../styles/boldPages.css'

const displayOrder = ['opening', 'midday', 'closing', 'weekly', 'weekly_pm']
const auditKeys = ['monthly_site_assessment', 'quarterly_safety_audit']

export default function ManagerChecklists({ audit, embedded = false } = {}) {
  const { user, profile, locations, managerPreview } = useAuth()
  const navigate = useNavigate()
  const returning = useLocation().state?.checklistSelection
  const retainedSite = !audit && locations.find(location => location.id === returning?.site)
  const heading = useRef(null)
  const authorized = !!user && profile?.is_active === true && !profile.deleted_at && ['admin', 'store'].includes(profile.role)
  const admin = authorized && profile.role === 'admin'
  const [templates, setTemplates] = useState([]), [rows, setRows] = useState([])
  const initialLocation = useInitialLocation()
  const [site, setSite] = useState(audit ? '' : retainedSite?.id || initialLocation || locations[0]?.id || ''), [date, setDate] = useState(() => {
    if (!retainedSite || !/^\d{4}-\d{2}-\d{2}$/.test(returning.date)) return ''
    try { return returning.date <= localChecklistDate(retainedSite.timezone) ? returning.date : '' } catch { return '' }
  }), [form, setForm] = useState(null)
  const comments = useCommentCounts(rows, authorized && !managerPreview && !form && user.id)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useRememberLocation(site, authorized && !audit, busy || form ? null : { change: setSite })
  const [weeklyPeriods, setWeeklyPeriods] = useState([])
  const [exception, setException] = useState(null)
  const [siteStatus, setSiteStatus] = useState(null)
  const sharedStatus = !admin
  const [existing, setExisting] = useState(null)
  const request = useRef(0), opening = useRef(false)
  useEffect(() => { setExisting(null) }, [site, date, user?.id, authorized])
  const scope = audit ? locations.filter(location => location.exclude_from_reporting !== true) : locations
  const selected = scope.find(location => location.id === site)
  let today = ''
  try { today = localChecklistDate(selected?.timezone) } catch { /* Invalid zones block starting a checklist. */ }
  const previousDay = useRef({ site, today })
  useEffect(() => {
    const previous = previousDay.current
    previousDay.current = { site, today }
    setDate(selectedDate => previous.site !== site || !selectedDate || selectedDate === previous.today ? today : selectedDate)
  }, [site, today])
  const statusKey = `${user?.id}:${site}:${date}`
  async function load() {
    if (!authorized || !site || !date || (audit && !selected)) { setTemplates([]); setRows([]); setForm(null); return }
    const current = ++request.current
    setError(''); setExisting(null); setBusy(true)
    if (sharedStatus) setSiteStatus(null)
    try {
      if (audit) {
        const [templateResult, rowResult, statusResult] = await Promise.all([
          supabase.from('checklist_templates').select('*').eq('key', audit.key).maybeSingle(),
          supabase.from('checklist_submissions').select('*').eq('template_key', audit.key)
            .eq('location_id', site).eq('period_date', checklistPeriod(audit, date)),
          sharedStatus ? supabase.rpc('checklist_occurrence_status', { p_location: site, p_date: date }) : Promise.resolve(null),
        ])
        if (current !== request.current) return
        if (templateResult.error || rowResult.error || statusResult?.error) throw templateResult.error || rowResult.error || statusResult.error
        if (sharedStatus) {
          const status = statusResult?.data
          if (!Array.isArray(status?.occurrences) || status.management_audits !== true) throw new Error('Audit status could not be verified. Refresh before starting.')
          setSiteStatus({ key: statusKey, occurrences: status.occurrences, managementAudits: true })
        }
        if (!templateResult.data) throw new Error('This audit template is unavailable.')
        setTemplates([templateResult.data])
        setRows(rowResult.data || [])
        return
      }
      const start = date ? checklistPeriod({ cadence: 'weekly' }, date) : '9999-01-01'
      const readRows = () => { const query = supabase.from('checklist_submissions').select('*'); return sharedStatus || managerPreview ? query.eq('location_id', site) : query }
      const results = await Promise.all([
        supabase.from('checklist_templates').select('*'),
        readRows().in('template_key', displayOrder).gte('period_date', start).lte('period_date', date || start).order('created_at'),
        readRows().in('template_key', auditKeys)
          .gte('period_date', date ? checklistPeriod({ cadence: 'quarterly' }, date) : start).lte('period_date', date || start).order('created_at'),
        supabase.rpc(sharedStatus ? 'checklist_occurrence_status' : 'checklist_weekly_periods', { p_location: site, p_date: date }),
        readRows().in('template_key', ['weekly','weekly_pm']).gte('period_date', addChecklistDays(start,-8)).lte('period_date', addChecklistDays(start,-1)).order('created_at'),
        supabase.from('app_settings').select('value').eq('key', 'operating_hours'),
      ])
      if (current !== request.current) return
      const calendar = results.pop()
      const dates = calendar.data?.[0]?.value?.specialHours
      setException({ key: statusKey, hours: dates?.['*']?.[date] || dates?.[site]?.[date], failed: !!calendar.error })
      const failed = results.find(result => result.error)
      if (failed) throw failed.error
      setTemplates([...(results[0].data || [])].sort((a, b) =>
        (displayOrder.indexOf(a.key) < 0 ? displayOrder.length : displayOrder.indexOf(a.key)) -
        (displayOrder.indexOf(b.key) < 0 ? displayOrder.length : displayOrder.indexOf(b.key))))
      const auditRows = (results[2].data || []).filter(row => row.period_date === checklistPeriod({ cadence: row.template_key === auditKeys[0] ? 'monthly' : 'quarterly' }, date || start))
      const status = results[3].data
      if (sharedStatus && !Array.isArray(status?.occurrences)) throw new Error('Checklist status could not be verified. Refresh before starting.')
      const periods = validateWeeklyPeriods(sharedStatus ? status.weekly_periods : status)
      if (sharedStatus) setSiteStatus({ key: statusKey, occurrences: status.occurrences, managementAudits: status.management_audits === true })
      setWeeklyPeriods(periods)
      const previous = new Set(periods.filter(p => p.previous).map(p => p.period_date))
      setRows([...(results[1].data || []), ...(results[4].data || []).filter(row => previous.has(row.period_date)), ...auditRows])

    } catch (error) { if (current === request.current) setError(error.message) } finally { if (current === request.current) setBusy(false) }
  }
  useEffect(() => { load(); return () => { request.current++ } }, [date, site, user?.id, authorized])
  useEffect(() => {
    if (!sharedStatus || !authorized || form || !site || !date || typeof window === 'undefined' || typeof document === 'undefined') return
    const refresh = () => {
      if (opening.current || document.visibilityState === 'hidden') return
      let currentDate
      try { currentDate = localChecklistDate(selected?.timezone) } catch { return }
      // Preserve an explicitly selected historical date, but follow midnight
      // when the screen was showing the previous current business day.
      if (date === today && currentDate !== today) setDate(currentDate)
      else load()
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [sharedStatus, authorized, form, site, date, today, user?.id])
  useEffect(() => { if (!audit && !admin && scope.length && !scope.some(location => location.id === site)) setSite(scope[0].id) }, [locations, site])
  async function open(template, record, periodOverride) {
    if (opening.current || (!record && sharedStatus && (siteStatus?.key !== statusKey ||
      (auditKeys.includes(template?.key) && !siteStatus?.managementAudits)))) return
    if (audit) {
      const templateKey = record?.template_key || template?.key
      if (!authorized || !selected || !today || date !== today || templateKey !== audit.key) return
      if (record && record.location_id !== site) return
    }
    opening.current = true
    const current = request.current
    setBusy(true); setError(''); setExisting(null)
    try {
      if (!record && managerPreview) record = { id: `preview:${template.key}:${site}`, template_key: template.key, location_id: site, period_date: (periodOverride || checklistPeriod(template, date)), status: 'draft', created_by: user.id, updated_at: new Date().toISOString(), revision: 0, answers: {}, manager_name: '', template_snapshot: { ...template, timezone: selected?.timezone }, preview_only: true }
      if (!record) {
        const result = await supabase.rpc('save_checklist', { p_template: template.key, p_location: site, p_date: (periodOverride || checklistPeriod(template, date)) })
        if (result.error) throw result.error
        record = result.data
      }
      if (current === request.current) setForm(record)
    } catch (error) {
      if (current !== request.current) return
      if (!record && error.code === '23505') {
        try {
          const existing = await findChecklistOccurrence(createChecklistTransport(supabase, supabasePublicKey), { templateKey: template.key, periodDate: (periodOverride || checklistPeriod(template, date)), locationId: site })
          if (current === request.current) {
            setExisting(existing)
            setError(existing ? 'This checklist already exists for this reporting period. Reopen the saved checklist to continue or view its submission.' : 'This checklist already exists, but your account cannot reopen it here. Refresh the list or ask Admin to review access.')
          }
        } catch (lookupError) { if (current === request.current) setError(`${lookupError.message} The existing checklist could not be confirmed. Refresh before continuing.`) }
      } else if (current === request.current) setError(`${error.message} Nothing was retried automatically. Refresh to confirm the saved state.`)
    } finally { opening.current = false; if (current === request.current) setBusy(false) }
  }
  function closeChecklist() {
    if (audit) {
      navigate('/checklists', { state: { checklistSelection: { site, date } } })
      return
    }
    setForm(null)
    load()
    heading.current?.focus()
  }

  const auditReviewRows = rows.filter(record => auditKeys.includes(record.template_key) &&
    (admin || (record.location_id === site && record.created_by === user?.id && record.status === 'submitted')))

  if (!authorized) return <div>{!embedded && <NavBar />}<p role="alert">Active checklist account required.</p></div>
  return <div className="tm-bold-page tm-checklists-page min-h-screen bg-tm-cream dark:bg-tm-dark-bg text-slate-900 dark:text-tm-dark-text">
    {!embedded && <NavBar />}
    <main data-update-safe-view={!form && !existing && !busy && !error || undefined} className="max-w-5xl mx-auto p-4 space-y-5">
      <header className="tm-checklists-title flex flex-wrap items-center justify-between gap-3"><h1 ref={heading} tabIndex={-1} className="text-2xl font-bold">{audit?.name || 'Manager Checklists'}</h1><Link to={audit && !form ? '/checklists' : '/checklist-compliance'} className="min-h-12 rounded border px-4 py-3 text-sm font-semibold">{audit && !form ? 'Back to Manager Checklists' : 'View Checklist Compliance'}</Link></header>
      {audit ? <p className="tm-checklists-notice rounded p-3">Choose your authorized location to start, resume, or review the official audit. A GM or AM completes one audit per site and period.</p>
        : <aside aria-label="Checklist announcement" className="flex items-start gap-3 rounded-lg border border-yellow-500 bg-yellow-300 p-4 font-bold text-slate-950 sm:p-5">
          <svg aria-hidden="true" className="h-6 w-6 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m3 11 18-5v12L3 14v-3zM7 15l2 5h3l-2-4" />
          </svg>
          <div className="space-y-1">
            <p className="text-lg">TM Ops is now the official source for checklists.</p>
            <p>ALL checklists are to be completed through TM Ops.</p>
          </div>
        </aside>}
      {error && <p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}
      {existing && <div className="border rounded p-3"><p>{existing.template_snapshot.name} · {existing.period_date} · {existing.status}
        {existing.status === 'submitted' && ' · ' + checklistTimestamp(existing.submitted_at, existing.template_snapshot.timezone)}</p><button disabled={busy} className="min-h-12 px-4 border rounded" onClick={() => open(null, existing)}>Reopen Existing Checklist</button></div>}
      {admin && !managerPreview && !form && !audit && <Link className="inline-flex min-h-11 items-center font-semibold underline" to="/checklists/messages">Recent checklist messages</Link>}
      {admin && !managerPreview && !form && !audit && <AuditApprovalQueue key={user.id} disabled={busy} onOpen={record => open(null, record)} />}
      {comments.failed && <p role="alert">Comment counts unavailable. Open a submission to check for comments.</p>}
      {form ? <ChecklistAccessForm backToChecklists previewReadOnly={managerPreview} key={form.id} initial={form} user={user} admin={admin} locationLabel={locations.find(location => location.id === form.location_id)?.site_code} locationName={locations.find(location => location.id === form.location_id)?.name} onSaved={saved => setRows(previous => [...previous.filter(row => row.id !== saved.id), saved])} onClose={closeChecklist} /> : <>
        <div className="tm-checklists-filters flex flex-wrap gap-4">
          <label>Location<select aria-label="Checklist location" disabled={busy} value={site} onChange={event => {
            if (audit) { setTemplates([]); setRows([]); setExisting(null); setError('') }
            setSite(event.target.value)
          }} className="block p-3 border rounded bg-white dark:bg-tm-dark-surface">
            {(audit || !scope.length) && <option value="">{scope.length ? 'Select location' : 'No eligible locations'}</option>}
            {scope.map(location => <option key={location.id} value={location.id}>{audit ? `${location.site_code} · ${location.name}` : location.site_code}</option>)}</select></label>
          {!audit && <>
            <label>Site-local checklist date<input aria-label="Checklist date" type="date" disabled={busy} value={date} max={today} onChange={e => setDate(e.target.value)} className="block p-3 border rounded bg-transparent" /></label>
          </>}
          <button disabled={busy || !selected || !date} className="min-h-12 px-4 border rounded" onClick={load}>Refresh</button>
        </div>
        {!audit && selected && <StoreQrCode key={selected.id} location={selected} disabled={managerPreview} />}
        {!audit && exception?.key === statusKey && exception.failed && <p role="alert">Special hours unavailable. Confirm exceptions with your administrator.</p>}
        {audit && busy && <p role="status">Loading audit…</p>}
        {!today && (!audit || selected) && <p role="alert">A valid site time zone is required before starting a checklist.</p>}
        {scope.length === 0 && !admin && <p>No assigned checklist locations are available.</p>}
        {today && date && (audit ? ['management'] : ['daily', 'weekly', 'management']).filter(cadence => cadence !== 'management' || selected?.exclude_from_reporting !== true).map(cadence => <div role="group" key={cadence} className="tm-checklist-group" data-cadence={cadence} aria-label={cadence === 'daily' ? 'Daily checklists' : cadence === 'weekly' ? 'Weekly checklists' : 'Management Audits'}>
          <div className="tm-checklist-group-heading font-brand font-bold">{cadence === 'daily' ? 'Daily checklists' : cadence === 'weekly' ? 'Weekly checklists' : 'Management Audits'}</div>
          {cadence === 'management' && !audit && <p className="px-4 pt-3 text-sm">A GM or AM submits one audit per site and period for Market Admin approval.</p>}
          <div className="tm-checklist-group-body">{templates.filter(template => cadence === 'management' ? auditKeys.includes(template.key) : template.cadence === cadence).flatMap(template => (cadence === 'weekly' ? weeklyPeriods.filter(period => period.recent !== false) : [{ period_date: checklistPeriod(template,date) }]).map(option => {
          const period = option.period_date
          const records = rows.filter(row => row.location_id === site)
          const occurrence = sharedStatus && siteStatus?.key === statusKey
            ? siteStatus.occurrences.find(row => row.template_key === template.key && row.period_date === period)
            : undefined
          const management = auditKeys.includes(template.key)
          const saved = currentAudit(records.filter(row => row.template_key === template.key && row.period_date === period))
          // Another account may have replaced this account's rejected audit.
          const record = saved?.audit_approval?.status === 'rejected' && occurrence && occurrence.approval_status !== 'rejected' ? undefined : saved
          const statusUnavailable = sharedStatus && (siteStatus?.key !== statusKey || (management && !siteStatus?.managementAudits))
          const displayStatus = occurrence?.status || record?.status
          const submittedAt = occurrence?.submitted_at ?? record?.submitted_at
          const zone = occurrence?.timezone || record?.template_snapshot?.timezone || selected?.timezone
          const approval = occurrence?.approval_status || record?.audit_approval?.status
          const rejected = displayStatus === 'submitted' && approval === 'rejected'
          const reason = occurrence?.rejection_reason || record?.audit_approval?.reason
          const hours = cadence === 'daily' && exception?.key === statusKey && exception.hours
          const excused = hours && (hours.closed || (template.key === 'midday' && hours.close < '15:00'))
          const statusText = statusUnavailable ? (busy ? 'Checking status…' : 'Status unavailable')
            : displayStatus === 'submitted' && approval === 'pending' ? 'Pending approval'
            : displayStatus === 'submitted' && approval === 'approved' ? 'Approved'
            : rejected ? 'Rejected'
            : displayStatus === 'submitted' ? 'Submitted' : displayStatus === 'discarding' ? 'Discarding draft'
            : displayStatus === 'draft' ? 'Draft' : 'Available'
          return scope.some(location => location.id === site) && <section key={`${template.key}:${period}`} className="tm-checklist-card p-4 flex flex-wrap gap-4 justify-between items-center" data-status={statusUnavailable ? 'unknown' : displayStatus || 'available'}>
            <div className="tm-checklist-card-copy"><h2 className="font-bold">{template.name}</h2>{comments.counts?.[record?.id] && <CommentBadge count={comments.counts[record.id]} />}<p className="tm-checklist-card-meta"><span className="tm-checklist-status">{statusText}</span> · {auditKeys.includes(template.key) ? `${template.cadence === 'monthly' ? 'Monthly' : 'Quarterly'} · ` : ''}{period}{record?.is_pilot ? ' · Historical pilot' : ''}</p>
              {displayStatus === 'submitted' && <p className="text-sm">Submitted {checklistTimestamp(submittedAt, zone)}</p>}
              {excused ? <span className="block text-sm">Excused · {hours.closed ? 'Closed' : 'Early close at ' + hours.close}</span> : <ChecklistDailyDue task={template.key} date={period} zone={zone} submittedAt={displayStatus === 'submitted' ? submittedAt : undefined} openingDue={hours ? hours.openingDue : undefined} />}{cadence === 'weekly' && <><p className="text-sm">{option.previous ? 'Previous reporting week' : 'Selected reporting week'} · {period}–{option.period_end}</p><ChecklistWeeklyDue timing={option.checklists?.[template.key] || option.weekly_timing} timezone={selected?.timezone} /></>}</div>
            {rejected ? <div className="w-full space-y-2">
              <p className="break-words text-sm">{reason && <><strong>Reason: </strong>{reason} </>}Start a new audit, or the person who submitted this one can correct it.</p>
              <div className="flex flex-wrap gap-2">
                <button disabled={busy || date > today || statusUnavailable} className="tm-checklist-action min-h-12 px-5 rounded border" onClick={() => open(template, undefined, period)}>Start new audit</button>
                {record && <button disabled={busy} className="min-h-12 px-5 rounded border" onClick={() => open(template, record, period)}>View rejected audit</button>}
              </div>
            </div> : sharedStatus && displayStatus && !record ? <p className="text-sm">
              {displayStatus === 'submitted' ? (approval === 'pending' ? 'Submitted for review. No duplicate audit is needed.' : 'Completed for this location') : management ? 'An audit is already in progress. Continue from the original account or store QR, or coordinate with your AM.' : 'Continue from the original account or store QR.'}
            </p> : <button disabled={busy || date > today || statusUnavailable} className="tm-checklist-action min-h-12 px-5 rounded border" onClick={() => open(template, record, period)}>{displayStatus === 'submitted' ? 'View submission' : displayStatus === 'discarding' ? 'Finish discarding draft' : record ? 'Resume draft' : management ? 'Start audit' : 'Start checklist'}</button>}
          </section>
        }))}</div></div>)}
        {!audit && site && <ChecklistOpenWork key={site} locationId={site} onOpen={record => open(null, record)} disabled={busy} />}
        {!audit && <>
          <h2 className="tm-checklist-review-heading font-bold text-lg">Checklist submission review</h2>
          <p>Existing records for the selected period, including available weekly carryover. New-policy weekly due dates are shown above; earlier periods retain their original behavior.</p>
          <ChecklistSubmissionReview counts={comments.counts} key={`operational:${site}:${date}:${user.id}:${managerPreview}`} label="Operational checklist submissions" records={rows.filter(record => displayOrder.includes(record.template_key) && (admin || (record.location_id === site && record.status === 'submitted')))} locations={locations} busy={busy} onOpen={record => open(null, record)} />
          {auditReviewRows.length > 0 && <section aria-label="Management audit submission review">
            <h2 className="tm-checklist-review-heading font-bold text-lg">Management audit submission review</h2>
            <p>Saved audits for the selected calendar month and quarter.</p>
            <ChecklistSubmissionReview counts={comments.counts} key={`audits:${site}:${date}:${user.id}:${managerPreview}`} label="Management audit submissions" showAuditScores records={auditReviewRows} locations={locations} busy={busy} onOpen={record => open(null, record)} />
          </section>}
          {admin && !managerPreview && <Link to={`/admin?${new URLSearchParams({ category: 'checklists', ...(site ? { site } : {}) })}`}
            className="inline-flex min-h-11 items-center rounded-lg border px-4 font-semibold">Manage checklist configuration</Link>}
        </>}
      </>}
    </main>
  </div>
}
