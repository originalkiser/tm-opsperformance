import { useEffect, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { readCompliance } from '../leadership/areaManagerCompliance'

export function useComplianceAccess(enabled = true) {
  const { profile, managerPreview } = useAuth()
  const id = enabled && profile?.is_active && !profile.deleted_at && !managerPreview ? profile.id : null
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!id) return
    let current = true
    readCompliance({ mode: 'access' }).then(data => {
      if (current) setResult({ id, ...data })
    }).catch(error => {
      if (current) setResult({ id, error: error.message })
    })
    return () => { current = false }
  }, [id])
  const access = result?.id === id ? result : null
  return { ...access, id, visible: !!(access?.reviewer || access?.assigned), loading: !!id && !access }
}
