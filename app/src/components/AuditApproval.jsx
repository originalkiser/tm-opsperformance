import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { withViewWrite } from '../utils/managerViewPolicy'
import { managementAudits } from '../utils/managementAudits'

function usePendingAudits(id = null) {
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let current = true
    const reload = () => setRefresh(value => value + 1)
    setError('')
    supabase.rpc('pending_market_audits', { p_id: id }).then(({ data, error }) => {
      if (!current) return
      if (error || !Array.isArray(data)) setError('Audit approvals unavailable. Refresh to try again.')
      else setItems(data)
    })
    window.addEventListener('focus', reload)
    return () => { current = false; window.removeEventListener('focus', reload) }
  }, [id, refresh])
  return { items, error, retry: () => setRefresh(value => value + 1) }
}

function Retry({ message, retry }) {
  return <p role="alert">{message} <button type="button" className="min-h-11 underline" onClick={retry}>Refresh</button></p>
}

export function AuditApprovalQueue({ onOpen, disabled }) {
  const { items, error, retry } = usePendingAudits()
  const [opening, setOpening] = useState(false)
  const [failure, setFailure] = useState('')
  async function open(item) {
    setOpening(true)
    setFailure('')
    const { data, error } = await supabase.from('checklist_submissions').select('*').eq('id', item.id).single()
    setOpening(false)
    if (error || !data) setFailure('Could not open this audit. Refresh the page and try again.')
    else onOpen(data)
  }
  if (error) return <Retry message={error} retry={retry} />
  if (!items?.length) return null
  return <section className="space-y-2 rounded-xl border border-tm-blue bg-white p-4 dark:bg-tm-dark-surface" aria-label="Audits awaiting your approval">
    <h2 className="text-lg font-bold">Audits awaiting your approval ({items.length})</h2>
    <p className="text-sm">All assigned sites and periods, oldest first.</p>
    {failure && <p role="alert">{failure}</p>}
    <ul className="divide-y">{items.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div><p className="font-semibold">{item.site_code} · {item.name}</p>
        <p className="text-sm">{managementAudits.find(a => a.key === item.template_key)?.name} · {item.period_date}</p></div>
      <button type="button" className="min-h-11 rounded border px-3 font-semibold" disabled={disabled || opening} onClick={() => open(item)}>Review audit</button>
    </li>)}</ul>
  </section>
}

export function AuditApproval({ row, onApproved, disabled }) {
  const { items, error, retry } = usePendingAudits(row.id)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  if (error) return <Retry message={error} retry={retry} />
  if (!items || !items.some(item => item.id === row.id && item.revision === row.revision)) return null
  async function approve() {
    if (saving || !window.confirm('Approve this submitted audit? A submitted correction will require another approval.')) return
    setSaving(true)
    try {
      const { data, error } = await withViewWrite(() => supabase.rpc('approve_market_audit', {
        p_id: row.id, p_revision: row.revision,
      }))
      if (error || data?.status !== 'approved') throw new Error('Approval could not be confirmed. Reopen the audit to check the latest submission and permissions.')
      onApproved(data)
    } catch (e) { setFailure(e.message) }
    finally { setSaving(false) }
  }
  return <div className="space-y-2" data-update-block={saving || undefined}>
    <p>Review the answers, photos and signature before approving this revision.</p>
    <button type="button" className="min-h-11 rounded bg-tm-navy px-4 font-semibold text-white disabled:opacity-50 dark:bg-tm-teal dark:text-tm-navy"
      disabled={disabled || saving} onClick={approve}>{saving ? 'Approving…' : 'Approve audit'}</button>
    {failure && <p role="alert">{failure}</p>}
  </div>
}
