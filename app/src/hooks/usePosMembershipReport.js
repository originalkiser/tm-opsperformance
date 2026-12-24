import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { membershipRpc } from '../utils/posMembership'
import { posDateChunks } from '../utils/posPerformance.js'

async function readMembershipReport(sites, start, end, splitRange) {
 if (!splitRange) return membershipRpc(supabase, 'report', {p_sites:sites,p_start:start,p_end:end})
 const people=new Map(), coverage=[]
 for (const [first,last] of posDateChunks(start,end)) {
  const result=await membershipRpc(supabase,'report',{p_sites:sites,p_start:first,p_end:last})
  for (const person of result.people) {
   const key=person.location_id+':'+person.employee_id
   const previous=people.get(key)
   people.set(key,{...person,credited:(previous?.credited ?? 0)+person.credited})
  }
  coverage.push(...result.coverage)
 }
 return {people:[...people.values()],coverage}
}

export function usePosMembershipReport(locations,start,end,splitRange=false,revision=0){
 const key=JSON.stringify([...new Set(locations.map(l=>l.id))].sort())
 const scope=key+'/'+start+'/'+end+'/'+splitRange+'/'+revision
 const [state,setState]=useState(null)
 useEffect(()=>{
  if(!start||!end||end<start||key==='[]')return
  let active=true
  readMembershipReport(JSON.parse(key),start,end,splitRange).then(result=>{
   if(active)setState({scope,result})
  }).catch(()=>{if(active)setState({scope,error:'POS membership sales are unavailable.'})})
  return()=>{active=false}
 },[key,start,end,splitRange,scope])
 return state?.scope===scope?state:null
}
