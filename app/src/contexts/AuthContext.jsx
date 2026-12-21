import Impersonation from '../components/Impersonation'
import { impersonation, switchAccount } from '../utils/impersonation'
import { mergeSettings } from '../utils/appVersions'
import { assertViewWritable, loadManagerView, managerViewState, pendingViewWrites, setManagerViewReadOnly, viewStorageKey } from '../utils/managerViewPolicy'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { clearLocationSelection, locationFailureMessage, recoverLocationAccess } from '../utils/locationAccess'

const AuthContext = createContext({})

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [locations, setLocations] = useState([])
  const [loading, setLoading] = useState(true)
  const [locationError, setLocationError] = useState('')
  const [repairingLocation, setRepairingLocation] = useState(false)
  const [locationRepairMessage, setLocationRepairMessage] = useState('')
  const [locationSelectionVersion, setLocationSelectionVersion] = useState(0)
  const repair = useRef(null)
  const [viewPreference, setViewPreference] = useState(null)
  let storage = null
  try { storage = typeof window !== 'undefined' ? window.sessionStorage : null } catch { /* Blocked storage must not prevent sign-in. */ }
  const preference = impersonation ? { manager: false } : viewPreference?.userId === user?.id ? viewPreference : loadManagerView(storage, user?.id)
  const [maintenanceUser, setMaintenanceUser] = useState(null)
  useEffect(() => {
    let current = true
    setMaintenanceUser(null)
    if (!preference?.manager && profile?.id && profile.is_active && !profile.deleted_at) {
      supabase.rpc('configuration_capabilities').then(({ data, error }) => {
        if (current && !error && data?.maintenance === true) setMaintenanceUser(profile.id)
      })
    }
    return () => { current = false }
  }, [profile?.id, profile?.is_active, profile?.deleted_at, preference?.manager])
  const view = managerViewState(user, profile, locations, preference)
  setManagerViewReadOnly(view.active)
  const persistView = next => {
    if (!view.allowed) return
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))) throw new Error('Save or discard unsaved changes before changing views or locations.')
    if (pendingViewWrites()) throw new Error('Wait for the current save or upload to finish before changing views.')
    const entry = { ...preference, ...next, userId: user.id }
    setManagerViewReadOnly(entry.manager)
    try { storage?.setItem(viewStorageKey(user.id), JSON.stringify(entry)) } catch { /* In-memory view still works. */ }
    setViewPreference(entry)
  }
  const setManagerPreview = manager => persistView({ manager, site: view.site })
  const setPreviewSite = site => { if (locations.some(l => l.id === site)) persistView({ site }) }


  useEffect(() => {
    let alive = true, currentId = null, loadedId = null, pendingId = null, generation = 0
    let authEventSeen = false, scheduled
    const load = async (userId, manual = false) => {
      const request = ++generation
      pendingId = userId
      setLocationError('')
      if (manual) {
        setRepairingLocation(true); setLocationRepairMessage(''); setLocations([])
        clearLocationSelection()
        setLocationSelectionVersion(value => value + 1)
      }
      try {
        if (impersonation) {
          const { data, error } = await supabase.rpc('impersonation_identity')
          if (error || data !== impersonation.target) throw new Error('Access unavailable')
        }
        const result = await recoverLocationAccess(supabase, userId)
        if (!alive || generation !== request || currentId !== userId) return
        setProfile(result.profile); setLocations(result.locations)
        loadedId = userId // Failed reads must remain retryable for the same user.
        if (manual) setLocationRepairMessage(result.locations.length
          ? 'Your locations have been reloaded. Return to Site Entry to continue.'
          : result.profile.role === 'store'
          ? 'No location is assigned to your account. An Admin must assign your location.'
          : 'No locations are available to your account. Ask an Admin to check your access.')
      } catch (error) {
        if (!alive || generation !== request || currentId !== userId) return
        loadedId = null
        setLocations([]); setLocationError(locationFailureMessage(error))
      } finally {
        if (alive && generation === request) {
          pendingId = null; setLoading(false); setRepairingLocation(false)
        }
      }
    }
    const acceptSession = session => {
      if (!alive) return
      const next = session?.user && impersonation ? { id: impersonation.target } : session?.user || null
      setUser(next)
      if (next?.id !== currentId || !next) {
        currentId = next?.id || null
        generation++; loadedId = null; pendingId = null
        clearTimeout(scheduled)
        setProfile(null); setLocations([]); setLocationError(''); setLocationRepairMessage(''); setRepairingLocation(false)
        setLoading(!!next)
      }
      if (!next) return
      // Keep healthy token refreshes from reloading forms. Query outside the auth callback.
      if (loadedId === next.id || pendingId === next.id) return
      clearTimeout(scheduled)
      scheduled = setTimeout(() => { if (alive && currentId === next.id) load(next.id) }, 0)
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventSeen = true
      acceptSession(session)
    })
    supabase.auth.getSession().then(({ data, error }) => {
      if (!alive || authEventSeen) return
      if (error) throw error
      acceptSession(data?.session)
    }).catch(() => {
      if (alive && !authEventSeen) {
        setLocationError('Your session could not be loaded. Try Reload My Location, or sign in again.'); setLoading(false)
      }
    })
    repair.current = async () => {
      if (pendingId || !alive) return
      if (!currentId) {
        try {
          const { data, error } = await supabase.auth.getSession()
          if (error) throw error
          if (!alive) return
          if (!data?.session?.user) throw new Error('Your session could not be recovered. Save any work, then sign in again.')
          acceptSession(data.session)
          clearTimeout(scheduled)
        } catch (error) {
          if (alive) setLocationError(locationFailureMessage(error))
          return
        }
      }
      clearTimeout(scheduled)
      return load(currentId, true)
    }
    return () => {
      alive = false; generation++; clearTimeout(scheduled); repair.current = null; subscription.unsubscribe(); setManagerViewReadOnly(false)
    }
  }, [])

  const reloadMyLocation = () => repair.current?.()
  const signOut = async () => {
    const { error } = await supabase.auth.signOut()
    if (impersonation && !error) switchAccount(null)
  }

  const updateProfileSettings = async (updates) => {
    if (!user) return
    assertViewWritable()
    // Site Entry already stored the local order. Leave it usable if sync fails.
    const newSettings = await mergeSettings(supabase, user.id, updates).catch(() => null)
    if (!newSettings) return
    setProfile(prev => prev?.id === user.id ? { ...prev, settings: newSettings } : prev)
  }

  return (
    <AuthContext.Provider value={{ maintenance: !!user && maintenanceUser === user.id, user, profile, locations, loading, signOut, updateProfileSettings,
      locationError, repairingLocation, locationRepairMessage, locationSelectionVersion, reloadMyLocation,
      impersonating: !!impersonation, managerViewAllowed: !impersonation && view.allowed, managerPreview: view.active, previewReadOnly: view.active, previewSiteId: view.site,
      actualLocations: locations, setManagerPreview, setPreviewSite }}>
      <Impersonation profile={profile} unavailable={!loading && (!user || !!locationError)}>{children}</Impersonation>
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)

// UI presentation only. useAuth continues to expose the real authenticated profile.
export function useDisplayAuth() {
  const auth = useAuth()
  return useMemo(() => {
    if (!auth.managerPreview) return auth
    return { ...auth, actualProfile: auth.profile, profile: { ...auth.profile, role: 'store', location_id: auth.previewSiteId },
      locations: auth.locations.filter(l => l.id === auth.previewSiteId) }
  }, [auth])
}
