import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { useDisplayAuth } from '../contexts/AuthContext.jsx'
import { companyLayoutFromPreferences } from '../utils/performanceColumns.js'

export default function useCompanySiteLayout() {
  const { user, profile, managerPreview } = useDisplayAuth()
  const scope = user?.id ?? profile?.id
  const [state, setState] = useState(null)
  const current = state?.scope === scope ? state : null
  useEffect(() => {
    if (!scope) return
    let active = true
    supabase.rpc('site_performance_company_layout').then(({ data, error }) => {
      if (active && !error) setState({ scope, layout: data?.layout, canSet: !!data?.can_set })
    })
    return () => { active = false }
  }, [scope])
  return {
    layout: current?.layout,
    save: !managerPreview && profile?.role === 'admin' && current?.canSet ? async config => {
      const { data, error } = await supabase.rpc('site_performance_company_layout', {
        p_layout: companyLayoutFromPreferences(config),
      })
      if (error || !data?.layout) throw new Error(error?.message ?? 'Company default could not be saved.')
      setState({ scope, layout: data.layout, canSet: !!data.can_set })
    } : undefined,
  }
}
