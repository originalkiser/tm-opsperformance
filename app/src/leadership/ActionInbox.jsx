import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { withViewWrite } from '../utils/managerViewPolicy.js'
import { sectionPath } from './amNavigation.js'
import { meetingTypes } from './meetingModel.js'

const operations = { progress:'Save progress', complete:'Mark complete', feedback:'Send feedback',
  reopen:'Reopen', excused:'Excuse', canceled:'Cancel action' }

export function actionStatus(a) {
  if (a.disposition) return a.disposition
  if (a.completed_at) return a.late ? 'Completed late' : 'Completed'
  return a.today > a.due_date ? 'Overdue' : a.started ? 'In progress' : 'Upcoming'
}
export const isOpenAction = a => !a.disposition && !a.completed_at

export function Assignment({item:a, account, admin, close, refresh, locked, card}) {
  const [note,setNote] = useState('')
  const [url,setUrl] = useState('')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const active = isOpenAction(a)
  const status = actionStatus(a)
  const commands = [
    ...(active && account===a.owner_id ? ['progress','complete'] : []),
    ...(a.leader ? ['feedback',...(active ? ['excused','canceled'] : ['reopen'])] : []),
  ]
  async function send(op) {
    setBusy(true)
    setError('')
    try {
      const result = await withViewWrite(() => supabase.rpc('update_meeting_action',{
        p_id:a.id,p_op:op,p_note:note.trim() || null,p_evidence:url.trim() || null,
      }))
      if (result.error) throw result.error
      setNote('')
      setUrl('')
      refresh()
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  return <details className="py-2 break-words">
    <summary className="cursor-pointer font-semibold">{a.action} · {a.location}
      <span className={'block '+(!card && status==='Overdue'?'text-red-500':'')}>{!card && status+' · '}Due {a.due_date}</span>
    </summary>
    <p>{a.target} · {a.priority} priority</p>
    <p>{a.assigner} assigned to {a.owner} on {new Date(a.assigned).toLocaleDateString()}</p>
    {!locked && (a.kind === 'monthly_site_assessment'
      ? <Link className="underline" onClick={close} to="/checklists">Monthly Site Assessment · {a.date}</Link>
      : <Link className="underline" onClick={close}
          to={admin ? sectionPath(a.kind) : '/am-entry/leadership?date='+a.date+'&briefing='+a.entry_id}
          state={admin ? {openMeeting:{id:a.entry_id,date:a.date,kind:a.kind,account}} : undefined}>
          {meetingTypes[a.kind]} · {a.date}</Link>)}
    {a.completed_at && <p>Completed {new Date(a.completed_at).toLocaleString()}</p>}
    <ol>{a.history.map((h,i)=><li key={i} className="my-2 border-l pl-2">
      {new Date(h.at).toLocaleString()} · {h.by} · {h.operation}
      <p className="whitespace-pre-wrap">{h.note}</p>
      {h.evidence?.startsWith('https://') && <a className="underline" href={h.evidence} target="_blank" rel="noopener noreferrer">View evidence</a>}
    </li>)}</ol>
    {!!commands.length && <fieldset disabled={busy} className="space-y-2 mt-2">
      <textarea className="w-full p-2 rounded bg-white text-tm-navy" aria-label="Action notes" placeholder="Progress, completion notes or feedback"
        maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/>
      <input className="w-full p-2 rounded bg-white text-tm-navy" type="url" aria-label="Evidence link" placeholder="HTTPS link to shared evidence"
        maxLength={2048} value={url} onChange={e=>setUrl(e.target.value)}/>
      {commands.map(op=><button type="button" key={op} className="border rounded mr-2 px-2 min-h-11"
        onClick={()=>send(op)}>{operations[op]}</button>)}
    </fieldset>}
    {error && <p role="alert">{error}</p>}
  </details>
}

export function useMeetingActions() {
  const [items,setItems] = useState(null)
  const [revision,setRevision] = useState(0)
  const [error,setError] = useState('')
  const refresh = () => setRevision(n=>n+1)
  useEffect(()=>{
    let current = true
    async function load() {
      try {
        const result = await supabase.rpc('meeting_actions')
        if (result.error) throw result.error
        if (current) { setItems(result.data); setError('') }
      } catch (err) { if (current) { setItems(null); setError(err.message) } }
    }
    load()
    const timer = setInterval(refresh,30000)
    return ()=>{ current=false; clearInterval(timer) }
  },[revision])
  return { items, error, refresh }
}

// The bell stays short. Completed work and its history live on the Action Center page.
export default function ActionInbox(props) {
  const { items, error, refresh } = useMeetingActions()
  const open = items?.filter(isOpenAction)
  return <section className="p-3 text-sm">
    <h3 className="font-bold">Meeting actions <button type="button" onClick={refresh} className="underline">Refresh</button></h3>
    {error ? <p role="alert">{error}</p> : !items ? 'Loading…' : !open.length ? 'No open actions.' :
      open.map(item=><Assignment key={item.id} {...props} item={item} refresh={refresh}/>)}
  </section>
}
