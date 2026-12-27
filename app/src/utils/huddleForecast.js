import { shiftDate } from './budgetRevenue.js'
import { chronoCompare, validCount } from './dailyLogCounts.js'
import { DEFAULT_TIMEZONE, scheduleOn } from './operatingHours.js'

export const minute = t => Number(t.slice(0,2))*60 + Number(t.slice(3,5))
const mean = a => a.length ? a.reduce((s,n)=>s+n,0)/a.length : null
const clamp = (n,min,max) => Math.min(max,Math.max(min,n))
const age = (date,day) => (Date.parse(date)-Date.parse(day))/86400000
export function median(values) {
  const sorted = [...values].sort((a,b)=>a-b)
  const m = Math.floor(sorted.length/2)
  return sorted.length ? (sorted[m]+sorted[sorted.length-1-m])/2 : null
}

// Missing sales or opportunities do not invalidate an otherwise usable car count.
export function officialDays(site, date) {
  const result = new Map()
  for (const p of site?.periods || []) {
    if (p.grain !== 'daily' || p.provisional || p.date >= date || p.date < site.takeover ||
        p.date > site.cutoff || p.date > site.completed_through) continue
    const count = key => !p.invalid?.includes(key) && validCount(p.values?.[key]) ? Number(p.values[key]) : null
    const washes=count('H'), retail=count('BF'), plansSold=count('CR')
    const better=count('CO'), best=count('CP')
    if (washes == null) continue
    const opp = retail != null && retail<=washes ? retail : null
    const premium = better!=null && best!=null && plansSold!=null && better+best<=plansSold ? better+best : null
    result.set(p.date,{ date:p.date,washes,retail:opp,plansSold,premium,
      conversion:opp && plansSold!=null ? plansSold/opp : null,
      pmix:plansSold && premium!=null ? premium/plansSold : null })
  }
  return result
}

// Require a complete, monotone series, including the closing checkpoint.
// Handoffs within an hour are cumulative and must never be added together.
export function trafficCurve(logs, washes, open, close) {
  if (!washes || !logs?.length) return null
  const points = [[open,0]]
  for (const row of [...logs].sort(chronoCompare)) {
    const t=minute(row.time_slot)
    if (t<open || t>close || row.total_washes==null || row.total_washes==='') continue
    const n=Number(row.total_washes), [prev,last]=points.at(-1)
    if (!validCount(row.total_washes) || n<last || t-prev>60) return null
    if (t===open && n>0) return null
    if (t===prev) points.pop()
    points.push([t,n])
  }
  const [end,total]=points.at(-1)
  if (end!==close || Math.abs(total-washes)*100>5*washes) return null
  return at=>{
    if (at<=open) return 0
    if (at>=end) return 1
    const i=points.findIndex(([t])=>t>=at)
    const [a,x]=points[i-1], [b,y]=points[i]
    return (x+(y-x)*(at-a)/(b-a))/total
  }
}

export function stationDays(observations, zone) {
  const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:zone||DEFAULT_TIMEZONE,year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  const days=new Map()
  for(const obs of observations) {
    const stamp=clock.format(obs.time), day=stamp.slice(0,10)
    if(!days.has(day)) days.set(day,new Map())
    const key=Number(stamp.slice(11,13))
    if(obs.hasRain) days.get(day).set(key,{time:key*60,rain:obs.wet||obs.storm?1:0,
      temp:obs.temperature,cloud:obs.skyPct})
  }
  return new Map([...days].map(([date,map])=>[date,[...map.values()]]))
}

export function forecastHours(forecast) {
  return (forecast?.hours||[]).filter(h=>Number.isFinite(h.rain)).map(h=>({
    time:minute(h.time),rain:clamp(h.rain/100,0,1),temp:h.temperature,
    cloud:/overcast|mostly cloudy/i.test(h.sky)?95:/partly/i.test(h.sky)?50:
      /sunny|clear/i.test(h.sky)?10:/cloudy|rain|storm/i.test(h.sky)?85:null
  }))
}

function conditions(rows,open,close) {
  const hours=(rows||[]).filter(h=>h.time>=open && h.time<close)
  if(!hours.length || hours.length*60<(close-open)*0.7) return null
  const avg=key=>mean(hours.map(h=>h[key]).filter(Number.isFinite))
  const rain=part=>mean(hours.filter(part).map(h=>h.rain))
  return {rain:avg('rain'), am:rain(h=>h.time<720),pm:rain(h=>h.time>=720),
    temp:avg('temp'),cloud:avg('cloud')}
}

export function historyDays(days,schedule,downtime,logs,weather) {
  const grouped=new Map()
  for(const row of logs) {
    if(!grouped.has(row.log_date)) grouped.set(row.log_date,[])
    grouped.get(row.log_date).push(row)
  }
  return [...days.values()].filter(r=>r.washes>0 && !downtime.has(r.date)).flatMap(r=>{
    const window=scheduleOn(schedule,r.date)
    const regular=scheduleOn({monSat:schedule.monSat,sun:schedule.sun},r.date)
    if(window.closed || window.open!==regular.open || window.close!==regular.close) return []
    const open=minute(window.open), close=minute(window.close)
    if(close<=open) return []
    return [{...r, open, close, curve:trafficCurve(grouped.get(r.date),r.washes,open,close),
      weather:weather.get(r.date), prior:conditions(weather.get(shiftDate(r.date,-1)),open,close)}]
  })
}

