// Immutable for this document. A switch always remounts the application, so a
// delayed save from the previous page can never acquire the next identity.
const key = 'tm_impersonation'
function readTicket() {
  try { return JSON.parse(sessionStorage.getItem(key)) } catch { return null }
}
export const impersonation = readTicket()

export function delegatedFetch(fetcher, ticket = impersonation) {
  return (input, init = {}) => {
    if (!ticket) return fetcher(input, init)
    const { pathname } = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (pathname === '/rest/v1/rpc/stop_impersonation' || /^\/auth\/v1\/(token|logout)$/.test(pathname)) {
      return fetcher(input, init)
    }
    if (pathname.startsWith('/rest/v1/') && Date.parse(ticket.expires) > Date.now()) {
      const headers = new Headers(init.headers || input.headers)
      headers.set('x-tm-impersonation', ticket.id)
      return fetcher(input, { ...init, headers })
    }
    const message = 'Unavailable while impersonating. Stop impersonating to continue.'
    return Promise.resolve(Response.json({ message, error: message }, { status: 403 }))
  }
}

export function canSwitchAccount() {
  if (!window.dispatchEvent(new Event('beforeunload', { cancelable: true }))) {
    alert('Save or discard unsaved edits before switching accounts.')
    return false
  }
  return true
}

export function switchAccount(ticket) {
  if (ticket) sessionStorage.setItem(key, JSON.stringify(ticket))
  else sessionStorage.removeItem(key)
  history.replaceState(null, '', ticket ? '#/' : '#/admin')
  location.reload()
}
