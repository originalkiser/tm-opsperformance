import React, {useEffect, useState} from 'react'
import {fetchSiteForecast} from '../leadership/weekendWeather'
import {weatherCoordinates} from '../leadership/weatherCoordinates'
import {addDays, days, minutes, breakLength} from '../utils/laborPlanner'
import './forecast.css'

const interval = 3 * 3600000
const stamp = (ms, timeZone) => new Date(ms).toLocaleString('en-US',{timeZone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
export function useForecast(code, timezone, hours, week) {
  const key = JSON.stringify([code,timezone,hours,week])
  const [result,set] = useState({})
  const [retry,refresh] = useState(0)
  useEffect(()=>{
    let alive=true, timer, busy=false, due=0
    const [site_code,tz,windowHours,start] = JSON.parse(key)
    if(!windowHours)return
    const point=weatherCoordinates[site_code?.split('-')[0]]
    if(!point){set({key,error:'No weather coordinates for this site.'});return}
    async function update(){
      if(busy || Date.now()<due) return
      busy=true
      try{
        const data=await fetchSiteForecast({site_code,timezone:tz,operating_hours_override:{standard:windowHours}},point,
          days.map((_,i)=>addDays(start,i)),null,true)
        if(!data.days.some(d=>d.hours.length||d.high!=null)) throw Error()
        if(alive)set({key,days:data.days,time:Date.now(),issued:data.updated})
        due=Date.now()+interval
      }catch{
        if(alive)set(old=>({...(old.key===key?old:{}),key,error:'Forecast unavailable for this week.'}))
        due=Date.now()+15*60000
      }finally{
        busy=false
        if(alive){clearTimeout(timer);timer=setTimeout(update,Math.max(1,due-Date.now()+5))}
      }
    }
    update()
    document.addEventListener('visibilitychange',update)
    window.addEventListener('online',update)
    return ()=>{alive=false;clearTimeout(timer);document.removeEventListener('visibilitychange',update);window.removeEventListener('online',update)}
  },[key,retry])
  return {...(result.key===key?result:{}),timezone,refresh:()=>refresh(v=>v+1)}
}
export function WeatherDay({data,onClick}){
  if(!data || (data.high==null&&data.rain==null))return <small>—</small>
  const icon=!data.conditions.length&&data.rain==null?'':data.rain>=50?'🌧️':/snow/i.test(data.conditions.join())?'❄️':/cloud/i.test(data.conditions.join())?'⛅':'☀️'
  return <button type="button" className={'wx-chip'+(data.rain>=50?' wx-wet':'')} onClick={onClick} title="Hourly weather and staffing">
    {icon} {data.high??'–'}°/{data.low??'–'}° <b>{data.rain==null?'—':data.rain+'%'}</b></button>
}
export function ForecastInfo({inline=false,forecast:f,selected,close,shifts,coverage,choose}){
  const day=f.days?.[selected]
  return <div className="wx-info">
    {!inline&&<><span>{f.error || (!f.time?'Loading site forecast…':'NWS · Peak precipitation chance during open hours')}
    {f.time && (f.error?' Last successful check ':' · Checked ')+stamp(f.time,f.timezone)} · Every 3 hours</span>
    <button type="button" onClick={f.refresh}>Refresh forecast</button></>}
    {choose&&selected==null&&f.days?.some(d=>d.rain>=50)&&<section className="wx-wet">
      <b>Rain watch · Check staffing before adjusting shifts</b> {f.days.map((d,i)=>d.rain>=50&&
        <button type="button" key={i} onClick={()=>choose(i)}>{days[i]} · {d.rain}%</button>)}
    </section>}
    {day && <section><button type="button" style={{float:'right'}} onClick={close}>Close</button>
      <strong>{days[selected]} · {day.date} · {day.conditions.join(', ')}</strong>
      {day.alerts?.length>0 && <p>{day.alerts.join(', ')}</p>}
      <p>Site time · Chance of precipitation · Assigned staff at the hour, excluding scheduled breaks</p>
      {coverage&&<p>Minimums follow planner rules. A gap flags staffing or leadership at any point in that hour.</p>}
      <div className="wx-hours">{day.hours.map(({time,rain})=>{
        const t=minutes(time)
        const bucket=coverage?.find(row=>row.day===selected&&row.hour===t)
        const people=new Set(shifts.filter(s=>s.day===selected && s.employeeId && s.start<=t && t<s.end &&
          !(s.breakStart!=null && s.breakStart<=t && t<s.breakStart+breakLength(s))).map(s=>s.employeeId))
        return <div key={time} className={rain>=50?'wx-wet':''}>{Math.floor(t/60)%12||12}{t<720?' AM':' PM'}<b>{rain==null?'—':rain+'%'}</b>{people.size} staff
          {bucket&&<small>{bucket.required} min. {bucket.gap?'⚠ Gap':''}</small>}</div>
      })}</div>{!day.hours.length&&'No operating-hour forecast available.'}
    </section>}
  </div>
}
