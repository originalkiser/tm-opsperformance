import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { withViewWrite } from '../utils/managerViewPolicy'
import { checklistTimestamp } from '../utils/checklistRules'
import ChecklistCamera from './ChecklistCamera'

const PHOTO_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

export function useAuditAnswerRevisions(row, enabled) {
  const [state, setState] = useState({ canRevise: false, revisions: [] })
  const [tick, setTick] = useState(0)
  const reload = () => setTick(n => n + 1)

  useEffect(() => {
    let active = true
    if (!enabled || row.template_key !== 'monthly_site_assessment' || row.status !== 'submitted') {
      setState({ canRevise: false, revisions: [] })
      return () => { active = false }
    }
    supabase.rpc('monthly_audit_answer_revisions', { p_submission: row.id }).then(({ data, error }) => {
      if (!active || error || !data) return
      setState({
        canRevise: data.can_revise === true,
        revisions: Array.isArray(data.revisions) ? data.revisions : [],
      })
    })
    return () => { active = false }
  }, [enabled, row.id, row.template_key, row.status, row.revision, tick])

  return { ...state, reload }
}

export function AuditAnswerRevisionBadge({ revision, timezone }) {
  if (!revision) return null
  return <div role="note" className="mt-2 rounded border border-amber-500 bg-amber-50 p-3 text-xs sm:text-sm dark:bg-amber-950/40">
    <p className="font-semibold">
      Reviewer revision: {revision.original_value} → {revision.revised_value}
    </p>
    <p className="mt-1 whitespace-pre-wrap break-words"><strong>Reason: </strong>{revision.reason}</p>
    <p className="mt-1 text-xs opacity-80">
      Revised by {revision.reviewer_name} · {checklistTimestamp(revision.created_at, timezone)} · Locked against GM override
    </p>
  </div>
}