function distance(a,b,prior,other) {
  const diff=(k,scale)=>a[k]==null || b[k]==null ? 0 : Math.abs(a[k]-b[k])/scale
  return diff('rain',0.16)+diff('am',0.34)+diff('pm',0.34)+diff('temp',24)+diff('cloud',80)
    + (prior && other && (prior.rain>0)!==(other.rain>0) ? 0.45 : 0)
}

function weighted(rows, value, weight) {
  let sum=0, weights=0
  for (const row of rows) {
    const w=weight(row)
    sum+=value(row)*w
    weights+=w
  }
  return sum/weights
}

// Evaluate a site against its own weekday history. Rain affects the choice of
// comparable days, never a fixed network-wide percent reduction.
export function project(history,date,window,weather,priorWeather) {
  const open=minute(window.open),close=minute(window.close),length=close-open
  const fallback=clamp((720-open)/length,0,1)
  const target=conditions(weather,open,close), prior=conditions(priorWeather,open,close)
  const recent=history.map(r=>({...r,age:age(date,r.date)})).filter(r=>r.age>0 && r.age<=365)
  const matches=recent.filter(r=>r.age%7===0)
  const sameDay=matches.length>=3
  const comparable=recent.map(r=>{
    const observed=conditions(r.weather,open,close)
    const gap=target && observed ? distance(target,observed,prior,r.prior) : null
    const season=Math.min(r.age,365-r.age)
    return {...r,gap,weight:(0.5+Math.exp(-r.age/60)+0.4*Math.exp(-season/45))}
  })
  const eligible=comparable.filter(r=>sameDay ? r.age%7===0 : r.age<=28)
  const weatherMatches=comparable.filter(r=>r.gap!=null && r.gap<4)
    .sort((a,b)=>a.gap-b.gap).slice(0,30)
  const useWeather=weatherMatches.length>=5
  const selected=useWeather?weatherMatches:eligible
  const weight=r=>r.weight*(r.age%7===0?3:1)*(useWeather ? Math.exp(-r.gap) : 1)
  const usable=r=>r.curve && r.open<=open && r.close>=close && r.curve(close)>r.curve(open)
  const matchedCurves=selected.filter(usable)
  const curves=matchedCurves.length>=3 ? matchedCurves : eligible.filter(usable)
  const curveWeight=matchedCurves.length>=3 ? weight : r=>r.weight
  const share=(r,a,b)=>r.curve(b)-r.curve(a)
  const amShare=curves.length>=3 ? weighted(curves,r=>share(r,open,clamp(720,open,close))/share(r,open,close),curveWeight) : fallback
  function estimate(key) {
    const valid=eligible.filter(r=>r[key]!=null)
    if(valid.length<3) return {total:null}
    const scale=r=>r[key]*(r.curve && r.open<=open && r.close>=close ?
      share(r,open,close) : length/(r.close-r.open))
    // Anchor in recent demand. Learn weather effects as ratios to each
    // historical week's own baseline so distant seasons cannot set today's level.
    valid.sort((a,b)=>a.age-b.age)
    const base=median(valid.slice(0,8).map(scale))
    const adjusted=0.75*base+0.25*median(valid.slice(0,4).map(scale))
    const subset=weatherMatches.filter(r=>r[key]!=null).flatMap(r=>{
      const past=comparable.filter(v=>v[key]!=null && v.age>r.age && (v.age-r.age)%7===0).sort((a,b)=>a.age-b.age).slice(0,8)
      const norm=median(past.map(scale))
      return past.length>=3 && norm>0 ? [{...r,ratio:clamp(scale(r)/norm,0.1,2)}] : []
    })
    const matched=useWeather && subset.length>=5
    const factor=matched ? weighted(subset,r=>clamp(r.ratio,0.15,1.5),weight) : 1
    const total=adjusted*(1+(target?.rain>0.05 ? 0.8 : 0.35)*(factor-1))
    return {total:Math.round(total),count:matched?subset.length:Math.min(8,valid.length),base:Math.round(base),trend:Math.round(adjusted)-Math.round(base),
      weather:matched ? Math.round(total)-Math.round(adjusted) : null}
  }
  const volume=estimate('washes'), opportunities=estimate('retail')
  const rates=recent.filter(r=>r.age<=28 && r.retail>0 && r.plansSold!=null && r.plansSold<=r.retail && r.premium!=null)
  const sum=k=>rates.reduce((s,r)=>s+r[k],0)
  // A full week and sufficient denominators before raising a target.
  const conversion=rates.length>=7 && sum('retail')>=100 ? Math.ceil(100*sum('plansSold')/sum('retail')) : 0
  const mix=rates.length>=7 && sum('plansSold')>=30 ? Math.ceil(100*sum('premium')/sum('plansSold')) : 0
  return {volume,opportunities,amShare,conversion,mix,sameDay,sample:volume.count||0,curves:curves.length,
    confidence:!sameDay || volume.weather==null || volume.count<5 ? 'Low' : volume.count>=8 && weatherMatches.filter(r=>r.gap<1.5).length>=8 ? 'High' : 'Moderate'}
}
