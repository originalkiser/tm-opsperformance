import ChecklistDailyDue from '../components/ChecklistDailyDue'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import ChecklistForm from '../components/ChecklistForm'
import ChecklistWeeklyDue from '../components/ChecklistWeeklyDue'
import { validateWeeklyPeriods } from '../utils/checklistWeekly'
import { supabase, supabasePublicKey } from '../lib/supabase'
import { takeGuestAccess, clearGuestAccess, createChecklistTransport, findChecklistOccurrence } from '../utils/checklistAccess'
import { currentAudit } from '../utils/managementAudits'
import { checklistPeriod, localChecklistDate, checklistTimestamp } from '../utils/checklistRules'
import '../styles/boldPages.css'

const order = ['opening', 'midday', 'closing', 'weekly', 'weekly_pm', 'monthly_site_assessment', 'quarterly_safety_audit']
const groups = [
  { id: 'daily', title: 'Daily checklists', cadences: ['daily'] },
  { id: 'weekly', title: 'Weekly checklists', cadences: ['weekly'] },
  { id: 'management', title: 'Management Audits', cadences: ['monthly', 'quarterly'] },
]
const statusText = record => record?.status === 'submitted' && record.audit_approval?.status === 'pending' ? 'Submitted · Pending approval'
  : record?.status === 'submitted' && record.audit_approval?.status === 'approved' ? 'Approved'
  : record?.status === 'submitted' && record.audit_approval?.status === 'rejected' ? 'Rejected' : record?.status || 'Available'
