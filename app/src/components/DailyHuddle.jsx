import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { huddleSources } from '../utils/huddleSources.js'
import { huddlePlan, budFields } from '../utils/dailyHuddle.js'
import { shiftDate, budgetMonthStart } from '../utils/budgetRevenue.js'
import { pct1 } from '../utils/budgetMath.js'
import { weatherCoordinates } from '../leadership/weatherCoordinates.js'
import { fetchSiteForecast } from '../leadership/weekendWeather.js'
import { withViewWrite } from '../utils/managerViewPolicy.js'
import useEntryDraft from '../hooks/useEntryDraft'
import EntryDraftNotice from './EntryDraftNotice'
import { tunnelCleaning } from '../utils/tunnelCleaning.js'
import tunnelMap from '../assets/arch-a-day.png'
import '../styles/dailyHuddle.css'
import printLayout from '../styles/huddlePrint.css?inline'

const team = { promos:'Promotions and contests', service:'Guest service focus', training:'Training focus this week',
  recognition:'Team member recognition', updates:'Home office and HR updates' }
const ops = { safety:'Safety focus', quality:'Tunnel and wash quality', staff:'Staffing and assignments', equipment:'Equipment and maintenance' }
const handoff = { follow:'What needs follow-up?', owner:'Assigned to', due:'Due by' }
const blank = Object.fromEntries(['leader','traffic','priority','expected',...Object.keys({...team,...ops,...handoff})].map(k=>[k,'']))
const show = value => value == null ? '—' : value.toLocaleString('en-US')
const dayLabel = (date, full=false) => new Date(date+'T12:00Z').toLocaleDateString('en-US',
  { timeZone:'UTC', month:'short',day:'numeric', ...(full ? {weekday:'long',year:'numeric'} : {}) })
const temperature = n => n == null ? '—' : n+'°F'
const read = async request => {
  const { data, error } = await request
  if (error) throw error
  return data
}

function TunnelCleaning({ date }) {
  const section = tunnelCleaning(date)
  if (!section) return <section className="dh-clean">
    <div><h3>Arch-A-Day · Sunday</h3>No scheduled section. Continue routine housekeeping and address hazards immediately.</div>
  </section>

  const { number, title, bounds, task } = section
  return <section className="dh-clean">
    <figure>
      <div className="dh-band">
        <img src={tunnelMap} alt={`Overhead view of ${title}, ${bounds}, in vehicle travel direction`}
          style={{ objectPosition: `center ${(number - 1) * 20}%` }} />
      </div>
      <figcaption>Section {number} of 6 · {bounds}</figcaption>
    </figure>
    <div>
      <h3>Arch-A-Day · {title}</h3>
      <p>{task}</p>
      <p>Use your site’s markers. Include both walls, windows, equipment, floor and drains. Follow the Arch-A-Day safety steps in Resource Center before cleaning.</p>
    </div>
  </section>
}

function Weather({ day }) {
  if (day === undefined) return <p>Loading forecast…</p>
  if (!day || day.high == null) return <p>Forecast unavailable {day?.alerts?.join(' · ')}</p>
  const wet=(day.hours||[]).filter(h=>h.rain>=50)
  const hour=h=>((+h.slice(0,2)%12)||12)+(h<'12:00'?' AM':' PM')
  return <div>
    <strong>{day.conditions.join(' · ') || 'Local forecast'}</strong>
    <p>High {temperature(day.high)} · Low {temperature(day.low)} · Rain during open hours {day.rain == null ? '—' : day.rain+'%'}</p>
    {wet.length>0 && <p>First rain chance ≥50% at {hour(wet[0].time)} · {wet.length} {wet.length===1?'hour':'hours'} total.</p>}
    {day.alerts?.length>0 && <strong role="alert">{day.alerts.join(' · ')}</strong>}
  </div>
}

function Traffic({plan:p, warnings, original}) {
  if (p.closed) return <p>Closed per location settings. No traffic forecast.</p>
  const m=p.model, v=m.volume, latest=p.comparisons[0]
  const am=Math.round(v.total*m.amShare)
  const signed=x=>x>0?'+'+x:String(x)
  return <section className="dh-traffic">
    <h3>Traffic forecast · {v.total==null ? 'Insufficient history' : m.confidence+' confidence'}</h3>
    {v.total!=null && <p><strong>{v.base}</strong> typical washes · {signed(v.trend)} recent trend · {v.weather==null ?
      'No weather adjustment' : signed(v.weather)+' weather'} → <strong>{v.total} projected washes</strong></p>}
    <p>{v.total==null ? 'Need three completed DVT days. Enter expected opportunities manually.' :
      m.sample+' '+(v.weather!=null?'weather matches':m.sameDay?'matching weekdays':'recent days')+
      ' · '+am+' AM / '+(v.total-am)+' PM washes · '+(m.curves>=3?m.curves+' verified Daily Logs':'Split by open hours')+'.'}</p>
    {original!=null && <p>First saved projection · {original} washes</p>}
    {latest && <p>Last 28 days · {p.comparisons.length} compared · Average miss {p.error} washes{p.bias && p.comparisons.length>1 ? ', trending '+Math.abs(p.bias)+(p.bias>0?' high':' low') : ''}.
      Latest · {dayLabel(latest.day)} predicted {latest.washes}, DVT {latest.actual}.</p>}
    {warnings.length>0 && <p role="status">Unavailable · {warnings.join(', ')}</p>}
  </section>
}

