import { shiftDate } from './budgetRevenue.js'
import { readSitePerformanceDvt } from './dvtMetricAuthority.js'
import { DEFAULT_TIMEZONE } from './operatingHours.js'
import { entireSite } from './siteDowntime.js'
import { stations, fetchArchive } from '../../supabase/functions/weather-history/archive.js'
import { stationDays } from './huddleForecast.js'

const archives=new Map()
async function archive(location,start,end) {
  const station=stations[location.site_code?.split('-')[0]]
  if(!station) return new Map()
  const key=[station,location.timezone,start,end].join('/')
  if(!archives.has(key)) {
    if(archives.size>=12) archives.delete(archives.keys().next().value)
    const result=fetchArchive([station],start,shiftDate(end,2),AbortSignal.timeout(16000),true)
      .then(r=>stationDays(r.get(station)||[],location.timezone))
      .catch(e=>{archives.delete(key);throw e})
    archives.set(key,result)
  }
  return archives.get(key)
}

async function pages(query,signal) {
  const rows=[]
  for(let offset=0;;offset+=900) {
    const {data,error}=await query().range(offset,offset+899).abortSignal(signal)
    if(error) throw error
    rows.push(...data)
    if(data.length<900) return rows
  }
}

export async function huddleSources(db,location,date,live,signal) {
  const id=location.id, start=shiftDate(date,-365), end=shiftDate(date,-1)
  const warnings=[]
  async function optional(name,request,fallback) {
    try {return await request()} catch {warnings.push(name);return fallback}
  }
  const [site,logs,events,weather]=await Promise.all([
    optional('DVT',async()=>{
      let snapshot
      try { snapshot=await readSitePerformanceDvt(db,[id],{start,end}) }
      catch (e) {
        // Some installations limit the reporting window. Retain the same
        // role-scoped reader and expose the shorter lookback when needed.
        signal.throwIfAborted()
        snapshot=await readSitePerformanceDvt(db,[id],{start:shiftDate(date,-84),end})
        warnings.push('DVT before the last 12 weeks')
      }
      const data=snapshot.enabled && snapshot.byId.get(id)
      if(!data) throw Error('Unpublished')
      return {...data,completed_through:data.completed_through||snapshot.completed_through}
    },null),
    optional('Daily Log',()=>pages(()=>db.from('daily_logs')
      .select('log_date,time_slot,split_index,total_washes,basic,good,better,best')
      .eq('location_id',id).gte('log_date',start).lte('log_date',end)
      .order('log_date').order('time_slot').order('split_index'),signal),[]),
    optional('downtime',()=>pages(()=>db.from('downtime_logs').select('scope,status,started_at,ended_at')
      .eq('location_id',id).lt('started_at',shiftDate(date,1))
      .or('status.eq.active,and(status.eq.resolved,ended_at.gte.'+start+')').order('id'),signal),[]),
    live ? optional('weather history',()=>archive(location,start,end),new Map()) : new Map()
  ])
  const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:location.timezone||DEFAULT_TIMEZONE})
  const downtime=new Set()
  for(const e of events.filter(entireSite)) {
    const first=clock.format(new Date(e.started_at))
    const last=e.ended_at ? clock.format(new Date(Date.parse(e.ended_at)-1)) : end
    for(let d=first<start?start:first;d<=last && d<=end;d=shiftDate(d,1)) downtime.add(d)
  }
  return {site,logs,downtime,weather,warnings}
}
