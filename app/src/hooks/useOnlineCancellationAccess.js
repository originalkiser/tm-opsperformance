import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export default function useOnlineCancellationAccess(accountId) {
  const [access, setAccess] = useState(null)
  useEffect(() => {
    if (!accountId) return
    let active = true, revision = 0
    async function refresh() {
      const current = ++revision
      setAccess(null)
      try {
        const { data, error } = await supabase.rpc('online_cancellation_access')
        if (error || !Array.isArray(data?.locations)) throw new Error('Access unavailable')
        if (active && current === revision) setAccess({
          accountId, canImport: data.can_import === true, locations: data.locations,
        })
      } catch {
        if (active && current === revision) setAccess({ accountId, error: true })
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
    }
  }, [accountId])
  return access?.accountId === accountId ? access : null
}