export default function GuestChecklists() {
  const route = useLocation()
  const [olderWeek, setOlderWeek] = useState('')
  const [context, setContext] = useState(null), [form, setForm] = useState(null)
  const [existing, setExisting] = useState(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const canResume = useRef(false)
  const transport = useRef(null), generation = useRef(0), alive = useRef(true), working = useRef(false)
  useEffect(() => {
    alive.current = true; generation.current++; working.current = false
    transport.current = null; setContext(null); setOlderWeek(''); setForm(null); setExisting(null); setError(''); setBusy(false)
    try {
      const access = takeGuestAccess(window.location, window.history, sessionStorage)
      canResume.current = !access || takeGuestAccess({ hash: '' }, window.history, sessionStorage)?.recoveryKey === access.recoveryKey
      if (!access) setError('Scan your store’s checklist QR code to continue. No account login is needed.')
      else { transport.current = createChecklistTransport(supabase, supabasePublicKey, access); load() }
    } catch (error) { setError(error.message) }
    return () => { alive.current = false; generation.current++ }
  }, [route.search])
  async function load(more = false) {
    if (!transport.current || working.current) return
    working.current = true; setBusy(true); setError(''); setExisting(null)
    const current = ++generation.current
    try {
      const result = await transport.current.request('context', more ? { offset: context.next_offset } : {})
      if (!alive.current || current !== generation.current) return
      if (!result.location?.id || !Array.isArray(result.templates) || !Array.isArray(result.submissions)) throw new Error('Store checklist state was not confirmed. Scan the code again.')
      result.weekly_periods = validateWeeklyPeriods(result.weekly_periods)
      setContext(previous => ({ ...result, submissions: more ? [...new Map([...(previous?.submissions || []), ...result.submissions].map(row => [row.id, row])).values()] : result.submissions }))
    } catch (error) {
      if (alive.current && current === generation.current) { setError(error.message); if (error.status === 401 || error.status === 403) { clearGuestAccess(sessionStorage); setContext(null); setForm(null) } }
    } finally { if (current === generation.current) { working.current = false; if (alive.current) setBusy(false) } }
  }
  async function open(template, record, periodOverride) {
    if (working.current || !transport.current) return
    working.current = true; setBusy(true); setError(''); setExisting(null)
    const current = generation.current, accessTransport = transport.current
    let periodDate
    try {
      // Bind creation and duplicate recovery to the same displayed occurrence.
      // The server permits current periods and eligible new-policy weekly late starts.
      if (!record) periodDate = periodOverride || checklistPeriod(template, localChecklistDate(context.location.timezone, new Date(context.server_now)))
      const result = record ? await accessTransport.load(record.id) : await accessTransport.start({ template_key: template.key, period_date: periodDate })
      if (alive.current && current === generation.current) setForm(result)
    } catch (error) {
      if (!alive.current || current !== generation.current) return
      if (!record && error.status === 409) {
        try {
          const existing = await findChecklistOccurrence(accessTransport, { templateKey: template.key, periodDate })
          if (alive.current && current === generation.current) {
            setExisting(existing)
            setError(existing ? 'This checklist already exists for this reporting period. Reopen the saved checklist to continue or view its submission.' : 'This checklist already exists, but it is not available to reopen here. Refresh the list to check your current access.')
          }
        } catch (lookupError) { if (alive.current && current === generation.current) setError(`${lookupError.message} The existing checklist could not be confirmed. Refresh before continuing.`) }
      } else if (alive.current && current === generation.current) setError(`${error.message} Nothing was retried automatically. Refresh to confirm the saved state.`)
    }
    finally { if (current === generation.current) { working.current = false; if (alive.current) setBusy(false) } }
  }
  let today = ''
  try { if (context) today = localChecklistDate(context.location.timezone, new Date(context.server_now)) } catch { /* Invalid server/site dates block starts. */ }
  // Rejected audits stay open to redo after their month or quarter ends.
  const redo = context?.redo_audits || []
  const drafts = context?.submissions.filter(row => row.status === 'draft' || row.working_copy_id) || []
  return <div className="tm-bold-page tm-checklists-page min-h-screen bg-tm-cream dark:bg-tm-dark-bg text-slate-900 dark:text-tm-dark-text">
    <main data-update-safe-view={!busy && !form || undefined} data-update-block={busy || (!!context && !canResume.current) || undefined} className="max-w-5xl mx-auto p-4 space-y-5">
      <header className="tm-checklists-title"><h1 className="text-2xl font-bold">Store Checklists</h1><p>{context ? `${context.location.site_code} · ${context.location.name || ''}` : 'Secure store QR access'}</p></header>
      <p className="tm-checklists-notice rounded p-3">No login needed. Anyone with this store’s QR can continue its checklists. Names are self-reported. Internet connection required. MonitorQA remains official.</p>
      {error && <p role="alert" className="border border-red-500 rounded p-3 text-red-700 dark:text-red-300">{error}</p>}
      {existing && <div className="border rounded p-3"><p>{existing.template_snapshot.name} · {existing.period_date} · {existing.status}
        {existing.status === 'submitted' && ' · ' + checklistTimestamp(existing.submitted_at, existing.template_snapshot.timezone)}</p><button disabled={busy} className="min-h-12 px-4 border rounded" onClick={() => open(null, existing)}>Reopen Existing Checklist</button></div>}
      {busy && <p role="status">Loading checklist…</p>}
      {form ? <ChecklistForm key={`${form.row.id}:${form.row.working_copy_id || 'original'}`} initial={form.row} initialCapabilities={form.capabilities} initialEvidence={form.evidence} transport={transport.current} locationLabel={context?.location.site_code} locationName={context?.location.name} onSaved={row => setContext(previous => ({ ...previous, submissions: [...previous.submissions.filter(item => item.id !== row.id), row] }))} onClose={() => { setForm(null); load() }} /> : context && <>
        <div className="flex flex-wrap gap-3 items-center"><p>Store-local date: {today || 'Unavailable'}</p><button disabled={busy} className="min-h-12 px-4 border rounded" onClick={() => load()}>Refresh</button></div>
        {context.weekly_periods.some(period => period.older) && <label className="block">Older reporting week (late submission allowed)<select aria-label="Older reporting week" className="block min-h-12 border rounded p-2 bg-white dark:bg-tm-dark-surface" value={olderWeek} onChange={event => setOlderWeek(event.target.value)}><option value="">Current and previous weeks</option>{context.weekly_periods.filter(period => period.older).map(period => <option key={period.period_date} value={period.period_date}>{period.period_date}–{period.period_end}</option>)}</select></label>}
        {/* The server omits audit templates for stores excluded from reporting. */}
        {groups.filter(group => context.templates.some(template => group.cadences.includes(template.cadence))).map(({ id: cadence, title, cadences }) => <section key={cadence} className="tm-checklist-group" data-cadence={cadence}>
          <h2 className="tm-checklist-group-heading font-bold">{title}</h2>
          {cadence === 'management' && <p className="px-4 py-3 text-sm">For the GM or AM. One audit per store and period, sent to the Market Admin for approval.</p>}
          <div className="tm-checklist-group-body">{[...context.templates].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)).filter(template => cadences.includes(template.cadence)).flatMap(template => (cadence === 'weekly' ? context.weekly_periods.filter(period => period.recent !== false || period.period_date === olderWeek) : [...new Set([today ? checklistPeriod(template,today) : '', ...redo.filter(item => item.template_key === template.key).map(item => item.period_date)])].map(period_date => ({ period_date }))).map(option => {
            const period = option.period_date
            const record = currentAudit(context.submissions.filter(row => row.template_key === template.key && row.period_date === period))
            // The rejected audit may belong to an account, so the QR sees only its period and reason.
            const redoItem = redo.find(item => item.template_key === template.key && item.period_date === period)
            const rejected = record ? record.status === 'submitted' && record.audit_approval?.status === 'rejected' : !!redoItem
            const reason = record?.audit_approval?.reason || redoItem?.reason
            return <article key={`${template.key}:${period}`} className="tm-checklist-card p-4 flex flex-wrap justify-between items-center gap-3"><div><h3 className="font-bold">{template.name}</h3><p>{cadence === 'management' ? `${template.cadence === 'monthly' ? 'Monthly' : 'Quarterly'} · ` : ''}{period} · {rejected && !record ? 'Rejected' : statusText(record)}</p>
              {record?.status === 'submitted' && <p className="text-sm">Submitted {checklistTimestamp(record.submitted_at, record.template_snapshot?.timezone || context.location.timezone)}</p>}
              <ChecklistDailyDue task={template.key} date={period} zone={record?.template_snapshot?.timezone || context.location.timezone} submittedAt={record?.status === 'submitted' ? record.submitted_at : undefined} openingDue={period === today ? context.opening_due : undefined} />{cadence === 'weekly' && <><p>{option.older ? 'Older reporting week' : option.previous ? 'Previous reporting week' : 'Current reporting week'} · {period}–{option.period_end}</p>{option.legacy_carryover && <p>Earlier reporting week · original rules apply</p>}<ChecklistWeeklyDue timing={record?.weekly_timing || option.weekly_timing} timezone={context.location.timezone} /></>}{rejected && <p className="break-words text-sm">{reason && <><strong>Reason: </strong>{reason} </>}{record ? 'Start a new audit, or correct this one.' : 'Start a new audit.'}</p>}</div>{rejected && record && !record.working_copy_id && <button disabled={busy || !today} className="tm-checklist-action min-h-12 px-4 border rounded" onClick={() => open(template, undefined, period)}>Start new audit</button>}<button disabled={busy || !today || record?.status === 'discarding' || (option.legacy_carryover && !record)} className="tm-checklist-action min-h-12 px-4 border rounded" onClick={() => open(template, record, period)}>{record?.working_copy_id ? 'Resume correction' : rejected ? (record ? 'View rejected audit' : 'Start new audit') : record?.status === 'submitted' ? 'View submission' : record?.status === 'draft' ? 'Resume draft' : record?.status === 'discarding' ? 'Admin cleanup pending' : option.legacy_carryover ? 'No saved draft for this earlier week' : cadence === 'management' ? 'Start audit' : 'Start checklist'}</button></article>
          }))}</div>
        </section>)}
        <section className="space-y-3"><h2 className="font-bold text-xl">Unfinished checklists</h2><p>Saved drafts keep their original day or week and can continue on later days.</p>
          {drafts.length ? <ul className="space-y-2">{drafts.map(row => <li key={row.id} className="border rounded p-3 flex flex-wrap justify-between items-center gap-2"><span>{row.template_snapshot.name} · {row.period_date}{row.status === 'submitted' && ' · Submitted ' + checklistTimestamp(row.submitted_at, row.template_snapshot.timezone)}{row.working_copy_id ? ' · Correction' : ''}<ChecklistWeeklyDue timing={row.weekly_timing} timezone={row.template_snapshot.timezone} /></span><button disabled={busy} className="min-h-11 px-3 border rounded" onClick={() => open(null, row)}>Continue</button></li>)}</ul> : <p>No unfinished checklists.</p>}
          {context.has_more && <button disabled={busy} className="min-h-12 px-4 border rounded" onClick={() => load(true)}>Load more saved checklists</button>}
        </section>
      </>}
    </main>
  </div>
}
