import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { readSitePerformanceDvt } from '../utils/dvtMetricAuthority'

export default function useSitePerformanceDvt(locations, range, profileId, dashboard = false) {
  const { start, end } = range ?? {}
  const ids = locations.map(location => location.id).sort().join(',')
  const key = JSON.stringify([ids, start, end, profileId, dashboard])
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision(previous => previous + 1)

  useEffect(() => {
    if (!ids || !profileId || !start || !end || start > end) return
    let active = true, running = false, queued = false
    async function load() {
      if (!active) return
      // A burst of focus events must not start overlapping batches of expensive
      // report RPCs. Keep one trailing read so a newly published workbook is seen.
      if (running) { queued = true; return }
      running = true
      try {
        const data = await readSitePerformanceDvt(supabase, ids.split(','), { start, end }, undefined, dashboard)
        if (active && !queued) setResult({ key, revision, data })
      } catch {
        if (active && !queued) setResult({ key, revision, error: true })
      } finally {
        running = false
        if (active && queued) { queued = false; void load() }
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
