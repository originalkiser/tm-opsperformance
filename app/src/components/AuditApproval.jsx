import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { withViewWrite } from '../utils/managerViewPolicy'
import { checklistTimestamp } from '../utils/checklistRules'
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
        <p className="text-sm">{managementAudits.find(a => a.key === item.template_key)?.name} · {item.period_date}</p>
        <p className="text-sm">Submitted {checklistTimestamp(item.submitted_at, item.timezone)}</p></div>
      <button type="button" className="min-h-11 rounded border px-3 font-semibold" disabled={disabled || opening} onClick={() => open(item)}>Review audit</button>
    </li>)}</ul>
  </section>
}

export function AuditApproval({ row, onDecision, disabled }) {
  const { items, error, retry } = usePendingAudits(row.id)
  const [saving, setSaving] = useState(false)
  const [reason, setReason] = useState('')
  const [failure, setFailure] = useState('')
  if (error) return <Retry message={error} retry={retry} />
  if (!items || !items.some(item => item.id === row.id && item.revision === row.revision)) return null
  const pending = row.audit_approval?.status === 'pending'
  async function decide(name, status, args, question) {
    if (saving || !window.confirm(question)) return
    setSaving(true)
    setFailure('')
    try {
      const { data, error } = await withViewWrite(() => supabase.rpc(name, { p_id: row.id, p_revision: row.revision, ...args }))
      if (error || data?.status !== status) throw new Error((status === 'approved' ? 'Approval' : 'Rejection') + ' could not be confirmed. Reopen the audit to check the latest submission and permissions.')
      onDecision(data)
    } catch (e) { setFailure(e.message) }
    finally { setSaving(false) }
  }
  const approve = () => decide('approve_market_audit', 'approved', {}, 'Approve this submitted audit? A submitted correction will require another approval.')
  const reject = () => decide('reject_market_audit', 'rejected', { p_reason: reason.trim() },
    'Reject this submitted audit? It will stop counting until a new or corrected audit is approved. The submitted answers and photos are kept.')
  return <div className="space-y-3" data-update-block={saving || !!reason || undefined}>
    <p>{pending ? 'Review the answers, photos and signature before approving this revision.'
      : 'This audit was submitted before approvals were required. It counts as approved unless you reject it.'}</p>
    {pending && <button type="button" className="min-h-11 rounded bg-tm-navy px-4 font-semibold text-white disabled:opacity-50 dark:bg-tm-teal dark:text-tm-navy"
      disabled={disabled || saving} onClick={approve}>{saving ? 'Saving…' : 'Approve audit'}</button>}
    <details className="rounded border p-3">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">Reject audit</summary>
      <label className="block text-sm font-semibold">Reason (shown on the audit)
        <textarea value={reason} maxLength={500} rows={3} disabled={disabled || saving} onChange={event => setReason(event.target.value)}
          className="mt-1 block w-full rounded border bg-transparent p-3 font-normal" /></label>
      <p className="my-2 text-sm">The site can then start a new audit for this period, or the person who submitted this one can correct it for at least 7 days.</p>
      <button type="button" className="min-h-11 rounded border border-red-600 px-4 font-semibold text-red-700 disabled:opacity-50 dark:text-red-300"
        disabled={disabled || saving || !reason.trim()} onClick={reject}>{saving ? 'Saving…' : 'Reject audit'}</button>
    </details>
    {failure && <p role="alert">{failure}</p>}
  </div>
}