export function AuditAnswerRevisionControl({ row, item, followups = [], onRevised, disabled }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [followupValues, setFollowupValues] = useState({})
  const [correctiveAction, setCorrectiveAction] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [photo, setPhoto] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const failedRule = item?.response_evidence?.Failed || null
  const photoRequired = failedRule === 'photo' || failedRule === 'photo_and_note'
  const missingFollowup = followups.some(f => f.required !== false && !String(followupValues[f.id]?.value || '').trim())
  const missingDueDate = correctiveAction.trim().length > 0 && !dueDate
  const canSubmit = !disabled && !saving && reason.trim().length > 0 && !missingFollowup && !missingDueDate && (!photoRequired || !!photo)

  async function submit() {
    if (!canSubmit) return
    if (!window.confirm('Change this response from Passed to Failed? The original response, photos, signature and approval status will be preserved, and the GM will be notified.')) return
    setSaving(true)
    setError('')
    try {
      let photoPath = null
      if (photo) {
        const ext = PHOTO_EXT[photo.type]
        if (!ext) throw new Error('Supporting photo must be JPEG, PNG, or WebP.')
        if (photo.size > 10 * 1024 * 1024) throw new Error('Supporting photo must be 10 MB or smaller.')
        photoPath = `reviewer-revisions/${row.id}/${item.id}/${crypto.randomUUID()}.${ext}`
        const { error: uploadErr } = await supabase.storage.from('manager-checklist-evidence').upload(photoPath, photo, {
          contentType: photo.type,
          upsert: false,
        })
        if (uploadErr) throw new Error(uploadErr.message || 'Supporting photo could not be uploaded.')
      }
      const { data, error: rpcErr } = await withViewWrite(() => supabase.rpc('revise_monthly_audit_answer', {
        p_id: row.id,
        p_revision: row.revision,
        p_item_id: item.id,
        p_reason: reason.trim(),
        p_followup_answers: followupValues,
        p_photo_object_path: photoPath,
        p_corrective_action: correctiveAction.trim() || null,
        p_due_date: correctiveAction.trim() ? dueDate : null,
      }))
      if (rpcErr || !data?.row) throw new Error(rpcErr?.message || 'Revision could not be saved.')
      setOpen(false)
      setReason('')
      setFollowupValues({})
      setCorrectiveAction('')
      setDueDate('')
      setPhoto(null)
      onRevised?.(data)
    } catch (err) {
      setError(err?.message || 'Revision could not be saved. Reopen the audit and try again.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="mt-2" data-update-block={open || saving || undefined}>
    {!open ? <button type="button" disabled={disabled} onClick={() => setOpen(true)}
      className="min-h-11 rounded border border-amber-600 px-3 text-xs sm:text-sm font-semibold text-amber-800 disabled:opacity-50 dark:text-amber-300">
      Change to Failed
    </button> : <div className="space-y-3 rounded border border-amber-500 p-3 text-sm">
      <p className="font-semibold">Change response from Passed to Failed</p>
      <p className="text-xs">The original response, photos, signature, submission history and approval status are preserved. Resulting corrective actions remain the GM&apos;s responsibility.</p>
      <label className="block font-semibold">Reason (required)
        <textarea aria-label={`Revision reason ${item.id}`} value={reason} maxLength={500} rows={3} disabled={saving}
          onChange={e => setReason(e.target.value)}
          className="mt-1 block w-full rounded border bg-transparent p-2 font-normal" />
      </label>
      {followups.map(f => <label key={f.id} className="block font-semibold">
        {f.text}{f.required === false ? ' (optional)' : ' (required follow-up)'}
        <textarea aria-label={`Follow-up ${f.id}`} value={followupValues[f.id]?.value || ''} maxLength={4000} rows={2} disabled={saving}
          onChange={e => setFollowupValues(prev => ({ ...prev, [f.id]: { value: e.target.value } }))}
          className="mt-1 block w-full rounded border bg-transparent p-2 font-normal" />
      </label>)}
      <div className="space-y-2 rounded border p-2">
        <p className="font-semibold">Corrective action (optional — creates an open Action Center task for the GM)</p>
        <label className="block text-xs font-semibold">Required corrective action
          <textarea aria-label={`Corrective action ${item.id}`} value={correctiveAction} maxLength={500} rows={2} disabled={saving}
            onChange={e => setCorrectiveAction(e.target.value)}
            className="mt-1 block w-full rounded border bg-transparent p-2 font-normal" />
        </label>
        <label className="block text-xs font-semibold">Due date{correctiveAction.trim() ? ' (required)' : ''}
          <input aria-label={`Corrective action due date ${item.id}`} type="date" value={dueDate} disabled={saving}
            onChange={e => setDueDate(e.target.value)}
            className="mt-1 block rounded border bg-transparent p-2 font-normal" />
        </label>
      </div>
      <div className="space-y-2">
        <p className="font-semibold">Supporting photo ({photoRequired ? 'required' : 'optional'})</p>
        <ChecklistCamera itemId={`revise-${item.id}`} disabled={saving} onCapture={blob => setPhoto(blob)} />
        <label className="block text-xs font-semibold">Choose from photo library
          <input aria-label={`Supporting photo ${item.id}`} type="file" accept="image/jpeg,image/png,image/webp" disabled={saving}
            className="mt-1 block w-full min-h-11 text-sm file:min-h-11 file:mr-2 file:px-3 file:border file:rounded file:bg-transparent file:text-inherit"
            onChange={e => { const f = e.target.files?.[0]; if (f) setPhoto(f); e.target.value = '' }} />
        </label>
        {photo && <p role="status" className="text-xs">Supporting photo ready to attach ({photo.name || photo.type}). <button type="button" className="underline" onClick={() => setPhoto(null)}>Remove</button></p>}
      </div>
      {error && <p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!canSubmit} onClick={submit}
          className="min-h-11 rounded border border-red-600 px-4 font-semibold text-red-700 disabled:opacity-50 dark:text-red-300">
          {saving ? 'Saving…' : 'Confirm change to Failed'}
        </button>
        <button type="button" disabled={saving} onClick={() => { setOpen(false); setError('') }}
          className="min-h-11 rounded border px-4">
          Cancel
        </button>
      </div>
    </div>}
  </div>
}
