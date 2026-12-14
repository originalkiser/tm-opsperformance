import { DEFAULT_TIMEZONE, getEffectiveSchedule } from './operatingHours.js'
import { weatherCoordinates } from '../leadership/weatherCoordinates.js'

const hour=3600000
// Keep timestamps in UTC until matching the local business date and schedule.
// Only complete, aligned hours can be replaced by an hourly accumulation.
export function rainHours(sites,{start,end},now) {
  const zones=new Map()
  const hours=new Set()
  for (const site of sites) {
    if (!weatherCoordinates[site.code]) continue
    const timeZone=site.timezone || DEFAULT_TIMEZONE
    if (!zones.has(timeZone)) {
      const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',
        hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
      const today=fmt.format(now).slice(0,10)
      const entries=[]
      for (let t=Date.parse(start);t<Math.min(now,Date.parse(end)+36*hour);t+=hour) {
        const local=fmt.format(t), date=local.slice(0,10)
        if (date>=start && date<=end && date<today) {
          entries.push({t,local,sun:new Date(date).getUTCDay()===0})
        }
      }
      zones.set(timeZone,entries)
    }
    const hoursOpen=getEffectiveSchedule(site.hours,site)
    for (const {t,local,sun} of zones.get(timeZone)) {
      const {open,close}=sun?hoursOpen.sun:hoursOpen.monSat
      const at=local.slice(11,16)
      if (open.endsWith(':00') && at>=open && Number(at.slice(0,2))+1<=Number(close.slice(0,2))) hours.add(t)
    }
  }
  return [...hours].sort((a,b)=>a-b)
}
