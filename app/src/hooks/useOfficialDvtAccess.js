import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export default function useOfficialDvtAccess(adminId) {
  const [access, setAccess] = useState(null)
  useEffect(() => {
    if (!adminId) return
    let current = true
    supabase.rpc('official_dvt_import', { p_action: 'access' }).then(({ data, error }) => {
      if (current) setAccess({ adminId, allowed: !error && data?.allowed === true })
    })
    return () => { current = false }
  }, [adminId])
  return Boolean(adminId && access?.adminId === adminId && access.allowed)
}
