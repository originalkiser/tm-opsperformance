import ActionInbox from '../leadership/ActionInbox'
import { watchBudgetReport } from '../utils/budgetReportRefresh.js'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { withViewWrite } from '../utils/managerViewPolicy.js'
import { clearNotifications, loadClearedNotifications, notificationKey, subscribeClearedNotifications } from '../utils/notificationState.js'
import { meetingTypes } from './meetingModel.js'

const Inbox = createContext(null)
export const useBriefings = () => useContext(Inbox)

export function BriefingProvider({ children }) {
  const { user, profile, managerPreview } = useAuth()
  const admin = profile?.role === 'admin'
  const scope = !managerPreview && profile?.is_active && !profile.deleted_at && user?.id === profile.id &&
    (admin || (profile.role === 'store' && profile.location_id)) ? [profile.id, profile.role, profile.location_id].join(':') : null
  const [state, setState] = useState({})
  const [wash, setWash] = useState({})
  const [feedback, setFeedback] = useState({})
  const [revision, refresh] = useState(0)
  useEffect(() => {
    setState(old => old.scope === scope ? old : {})
    setFeedback(old => old.scope === scope ? old : {})
    setWash(old => old.scope === scope ? old : {})
    if (!scope) return
    let active = true, loading = false
    async function load() {
      if (document.hidden || loading) return
      loading = true
      const comments = Promise.all([loadComments(), loadWash()])
      try {
        if (admin) {
          const { data, error } = await supabase.rpc('leadership_meeting_inbox')
          if (error) throw error
          if (active) setState({ scope, meetings: data })
          return
        }
        const { data, error } = await supabase.rpc('leadership_inbox')
        if (error) throw error
        if (active) setState({ scope, items: data })
      } catch {
        if (active) setState({ scope, failed: true })
      } finally { await comments; loading = false }
    }
    async function loadWash() {
      try {
        const { data, error } = await supabase.rpc('zero_wash_inbox')
        if (error) throw error
        if (active) setWash({ scope, items:data })
      } catch {
        if (active) setWash(old => ({ ...old, scope, failed:true }))
      }
    }
    async function loadComments() {
      try {
        const { data, error } = await supabase.rpc('checklist_review_comments', { p_action: 'inbox' })
        if (error) throw error
        if (active) setFeedback({ scope, items: data })
      } catch {
        if (active) setFeedback({ scope, failed: true })
      }
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { active = false; stop() }
  }, [scope, revision, admin])
  const items = state.scope === scope ? state.items : null
  async function opened(id) {
    if (!items?.some(item => item.id === id && !item.opened_at && !item.acknowledged_at)) return
    try {
      const { error } = await withViewWrite(() => supabase.rpc('leadership_open_briefing', { p_id: id }))
      if (!error) refresh(n => n + 1)
    } catch { /* Keep the unread indicator when offline. */ }
  }
  async function markWashRead(id) {
    try {
      const { error } = await withViewWrite(() => supabase.rpc('zero_wash_inbox', { p_read:id }))
      if (error) throw error
      refresh(n => n + 1)
    } catch { setWash(old => ({ ...old, failed:true })) }
  }
  const value = scope ? { admin, account: profile.id, items, meetings: state.scope === scope ? state.meetings : null, opened, pending: items?.filter(item => !item.acknowledged_at) ?? [],
    wash: wash.scope === scope ? wash.items || [] : [], washFailed: wash.scope === scope && wash.failed, markWashRead,
    comments: feedback.scope === scope ? feedback.items : null,
    commentsFailed: feedback.scope === scope && feedback.failed,
    failed: state.scope === scope && state.failed, reload: () => refresh(n => n + 1) } : null
  return <Inbox.Provider value={value}>{children}</Inbox.Provider>
}

function AlertLink({ item, close }) {
  return <Link onClick={close} className="block px-4 py-3 text-sm hover:underline"
    to={`/am-entry/leadership?date=${item.meeting_date}&briefing=${item.id}`}>
    {!item.opened_at && <span className="font-bold">New · </span>}Your <strong>{meetingTypes[item.kind]}</strong> for {item.meeting_date} is available. <strong className="underline">View now</strong>
  </Link>
}

export function BriefingBanner() {
  const inbox = useBriefings()
  if (!inbox?.pending.length) return null
  return <aside aria-label="Meetings awaiting acknowledgment" className="divide-y divide-teal-200 border-b border-teal-300 bg-teal-50 text-tm-navy">
    {inbox.pending.slice(0, 1).map(item => <AlertLink item={item} key={item.id} />)}
    {inbox.pending.length > 1 && <p className="px-4 py-1 text-sm">See the bell for {inbox.pending.length - 1} more.</p>}
  </aside>
}

export function ZeroWashNotices({ inbox }) {
  const washes = inbox.wash || []
  return <>
      {inbox.washFailed && <button className="p-3 underline" onClick={inbox.reload}>Check zero wash alerts again</button>}
      {washes.map(item => <article key={item.id} className="grid gap-1 break-words p-3 text-sm">
        <strong className={inbox.admin ? 'text-amber-800 dark:text-amber-300' : 'text-amber-200'}>Zero wash alert · {item.site}</strong>
        <p>{item.day} · Two hours ending {item.ending} local time. Total washes stayed at {item.total}.</p>
        <p>First hour · {item.firstAnswer || 'Awaiting response'} {item.firstNote}</p>
        <p>Second hour · {item.answer || 'Awaiting response'} {item.note}</p>
        <button type="button" className="justify-self-start py-2 underline" onClick={() => inbox.markWashRead(item.id)}>Mark as read</button>
      </article>)}
  </>
}

export function BriefingBell({ actionLink } = {}) {
  const inbox = useBriefings()
  const account = inbox?.account || ''
  const [cleared, setCleared] = useState(() => loadClearedNotifications(account))
  useEffect(() => {
    setCleared(loadClearedNotifications(account))
    return subscribeClearedNotifications(account, setCleared)
  }, [account])
  const ref = useRef(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const outside = event => { if (!ref.current?.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  if (!inbox) return null
  const count = inbox.pending.length
  const comments = inbox.comments || []
  const unreadBriefings = inbox.pending.filter(item => !item.opened_at)
  const briefings = unreadBriefings.length
  const washes = inbox.wash || []
  const unreadKeys = [
    ...comments.map(c => notificationKey('comment', c)),
    ...unreadBriefings.map(b => notificationKey('briefing', b)),
    ...washes.map(w => notificationKey('wash', w)),
  ].filter(k => k && !cleared.has(k))
  const unread = unreadKeys.length
  const clearAll = () => { if (account && unreadKeys.length) setCleared(clearNotifications(account, unreadKeys)) }
  const hasError = inbox.washFailed || inbox.failed || inbox.commentsFailed
  return <div className="relative" ref={ref} onKeyDown={e => {
    if (e.key === 'Escape') { setOpen(false); ref.current.querySelector('button').focus() }
  }}>
    {actionLink?.(unread, () => { setOpen(true); ref.current?.querySelector('button')?.focus() })}
    <button aria-label={`Checklist comments and Leadership Briefings, ${comments.length} pending, ${briefings} unread briefings, ${washes.length} zero wash alerts, ${count} briefings awaiting acknowledgment`} aria-expanded={open}
      className="relative grid h-11 w-11 place-items-center rounded-lg hover:bg-white/10" onClick={() => setOpen(!open)}>
      <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M5 10a7 7 0 0 1 14 0c0 4 2 6 2 7H3c0-1 2-3 2-7ZM10 20q2 3 4 0" />
      </svg>
      {(unread > 0 || hasError) && <span className="absolute right-0 top-0 rounded-full bg-amber-200 px-1.5 text-xs font-bold text-tm-navy">{unread || '!'}</span>}
    </button>
    {open && <div className="absolute -right-16 top-full max-h-[65vh] w-[min(20rem,80vw)] divide-y divide-white/20 overflow-auto rounded-lg border border-white/20 bg-tm-navy text-white shadow-xl sm:right-0">
      <div className="flex items-center justify-between gap-2 p-3 text-sm">
        {inbox?.account ? <Link className="font-bold underline" to="/action-center" onClick={() => setOpen(false)}>Open Action Center</Link> : <span className="font-bold">Notifications</span>}
        {unread > 0 && <button type="button" className="text-xs font-semibold underline" onClick={clearAll}>Clear all</button>}
      </div>
      {inbox?.account && <ActionInbox key={inbox.account} account={inbox.account} close={()=>setOpen(false)}  />}
      <ZeroWashNotices inbox={inbox} />
      <p className="p-3 font-bold">Checklist comments</p>
      {inbox.commentsFailed ? <button className="p-3 underline" onClick={inbox.reload}>Unable to load comments. Retry</button> :
        comments.length ? comments.map(c => <Link key={c.id} to={`/checklists/review/${c.submission_id}?message=${c.id}`} onClick={() => setOpen(false)}
          className="block break-words px-4 py-3 text-sm hover:underline">
          <strong>{c.edited_at && 'Edited · '}{c.title} · {c.period_date}</strong>
          <span className="block line-clamp-2">{c.photo_id ? 'Photo' : 'Question'} · {c.question}</span>
          <span className="line-clamp-3">{c.author_name} · {c.body}</span>
        </Link>) : <p className="p-3 text-sm">{inbox.comments ? 'No comments awaiting acknowledgment.' : 'Loading…'}</p>}
      <p className="p-3 font-bold">Leadership Briefings</p>
      {inbox.failed ? <button className="p-3 underline" onClick={inbox.reload}>Unable to load. Retry</button> :
        count ? inbox.pending.map(item => <AlertLink item={item} key={item.id} close={() => setOpen(false)} />) :
          <p className="p-3 text-sm">{inbox.items ? 'No meetings awaiting acknowledgment.' : 'Loading…'}</p>}
    </div>}
  </div>
}
