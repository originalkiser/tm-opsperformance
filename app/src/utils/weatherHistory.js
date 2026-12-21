import { loadObservations, stations, backupStations } from './revenueImpact.js'

const day=86400000
// Read overlapping buckets in batches below the PostgREST row limit.
async function cached(db,source,keys,signal) {
  const rows=new Map()
  for(let i=0;i<keys.length;i+=100) {
    const {data,error}=await db.from('weather_history').select('bucket,readings,retry_at')
      .eq('source',source).in('bucket',keys.slice(i,i+100).map(t=>new Date(t).toISOString())).abortSignal(signal)
    if(error) throw error
    for(const row of data) rows.set(Date.parse(row.bucket),row)
  }
  return rows
}
async function fill(db,source,start,signal) {
  signal.throwIfAborted()
  const {data,error}=await db.functions.invoke('weather-history',{body:{source,start},signal})
  if(error) throw error
  return data
}

export async function historicalWeather(db,sites,range,signal,previous,progress) {
  const keys=[], now=Date.now()
  // Include the UTC tail of the final local day, never future dates.
  for(let t=Date.parse(range.start); t<=Math.min(now,Date.parse(range.end)+day); t+=day) keys.push(t)
  const primary=sites.map(s=>stations[s.code]).filter(Boolean)
  const wanted=new Set([...primary,...primary.map(id=>backupStations[id])])
  const source='stations-v1'
  const rows=new Map()
  let unavailable=false
  function collect() {
    const observations=new Map()
    for(const key of keys) for(const [id,list] of Object.entries(rows.get(key)?.readings||{})) {
      if(wanted.has(id)) observations.set(id,[...(observations.get(id)||[]),...list])
    }
    return observations
  }
  try {
    for(const [key,row] of await cached(db,source,keys,signal)) rows.set(key,row)
    const queue=keys.filter(t=>{
      const row=rows.get(t)
      return !row || (row.retry_at!=='infinity' && Date.parse(row.retry_at)<=now)
    })
    if(queue.length && rows.size) progress?.(collect())
    async function worker() {
      while(queue.length && !unavailable) {
        signal.throwIfAborted()
        const start=queue.shift()
        try {
          const result=await fill(db,source,start,signal)
          if(result.readings) rows.set(start,result)
          if(result.unsaved) unavailable=true
          if(progress && (keys.length<=10 || queue.length%8===0)) progress(collect())
        } catch { unavailable=true }
      }
    }
    await Promise.all([worker(),worker()])
  } catch { unavailable=true }
  signal.throwIfAborted()
  const observations=collect()
  const missing=keys.filter(t=>!rows.get(t)?.readings)
  if(missing.length) {
    // Direct station access remains available if the shared service is offline.
    const fallback=await loadObservations(sites,range,signal,previous)
    for(const [id,list] of fallback.observations) {
      const extra=list.filter(o=>!rows.get(Math.floor(o.time/day)*day)?.readings)
      if(extra.length) observations.set(id,[...(observations.get(id)||[]),...extra])
    }
    return {...fallback,observations,unavailable:true}
  }
  return {observations,unavailable,empty:[...wanted].filter(id=>id&&!observations.has(id))}
}

export async function sharedRain(db,hours,cache,signal,progress) {
  const source='mrms-v1'
  const rows=await cached(db,source,hours,signal)
  for(const [key,row] of rows) if(row.readings) cache.set(key,row.readings)
  let failures=0
  for(const t of hours) {
    signal.throwIfAborted()
    if(!cache.has(t) && (!rows.has(t) || Date.parse(rows.get(t).retry_at)<=Date.now())) {
      const {readings}=await fill(db,source,t,signal)
      if(readings) { cache.set(t,readings); failures=0 }
      else if(++failures>=3) break
    }
    progress()
  }
}
