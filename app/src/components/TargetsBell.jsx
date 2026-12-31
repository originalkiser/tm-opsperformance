import ActionInbox from '../leadership/ActionInbox'
import { sectionPath } from '../leadership/amNavigation.js'
import { meetingTypes } from '../leadership/meetingModel.js'
import { Link } from 'react-router-dom'
import { useBriefings, ZeroWashNotices } from '../leadership/BriefingAlerts'
import { useState, useEffect, useRef } from 'react'
import { useMissingTargets } from '../hooks/useMissingTargets'
import { clearNotifications, loadClearedNotifications, notificationKey, subscribeClearedNotifications } from '../utils/notificationState.js'
import SetTargetsModal from './SetTargetsModal'

export default function TargetsBell({ actionLink, locked } = {}) {
  const { missing, loading, refetch, scope } = useMissingTargets()
  const inbox = useBriefings()
  const account = inbox?.account || ''
  const [cleared, setCleared] = useState(() => loadClearedNotifications(account))
  useEffect(() => {
    setCleared(loadClearedNotifications(account))
    return subscribeClearedNotifications(account, setCleared)
  }, [account])

  const replies = inbox?.comments || []
  const washItems = inbox?.wash || []
  const meetings = inbox?.meetings || []
  const pendingMeetings = meetings.filter(m => m.state !== 'Completed')
  const targetItems = loading ? [] : missing

  const unreadKeys = [
    ...pendingMeetings.map(m => notificationKey('meeting', m)),
    ...replies.map(c => notificationKey('comment', c)),
    ...washItems.map(w => notificationKey('wash', w)),
    ...targetItems.map(m => notificationKey('target', m)),
  ].filter(k => k && !cleared.has(k))

  const total = unreadKeys.length
  const pending = pendingMeetings.length
  const washes = washItems.length
  const markRead = key => { if (account && key) setCleared(clearNotifications(account, [key])) }
  const clearAll = () => { if (account && unreadKeys.length) setCleared(clearNotifications(account, unreadKeys)) }
  const [open, setOpen] = useState(false)
  const [modalItems, setModalItems] = useState(null) // Keep the selected items stable while reminders refresh.
  const ref = useRef(null)

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <>
      {(inbox?.admin || total > 0) && <div ref={ref} className="relative">
        {actionLink?.(total, () => { setOpen(true); ref.current?.querySelector('button')?.focus() })}
        <button
          onClick={() => setOpen(o => !o)}
          title={inbox?.admin ? 'Zero wash alerts, checklist messages and budget targets' : 'Sites needing budget targets'}
          aria-expanded={open} aria-label={`${pending} scheduled meetings, Checklist messages, ${replies.length} pending, ${missing.length} sites needing budget targets, ${washes} zero wash alerts`}
          className="relative grid min-h-11 min-w-11 place-items-center p-1.5 rounded-md text-tm-sky hover:text-white hover:bg-white/10 transition-colors"
        >
          <svg viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
            <path d="M10 2a6 6 0 00-6 6v3.586l-.707.707A1 1 0 004 14h12a1 1 0 00.707-1.707L16 11.586V8a6 6 0 00-6-6zM8.5 16a1.5 1.5 0 003 0h-3z"/>
          </svg>
          {(total > 0 || inbox?.washFailed || inbox?.commentsFailed) && <span className="absolute top-0 right-0 bg-red-500 text-white text-[9px] font-bold rounded-full min-w-4 h-4 px-1 flex items-center justify-center">
            {total || '!'}
          </span>}
        </button>

        {open && (
          <div className="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-tm-dark-card border border-gray-200 dark:border-tm-dark-border rounded-lg shadow-xl w-[min(20rem,78vw)] max-h-[65vh] overflow-y-auto py-1 text-tm-navy dark:text-tm-dark-text">
            <div className="flex items-center justify-between gap-2 border-b p-3 text-sm">
              {!locked && inbox?.account ? <Link className="font-bold underline" to="/action-center" onClick={() => setOpen(false)}>Open Action Center</Link> : <span className="font-bold">Notifications</span>}
              {total > 0 && <button type="button" className="text-xs font-semibold underline" onClick={clearAll}>Clear all</button>}
            </div>
            {inbox?.account && <ActionInbox key={inbox.account} account={inbox.account} close={()=>setOpen(false)} admin locked={locked} />}
      {inbox?.admin && <ZeroWashNotices inbox={inbox} />}
            {inbox?.admin && <section className="divide-y border-b text-sm">
              <h3 className="p-3 font-bold">My meetings</h3>
              {inbox.failed ? <button className="p-3 underline" onClick={inbox.reload}>Meetings unavailable. Retry</button>
                : !meetings.length && <p className="px-3 py-2">{inbox.meetings ? 'No scheduled meetings.' : 'Loading meetings…'}</p>}
              {locked && <p className="p-3">Return to the workspace before switching meetings.</p>}
              {meetings.map(m => {
                const label = <><strong className={m.state === 'Overdue' ? 'text-red-700 dark:text-red-300' : ''}>{m.state}</strong>
                  <span className="block">{meetingTypes[m.kind]} · {m.name}</span>
                  <span className="text-xs">{m.date} · {m.starts?.slice(0,5) || 'Time pending'} · {m.zone}</span></>
                return locked ? <div key={m.id} className="p-3">{label}</div> :
                  <Link key={m.id} className="block p-3 hover:underline" to={sectionPath(m.kind)}
                    state={{ openMeeting: { id:m.id, date:m.date, kind:m.kind, account:inbox.account } }} onClick={() => { markRead(notificationKey('meeting', m)); setOpen(false) }}>{label}</Link>
              })}
              {!locked && <Link className="block p-3 font-bold underline" to={sectionPath('schedule')} onClick={() => setOpen(false)}>Meeting Schedule</Link>}
            </section>}
            {inbox?.admin && <div className="divide-y border-b text-sm">
              <Link className="block p-3 font-bold underline" to="/checklists/messages" onClick={() => setOpen(false)}>Recent checklist messages</Link>
              {inbox.commentsFailed ? <button className="p-3 underline" onClick={inbox.reload}>Unable to load replies. Retry</button> :
                replies.length ? replies.map(c => <Link key={c.id} className="block break-words p-3 hover:underline"
                  to={`/checklists/review/${c.submission_id}?message=${c.id}`} onClick={() => { markRead(notificationKey('comment', c)); setOpen(false) }}>
                  <strong>Reply from {c.author_name}</strong>
                  <span className="block text-xs">{c.title} · {c.period_date}</span>
                  <span className="line-clamp-3">{c.body}</span>
                </Link>) : <p className="p-3">{inbox.comments ? 'No replies awaiting acknowledgment.' : 'Loading replies…'}</p>}
            </div>}
            {!loading && missing.length > 0 && <>
            <div className="px-3 py-2 text-[10px] font-brand font-bold uppercase tracking-wide text-gray-400 dark:text-tm-dark-muted border-b border-gray-100 dark:border-tm-dark-border">
              Sites needing budget targets
            </div>
            {missing.map(m => (
              <button
                key={`${m.location.id}-${m.month}`}
                onClick={() => { setOpen(false); setModalItems({ scope, items: [m] }) }}
                className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-tm-sky/20 dark:hover:bg-tm-teal/10 transition-colors"
              >
                <span className="text-xs font-brand font-semibold text-gray-700 dark:text-tm-dark-text">{m.location.name}</span>
                <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">
                  {m.reason === 'current' ? 'This month' : 'Next month'}
                </span>
              </button>
            ))}
            {missing.length > 1 && (
              <button
                onClick={() => { setOpen(false); setModalItems({ scope, items: missing }) }}
                className="w-full px-3 py-2 text-left text-xs font-brand font-bold text-tm-teal hover:text-tm-blue dark:hover:text-white transition-colors border-t border-gray-100 dark:border-tm-dark-border"
              >
                Set all {missing.length} sites
              </button>
            )}
            </>}
          </div>
        )}

      </div>}
      {modalItems && modalItems.scope === scope && (
        <SetTargetsModal missing={modalItems.items} onClose={() => { setModalItems(null); refetch() }} />
      )}
    </>
  )
}
