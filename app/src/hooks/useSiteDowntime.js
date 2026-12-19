import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { activeSite } from '../utils/siteDowntime.js'

// A single scoped request per view. Include ongoing events regardless of
// start date, and completed events spanning the selected local day.
export function useSiteDowntime(ids, day) {
  const key = JSON.stringify([ids.filter(Boolean).sort(), day])
  const [state, setState] = useState({})
  const [revision, refresh] = useState(0)
  const version = useRef(0)
  useEffect(() => {
    const [sites, date] = JSON.parse(key)
    if (!sites.length) return
    let request
    async function read() {
      if (document.hidden || request) return
      const token = ++version.current
      request = new AbortController()
      try {
        let query = supabase.from('downtime_logs')
          .select(date ? 'id,location_id,status,scope,started_at,ended_at,reason,details,downtime_type' : 'location_id,status,scope,ended_at')
          .in('location_id', sites)
        if (date) {
          const utc = Date.parse(date + 'T00:00:00Z')
          // Pad the UTC bounds for all supported US zones, including DST.
          const upper = new Date(utc + 36 * 3600000).toISOString()
          query = query.or(`status.eq.active,and(status.eq.resolved,started_at.lt.${upper},ended_at.gt.${date}T00:00:00Z)`)
            .order('started_at', { ascending: false })
        } else query = query.eq('status', 'active')
        const { data, error } = await query.abortSignal(request.signal)
        if (error || !data) throw error
        if (token === version.current) setState({ key, events: data })
      } catch {
        if (token === version.current) setState(old => ({ ...(old.key === key ? old : {}), key, unavailable: true }))
      } finally { request = null }
    }
    read()
    const timer = setInterval(read, 15000)
    window.addEventListener('focus', read)
    document.addEventListener('visibilitychange', read)
    return () => {
      version.current++
      request?.abort()
      clearInterval(timer)
      window.removeEventListener('focus', read)
      document.removeEventListener('visibilitychange', read)
    }
  }, [key, revision])

  const events = state.key === key ? state.events : null
  const active = events?.find(activeSite) || events?.find(e => e.status === 'active' && !e.ended_at)
  function update(event) {
    version.current++
    setState({ key, events: [event, ...(events || []).filter(e => e.id !== event.id)] })
    refresh(n => n + 1)
  }
  return { events: events || [], active, pending: !events, unavailable: state.key === key && state.unavailable, update }
}
