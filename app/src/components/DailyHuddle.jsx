import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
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
  return <div>
    <strong>{day.conditions.join(' · ') || 'Local forecast'}</strong>
    <p>High {temperature(day.high)} · Low {temperature(day.low)} · Rain during open hours {day.rain == null ? '—' : day.rain+'%'}</p>
    {day.alerts?.length>0 && <strong role="alert">{day.alerts.join(' · ')}</strong>}
  </div>
}

function Numbers({ plan:p, date }) {
  const prior = shiftDate(date,-1)
  const rows = [
    ['Washes','washes',show,show(p.washes)],['Nonmember cars','retail',show,show(p.retail)],
    ['Memberships sold','plansSold',show,show(p.sales)],['Conversion','conversion',pct1,p.capture+'%'],
    ['Better + Best','premium',show,show(p.premium)],['P-mix','pmix',pct1,p.mix+'%'],
  ]
  return <section className="dh-numbers">
    <div>
      <h3>Scoreboard</h3>
      <table><thead><tr><th>Budget Tracking</th><th>Yesterday</th><th>MTD</th><th>Day plan</th></tr></thead>
        <tbody>{rows.map(([label,key,fmt,target]) => <tr key={key}>
          <th scope="row">{label}</th><td>{fmt(p.yesterday?.[key])}</td><td>{fmt(p.mtd?.[key])}</td>
          <td>{p.closed ? '—' : target}</td></tr>)}</tbody>
      </table>
      <p>Yesterday · {dayLabel(prior)}. MTD · {dayLabel(budgetMonthStart(date))} – {dayLabel(prior)}.</p>
      {(!p.yesterday || !p.mtd) && <p role="status">Missing results? Save the {dayLabel(date)} morning entry in Budget Tracking, then refresh.</p>}
    </div>
    <div className="dh-target">
      <h3>Membership goal</h3>
      <strong>{p.closed ? 'Closed' : show(p.sales)}</strong>
      <p>{p.closed ? 'No sales goal for this date.' : p.sales==null ? 'Enter expected nonmember cars to set a goal.' :
        show(p.retail)+' expected opportunities × '+p.capture+'% capture, rounded up.'}</p>
      <table><thead><tr><th>Sales</th><th>AM</th><th>PM</th><th>Total</th></tr></thead>
        <tbody><tr><th>Yesterday</th><td>{show(p.split?.am)}</td><td>{show(p.split?.pm)}</td><td>{show(p.yesterday?.plansSold)}</td></tr>
          <tr><th>Goal</th><td>{show(p.am)}</td><td>{show(p.pm)}</td><td>{show(p.sales)}</td></tr></tbody>
      </table>
      <p>Goals split by open hours before and after noon. {p.split ? 'Actuals use the noon Daily Log.' : 'No verified noon split.'}</p>
    </div>
  </section>
}

export default function DailyHuddle({ location, date, today, account, goToday }) {
  const [refresh, reload] = useState(0)
  const [data, setData] = useState(null)
  const [forecast, setForecast] = useState()
  const [failure, setFailure] = useState('')
  const [saved, setSaved] = useState(null)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const site = location.id
  const prior = shiftDate(date,-1)
  const args = { p_site:site, p_day:date }
  const draft = useEntryDraft('huddle',account,site,date,{ ...blank,...saved?.fields },!!saved,saved?.revision)
  const fields = draft.value
  const disabled = !account || !saved || saving || draft.conflict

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
    const history = read(supabase.from('budget_daily_entries').select(budFields).eq('location_id',site)
      .gte('entry_date',shiftDate(date,-55)).lte('entry_date',date))
    const hours = read(supabase.from('app_settings').select('value').eq('key','operating_hours').maybeSingle())
    const logs = read(supabase.from('daily_logs').select('time_slot,split_index,total_washes,basic,good,better,best')
      .eq('location_id',site).eq('log_date',prior)).catch(()=>[])
    Promise.all([history,hours,logs]).then(([entries,config,rows])=>{
      if (!active) return
      setData({ entries, settings:config?.value, logs:rows })
    }).catch(()=>{ if (active) setFailure('Budget Tracking or operating hours could not load. Refresh to retry.') })
    const point = weatherCoordinates[location.site_code?.split('-')[0]]
    if (point && date===today) hours.then(config=>fetchSiteForecast(location,point,[date],config?.value,refresh>0))
      .then(result=>{ if (active) setForecast(result.days[0] || null) }).catch(()=>{ if (active) setForecast(null) })
    else setForecast(null)
    return ()=>{ active=false }
  },[site,date,today,refresh])

  async function save() {
    setSaving(true); setMessage('')
    try {
      const result = await withViewWrite(()=>read(supabase.rpc('site_daily_huddle',
        { ...args,p_fields:fields,p_revision:saved.revision })))
      draft.clear(); setSaved(result)
    } catch (error) {
      setMessage(error.code==='40001' ? 'Another person saved changes. Reopen Daily Huddle to review your draft against their changes.' : 'Huddle could not be saved. Try again.')
    } finally { setSaving(false) }
  }
  const plan = data && huddlePlan({ ...data,date,location,expected:fields.expected })
  function input(key,label,small=false) {
    const props = { disabled:disabled || (key==='expected' && plan?.closed), value:fields[key],
      onChange:e=>{
        const value=e.target.value
        if (key==='expected' && !/^[0-9]{0,5}$/.test(value)) return
        setMessage(''); draft.change({ ...fields,[key]:value })
      } }
    return <label key={key}>{label}
      {small ? <input {...props} inputMode={key==='expected'?'numeric':'text'} maxLength={key==='expected'?5:100}
        placeholder={key==='expected' && plan?.baseline!=null ? String(plan.baseline) : ''} /> :
        <textarea {...props} maxLength={500} rows={2} />}
      <span className="dh-paper">{fields[key] || (key==='expected' ? show(plan?.baseline) : ' ')}</span>
    </label>
  }
  return <article className="dh" data-update-save={saving || undefined}>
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
      <div className="dh-top">
        {input('expected','Expected nonmember cars',true)}
        <p>{plan.closed ? 'Closed per location settings.' : plan.baseline==null ? 'Need at least three comparable days. Enter a traffic estimate.' :
          'Suggested '+plan.baseline+' · Median hourly traffic from '+plan.sample+(plan.sameDay?' matching weekdays':' recent days')+' × scheduled hours. Adjust for local conditions.'}</p>
        {input('traffic','Weather and traffic notes')}
      </div>
    </> : <p role="status">{failure || 'Loading Budget Tracking…'}</p>}
    <TunnelCleaning date={date} />
    <div className="dh-columns">{[['Guest experience and team updates',team],['Site operations',ops]].map(([title,list]) =>
      <section key={title}><h3>{title}</h3>{Object.entries(list).map(([key,label])=>input(key,label))}</section>)}</div>
    <section><h3>Shift handoff</h3><div className="dh-top">{Object.entries(handoff).map(([key,label])=>input(key,label,key!=='follow'))}</div></section>
  </article>
}
