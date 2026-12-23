import { CommentBadge } from './CommentBadge'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useBriefings } from '../leadership/BriefingAlerts'
import { withViewWrite } from '../utils/managerViewPolicy'
import { checklistTimestamp } from '../utils/checklistRules'

async function request(action, options) {
  const { data, error } = await supabase.rpc('checklist_review_comments', { p_action: action, ...options })
  if (error) throw error
  return data
}

// One batch for the loaded period. Refresh when the manager inbox changes.
export function useCommentCounts(rows, viewer) {
  const inbox = useBriefings()
  const changes = inbox?.comments?.map(c => c.id).join(',')
  const [state, setState] = useState({})
  useEffect(() => {
    const ids = rows.filter(r => r.status === 'submitted').map(r => r.id)
    if (!viewer || !ids.length) return
    let active = true
    request('counts', { p_ids: ids }).then(counts => {
      if (active) setState({ viewer, rows, counts })
    }).catch(() => { if (active) setState({ viewer, rows, failed: true }) })
    return () => { active = false }
  }, [rows, viewer, changes])
  return viewer && state.viewer === viewer && state.rows === rows ? state : {}
}

export function useReviewComments(row, viewer, canSend) {
  const inbox = useBriefings()
  const changes = inbox?.comments?.filter(c => c.submission_id === row.id).map(c => c.id).join(',')
  const [state, setState] = useState({})
  const [version, refresh] = useState(0)
  const reload = () => refresh(v => v + 1)
  const scope = viewer && (canSend || inbox) ? viewer + ':' + row.id : null
  useEffect(() => {
    if (!scope) return
    let active = true
    request('list', { p_submission: row.id }).then(items => {
      if (active) setState({ scope, items })
    }).catch(() => { if (active) setState({ scope, failed: true }) })
    return () => { active = false }
  }, [scope, row.id, row.revision, changes, version])
  if (!scope) return null
  return { row, canSend, reload, inbox, ...(scope === state.scope ? state : {}) }
}

export function ReviewNotes({ review }) {
  const [status, setStatus] = useState('')
  const { items, row, failed, reload, inbox } = review
  if (failed) return <button type="button" className="underline" onClick={reload}>Could not load checklist comments. Retry</button>
  if (!items?.length) return null
  const unread = items.filter(i => i.unread)
  async function markRead() {
    setStatus('saving')
    try {
      await withViewWrite(() => request('read', { p_submission: row.id, p_ids: unread.map(i => i.id) }))
      setStatus('')
      reload()
      inbox?.reload()
    } catch { setStatus('Could not mark comments as read. Try again.') }
  }
  return <aside className="space-y-2 rounded-lg border border-teal-500 p-3 text-sm" aria-label="Checklist comments">
    <h3 className="font-bold">Checklist comments <CommentBadge count={{ total: items.length, unread: unread.length }} /></h3>
    {items.map(c => <article key={c.id} className="break-words border-t pt-2">
      <p className="font-semibold">{c.unread && 'New · '}{c.photo_id ? 'Photo' : 'Question'} · {c.question}</p>
      <p className="my-1 whitespace-pre-wrap">{c.body}</p>
      <p className="text-xs">{c.author_name} · {checklistTimestamp(c.sent_at, row.template_snapshot.timezone)} · Version {c.revision}</p>
      {!row.working_copy_id && c.revision === row.revision && <button type="button" className="min-h-11 underline" onClick={() =>
        document.getElementById('review-' + (c.photo_id || c.item_id))?.focus()}>Go to {c.photo_id ? 'photo' : 'question'}</button>}
    </article>)}
    {!!unread.length && <button type="button" disabled={status === 'saving'} className="min-h-11 rounded border px-3 font-semibold" onClick={markRead}>Mark comments as read</button>}
    {status && status !== 'saving' && <p role="alert">{status}</p>}
  </aside>
}

export function CommentTarget({ review, item, photo = null, label }) {
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const nonce = useRef(null)
  const { row, items, canSend, reload } = review
  const notes = items?.filter(c => c.item_id === item && c.photo_id === photo && c.revision === row.revision) || []
  async function send() {
    setBusy(true)
    setMessage('')
    try {
      nonce.current ||= crypto.randomUUID()
      await withViewWrite(() => request('send', { p_submission: row.id, p_revision: row.revision, p_item: item,
        p_photo: photo, p_body: draft.trim(), p_comment: nonce.current }))
      nonce.current = null
      setDraft(null)
      setMessage('Sent to the store manager notification bell.')
      reload()
    } catch (error) { setMessage(error.message || 'Unable to send. Try again.') }
    finally { setBusy(false) }
  }
  if (!canSend && !notes.length) return null
  return <div id={'review-' + (photo || item)} tabIndex={-1} className="min-w-0 scroll-mt-40 space-y-1 text-sm">
    {notes.map(c => <p key={c.id} className="whitespace-pre-wrap break-words border-l-4 border-teal-500 pl-2"><strong>{c.unread && 'New · '}{c.author_name}</strong> · {c.body}</p>)}
    {canSend && (draft === null ?
      <button type="button" className="min-h-11 font-semibold text-teal-800 underline dark:text-teal-200"
        onClick={() => { setMessage(''); setDraft('') }}>Comment on {label}</button> :
      <div data-update-block="true" className="space-y-2 rounded-lg border border-teal-500 p-3">
        <label className="block font-semibold">Comment on {label}
          <textarea autoFocus className="mt-1 block w-full rounded border bg-transparent p-2 font-normal" rows={3} maxLength={1000}
            disabled={busy} value={draft} onChange={e => { nonce.current = null; setMessage(''); setDraft(e.target.value) }} />
        </label>
        <p>All active store managers with access to this submission will be notified.</p>
        <button type="button" className="min-h-11 rounded bg-tm-navy px-3 font-semibold text-white disabled:opacity-50" disabled={busy || !draft.trim()} onClick={send}>{busy ? 'Sending…' : 'Send comment'}</button>
        <button type="button" className="min-h-11 px-3 underline" disabled={busy} onClick={() => { nonce.current = null; setDraft(null); setMessage('') }}>Cancel</button>
      </div>)}
    {message && <p role="status">{message}</p>}
  </div>
}
