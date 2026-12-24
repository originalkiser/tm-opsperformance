import { useEffect, useState } from 'react'
import { useDisplayAuth } from '../contexts/AuthContext'
import { savedEntryLocation, rememberEntryLocation } from '../utils/locationAccess.js'

// Read once on entry. A different browser tab must never switch an open form.
export function useInitialLocation() {
  const { locations, user, managerPreview } = useDisplayAuth()
  const [initial] = useState(() => savedEntryLocation(locations, !managerPreview && user?.id))
  return initial
}

export function useRememberLocation(id, enabled = true) {
  const { locations, user, managerPreview } = useDisplayAuth()
  const account = enabled && !managerPreview && user?.id
  const site = locations.find(row => row.id === id)
  useEffect(() => {
    if (site || id === null) rememberEntryLocation(account, site)
  }, [account, site, id])
}
