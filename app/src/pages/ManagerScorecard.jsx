import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useDisplayAuth } from '../contexts/AuthContext'
import { useInitialLocation, useRememberLocation } from '../hooks/useEntryLocation'
import NavBar from '../components/NavBar'
import { supabase } from '../lib/supabase'
import { siteStamp } from '../utils/siteClock.js'
import { scorecardMonths } from '../utils/scorecard.js'
import { score } from '../utils/managerScore.js'
import { readCard, currentCard } from '../utils/readManagerScore.js'

const control = 'rounded-lg border border-tm-teal px-3 min-h-11 bg-white dark:bg-tm-dark-surface disabled:opacity-50'
const panel = 'rounded-xl bg-white shadow-sm dark:bg-tm-dark-surface border border-gray-200 dark:border-tm-dark-border p-4'
const monthName = date => new Date(date+'T12:00Z').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})
const cardId = h => [h.site,h.month,h.version].join('/')
const calculate = h => score(h.evidence,h.version)

function Evidence({card,measure}) {
  const {laborWeeks,actionDetails,safety}=card.evidence
  const lines=card.details?.[measure] ?? []
  return <>
    {measure==='audit' && safety && <p>Quarterly Safety Audit · {safety} · informational only</p>}
    {measure==='labor' && laborWeeks?.map(w=><p key={w.ending}>
      Week ending {w.ending} · {w.percentageOnly ? 'Percentage budget only' :
        (w.worked==null?'Payroll pending':w.worked+' h worked')+' · '+(w.budget>0?w.budget+' h adjusted budget':'Budget unavailable')}
    </p>)}
    {measure==='actions' && actionDetails?.map((a,i)=><p key={i} className="break-words">
      {a.due} · {a.title} · <strong>{a.status}</strong>
    </p>)}
    {lines.map((line,i)=><p key={i}>{line}</p>)}
  </>
}

function Breakdown({card,history}) {
  const {total,available,rows,band,pending} = calculate(card)
  const previous = history.find(h => h.manager===card.manager && h.site===card.site &&
    h.version===card.version && h.month===scorecardMonths(card.month)[1])
  const prior = previous && calculate(previous)
  const change = prior?.total!=null && total!=null ? +(total-prior.total).toFixed(2) : null
  return <>
    <section className="rounded-xl bg-slate-900 text-white p-5 flex flex-wrap justify-between items-center gap-3">
      <div>
        <p className="text-teal-200">{card.name} · {card.location}</p>
        <h2 className="text-xl font-bold">{monthName(card.month)} · {!card.version ? 'Legacy' : card.published ? 'Final' : 'Live through '+card.end}</h2>
        <p>{card.published ? 'Published '+new Date(card.published).toLocaleDateString() :
          card.version ? 'DVT through '+(card.through || 'pending') : 'Awaiting verification'}</p>
      </div>
      <div>
        <strong className="text-3xl">{total ?? '—'} / 100</strong>
        <p>{band}{!card.published && !pending && ' · Preview'}</p>
        {change!=null && <p>{change>0?'+':''}{change} points vs prior month</p>}
      </div>
    </section>
    <p className="text-sm">Based on {available} possible points, scaled to 100. Not applicable items carry no weight.
      {pending && ' Missing or partial coverage prevents finalization.'} Select a measure for its sources and exceptions. Proportional measures earn the actual share of target, capped at full credit. Labor and uptime use tiers.</p>
    {card.details?.partialReviews && <p>Google reviews cover part of the period. Expand Google rating to check dates.</p>}
    {!!card.evidence.actionDetails?.some(a=>a.status==='Overdue') && <p className="text-red-700 dark:text-red-300">
      Overdue actions · {card.evidence.actionDetails.filter(a=>a.status==='Overdue').length}. Expand Leadership follow-through for deadlines.
    </p>}
    <div className="grid gap-3 md:grid-cols-2">
      {rows.map(({key,label,detail,points,max,lost,rule}) =>
        <details key={key} className={panel}>
          <summary className="cursor-pointer">
            <strong>{label}</strong>
            <span className={"ml-2 inline-block font-bold "+(points===max?"text-green-700 dark:text-green-300":"")}>{points==null ? '—' : +points.toFixed(2)} / {max}</span>
            <span className="block mt-1 text-sm">{detail}
              {lost>0 && <span className="ml-2 font-semibold text-red-700 dark:text-red-300">−{lost} pts</span>}</span>
          </summary>
          <div className="mt-3 text-sm space-y-2"><p>{rule}</p>
            <Evidence card={card} measure={key}/>
          </div>
        </details>)}
    </div>
  </>
}

