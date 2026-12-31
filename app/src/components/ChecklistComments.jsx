import SentCommentActions from './SentCommentActions'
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
  const changes = inbox?.comments?.map(c => c.id + ':' + c.message_version).join(',')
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
  const changes = inbox?.comments?.filter(c => c.submission_id === row.id).map(c => c.id + ':' + c.message_version).join(',')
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

export function ReviewNotes({ review, focusMessage }) {
  const [status, setStatus] = useState('')
  const { items, row, failed, reload, inbox } = review
  if (failed) return <button type="button" className="underline" onClick={reload}>Could not load checklist comments. Retry</button>
  if (!items?.length) return null
  const selected = items.find(c => c.id === focusMessage)
  const originals = new Set(items.filter(c => !c.parent_id).map(c => c.id))
  const threadId = originals.has(selected?.parent_id) ? selected.parent_id : selected?.id
  // Replies still belong to their senders after the original comment is removed.
  const threads = items.filter(c => !originals.has(c.parent_id)).sort((a, b) => Number(b.id === threadId) - Number(a.id === threadId))
  const unread = items.filter(i => i.unread)
  async function acknowledge(comment) {
    setStatus('saving')
    try {
      await withViewWrite(() => request('acknowledge', { p_submission: row.id, p_comment: comment.id, p_message_version: comment.message_version }))
      setStatus('')
      reload()
      inbox?.reload()
    } catch { reload(); setStatus('Message unavailable or changed. Review the latest version before trying again.') }
  }
  function message(c) {
    return <div key={c.id} className={c.parent_id ? 'mt-3 border-l-4 border-teal-500 pl-3' : ''}>
      {c.id === focusMessage && <span className="inline-block rounded bg-teal-100 px-2 py-1 text-xs font-bold text-teal-950">Selected message</span>}
      <p className="font-semibold">{c.parent_id ? 'Reply' : c.photo_id ? 'Photo' : 'Question'} · {c.parent_id ? c.author_name : c.question}</p>
      <p className="my-1 whitespace-pre-wrap">{c.body}</p>
      <p className="text-xs">{!c.parent_id && c.author_name + ' · '}{checklistTimestamp(c.sent_at, row.template_snapshot.timezone)} · Version {c.revision}</p>
      {c.edited_at && <p className="text-xs font-semibold">Edited · {checklistTimestamp(c.edited_at, row.template_snapshot.timezone)}</p>}
      {c.mine && !c.parent_id && <SentCommentActions key={c.message_version} item={c} reload={reload} />}
      {c.unread && <button type="button" disabled={status === 'saving'} className="mt-2 min-h-11 rounded bg-tm-navy px-3 font-semibold text-white"
        onClick={() => acknowledge(c)}>Acknowledge {c.parent_id ? 'reply' : 'comment'}</button>}
      {c.unread && !c.parent_id && <p className="mt-1 text-xs">Acknowledge this comment to reply.</p>}
      {c.acknowledged_at && <p className="mt-1 text-xs font-semibold">Acknowledged · {checklistTimestamp(c.acknowledged_at, row.template_snapshot.timezone)}</p>}
    </div>
  }
  return <aside className="space-y-2 rounded-lg border border-teal-500 p-3 text-sm" aria-label="Checklist comments">
    <h3 className="font-bold">Checklist comments <CommentBadge count={{ total: items.length, unread: unread.length }} /></h3>
    {threads.map(c => <article key={c.id} className="break-words border-t pt-2">
      {c.parent_id && <p className="text-xs">Original comment removed · {c.question}</p>}
      {message(c)}
      {!row.working_copy_id && c.revision === row.revision && <button type="button" className="min-h-11 underline" onClick={() =>
        document.getElementById('review-' + (c.photo_id || c.item_id))?.focus()}>Go to {c.photo_id ? 'photo' : 'question'}</button>}
      {items.filter(reply => reply.parent_id === c.id).reverse().map(message)}
      {c.can_reply && <CommentTarget key={c.message_version} review={review} parent={c} />}
    </article>)}
    {status && status !== 'saving' && <p role="alert">{status}</p>}
  </aside>
}

export function CommentTarget({ review, item, photo = null, label, parent }) {
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const nonce = useRef(null)
  const { row, items, canSend, reload } = review
  const action = parent ? 'Reply to ' + parent.author_name : 'Comment on ' + label
  const notes = parent ? [] : items?.filter(c => c.item_id === item && c.photo_id === photo && c.revision === row.revision) || []
  async function send() {
    setBusy(true)
    setMessage('')
    try {
      nonce.current ||= crypto.randomUUID()
      const result = await withViewWrite(() => request(parent ? 'reply' : 'send', parent ? {
        p_submission: row.id, p_parent: parent.id, p_message_version: parent.message_version, p_comment: nonce.current, p_body: draft.trim(),
      } : { p_submission: row.id, p_revision: row.revision, p_item: item,
        p_photo: photo, p_body: draft.trim(), p_comment: nonce.current }))
      nonce.current = null
      setDraft(null)
      setMessage(parent ? 'Reply sent to ' + parent.author_name + '.'
        : result?.recipients === 0 ? 'Comment saved. No active store manager with access to this submission was notified.'
        : 'Sent to the store manager notification bell.')
      reload()
    } catch (error) { setMessage(error.message || 'Unable to send. Try again.') }
    finally { setBusy(false) }
  }
  if (!parent && !canSend && !notes.length) return null
  return <div id={parent ? undefined : 'review-' + (photo || item)} tabIndex={-1} className="min-w-0 scroll-mt-40 space-y-1 text-sm">
    {notes.map(c => <p key={c.id} className="whitespace-pre-wrap break-words border-l-4 border-teal-500 pl-2"><strong>{c.unread && 'Pending · '}{c.author_name}</strong> · {c.body}</p>)}
    {(parent || canSend) && (draft === null ?
      <button type="button" className="min-h-11 font-semibold text-teal-800 underline dark:text-teal-200"
        onClick={() => { setMessage(''); setDraft('') }}>{action}</button> :
      <div data-update-block="true" className="space-y-2 rounded-lg border border-teal-500 p-3">
        <label className="block font-semibold">{action}
          <textarea autoFocus className="mt-1 block w-full rounded border bg-transparent p-2 font-normal" rows={3} maxLength={1000}
            disabled={busy} value={draft} onChange={e => { nonce.current = null; setMessage(''); setDraft(e.target.value) }} />
        </label>
        <p>{parent ? 'Only the original reviewer will be notified. Admins can see the message history.' : 'All active store managers with access to this submission will be notified.'}</p>
        <button type="button" className="min-h-11 rounded bg-tm-navy px-3 font-semibold text-white disabled:opacity-50" disabled={busy || !draft.trim()} onClick={send}>{busy ? 'Sending…' : parent ? 'Send reply' : 'Send comment'}</button>
        <button type="button" className="min-h-11 px-3 underline" disabled={busy} onClick={() => { nonce.current = null; setDraft(null); setMessage('') }}>Cancel</button>
      </div>)}
    {message && <p role="status">{message}</p>}
  </div>
}
