import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { canSwitchAccount, impersonation, switchAccount } from '../utils/impersonation'
import { pendingViewWrites } from '../utils/managerViewPolicy'

export function ImpersonateButton({ account }) {
  const [busy, setBusy] = useState(false)
  async function start() {
    if (pendingViewWrites()) return alert('Wait for the current save to finish.')
    if (!confirm(`Impersonate ${account.name} (${account.email}) for up to 30 minutes? Changes are real and recorded under this account. Your identity is logged.`)) return
    if (!canSwitchAccount()) return
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('start_impersonation', { candidate: account.id })
      if (error || data?.target !== account.id || !data.id) throw new Error()
      switchAccount(data)
    } catch {
      alert('Could not switch accounts. Check your access and browser storage.')
      setBusy(false)
    }
  }
  return <button disabled={busy} onClick={start} className="rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-200">Impersonate</button>
}

export default function Impersonation({ children, profile, unavailable }) {
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (!impersonation) return
    const timer = setTimeout(() => setExpired(true), Date.parse(impersonation.expires) - Date.now())
    return () => clearTimeout(timer)
  }, [])
  if (!impersonation) return children
  async function stop() {
    if (pendingViewWrites() && !confirm('A request is in progress. Leave anyway?')) return
    if (!expired && !unavailable && !canSwitchAccount()) return
    try {
      const { error } = await supabase.rpc('stop_impersonation', { ticket: impersonation.id })
      if (error) throw error
    } catch {
      if (!confirm('Ending impersonation on the server could not be confirmed. The ticket expires automatically. Leave this view locally?')) return
    }
    switchAccount(null)
  }
  return <>
    <div role="status" className="fixed inset-x-0 bottom-0 z-[9999] flex items-center justify-center gap-3 bg-amber-200 px-3 py-2 text-sm font-semibold text-amber-950">
      <span className="min-w-0 break-words text-xs sm:text-sm">{expired || unavailable ? 'Impersonation ended or unavailable' : profile ? `Live changes · Impersonating ${profile.name || profile.email}` : 'Checking impersonation…'}</span>
      <button className="shrink-0 rounded bg-amber-950 px-3 py-2 text-white" onClick={stop}>Stop impersonating</button>
    </div>
    {!expired && !unavailable && profile && <div className="pb-24">{children}</div>}
  </>
}