function Numbers({ plan:p, date }) {
  const prior = shiftDate(date,-1)
  const rows = [
    ['Washes','washes',show,show(p.washes)],['Opportunities','retail',show,show(p.retail)],
    ['Memberships sold','plansSold',show,show(p.sales)],['Conversion','conversion',pct1,p.capture+'%'],
    ['Better + Best','premium',show,show(p.premium)],['P-mix','pmix',pct1,p.mix+'%'],
  ]
  return <section className="dh-numbers">
    <div>
      <h3>Scoreboard</h3>
      <table><thead><tr><th>Results</th><th>Yesterday</th><th>MTD</th><th>Day plan</th></tr></thead>
        <tbody>{rows.map(([label,key,fmt,target]) => <tr key={key}>
          <th scope="row">{label}</th><td>{fmt(p.yesterday?.[key])}</td><td>{fmt(p.mtd?.[key])}</td>
          <td>{p.closed ? '—' : target}</td></tr>)}</tbody>
      </table>
      <p>Yesterday · {dayLabel(prior)} · {p.official?'DVT':p.yesterday?'Preliminary budget':'Unavailable'}. MTD · {dayLabel(budgetMonthStart(date))} – {dayLabel(prior)} · {p.officialMonth?'DVT':p.mtd?'Preliminary budget':'Unavailable'}.</p>
      {(!p.yesterday || !p.mtd) && <p role="status">Refresh after the next import or morning entry.</p>}
    </div>
    <div className="dh-target">
      <h3>Membership goal</h3>
      <strong>{p.closed ? 'Closed' : show(p.sales)}</strong>
      <p>{p.closed ? 'No sales goal for this date.' : p.sales==null ? 'Enter expected opportunities to set a goal.' :
        show(p.retail)+' expected opportunities × '+p.capture+'% capture, rounded up.'}</p>
      <table><thead><tr><th>Sales</th><th>AM</th><th>PM</th><th>Total</th></tr></thead>
        <tbody><tr><th>Yesterday</th><td>{show(p.split?.am)}</td><td>{show(p.split?.pm)}</td><td>{show(p.yesterday?.plansSold)}</td></tr>
          <tr><th>Goal</th><td>{show(p.am)}</td><td>{show(p.pm)}</td><td>{show(p.sales)}</td></tr></tbody>
      </table>
      <p>28-day targets with 10% conversion and 60% mix floors. {p.split ? 'Actuals use the noon Daily Log.' : 'No verified noon split.'}</p>
    </div>
  </section>
}

