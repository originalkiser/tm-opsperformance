import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { downloadChecklistEvidence } from '../utils/checklistEvidence'
import { withViewWrite } from '../utils/managerViewPolicy'

const reasons = {
  incorrect: 'Incorrect photo', quality: 'Poor photo quality', condition: 'Condition unacceptable',
  repeated: 'Repeated or outdated photo', other: 'Other',
}
const control = 'min-h-11 rounded border border-slate-400 px-2 py-1 text-sm disabled:opacity-50'

async function setFlag(id, reason, notes, addressed = null) {
  await withViewWrite(async () => {
    const { error } = await supabase.rpc('set_friday_photo_flag', {
      p_attachment: id, p_reason: reason, p_notes: notes, p_addressed: addressed,
    })
    if (error) throw new Error('The photo flag could not be saved. Verify your review access and retry.')
  })
}

export function FlagChecklistPhoto({ file, templateKey }) {
  const daily = ['opening', 'midday', 'closing'].includes(templateKey)
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [savedFlag, setSavedFlag] = useState({ reason: '', notes: '' })
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  return <details data-update-block={busy || savedFlag.reason !== reason || savedFlag.notes !== notes || undefined} className="rounded border p-2">
    <summary className="cursor-pointer font-semibold text-tm-blue dark:text-tm-teal">Flag for meeting review</summary>
    <div className="grid gap-2">
      <label>Flag reason <select className={control} value={reason} onChange={e => setReason(e.target.value)}>
        <option value="">Select a reason</option>
        {Object.entries(reasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Coaching notes <textarea className={control + ' block w-full'} maxLength={1500}
        value={notes} onChange={event => setNotes(event.target.value)} /></label>
      <button type="button" className={control} disabled={!reason || busy} onClick={async () => {
        setBusy(true); setStatus('')
        try {
          await setFlag(file.id, reason, notes)
          setSavedFlag({ reason, notes })
          setStatus(daily ? 'Flag saved for the next Market meeting only.' : 'Flag saved for market and GM meeting review.')
        }
        catch (error) { setStatus(error.message) } finally { setBusy(false) }
      }}>Save photo flag</button>
      {status && <p role="status">{status}</p>}
    </div>
  </details>
}

export function photoFlagSummary(row) {
  return [
    '## ' + row.location_name + ' · ' + row.period_date,
    'Checklist: ' + row.template_key + ' · ' + row.question,
    'Reason: ' + reasons[row.reason] + ' · ' + (row.addressed_at ? 'Addressed' : 'Outstanding'),
    'Reviewer: ' + (row.reviewer_name || 'Unavailable') + ' · Flagged ' + row.flagged_at,
    row.notes?.trim(),
  ].filter(Boolean).join('\n')
}

export default function FridayPhotoReview({ market, range, userId, selected, toggle, locked, openSubmission }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState('')
  const request = useRef(null)
  const included = selected.map(block => block.photoFlag).sort().join(',')
  const { start, end } = range
  useEffect(() => {
    let active = true
    setRows(null); setError(''); setPreview('')
    if (!market || !start || !end || (locked && !included)) return
    supabase.rpc('friday_photo_flags', {
      p_market: market, p_start: start, p_end: end, p_included: included ? included.split(',') : [],
    }).then(result => {
      if (!active) return
      if (result.error) setError('Flagged checklist photos could not be loaded.')
      else setRows(result.data ?? [])
    }).catch(() => { if (active) setError('Flagged checklist photos could not be loaded.') })
    return () => { active = false; request.current?.abort() }
  }, [market, start, end, included, locked, refresh, userId])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  // Review queues are live. Explicitly included summaries belong to the saved meeting.
  const chosen = new Set(selected.map(block => block.photoFlag))
  const visible = (rows ?? []).filter(row => locked ? chosen.has(row.evidence_id) : !row.addressed_at)
  const retained = locked ? [] : (rows ?? []).filter(row => row.addressed_at && chosen.has(row.evidence_id))

  async function show(row) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setError(''); setPreview('')
    try {
      const blob = await downloadChecklistEvidence(supabase, { id: row.evidence_id, object_path: row.object_path }, userId, controller.signal)
      if (!controller.signal.aborted) setPreview(URL.createObjectURL(blob))
    } catch {
      if (!controller.signal.aborted) setError('The original checklist evidence is unavailable to this account.')
    }
  }

  return <div className="space-y-3">
    {error && <p role="alert">{error}</p>}
    {!locked && !error && !visible.length && <p role="status" className="text-sm">
      {rows ? 'No outstanding checklist photos for this market.' : 'Loading flags…'}
    </p>}
    {retained.length > 0 && <details className="text-sm">
      <summary className="cursor-pointer">Previously included summaries ({retained.length}) · Still in this draft</summary>
      {retained.map(row => <div key={row.evidence_id} className="flex flex-wrap items-center gap-2">
        <span>{row.location_name} · {row.period_date} · {row.question}</span>
        <button type="button" className={control} onClick={() => toggle(row, false)}>Remove summary</button>
      </div>)}
    </details>}
    {visible.map(row => <article className="space-y-2 rounded border p-3 text-sm" key={row.evidence_id}>
      {locked ? <strong>{row.location_name} · {row.period_date}</strong> :
        <p className="whitespace-pre-wrap">{photoFlagSummary(row).replace(/^## /, '')}</p>}
      <div className="flex flex-wrap gap-2">
        {!locked && <label className="flex items-center gap-1">
          <input type="checkbox" checked={selected.some(block => block.photoFlag === row.evidence_id)}
            onChange={event => toggle(row, event.target.checked)} /> Include in this meeting
        </label>}
        <button type="button" className={control} onClick={() => { void show(row) }}>View original photo</button>
        <button type="button" className={control} onClick={() => openSubmission(row.submission_id, row.location_name)}>Open original submission</button>
        {!locked && <button type="button" className={control} disabled={busy} onClick={async () => {
          setBusy(true)
          try { await setFlag(row.evidence_id, null, null, true); setRefresh(value => value + 1) }
          catch (failure) { setError(failure.message) } finally { setBusy(false) }
        }}>Mark addressed</button>}
      </div>
    </article>)}
    {preview && <figure className="space-y-2 rounded border p-3">
      <img src={preview} alt="Original checklist photo" className="max-h-[65vh] max-w-full object-contain" />
      <button type="button" className={control} onClick={() => setPreview('')}>Close photo</button>
    </figure>}
  </div>
}
