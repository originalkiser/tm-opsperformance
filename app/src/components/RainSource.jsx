import { sharedRain } from '../utils/weatherHistory'
import { supabase } from '../lib/supabase'
import { useEffect, useMemo, useRef, useState } from 'react'
import { rainHours } from '../utils/mrmsHours'

const cacheKey='tmops.mrms.pass2.v1'
function readCache() {
  try { return new Map(JSON.parse(localStorage.getItem(cacheKey))) }
  catch { return new Map() }
}

export default function RainSource({data,onChange,control}) {
  const worker=useRef(null), request=useRef(null)
  const [progress,setProgress]=useState(null)
  const hours=useMemo(()=>rainHours(data.sites,data,data.now),[data.sites,data.start,data.end,data.now])
  function stop() {
    request.current?.abort()
    request.current=null
    worker.current?.terminate()
    worker.current=null
  }
  useEffect(()=>stop,[])
  async function load() {
    const cache=readCache()
    const controller=new AbortController()
    request.current=controller
    const count=()=>hours.filter(t=>cache.has(t)).length
    if(count()===hours.length) return finish()
    setProgress([count(),hours.length])
    try {
      await sharedRain(supabase,hours,cache,controller.signal,()=>{
        if (!controller.signal.aborted) setProgress([count(),hours.length])
      })
    } catch { /* Fall back to direct downloads for remaining maps. */ }
    if(controller.signal.aborted) return
    const missing=hours.filter(t=>!cache.has(t))
    function finish() {
      stop()
      setProgress(null)
      try { localStorage.setItem(cacheKey,JSON.stringify([...cache].slice(-2300))) }
      catch { /* Storage is optional. */ }
      onChange(new Map(hours.filter(t=>cache.has(t)).map(t=>[t,cache.get(t)])))
    }
    if (!missing.length) return finish()
    setProgress([count(),hours.length])
    try {
      const job=new Worker(new URL('../utils/mrmsWorker.js',import.meta.url),{type:'module'})
      worker.current=job
      job.onmessage=({data:message})=>{
        if (worker.current!==job) return
        if (message.done) return finish()
        if (message.readings) cache.set(message.start,message.readings)
        setProgress(([n,total])=>[n+1,total])
      }
      job.onerror=()=>{ if (worker.current===job) finish() }
      job.postMessage(missing)
    } catch { finish() }
  }
  if (!hours.length) return null
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    {progress ? <>
      <span data-update-block role="status">Loading NOAA hours {progress[0]} of {progress[1]} · Showing previous results</span>
      <button className={control} onClick={()=>{stop();setProgress(null)}}>Cancel</button>
    </> : <>
      <span>Rainfall · {data.grid?'NOAA with station fallback':'Stations'}</span>
      {data.grid && <button className={control} onClick={()=>onChange(null)}>Use stations</button>}
      {(!data.grid || data.grid.size<hours.length) && <>
        <button className={control} onClick={load}>{data.grid?'Retry NOAA':'Use NOAA'}</button>
        <span>First download can be large ({hours.length} hourly maps). Shorter periods load faster.</span>
      </>}
    </>}
  </div>
}
