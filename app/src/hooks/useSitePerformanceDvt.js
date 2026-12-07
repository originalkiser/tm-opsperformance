import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { readSitePerformanceDvt } from '../utils/dvtMetricAuthority'

export default function useSitePerformanceDvt(locations, { start, end }, profileId) {
  const ids = locations.map(location => location.id).sort().join(',')
  const key = JSON.stringify([ids, start, end, profileId])
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision(previous => previous + 1)

  useEffect(() => {
    if (!ids || !profileId) return
    let active = true
    let request = 0
    async function load() {
      const current = ++request
      try {
        const data = await readSitePerformanceDvt(supabase, ids.split(','), { start, end })
        if (active && request === current) setResult({ key, revision, data })
      } catch {
        if (active && request === current) setResult({ key, revision, error: true })
      }
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      active = false
      window.removeEventListener('focus', load)
    }
  }, [key, revision])

  return { ...(result?.key === key && result.revision === revision ? result : {}), refresh }
}
