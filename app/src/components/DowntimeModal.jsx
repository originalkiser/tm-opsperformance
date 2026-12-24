import { siteInstant, siteStamp } from '../utils/siteClock'
import useEntryDraft from '../hooks/useEntryDraft'
import EntryDraftNotice from './EntryDraftNotice'
import { useState } from 'react'

const DOWNTIME_TYPES = ['Planned', 'Unplanned', 'Weather', 'Utility', 'IT', 'Other']

function Field({ label, hint, children, required }) {
  return (
    <div>
      <label className="block text-xs font-brand font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide mb-1">
        {label}{required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
      {hint && <p className="text-[11px] text-gray-400 dark:text-tm-dark-muted font-brand mt-1 italic">{hint}</p>}
    </div>
  )
}

function inputCls(accent = 'teal') {
  const ring = accent === 'red' ? 'focus:ring-red-400' : 'focus:ring-tm-teal'
  return `border border-gray-300 dark:border-tm-dark-border rounded-lg px-3 py-2 text-sm bg-white dark:bg-tm-dark-surface text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-2 ${ring} w-full font-brand`
}

const SCOPE_OPTIONS = ['Site', 'Lane', 'Vacuum']

export default function DowntimeModal({ suggestedStart, account, site, date, siteZone, mode, reasons = [], activeDowntime, onStart, onEnd, onCancel, onClose }) {
  const [opened] = useState(() => siteStamp(new Date(),siteZone))
  const recovery = useEntryDraft('downtime-' + mode, account, site, activeDowntime?.id || date, {
    entryDate: '', startTime: '', endTime: '', scope: '', downtimeType: '', reason: '', details: '',
    resolutionNotes: '', correctiveActionNeeded: '', correctiveAction: '',
  }, true)
  const { scope, downtimeType, reason, details, resolutionNotes, correctiveAction } = recovery.value
  const startTime = recovery.value.startTime || (mode === 'start' && suggestedStart) || opened.slice(11)
  const endTime = recovery.value.endTime || opened.slice(11)
  const entryDate = recovery.value.entryDate || (mode==='start' ? date : opened.slice(0,10))
  const correctiveActionNeeded = recovery.value.correctiveActionNeeded === '' ? null : recovery.value.correctiveActionNeeded === 'true'
  const change = (key, value) => recovery.change({ ...recovery.value, entryDate, startTime, endTime, [key]: value })
  async function commit(operation) {
    try {
      if (await operation() === false) throw new Error()
      recovery.clear()
    } catch { setError('Downtime change not confirmed. Check the current status before retrying.') }
    finally { setSaving(false) }
  }

  const [cancelConfirm, setCancelConfirm] = useState(false)
  const [saving,        setSaving]        = useState(false)
  const [error,         setError]         = useState('')

  const downReasons = reasons.filter(r => r.type === 'reason' && r.is_active)

  const handleStart = async () => {
    if (!scope)        { setError('Please select what is down (Site, Lane, or Vacuum).'); return }
    if (!downtimeType) { setError('Please select a type of downtime.'); return }
    if (!reason)       { setError('Please select a reason.'); return }
    let started
    try { started=siteInstant(entryDate+'T'+startTime,siteZone) }
    catch (e) { setError(e.message); return }
    setSaving(true); setError('')
    await commit(() => onStart({
      started_at:    started,
      scope,
      downtime_type: downtimeType,
      reason,
      details:       details || null,
    }))
  }

  const handleEnd = async () => {
    let ended
    try { ended=siteInstant(entryDate+'T'+endTime,siteZone) }
    catch (e) { setError(e.message); return }
    if (Date.parse(ended)<=Date.parse(activeDowntime.started_at)) {
      setError('End must be after start. For overnight downtime, check the end date.'); return
    }
    setSaving(true); setError('')
    await commit(() => onEnd({
      ended_at:                  ended,
      resolution_notes:          resolutionNotes          || null,
      corrective_action_needed:  correctiveActionNeeded   ?? null,
      corrective_action:         correctiveActionNeeded ? (correctiveAction || null) : null,
    }))
  }

  const handleCancel = async () => {
    setSaving(true)
    await commit(onCancel)
  }

  const activeStart = activeDowntime
    ? new Date(activeDowntime.started_at).toLocaleString('en-US', { timeZone:siteZone,month:'short',day:'numeric',hour: 'numeric', minute: '2-digit' })
    : null

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />

      <div className="relative max-w-md w-full mx-4 bg-white dark:bg-tm-dark-card rounded-2xl shadow-2xl z-10 overflow-hidden flex flex-col max-h-[90vh]">

        {/* Header */}
        <div className={`px-5 py-4 shrink-0 ${mode === 'start' ? 'bg-red-600' : 'bg-tm-navy dark:bg-tm-dark-nav'} text-white`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <svg viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5 shrink-0">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clipRule="evenodd"/>
              </svg>
              <span className="font-brand font-bold text-sm tracking-wide">
                {mode === 'start' ? 'Log Site Downtime' : 'End Site Downtime'}
              </span>
            </div>
            <button onClick={onClose} className="text-white/70 hover:text-white text-2xl leading-none transition-colors ml-3">×</button>
          </div>
        </div>

        {/* Scrollable body */}
        <fieldset disabled={saving} className="overflow-y-auto flex-1 p-5 space-y-4">
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          {recovery.info && <EntryDraftNotice info={recovery.info} saving={saving} />}

          {mode === 'start' ? (
            <>
              {/* 1. Start Time */}
              <Field label="Downtime Start Date" required>
                <input type="date" aria-label="Downtime Start Date" value={entryDate} onChange={e=>change('entryDate',e.target.value)} className={inputCls()} />
              </Field>
              <Field label="Downtime Start Time" required hint={'Location time · '+siteZone}>
                <input type="time" value={startTime} onChange={e => change('startTime', e.target.value)} className={inputCls('red')} />
              </Field>

              {/* 2. Site, Lane, or Vacuum Down? */}
              <Field label="Site, Lane, or Vacuum Down?" required>
                <div className="grid grid-cols-3 gap-2">
                  {SCOPE_OPTIONS.map(s => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => { change('scope', s); setError('') }}
                      className={`px-3 py-2 rounded-lg border text-xs font-brand font-semibold transition-colors ${
                        scope === s
                          ? 'bg-red-600 border-red-600 text-white'
                          : 'border-gray-300 dark:border-tm-dark-border text-gray-600 dark:text-tm-dark-muted hover:border-red-400 hover:text-red-600'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                {scope && scope !== 'Site' && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 font-brand mt-1">
                    {scope} downtime — site remains partially operational.
                  </p>
                )}
              </Field>

              {/* 3. Type of Downtime */}
              <Field label="Type of Downtime" required>
                <div className="grid grid-cols-3 gap-2">
                  {DOWNTIME_TYPES.map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => { change('downtimeType', t); setError('') }}
                      className={`px-3 py-2 rounded-lg border text-xs font-brand font-semibold transition-colors ${
                        downtimeType === t
                          ? 'bg-red-600 border-red-600 text-white'
                          : 'border-gray-300 dark:border-tm-dark-border text-gray-600 dark:text-tm-dark-muted hover:border-red-400 hover:text-red-600'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </Field>

              {/* 3. Reason */}
              <Field label="Reason for Downtime" required>
                <select value={reason} onChange={e => { change('reason', e.target.value); setError('') }} className={inputCls('red')}>
                  <option value="">Select a reason…</option>
                  {downReasons.map(r => <option key={r.id} value={r.label}>{r.label}</option>)}
                  {!downReasons.length && <option disabled>No reasons configured — add in Admin › Downtime</option>}
                </select>
              </Field>

              {/* 4. Details */}
              <Field label="Details" hint="The problem.">
                <textarea
                  rows={3}
                  value={details}
                  onChange={e => change('details', e.target.value)}
                  placeholder="Describe what's happening…"
                  className={inputCls('red') + ' resize-none'}
                />
              </Field>



              <button
                onClick={handleStart}
                disabled={saving}
                className="w-full py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-brand font-bold text-sm tracking-wide transition-colors disabled:opacity-50"
              >
                {saving ? 'Starting…' : 'Start Downtime'}
              </button>
            </>
          ) : (
            <>
              {/* Active downtime summary */}
              {activeDowntime && (
                <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-3 text-xs font-brand space-y-0.5">
                  <div className="font-bold text-[10px] uppercase tracking-wide text-red-500 dark:text-red-400 mb-1">Active Downtime</div>
                  <div className="flex gap-4 flex-wrap text-gray-600 dark:text-tm-dark-text">
                    <span>Started: {activeStart}</span>
                    {activeDowntime.scope         && <span>Scope: {activeDowntime.scope}</span>}
                    {activeDowntime.downtime_type && <span>Type: {activeDowntime.downtime_type}</span>}
                  </div>
                  {activeDowntime.reason  && <div className="text-gray-500 dark:text-tm-dark-muted">Reason: {activeDowntime.reason}</div>}
                  {activeDowntime.details && <div className="text-gray-500 dark:text-tm-dark-muted">Details: {activeDowntime.details}</div>}
                </div>
              )}

              {/* 5. End Time */}
              <Field label="Downtime End Date" required>
                <input type="date" aria-label="Downtime End Date" value={entryDate} onChange={e=>change('entryDate',e.target.value)} className={inputCls()} />
              </Field>
              <Field label="Downtime End Time" required hint={'Location time · '+siteZone}>
                <input type="time" value={endTime} onChange={e => change('endTime', e.target.value)} className={inputCls()} />
              </Field>

              {/* 6. Resolution */}
              <Field label="Resolution">
                <textarea
                  rows={3}
                  value={resolutionNotes}
                  onChange={e => change('resolutionNotes', e.target.value)}
                  placeholder="Describe what resolved the issue…"
                  className={inputCls() + ' resize-none'}
                />
                <p className="text-[11px] text-gray-400 dark:text-tm-dark-muted font-brand mt-1 italic">The fix.</p>
              </Field>

              {/* 7. Corrective Action Needed */}
              <Field label="Corrective Action Needed?">
                <div className="flex gap-4">
                  {[{ label: 'Yes', value: true }, { label: 'No', value: false }].map(opt => (
                    <label key={opt.label} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="corrective_action_needed"
                        checked={correctiveActionNeeded === opt.value}
                        onChange={() => change('correctiveActionNeeded', String(opt.value))}
                        className="accent-tm-teal w-4 h-4"
                      />
                      <span className="text-sm font-brand text-gray-700 dark:text-tm-dark-text">{opt.label}</span>
                    </label>
                  ))}
                </div>
              </Field>

              {/* 8. Corrective Action (conditional) */}
              {correctiveActionNeeded === true && (
                <Field label="Corrective Action" hint="How to prevent this from being a recurring issue.">
                  <textarea
                    rows={3}
                    value={correctiveAction}
                    onChange={e => change('correctiveAction', e.target.value)}
                    placeholder="Describe the corrective action…"
                    className={inputCls() + ' resize-none'}
                    autoFocus
                  />
                </Field>
              )}

              {/* Save Downtime */}
              <button
                onClick={handleEnd}
                disabled={saving}
                style={{ boxShadow: saving ? 'none' : '0 0 22px 6px rgba(20,184,166,0.45)' }}
                className="w-full py-3 rounded-xl bg-tm-teal hover:brightness-110 text-tm-navy font-brand font-bold text-sm tracking-wide transition-all disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save Downtime'}
              </button>

              {/* Danger Zone */}
              <div className="border border-red-200 dark:border-red-900 rounded-xl p-4 bg-red-50/60 dark:bg-red-900/10">
                <div className="text-[10px] font-brand font-bold text-red-600 dark:text-red-400 uppercase tracking-wide mb-2">Danger Zone</div>
                {cancelConfirm ? (
                  <>
                    <p className="text-xs text-red-600 dark:text-red-400 font-brand mb-3 leading-relaxed">
                      This will cancel the downtime. It will <strong>NOT</strong> be logged as resolved downtime.
                      The cancellation is recorded but the site will return to normal status immediately.
                    </p>
                    <div className="flex gap-2">
                      <button
                        onClick={handleCancel}
                        disabled={saving}
                        className="flex-1 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-brand font-bold text-xs transition-colors disabled:opacity-50"
                      >
                        {saving ? '…' : 'Yes, Cancel Downtime'}
                      </button>
                      <button
                        onClick={() => setCancelConfirm(false)}
                        className="px-4 py-2 rounded-lg border border-gray-200 dark:border-tm-dark-border text-gray-500 dark:text-tm-dark-muted font-brand text-xs hover:bg-gray-50 dark:hover:bg-tm-dark-surface transition-colors"
                      >
                        Nevermind
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    onClick={() => setCancelConfirm(true)}
                    className="text-xs font-brand text-red-500 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 underline transition-colors"
                  >
                    Cancel downtime without logging it
                  </button>
                )}
              </div>
            </>
          )}
        </fieldset>
      </div>
    </div>
  )
}
