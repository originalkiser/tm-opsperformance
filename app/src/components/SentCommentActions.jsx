import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { withViewWrite } from '../utils/managerViewPolicy'

export default function SentCommentActions({ item, reload }) {
  const [mode, setMode] = useState('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!item.mine || item.parent_id || !item.message_version) return null
  const editing = mode === 'edit'
  const control = 'min-h-11 rounded px-3 font-semibold disabled:opacity-50'
  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { error, data } = await withViewWrite(() => supabase.rpc('checklist_review_comments', {
        p_action: mode, p_submission: item.submission_id, p_comment: item.id,
        p_message_version: item.message_version, ...(editing ? { p_body: draft.trim() } : {}),
      }))
      if (error || data !== true) throw error || new Error('Could not confirm this change. Refresh to check the message.')
      setMode('')
      reload()
    } catch (e) { setError(e.message || 'Unable to save. Try again.') }
    finally { setBusy(false) }
  }
  return mode ? <div data-update-block="true" className="my-2 space-y-2 rounded-lg border p-3 text-sm">
    {editing ? <>
      <label className="block font-semibold">Edit comment
        <textarea autoFocus rows={3} maxLength={1000} disabled={busy} value={draft}
          onChange={e => setDraft(e.target.value)} className="mt-1 block w-full rounded border bg-transparent p-2 font-normal" />
      </label>
      <p>Recipients will need to acknowledge the updated comment. Existing replies will stay visible.</p>
    </> : <p>Remove this comment and its alerts? Existing replies will stay visible.</p>}
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    <button type="button" disabled={busy || (editing && (!draft.trim() || draft.trim() === item.body))}
      className={control + (editing ? ' bg-tm-navy text-white' : ' bg-red-700 text-white')} onClick={submit}>
      {busy ? 'Saving…' : editing ? 'Save changes' : 'Confirm removal'}
    </button>
    <button type="button" disabled={busy} onClick={() => { setMode(''); setError('') }} className={control + ' underline'}>Cancel</button>
  </div> : <div className="flex flex-wrap gap-x-4 text-sm">
    <button type="button" className="min-h-11 font-semibold underline" onClick={() => { setDraft(item.body); setMode('edit') }}>Edit comment</button>
    <button type="button" className="min-h-11 font-semibold text-red-700 underline dark:text-red-300" onClick={() => setMode('remove')}>Remove comment</button>
  </div>
}
