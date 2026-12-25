import { sunday } from '../utils/laborPlanner'
import { useNavigate, useLocation } from 'react-router-dom'
import { shiftDate } from '../utils/budgetRevenue'
import { useEffect, useState } from 'react'
import NavBar from '../components/NavBar'
import { useDisplayAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { localChecklistDate, weeklyPeriodStart } from '../utils/checklistRules'

const panel = 'rounded-xl border bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-card'
const field = 'block min-w-0 max-w-full rounded-lg border bg-white px-3 py-2 dark:bg-tm-dark-surface'
const button = 'rounded-lg border px-3 py-2 font-semibold disabled:opacity-50'

const tabs = ['To do', 'Parts needed', 'Downtime', 'Weekly PM', 'Completed']

export function Repair({ job, sites, close, refresh }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setBusy(true)
    try {
      const result = await supabase.rpc('maintenance_save', {
        p_id: job.id ?? null, p_revision: job.revision ?? null,
        p_location: values.get('site'), p_description: values.get('description'),
        p_status: values.get('status'), p_parts: values.get('parts'), p_notes: values.get('notes'),
      })
      if (result.error) throw result.error
      close()
      refresh()
    } catch (err) { setError(err.message); setBusy(false) }
  }
  return <form className={panel} onSubmit={save} data-update-block>
    <fieldset disabled={busy} className="grid min-w-0 gap-3 text-sm">
      <legend className="mb-2 font-bold">{job.id ? job.description : 'New repair'}</legend>
      {!job.id && <>
        <label>Location<select name="site" required className={field} defaultValue={job.location_id || ''}>
          <option value="">Choose location</option>{sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
        </select></label>
        <label>Repair needed<input name="description" required maxLength={500} defaultValue={job.description} className={field+' w-full'} /></label>
      </>}
      <label>Status<select name="status" defaultValue={job.status} className={field}>
        {['Open','In progress','Waiting for parts','Completed'].map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label>Parts needed<textarea name="parts" maxLength={1000} defaultValue={job.parts} className={field+' w-full'} /></label>
      <label>Work notes<textarea name="notes" maxLength={4000} defaultValue={job.notes} className={field+' w-full'} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="flex gap-2"><button className={button+' bg-tm-navy text-white'}>Save repair</button>
        <button type="button" className={button} onClick={close}>Cancel</button></div>
    </fieldset>
  </form>
}

export default function Maintenance() {
  const { maintenance, managerPreview, user } = useDisplayAuth()
  return <div className="min-h-screen bg-tm-cream text-tm-navy dark:bg-tm-dark-bg dark:text-tm-dark-text">
    <NavBar />
    {maintenance && !managerPreview ? <Board key={user.id} /> : <p className="p-6">Maintenance access required.</p>}
  </div>
}

export function Board() {
  const navigate = useNavigate()
  const [date, setDate] = useState(() => localChecklistDate(Intl.DateTimeFormat().resolvedOptions().timeZone))
  const week = sunday(date)
  const [version, refresh] = useState(0)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [site, setSite] = useState('')
  const route = useLocation()
  const routeTab = tabs.includes(route.state?.board) ? route.state.board : tabs[0]
  const [tab, showTab] = useState(routeTab)
  useEffect(() => { showTab(routeTab) }, [route.key, routeTab])
  function setTab(board) {
    showTab(board)
    navigate('/maintenance', { replace: true, state: { ...route.state, board } })
  }
  const [editing, edit] = useState(null)
  const [grouping, setGrouping] = useState(false)
  const [groupError, setGroupError] = useState('')
  async function group(primary, other) {
    if (!other || grouping || !window.confirm('Keep “'+primary.description+'” as the primary repair and group “'+other.description+'” under it? The primary status will apply to both. All original details will be retained.')) return
    setGrouping(true)
    setGroupError('')
    try {
      const result = await supabase.rpc('maintenance_group', {p_primary:primary.id,p_revision:primary.revision,p_duplicate:other.id,p_other_revision:other.revision})
      if (result.error) throw result.error
      refresh(v=>v+1)
    } catch (err) { setGroupError(err.message) }
    finally { setGrouping(false) }
  }
  useEffect(() => {
    let current = true
    setError('')
    setData(null)
    setGroupError('')
    supabase.rpc('maintenance_board', { p_week: week }).then(result => {
      if (!current) return
      if (result.error) setError(result.error.message)
      else setData(result.data)
    })
    return () => { current = false }
  }, [week, version])

  const sites = data?.sites || []
  const stamp = (value,id) => new Date(value).toLocaleString('en-US',{timeZone:sites.find(s=>s.id===id)?.timezone || 'America/Chicago'})
  const label = id => sites.find(s => s.id === id)?.name || 'Archived location'
  const scoped = rows => (rows || []).filter(row => !site || site === row.location_id)
  const jobs = scoped(data?.jobs)
  const todo = jobs.filter(j => j.status !== 'Completed' || j.awaiting_pm)
  const candidates = job => todo.filter(d=>d.id!==job.id && d.location_id===job.location_id && !d.withdrawn && !d.awaiting_pm && !d.duplicates?.length)
  const parts = todo.filter(j => !j.awaiting_pm && (j.parts.trim() || j.status === 'Waiting for parts' || j.duplicates?.some(d=>d.parts.trim() || d.status==='Waiting for parts')))
  const downtime = scoped(data?.downtime).sort((a,b) => Number(!!a.ended_at) - Number(!!b.ended_at))
  const ongoing = downtime.filter(row => !row.ended_at).length
  const pm = sites.filter(s => !site || site === s.id).map(s => ({
    ...s, checklist: data?.pm?.find(row => row.location_id === s.id),
  }))
  const done = jobs.filter(j => j.status === 'Completed' && !j.awaiting_pm)
  const lists = [todo, parts, downtime, pm, done]
  const rows = lists[tabs.indexOf(tab)]
  return <main className="mx-auto max-w-screen-xl space-y-4 p-4">
    <header className="rounded-xl bg-tm-navy p-5 text-white">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Maintenance</h1>
        <button type="button" className={button + ' inline-flex min-h-11 items-center gap-3 bg-white text-tm-navy'}
          disabled={!!editing || grouping} onClick={() => setTab('Downtime')}>
          View downtime
          {data && !error && <span className={'rounded-full px-2 py-1 text-sm ' +
            (ongoing ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700')}>
            {ongoing} ongoing
          </span>}
        </button>
      </div>
      <p className="mt-1 text-sm">Open repairs and ongoing downtime carry forward. Select a week for PM checklists, downtime history and completed repairs.</p>
    </header>
    <fieldset disabled={!!editing || grouping} className="flex min-w-0 flex-wrap items-end gap-3 text-sm">
      <label className="min-w-0">Location<select className={field} value={site} onChange={e => setSite(e.target.value)}>
        <option value="">All locations</option>{sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
      <label>Week containing<input className={field} type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} /></label>
      <button className={button} onClick={() => refresh(v => v+1)}>Refresh</button>
      <button className={button} onClick={() => navigate('/reports', { state: {
        report:'revenue_impact', impactTab:'Downtime', impactSite:site, dateRange:{start:week,end:shiftDate(week,6)},
      } })}>Revenue Impact</button>
      <button disabled={!data} className={button+' bg-tm-navy text-white'} onClick={() => edit({ location_id: site })}>New repair</button>
      <div className="flex w-full flex-wrap gap-2">{tabs.map((name,i) =>
        <button key={name} aria-pressed={tab === name} className={button+(tab === name ? ' bg-tm-navy text-white' : '')}
          onClick={() => setTab(name)}>{name} {data && lists[i].length}</button>)}</div>
    </fieldset>
    {groupError && <p role="alert">{groupError}</p>}
    {editing && <Repair job={editing} sites={sites} close={() => edit(null)} refresh={() => { setTab('To do'); refresh(v => v+1) }} />}
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">Loading maintenance…</p> :
      !rows.length ? <p className={panel}>No items in this view.</p> :
      tab === 'Weekly PM' ? <>
        <h2 className="font-bold">Week of {week} · PM cycle starting {weeklyPeriodStart(shiftDate(week,1))} · {pm.filter(s => s.checklist?.status === 'submitted').length} of {pm.length} submitted</h2>
        {pm.map(({ id, name, checklist }) => <details key={id} className={panel}>
          <summary className="cursor-pointer font-bold">{name} · {checklist?.status || 'Not started'}</summary>
          {checklist?.submitted_at ? <>
            <p>{checklist.manager} · {stamp(checklist.submitted_at,id)}</p>
            {checklist.items?.map((item,i) => <div key={i} className="border-t py-2 text-sm">
              <strong>{item.section} · {item.text}</strong>
              <p>{item.answer} {item.explanation}</p>
              {item.service === true && <p className="font-semibold">Service requested · {item.note}</p>}
            </div>)}
          </> : <p>Responses appear after submission.</p>}
        </details>)}
      </> : tab === 'Downtime' ? downtime.map(d => <article className={panel} key={d.id}>
        <h2 className="font-bold">{label(d.location_id)} · {d.reason}</h2>
        <p>{stamp(d.started_at,d.location_id)} – {d.ended_at ? stamp(d.ended_at,d.location_id) : 'Ongoing'}</p>
        <p>{d.details}</p><p>{d.resolution}</p>
        <button disabled={!!editing || grouping} className={button} onClick={() => { window.scrollTo(0,0); edit({ location_id: d.location_id,
          description: ('Downtime · '+stamp(d.started_at,d.location_id)+' · '+d.reason).slice(0,500), notes: d.details }) }}>Create repair</button>
      </article>) : rows.map(job => <article key={job.id} className={panel+' space-y-2 break-words'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">{label(job.location_id)} · {job.awaiting_pm ? 'Awaiting Weekly PM confirmation' : job.status}</h2>
          <button className={button} disabled={!!editing || grouping} onClick={() => { edit(job); window.scrollTo(0,0) }}>Edit repair</button>
        </div>
        <p className="text-xs">{job.submission_id ? 'Weekly PM' : 'Manual'} · {stamp(job.created_at,job.location_id)}</p>
        {job.withdrawn && <p className="font-semibold">Removed on corrected PM. Review before closing.</p>}
        <p className="font-semibold">{job.description}</p>
        <p className="whitespace-pre-wrap">{job.request_note}</p>
        {job.parts && <p>Parts needed · {job.parts}</p>}
        <p className="whitespace-pre-wrap">{job.notes}</p>
        {job.review_result && <p className="font-semibold">Weekly PM · {job.review_result} {job.review_note}</p>}
        {job.awaiting_pm && <p>Maintenance marked the work complete. The next Weekly PM will ask the site to verify it.</p>}
        {job.duplicates?.length > 0 && <details>
          <summary className="cursor-pointer font-semibold">Grouped requests ({job.duplicates.length})</summary>
          {job.duplicates.map(d=><div key={d.id} className="mt-2 border-l-4 pl-3 whitespace-pre-wrap">
            <strong>{d.description}</strong> · {stamp(d.created_at,d.location_id)} · {d.submission_id ? 'Weekly PM' : 'Manual'} · {d.withdrawn ? 'Withdrawn' : d.status+' at grouping'}
            <p>{d.request_note}</p><p>{d.parts}</p><p>{d.notes}</p>
          </div>)}
        </details>}
        {!job.withdrawn && job.status!=='Completed' && candidates(job).length>0 && <label className="block text-sm">Group another repair under this one
          <select aria-label={'Group duplicate under '+job.description} className={field+' w-full'} value="" disabled={!!editing || grouping}
            onChange={e=>group(job,todo.find(d=>d.id===e.target.value))}>
            <option value="">Choose an open repair at this location</option>
            {candidates(job)
              .map(d=><option key={d.id} value={d.id}>{d.description} · {d.request_note?.slice(0,90)} · {stamp(d.created_at,d.location_id)}</option>)}
          </select>
        </label>}
      </article>)}
  </main>
}
