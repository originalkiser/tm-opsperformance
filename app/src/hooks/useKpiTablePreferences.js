import { useState } from 'react'
import { preferenceKey, readPreferences, savePreferences, normalizePreferences } from '../utils/performanceColumns.js'

function localStore() {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}
export default function useKpiTablePreferences(tableId, userId, defaultSort, columns, companyLayout) {
  const scope = preferenceKey(tableId, userId)
  const fallback = () => normalizePreferences(companyLayout, columns, defaultSort)
  const personal = () => {
    try {
      const store = localStore()
      if (store?.getItem(scope)) return readPreferences(store, scope, defaultSort, columns)
      // Seed the separate company layout without applying review filters to reactivations.
      if (!tableId.startsWith('company-dashboard-')) return null
      const previous = JSON.parse(store?.getItem(preferenceKey(tableId.slice(8), userId)) ?? 'null')
      if (!Array.isArray(previous?.order)) return null
      return normalizePreferences({ ...previous, order: previous.order.map(key => key === 'gr' ? 'reactivations' : key) }, columns, defaultSort)
    }
    catch { return null }
  }
  const [state, setState] = useState(() => ({ scope, config: personal(), unsaved: false }))
  // Never render or save another account/table's preferences.
  const current = state.scope === scope ? state : { scope, config: personal(), unsaved: false }
  const update = change => {
    setState(previous => {
      const before = (previous.scope === scope ? previous.config : personal()) ?? fallback()
      const config = normalizePreferences(change(before), columns, defaultSort)
      return { scope, config, unsaved: !savePreferences(localStore(), scope, config) }
    })
  }
  const reset = () => {
    if (!companyLayout) return update(() => fallback())
    let unsaved = false
    try { localStore().removeItem(scope) } catch { unsaved = true }
    setState({ scope, config: null, unsaved })
  }
  return { config: current.config ?? fallback(), unsaved: current.unsaved, update, reset }
}
