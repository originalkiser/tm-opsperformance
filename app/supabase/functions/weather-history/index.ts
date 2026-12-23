import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { decode } from 'npm:fast-png@6.4.0'
import { projectKeys } from '../_shared/keys.ts'
import { stationDay, ids } from './archive.js'
import { gridUrl, sampleGrid } from './grid.js'

const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Cache-Control':'no-store'}
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:cors})
const hour=3600000
async function radar(start:number){
  const response=await fetch(gridUrl(start),{redirect:'error',signal:AbortSignal.timeout(35000)})
  if (!response.ok || !response.body) throw Error('Grid unavailable')
  const stream=response.body.pipeThrough(new DecompressionStream('gzip'))
  return sampleGrid(new Uint8Array(await new Response(stream).arrayBuffer()),start,decode)
}

Deno.serve(async req=>{
  if (req.method==='OPTIONS') return new Response('ok',{headers:cors})
  if (req.method!=='POST') return reply({},405)
  const {url,publishableKey,secretKey}=projectKeys()
  const Authorization=req.headers.get('Authorization')||''
  const caller=createClient(url,publishableKey,{global:{headers:{Authorization}}})
  const {data:{user},error}=await caller.auth.getUser()
  if(error||user?.role==='crew_employee'||!user||user.is_anonymous) return reply({},401)
  const {data:allowed}=await caller.rpc('can_read_weather_history')
  if(allowed!==true) return reply({},403)
  const {source,start}=await req.json().catch(()=>null)??{}
  const now=Date.now(), grid=source==='mrms-v1'
  if ((!grid&&source!=='stations-v1') || !Number.isSafeInteger(start) ||
      start%(grid?hour:24*hour)!==0 || start<Date.UTC(2020,0,1) || start+(grid?hour:0)>now) return reply({},400)
  const bucket=new Date(start).toISOString()
  const db=createClient(url,secretKey,{auth:{persistSession:false,autoRefreshToken:false}})
  const {data:claimed,error:claimError}=await db.rpc('claim_weather_bucket',{p_source:source,p_bucket:bucket})
  if(claimError) return reply({},503)
  const {data:row,error:readError}=await db.from('weather_history').select('readings').eq('source',source).eq('bucket',bucket).single()
  if(!claimed && !row) return reply({},429)
  if(readError) return reply({},503)
  if(!claimed) return reply({readings:row.readings})
  try {
    const readings=grid?await radar(start):await stationDay(start,row.readings??{},now)
    if(!Object.keys(readings).length) return reply({readings:row.readings})
    // Final grids never expire. Give late station corrections a chance to arrive.
    const mature=start+48*hour<=now
    const complete=grid||ids.every(id=>new Set(readings[id]?.filter(
      (o:{hasRain:boolean,hasSky:boolean})=>o.hasRain&&o.hasSky
    ).map((o:{time:number})=>Math.floor(o.time/hour))).size===24)
    const retry_at=grid || (mature && complete)?'infinity':
      new Date(now+(mature ? (now-start>30*24*hour ? 7*24*hour : 24*hour) : hour)).toISOString()
    const {error:saveError}=await db.from('weather_history').update({readings,retry_at,
      updated_at:new Date().toISOString()}).eq('source',source).eq('bucket',bucket)
    return reply({readings,unsaved:!!saveError})
  } catch { return reply({readings:row.readings}) }
})
