const BELL_EVENT = 'tm-bell-state-changed'
const MAX_CLEARED = 500

function storage() {
  try { return globalThis.localStorage } catch { return null }
}

function bellKey(account) { return `tm_bell_cleared_${account}` }
function prefsKey(account) { return `tm_action_center_prefs_${account}` }

export function loadClearedNotifications(account) {
  if (!account) return new Set()
  const store = storage()
  if (!store) return new Set()
  try {
    const raw = JSON.parse(store.getItem(bellKey(account)) || '[]')
    return new Set(Array.isArray(raw) ? raw.filter(v => typeof v === 'string') : [])
  } catch {
    return new Set()
  }
}

export function clearNotifications(account, keys) {
  if (!account || !keys?.length) return new Set()
  const next = loadClearedNotifications(account)
  for (const key of keys) if (typeof key === 'string' && key) next.add(key)
  const list = [...next].slice(-MAX_CLEARED)
  const store = storage()
  try { store?.setItem(bellKey(account), JSON.stringify(list)) } catch { /* ignore quota */ }
  try { globalThis.window?.dispatchEvent(new CustomEvent(BELL_EVENT, { detail: { account } })) } catch { /* ignore */ }
  return new Set(list)
}

export function subscribeClearedNotifications(account, listener) {
  if (!account || !globalThis.window?.addEventListener) return () => {}
  const onCustom = event => {
    if (!event?.detail?.account || event.detail.account === account) listener(loadClearedNotifications(account))
  }
  const onStorage = event => {
    if (event.key === bellKey(account)) listener(loadClearedNotifications(account))
  }
  globalThis.window.addEventListener(BELL_EVENT, onCustom)
  globalThis.window.addEventListener('storage', onStorage)
  return () => {
    globalThis.window.removeEventListener(BELL_EVENT, onCustom)
    globalThis.window.removeEventListener('storage', onStorage)
  }
}

export function notificationKey(kind, item) {
  if (!item) return ''
  if (kind === 'meeting') return `meeting:${item.id}:${item.state || ''}:${item.date || ''}`
  if (kind === 'comment') return `comment:${item.id}:${item.message_version ?? item.edited_at ?? item.sent_at ?? ''}`
  if (kind === 'wash') return `wash:${item.id}`
  if (kind === 'target') return `target:${item.location?.id || ''}:${item.month || ''}`
  if (kind === 'briefing') return `briefing:${item.id}:${item.opened_at ? 'opened' : 'new'}`
  return `${kind}:${item.id || ''}`
}

export function loadActionCenterPrefs(account) {
  const defaults = { area: '', view: 'all', scrollY: 0 }
  if (!account) return defaults
  const store = storage()
  if (!store) return defaults
  try {
    const parsed = JSON.parse(store.getItem(prefsKey(account)) || 'null')
    if (!parsed || typeof parsed !== 'object') return defaults
    return {
      area: typeof parsed.area === 'string' ? parsed.area : '',
      view: typeof parsed.view === 'string' ? parsed.view : 'all',
      scrollY: Number.isFinite(parsed.scrollY) && parsed.scrollY >= 0 ? parsed.scrollY : 0,
    }
  } catch {
    return defaults
  }
}

export function saveActionCenterPrefs(account, patch) {
  if (!account) return
  const next = { ...loadActionCenterPrefs(account), ...patch }
  const store = storage()
  try { store?.setItem(prefsKey(account), JSON.stringify(next)) } catch { /* ignore quota */ }
}
