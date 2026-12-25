import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useDisplayAuth } from '../contexts/AuthContext'
import { savedEntryLocation, rememberEntryLocation } from '../utils/locationAccess.js'

// Read once on entry. A different browser tab must never switch an open form.
export function useInitialLocation() {
  const { locations, user, managerPreview } = useDisplayAuth()
  const [initial] = useState(() => savedEntryLocation(locations, !managerPreview && user?.id))
  return initial
}

export const EntryControls = createContext(null)

export function useRememberLocation(id, enabled = true, controls = null) {
  // The mounted page owns validation and unsaved work. Never switch it via a storage event.
  const publish = useContext(EntryControls)
  const latest = useRef(controls)
  useLayoutEffect(() => { latest.current = controls })
  const tab = controls?.tab
  const available = enabled && !!controls
  useLayoutEffect(() => {
    if (!publish || !available) return
    publish({ id, tab, change: value => latest.current?.change(value),
      choose: key => latest.current?.choose?.(key) })
    return () => publish(null)
  }, [publish, available, id, tab])
  const { locations, user, managerPreview } = useDisplayAuth()
  const account = enabled && !managerPreview && user?.id
  const site = locations.find(row => row.id === id)
  useEffect(() => {
    if (site || id === null) rememberEntryLocation(account, site)
  }, [account, site, id])
}