export function Review({site,profile,month,admin,onPublished}) {
  const [manager,setManager] = useState('')
  const [selection,setSelection] = useState('')
  const [revision,refresh] = useState(0)
  const [data,setData] = useState(null)
  const [error,setError] = useState('')
  const [saving,setSaving] = useState(false)
  useEffect(() => {
    let current = true
    readCard(supabase,site,month,manager).then(result => {
      if (current) setData(result)
    }).catch(err => { if (current) setError(err.message) })
    return () => { current=false }
  },[site,month,manager,revision])
  function reload(id) {
    setSelection('')
    setManager(id)
    setData(null)
    setError('')
    refresh(n => n+1)
  }
  const history = data?.history ?? []
  const selected = history.find(h => cardId(h)===selection)
  const linked = history.some(h => h.site===site.id && h.month===month && h.version===0)
  const person = data?.people.find(p => p.id===data.manager)
  const active = data && currentCard(data,site,month,profile.name)
  const live = active && !active.published ? active : null
  const card = selected || active
  const trend = history.filter(h => h.version===1 && h.manager===card?.manager).slice(0,12).reverse()

  async function publish(legacy) {
    const action = legacy ? 'Share legacy ratings for '+data.legacy.name : 'Finalize '+calculate(live).total+' / 100'
    if (!window.confirm(action+' at '+site.name+' for '+monthName(month)+' with '+person.name+' ('+person.id+')? Confirm the account and period. This cannot be overwritten.')) return
    setSaving(true)
    try {
      await readCard(supabase,site,month,person.id,legacy ? {p_legacy:data.legacy} : {p_publish:data.inputs})
      reload(person.id)
      onPublished?.()
    } catch (err) { setError(err.message) }
    finally { setSaving(false) }
  }
  return <>
    <div className="flex gap-3 items-center flex-wrap">
      {admin && data && <label>GM account <select className={control} disabled={saving}
        value={data.manager || ''} onChange={e => reload(e.target.value)}>
        <option value="">Select a GM</option>
        {data.people.map(p => <option key={p.id} value={p.id}>{p.name} · {p.id.slice(0,8)}</option>)}
      </select></label>}
      <button className={control} disabled={saving} onClick={() => reload(manager)}>Refresh scorecard</button>
      {selected && <button className={control} onClick={() => setSelection('')}>Back to {monthName(month)}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading scorecard…</p>}
    {data && <>
      {admin && data.people.length===0 && <p>No active GM account assigned to this location.</p>}
      {data.warning && !selected && <p role="alert">Some reports could not load. {data.warning}</p>}
      {card ? <Breakdown card={card} history={history}/> : <p>{!data.manager ?
        'A unique GM account is needed for live scoring. Published scores are available below.' : 'Waiting for the first completed day.'}</p>}
      {admin && person && !selected && <div className={panel+' space-y-3'}>
        {live && <div>
          <p>Verify the manager, source reports and month before publishing. Only closed months with complete data can be finalized.</p>
          <button className={control} disabled={saving || month.slice(0,7)===data.today.slice(0,7) || calculate(live).pending || !calculate(live).available}
            onClick={() => publish(false)}>Finalize scorecard</button>
        </div>}
        {data.legacy && !linked && <details>
          <summary className="cursor-pointer">Verify legacy score for {data.legacy.name || 'unnamed manager'}</summary>
          <Breakdown card={{...data,month,site:site.id,location:site.name,name:data.legacy.name,version:0,evidence:data.legacy.values,published:null}} history={[]}/>
          <button className={control} disabled={saving || data.legacy.values.includes(null)} onClick={() => publish(true)}>Share verified legacy score</button>
        </details>}
      </div>}
      <section className={panel+' space-y-3'}>
        <h2 className="font-bold text-xl">Score history</h2>
        {!history.length && <p>No scores have been published yet.</p>}
        {trend.length>1 && <div className="flex items-end gap-2 overflow-x-auto pb-2" aria-label="Last twelve finalized scores">
          {trend.map(h => <button key={cardId(h)} onClick={() => { setSelection(cardId(h)); document.getElementById('manager-score-title')?.focus() }} className="text-xs min-w-14" title={h.location}>
            {calculate(h).total}<span className="block bg-tm-teal rounded-t mx-auto w-8" style={{height:calculate(h).total+'px'}}/>{h.month.slice(2,7)}
          </button>)}
        </div>}
        <div className="flex gap-2 flex-wrap">{history.map(h =>
          <button key={cardId(h)} className={control} aria-pressed={cardId(h)===selection} onClick={() => {
            setSelection(cardId(h))
            document.getElementById('manager-score-title')?.focus()
          }}>{monthName(h.month)} · {h.location} · {admin && h.name+' · '}{h.version ? 'Final' : 'Legacy'} · {calculate(h).total}</button>)}</div>
      </section>
    </>}
  </>
}

export default function ManagerScorecard({ title } = {}) {
  const {profile,locations,managerPreview,impersonating} = useDisplayAuth()
  const [params,setParams] = useSearchParams()
  const initial = useInitialLocation()
  const admin = profile.role==='admin'
  const sites = locations.filter(s => !s.exclude_from_reporting && (admin || s.id===profile.location_id))
  const site = sites.find(s => s.id===params.get('site')) || sites.find(s => s.id===initial) || sites[0]
  const current = siteStamp(new Date(),site?.timezone).slice(0,7)
  const requested = params.get('month')
  const month = admin && /^\d{4}-(0[1-9]|1[012])$/.test(requested) && requested<=current ? requested : current
  const allowed = !!site && !managerPreview && !impersonating && profile.is_active && !profile.deleted_at
  useRememberLocation(site?.id,allowed)
  return <div className="min-h-screen bg-tm-cream dark:bg-tm-dark-bg dark:text-tm-dark-text">
    <NavBar/>
    <main className="max-w-5xl mx-auto p-4 space-y-4">
      <h1 id="manager-score-title" tabIndex={-1} className="text-2xl font-bold">{title || (admin ? 'Manager Scorecard' : 'My Scorecard')}</h1>
      {!allowed ? <p>Sign in with your assigned account to see scores.</p> : <>
        {admin && <div className="flex flex-wrap gap-3">
          <label>Location <select className={control} value={site.id} onChange={e => setParams({site:e.target.value,month})}>
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>
          <label>Month <input type="month" className={control} max={current} value={month}
            onChange={e => setParams({site:site.id,month:e.target.value})}/></label>
        </div>}
        <Review key={[profile.id,profile.role,site.id,month].join('/')} site={site} profile={profile} month={month+'-01'} admin={admin}/>
      </>}
    </main>
  </div>
}
