import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { watchBudgetReport } from '../utils/budgetReportRefresh.js'
import { withViewWrite } from '../utils/managerViewPolicy.js'

const startTime = ending => String(Number(ending.slice(0, 2)) - 1).padStart(2, '0') + ':00'
const clock = time => (Number(time.slice(0, 2)) % 12 || 12) + (time < '12:00' ? ' AM' : ' PM')
const range = item => item.day + ' · ' + clock(startTime(item.ending)) + ' – ' + clock(item.ending)

function Verification({ item, name, submit, busy, error, retry, canReport }) {
  const dialog = useRef(null)
  const [answer, choose] = useState('')
  const [note, explain] = useState('')
  const required = item.consecutive || answer !== 'Open'
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={dialog} onCancel={e => e.preventDefault()} aria-labelledby="wash-question" data-update-block="true"
    className="w-[min(94vw,28rem)] rounded-xl bg-white p-5 text-tm-navy shadow-xl backdrop:bg-black/60 dark:bg-tm-dark-surface dark:text-white">
    <form className="grid gap-3 text-sm" onSubmit={e => {
      e.preventDefault()
      if (answer && (!required || note.trim()) && !busy) submit(answer, note.trim())
    }}>
      <p className="font-bold text-amber-800 dark:text-amber-300">Zero wash alert · Response required</p>
      <h2 id="wash-question" className="text-xl font-bold">Was {name} operational?</h2>
      <p>{range(item)} local time<br />Total washes stayed at {item.total}.</p>
      {item.sent && <p role="status">Two consecutive hours with no new washes. The Area Manager has been notified.</p>}
      {item.escalated && !item.sent && <p role="alert">No active AM assignment. Contact your Area Manager directly.</p>}
      <fieldset disabled={busy} className="grid gap-1">
        <legend className="sr-only">Operational status</legend>
        {['Open', 'Partially operational', 'Down', 'Entry error'].map(value =>
          <label key={value} className="flex items-center gap-2 rounded-lg border p-3">
            <input type="radio" name="operating" value={value} required checked={answer === value} onChange={() => choose(value)} />
            {value === 'Open' ? 'Open — no customers' : value}
          </label>)}
      </fieldset>
      {answer === 'Entry error' && <p>Explain the mistake, then correct the Daily Log after saving this response. The original alert stays in history.</p>}
      {(answer === 'Down' || answer === 'Partially operational') && <p>{canReport
        ? 'The downtime form will open next. Confirm the actual start time and scope.'
        : 'This response does not create a downtime report. Check any existing report or contact your AM.'}</p>}
      <label className="grid gap-1">Explanation {required ? '(required)' : '(optional)'}
        <textarea rows={2} maxLength={500} required={required} disabled={busy} value={note} onChange={e => explain(e.target.value)}
          className="rounded border bg-transparent p-2" />
      </label>
      {error && <p role="alert">{error} <button type="button" className="underline" onClick={retry}>Refresh</button></p>}
      <button type="submit" disabled={busy || !answer || (required && !note.trim())}
        className="rounded-lg bg-teal-700 p-3 font-bold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save response'}</button>
    </form>
  </dialog>
}

export default function ZeroWashAlerts({ site, day, name, zone, revision, items, setItems, paused, report }) {
  const [error, fail] = useState('')
  const [saveError, setSaveError] = useState('')
  const [busy, saving] = useState(false)
  const [retry, refresh] = useState(0)
  const request = useRef(0)
  const pending = items.find(item => !item.answer)
  const reload = () => { setSaveError(''); refresh(n => n + 1) }
  useEffect(() => {
    if (busy) return
    async function load() {
      const token = ++request.current
      try {
        const { data, error } = await supabase.rpc('daily_zero_wash', { p_site:site, p_day:day })
        if (error) throw error
        if (token === request.current) { setItems(data); fail('') }
      } catch {
        if (token === request.current) fail('Could not check zero wash alerts. Retrying automatically.')
      }
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { request.current++; stop() }
  }, [site, day, revision, retry, busy, setItems])

  async function respond(answer, note) {
    request.current++
    setSaveError('')
    saving(true)
    try {
      const { data, error } = await withViewWrite(() => supabase.rpc('daily_zero_wash', {
        p_site:site, p_day:day, p_alert:pending.id, p_answer:answer, p_note:note,
      }))
      if (error) throw error
      setItems(data)
      fail('')
      if (report && pending.day === day && ['Down','Partially operational'].includes(answer)) report(startTime(pending.ending))
    } catch (e) { setSaveError(e.message || 'Response not confirmed. Refresh before retrying.') }
    finally { saving(false) }
  }

  if (!items.length && !error) return null
  const stamp = value => new Date(value).toLocaleString('en-US', { timeZone:zone || 'America/Chicago' })
  return <>
    {error && !pending && <p role="alert">{error} <button type="button" className="underline" onClick={reload}>Retry</button></p>}
    {pending && !paused && <Verification key={pending.id} item={pending} name={name} submit={respond} busy={busy}
      error={saveError || error} retry={reload} canReport={!!report && pending.day === day} />}
    {!!items.length && <details className="mb-3 rounded-lg border border-amber-500 p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Zero wash history ({items.length})</summary>
      {items.map(item => <div key={item.id} className="mt-2 break-words border-t py-2">
        <strong>{range(item)} · {item.total} washes on the counter</strong>
        <p>Flagged {stamp(item.detected)}{item.sent ? ' · AM notified' : item.escalated ? ' · No AM assigned' : ''}</p>
        {item.answer ? <p>{item.answer} · {item.by} · {stamp(item.at)} {item.note}</p> : <p>Response required</p>}
      </div>)}
    </details>}
  </>
}
