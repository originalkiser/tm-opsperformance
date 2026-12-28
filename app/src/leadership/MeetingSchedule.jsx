import { useEffect, useState } from 'react'
import { meetingTypes, leadershipWeek } from './meetingModel.js'
import { shiftDate } from '../utils/budgetRevenue.js'
import { withViewWrite } from '../utils/managerViewPolicy.js'

const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const field = 'block mt-1 min-h-10 rounded-lg border w-full bg-white px-2 dark:bg-tm-dark-card dark:border-tm-dark-border'
const secondary = 'rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50'
const primary = 'rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'
const clock = time => time.slice(0,5)
const blank = { kind:'monday', weekday:1, starts:'09:00', zone:'America/Chicago' }
const when = row => days[row.weekday % 7] + ' · ' + clock(row.starts)

export default function MeetingSchedule({ data, today, rpc, reload }) {
  const [rows, setRows] = useState(null)
  const [form, setForm] = useState(blank)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [revision, retry] = useState(0)
  const gm = form.kind === 'one_on_one'
  const site = data.sites.find(s => s.id === form.location_id)
  const people = data.people.filter(p => p.role === 'store' && p.location_id === form.location_id)
  const zones = [...new Set(['America/Chicago','America/New_York',...data.sites.map(s => s.timezone), form.zone].filter(Boolean))]
  const change = patch => setForm({ ...form, ...patch })
  const first = leadershipWeek(today)
  const weeks = Array.from({length: 14}, (_,i) => shiftDate(first, 7*i))
  const single = !!form.week
  const selected = rows?.find(r => r.id === form.id)
  useEffect(() => {
    let active = true
    setError('')
    rpc('leadership_schedule', {}).then(result => { if (active) setRows(result) })
      .catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [revision, rpc])

  async function save(op, row = form) {
    setError(''); setNotice(''); setBusy(true)
    try {
      const { id, kind, market, location_id, gm_id, weekday, starts, zone, week } = row
      const result = await withViewWrite(() => rpc('leadership_schedule', {
        p_change: { op, id, kind, market, location_id, gm_id, weekday, starts, zone, week },
      }))
      setRows(result)
      setForm(blank)
      setNotice(op === 'skip' ? 'Week skipped.' : op === 'pause' ? 'Schedule paused. Existing meetings are unchanged.' : 'Schedule saved.')
      reload()
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  function edit(row, week) {
    const exception = row.exceptions.find(x => x.sunday === week)
    setForm({ ...row, week, starts:clock(exception?.starts || row.starts), weekday:exception?.weekday || row.weekday })
    setError(''); setNotice('')
  }
  return <section className="space-y-4">
    <h2 className="text-xl font-bold">Meeting Schedule</h2>
    <p className="text-sm">Each Sunday at 6 AM local time, TM Ops prepares meetings for that Sunday through Saturday. Open drafts from Action Center. Existing meetings keep their dates and times.</p>
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error} {!rows && <button className={secondary} onClick={() => retry(n => n+1)}>Retry</button>}</p>}
    {notice && <p role="status">{notice}</p>}
    {!rows ? !error && <p>Loading schedule…</p> : <>
      <form onSubmit={e => { e.preventDefault(); save(single ? 'move' : form.id ? 'save' : 'add') }}>
        <fieldset disabled={busy} className="rounded-xl border bg-white dark:bg-tm-dark-card p-4 space-y-4">
          <legend className="px-2 font-bold">{single ? 'Change one week' : form.id ? 'Edit recurring meeting' : 'Add recurring meeting'}</legend>
          <div className="grid gap-3 text-sm font-medium sm:grid-cols-2 xl:grid-cols-5">
            <label>Meeting<select className={field} disabled={!!form.id} value={form.kind} onChange={e => setForm({ ...blank, kind:e.target.value, weekday:e.target.value==='friday'?5:1 })}>
              {Object.entries(meetingTypes).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
            {gm ? <>
              <label>Location<select required disabled={!!form.id} className={field} value={site?.id || ''} onChange={e => change({ location_id:e.target.value, gm_id:'' })}>
                <option value="">Select location</option>{data.sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></label>
              <label>General Manager<select required disabled={single} className={field} value={form.gm_id || ''} onChange={e => change({ gm_id:e.target.value })}>
                <option value="">Select GM</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
            </> : <>
              <label>Market<select required disabled={!!form.id} className={field} value={form.market || ''} onChange={e => change({ market:e.target.value })}>
                <option value="">Select market</option>{data.markets.map(m => <option key={m}>{m}</option>)}
              </select></label>
              <label>Time zone<select disabled={single} className={field} value={form.zone} onChange={e => change({zone:e.target.value})}>{zones.map(z => <option key={z}>{z}</option>)}</select></label>
            </>}
            <label>Day<select className={field} disabled={!gm} value={form.weekday} onChange={e => change({weekday:Number(e.target.value)})}>{days.map((d,i) => <option key={d} value={i || 7}>{d}</option>)}</select></label>
            <label>Time {gm && (site?.timezone || '(site local)')}<input className={field} type="time" required value={form.starts} onChange={e => change({starts:e.target.value})} /></label>
            {single && <label>Week of Sunday<select className={field} value={form.week} onChange={e => edit(selected,e.target.value)}>{weeks.map(w => <option key={w} value={w}>{w} – {shiftDate(w,6)}</option>)}</select></label>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className={primary}>{single ? 'Reschedule this week' : form.id && !form.enabled ? 'Save and resume' : 'Save schedule'}</button>
            {single && <button className={secondary} type="button" onClick={() => save('skip')}>Skip this week</button>}
            {single && selected.exceptions.some(x => x.sunday===form.week) && <button className={secondary} type="button" onClick={() => save('reset')}>Restore regular time</button>}
            {form.id && <button className={secondary} type="button" onClick={() => setForm(blank)}>Cancel</button>}
          </div>
        </fieldset>
      </form>
      <h3 className="font-bold">My weekly meetings</h3>
      {!rows.length && <p>No recurring meetings yet.</p>}
      <ul className="divide-y rounded-xl border bg-white dark:bg-tm-dark-card">{rows.map(row => <li key={row.id} className="flex flex-wrap justify-between items-center gap-3 p-4 text-sm">
        <div><strong>{meetingTypes[row.kind]} · {row.market || data.sites.find(s => s.id===row.location_id)?.name}</strong>
          <p>{!row.enabled && 'Paused · '}{when(row)} · {row.zone}</p>
          {row.gm_id && <p>{data.people.find(p => p.id===row.gm_id && p.location_id===row.location_id)?.name || 'Choose an active GM to resume drafts'}</p>}
          {row.exceptions.map(x => <p key={x.sunday}>Week of {x.sunday} · {x.skip ? 'Skipped' : when(x)}</p>)}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={secondary} disabled={busy} onClick={() => edit(row)}>{row.enabled ? 'Edit' : 'Review and resume'}</button>
          {row.enabled && <>
            <button className={secondary} disabled={busy} onClick={() => edit(row,weeks[1])}>Change one week</button>
            <button className={secondary} disabled={busy} onClick={() => save('pause',row)}>Pause</button>
          </>}
        </div>
      </li>)}</ul>
    </>}
  </section>
}