export default function DailyHuddle({ location, date, today, account, goToday }) {
  const printStyle = useRef(null)
  useEffect(() => {
    const style = printStyle.current
    const sheet = style.parentElement
    function fitSheet() {
      // beforeprint still uses screen media in Chromium. Measure the actual notes
      // at Letter width with 0.4" margins and reserve a little vertical slack.
      style.media = 'all'
      try {
        for (let percent = 100; percent >= 65; percent -= 5) {
          const scale = percent / 100
          sheet.style.setProperty('--huddle-scale', String(scale))
          sheet.style.width = (7.7 / scale) + 'in'
          if (sheet.getBoundingClientRect().height <= 10 * 96) break
        }
      } finally {
        sheet.style.removeProperty('width')
        style.media = 'print'
      }
    }
    window.addEventListener('beforeprint', fitSheet)
    return () => window.removeEventListener('beforeprint', fitSheet)
  }, [])
  const [refresh, reload] = useState(0)
  const [data, setData] = useState(null)
  const [forecast, setForecast] = useState()
  const [failure, setFailure] = useState('')
  const [saved, setSaved] = useState(null)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const site = location.id
  const args = { p_site:site, p_day:date }
  const draft = useEntryDraft('huddle',account,site,date,{ ...blank,...saved?.fields },!!saved,saved?.revision)
  const fields = draft.value
  const disabled = !account || (!data && !failure) || forecast===undefined || !saved || saving || draft.conflict

  useEffect(() => {
    let active = true
    read(supabase.rpc('site_daily_huddle',args)).then(row => {
      if (active) setSaved(row || { revision:0 })
    }).catch(() => { if (active) setMessage('Huddle notes unavailable. Reopen this tab to retry.') })
    return () => { active=false }
  }, [site,date])

  useEffect(() => {
    let active = true
    setFailure(''); setForecast(undefined); setData(null)
    const controller = new AbortController()
    const history = read(supabase.from('budget_daily_entries').select(budFields).eq('location_id',site)
      .eq('entry_date',date)).catch(()=>[])
    const hours = read(supabase.from('app_settings').select('value').eq('key','operating_hours').maybeSingle())
    const sources=huddleSources(supabase,location,date,date===today,controller.signal)
    Promise.all([history,hours,sources]).then(([entries,config,inputs])=>{
      if (active) setData({ entries, settings:config?.value, ...inputs })
    }).catch(()=>{ if (active) setFailure('Forecast inputs could not load. Refresh to retry.') })
    const point = weatherCoordinates[location.site_code?.split('-')[0]]
    if (point && date===today) hours.then(config=>fetchSiteForecast(location,point,[date],config?.value,true,true))
      .then(result=>{ if (active) setForecast(result.days[0] || null) }).catch(()=>{ if (active) setForecast(null) })
    else setForecast(null)
    return ()=>{ active=false; controller.abort() }
  },[site,date,today,refresh])

  async function save() {
    setSaving(true); setMessage('')
    try {
      const result = await withViewWrite(()=>read(supabase.rpc('site_daily_huddle',
        { ...args,p_fields:fields,p_revision:saved.revision,
          p_projection:date===today && plan && !plan.closed ? plan.washes : null })))
      draft.clear(); setSaved(result)
    } catch (error) {
      setMessage(error.code==='40001' ? 'Another person saved changes. Reopen Daily Huddle to review your draft against their changes.' : 'Huddle could not be saved. Try again.')
    } finally { setSaving(false) }
  }
  const plan = useMemo(()=>data && forecast!==undefined && huddlePlan({
    ...data,date,location,forecast,expected:fields.expected,records:saved?.records
  }),[data,date,location,forecast,fields.expected,saved])
  function input(key,label,small=false) {
    const props = { disabled:disabled || (key==='expected' && plan?.closed), value:fields[key],
      onChange:e=>{
        const value=e.target.value
        if (key==='expected' && !/^[0-9]{0,5}$/.test(value)) return
        setMessage(''); draft.change({ ...fields,[key]:value })
      } }
    // Chromium can retain the initial disabled editing state on a textarea after loading.
    return <label key={key}>{label}
      {small ? <input {...props} inputMode={key==='expected'?'numeric':'text'} maxLength={key==='expected'?5:100}
        placeholder={key==='expected' && plan?.baseline!=null ? String(plan.baseline) : ''} /> :
        <textarea key={String(disabled)} {...props} maxLength={500} rows={2} />}
      <span className="dh-paper">{fields[key] || (key==='expected' ? show(plan?.baseline) : ' ')}</span>
    </label>
  }
  return <article className="dh" data-update-save={saving || undefined}>
    <style ref={printStyle} media="print">{printLayout}</style>
    <header><div><h2>Daily Huddle</h2><p>{location.name} · {dayLabel(date,true)}</p></div>
      <div className="dh-buttons">
        {date!==today && <button onClick={goToday}>Today</button>}
        <button onClick={()=>reload(n=>n+1)}>Refresh</button>
        <button disabled={!plan || (!saved && !message)} onClick={()=>window.print()}>Print huddle</button>
        {account && <button disabled={disabled} onClick={save}>{saving?'Saving…':'Save huddle'}</button>}
      </div>
    </header>
    <div className="dh-status">
      {message && <p role="alert">{message}</p>}
      {draft.info ? <EntryDraftNotice info={draft.info} saving={saving} /> :
        saved?.updated_at && <p role="status">Saved {new Date(saved.updated_at).toLocaleString('en-US',{timeZone:location.timezone || 'America/Chicago'})} site time</p>}
    </div>
    <div className="dh-top">
      <section><h3>{date===today ? 'Today’s forecast · NWS' : 'Weather'}</h3>
        {date===today ? <Weather day={forecast} /> : <p>Choose Today for the live forecast.</p>}
        {plan && <p>{plan.closed?'Closed':plan.hours.open+' – '+plan.hours.close+' local time'}</p>}
      </section>
      {input('leader','Huddle leader',true)}{input('priority','Top priority for this shift')}
    </div>
    {plan ? <>
      <Numbers plan={plan} date={date} />
      <Traffic plan={plan} warnings={data.warnings} original={saved?.original} />
      <div className="dh-top">
        {input('expected','Expected opportunities',true)}
        <p>{plan.closed ? 'Closed' : plan.baseline==null ? 'DVT estimate unavailable.' :
          'DVT estimate · '+plan.baseline+' opportunities. Clear your adjustment to restore it.'}</p>
        {input('traffic','Weather and traffic notes')}
      </div>
    </> : <p role="status">{failure || 'Loading DVT, weather and traffic history…'}</p>}
    <TunnelCleaning date={date} />
    <div className="dh-columns">{[['Guest experience and team updates',team],['Site operations',ops]].map(([title,list]) =>
      <section key={title}><h3>{title}</h3>{Object.entries(list).map(([key,label])=>input(key,label))}</section>)}</div>
    <section><h3>Shift handoff</h3><div className="dh-top">{Object.entries(handoff).map(([key,label])=>input(key,label,key!=='follow'))}</div></section>
  </article>
}
