import { useEffect, useRef, useState } from 'react'

// A tab-local recovery copy only. Never call a reporting or submission API here.
export default function useEntryDraft(kind, account, site, date, base, ready, revision) {
  const key = account && site && date ? 'tm-entry-v1:' + JSON.stringify([account, site, kind, date]) : null
  const stamp = JSON.stringify([revision ?? null, base])
  const [state, setState] = useState(null)
  const pending = useRef(null)
  const current = state?.key === key && state.stamp === stamp ? state : null

  useEffect(() => {
    setState(null)
    if (!key || !ready) return () => pending.current?.flush(false)
    try {
      const raw = sessionStorage.getItem(key)
      if (raw) {
        const saved = JSON.parse(raw)
        const fields = JSON.parse(stamp)[1]
        // Restore older daily drafts without attributing them to the current account.
        if (['budget', 'ownership'].includes(kind) && saved?.value) {
          if (!Object.hasOwn(saved.value, 'completed_by_name')) {
            const { completed_by_name, ...previousFields } = fields
            saved.value.completed_by_name = completed_by_name ?? ''
            if (!completed_by_name && saved.stamp === JSON.stringify([revision ?? null, previousFields])) saved.stamp = stamp
          }
          if (typeof saved.value.completed_by_name !== 'string' || saved.value.completed_by_name.length > 120) throw new Error()
        }
        // A pre-site-clock draft has no explicit date. Keep the existing
        // conflict prompt so the editor can review the old time before saving.
        if (['downtime-start','downtime-end'].includes(kind) && saved?.value && !Object.hasOwn(saved.value,'entryDate')) {
          saved.value.entryDate=''
        }
        if (!saved?.value || !Object.keys(fields).every(name =>
          Object.hasOwn(saved.value, name) && ['string', 'number'].includes(typeof saved.value[name]))) throw new Error()
        const value = Object.fromEntries(Object.keys(fields).map(name => [name, saved.value[name]]))
        setState({ key, stamp, value, raw, status: saved.stamp === stamp ? 'restored' : 'conflict' })
      }
    } catch {
      setState({ key, stamp, status: 'unavailable' })
    }
    return () => pending.current?.flush(false)
  }, [key, stamp, ready])

  const change = next => {
    const previous = pending.current?.key === key ? pending.current.value : current?.value
    const value = typeof next === 'function' ? next(previous || base) : next
    const record = { key, stamp, value }
    setState({ ...record, status: 'pending' })
    clearTimeout(pending.current?.timer)
    const flush = (notify = true) => {
      clearTimeout(pending.current?.timer)
      pending.current = null
      try {
        if (!key) throw new Error()
        const raw = JSON.stringify({ stamp, value })
        sessionStorage.setItem(key, raw)
        if (sessionStorage.getItem(key) !== raw) throw new Error()
        if (notify) setState({ ...record, raw, status: 'saved' })
      } catch {
        if (notify) setState({ ...record, status: 'failed' })
      }
    }
    pending.current = { key, value, flush, timer: setTimeout(flush, 2500) }
  }

  useEffect(() => {
    if (!current?.value || typeof window === 'undefined') return
    const warn = event => {
      try {
        if (current.raw && sessionStorage.getItem(key) === current.raw) return
      } catch { /* Keep the reload blocked. */ }
      event.preventDefault()
    }
    const flush = () => pending.current?.flush()
    window.addEventListener('beforeunload', warn)
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('pagehide', flush)
    }
  }, [current, key])

  function clear() {
    if (pending.current?.key === key) {
      clearTimeout(pending.current.timer)
      pending.current = null
    }
    try { if (key) sessionStorage.removeItem(key) } catch { /* A newer server revision prevents silent restore. */ }
    setState(old => old?.key === key ? null : old)
  }

  const conflict = current?.status === 'conflict'
  return {
    value: conflict ? base : current?.value || base,
    change, clear, conflict,
    info: current && { status: current.status, discard: clear, restore: () => change(current.value) },
  }
}
