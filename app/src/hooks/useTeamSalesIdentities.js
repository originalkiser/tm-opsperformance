import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { readLocationEmployees } from '../utils/employeeIdentity.js'
import { loadConsolidatedRoster } from '../utils/employeeRoster.js'

export function useTeamSalesIdentities(locationKey, refresh) {
  const [state, setState] = useState(null)
  useEffect(() => {
    let current = true
    const sites = JSON.parse(locationKey)
    const directory = supabase.rpc('team_sales_adp_names', {p_sites: sites})
    const reads = Promise.allSettled(sites.map(async id => {
      const [roster, audits] = await Promise.all([
        readLocationEmployees(supabase, id), loadConsolidatedRoster(supabase, id),
      ])
      return { id, roster, audits }
    }))
    Promise.all([directory,reads]).then(([{data,error},results]) => {
      if (error || !data) throw Error('ADP names unavailable')
      if (current) setState({
        locationKey, refresh,
        sites: results.map((result,i) => ({
          ...(result.status === 'fulfilled' ? result.value : {id:sites[i],roster:[],audits:[]}),
          adp: data[sites[i]] ?? [],
        })),
        incomplete: results.some((result,i) => result.status !== 'fulfilled' || !Array.isArray(data[sites[i]])),
      })
    }).catch(() => {
      if (current) setState({locationKey,refresh,error:true})
    })
    return () => { current = false }
  }, [locationKey, refresh])
  return state?.locationKey === locationKey && state.refresh === refresh ? state : {loading:true}
}
