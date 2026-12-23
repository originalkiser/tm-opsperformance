import SentCommentActions from '../components/SentCommentActions'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { watchBudgetReport } from '../utils/budgetReportRefresh'

const stamp = value => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export default function ChecklistMessages() {
  const { profile, user, managerPreview } = useAuth()
  const reviewer = !managerPreview && profile?.role === 'admin' && profile.is_active &&
    !profile.deleted_at && user?.id === profile.id && profile.id
  const [state, setState] = useState({})
  const [revision, refresh] = useState(0)
  const [filter, setFilter] = useState('all')
  const [mine, setMine] = useState(false)
  useEffect(() => {
    if (!reviewer) return
    let active = true, busy = false
    async function load() {
      if (busy) return
      busy = true
      try {
        const { data, error } = await supabase.rpc('checklist_review_comments', { p_action: 'recent' })
        if (error) throw error
        if (active) setState({ reviewer, items: data })
      } catch {
        if (active) setState({ reviewer, failed: true })
      } finally { busy = false }
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { active = false; stop() }
  }, [reviewer, revision])
  if (!reviewer) return <p role="alert">Active Admin View required.</p>
  const current = reviewer === state.reviewer ? state : {}
  const items = current.items?.filter(item => {
    const pending = item.recipients.some(r => !r.acknowledged_at)
    return (!mine || item.mine) && (filter === 'all' || (filter === 'pending' ? pending : !pending))
  })
  return <main className="mx-auto max-w-3xl space-y-4 p-4 text-tm-navy dark:text-tm-dark-text">
    <Link className="underline" to="/checklists">Back to Checklists</Link>
    <header>
      <h1 className="text-2xl font-bold">Recent checklist messages</h1>
      <p className="text-sm">Latest 100 comments and replies across sites. Times are local to your device.</p>
    </header>
    <div className="flex flex-wrap items-center gap-3 text-sm font-semibold">
      <label>Status <select className="min-h-11 rounded border bg-white px-2 dark:bg-tm-dark-card" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">All messages</option>
        <option value="pending">Awaiting acknowledgment</option>
        <option value="done">Fully acknowledged</option>
      </select></label>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} />Sent by me</label>
      <button className="min-h-11 px-2 underline" onClick={() => refresh(n => n + 1)}>Refresh</button>
    </div>
    {current.failed ? <p role="alert">Could not load messages. Select Refresh to retry.</p> :
      !items ? <p>Loading messages…</p> : !items.length ? <p>No messages match these filters.</p> :
        items.map(item => <article key={item.id} className="space-y-2 break-words rounded-xl border bg-white p-4 text-sm dark:bg-tm-dark-card">
          <h2 className="font-bold">{item.site_code} · {item.title} · {item.period_date}</h2>
          <p>{item.parent_id ? 'Reply' : 'Comment'} from <strong>{item.author_name}</strong> · {stamp(item.sent_at)}</p>
          <p className="border-l-4 border-teal-500 pl-2">{item.photo_id ? 'Photo' : 'Question'} · {item.question}</p>
          <p className="whitespace-pre-wrap">{item.body}</p>
          {item.edited_at && <p className="text-xs font-semibold">Edited · {stamp(item.edited_at)}</p>}
          {item.mine && !item.parent_id && <SentCommentActions key={item.message_version} item={item} reload={() => refresh(n => n + 1)} />}
          <ul className="space-y-1 border-t pt-2">{item.recipients.map((r, i) =>
            <li className="flex flex-wrap items-center justify-between gap-1" key={i}>
              <span>{r.name}</span>
              {r.acknowledged_at ? <span className="rounded bg-teal-100 px-2 py-1 text-xs font-bold text-teal-950">Acknowledged · {stamp(r.acknowledged_at)}</span> :
                <span className="rounded bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950">Awaiting acknowledgment</span>}
            </li>)}</ul>
          <Link className="inline-flex min-h-11 items-center font-semibold underline" to={`/checklists/review/${item.submission_id}?message=${item.id}`}>Open submission</Link>
        </article>)}
  </main>
}
