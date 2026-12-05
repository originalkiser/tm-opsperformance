import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const decisions = {
  source_difference: 'Verified source difference',
  excluded_types: 'Excluded transaction types',
  correction: 'Verified correction',
}

export default function PosReconciliationReview({ location, kind, start, end }) {
  const [review, setReview] = useState(null)
  const [decision, setDecision] = useState('source_difference')
  const [evidence, setEvidence] = useState('')
  const [count, setCount] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function load(options = {}) {
    setBusy(true)
    setError('')
    try {
      const { data, error: failure } = await supabase.rpc('pos_reconciliation_review', {
        p_location: location, p_kind: kind, p_start: start, p_end: end, ...options,
      })
      if (failure || !Array.isArray(data?.history)) throw Error()
      setReview(data)
      if (options.p_decision) { setEvidence(''); setCount('') }
    } catch {
      setError('Review could not be verified. Reload the sources before saving.')
      setReview(null)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { load() }, [location, kind, start, end])
  const previous = review?.history[0]
  const current = previous?.source_fingerprint === review?.fingerprint && !!previous
  return <div className="my-2 space-y-2 rounded border p-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{current ? 'Resolved for this source revision' : previous ? 'Reopened: sources changed' : 'Awaiting review'}</strong>
      <button type="button" className="rounded border px-2 py-1" disabled={busy} onClick={() => load()}>Reload source review</button>
    </div>
    {busy && <p role="status">Loading review…</p>}
    {error && <p role="alert">{error}</p>}
    {review && <>
      <p>GSR {review.observed.expected ?? '—'} · Saved {review.observed.saved ?? '—'} · Receipt {review.observed.receipt ?? '—'}</p>
      {!review.discrepancy ? <p>No current discrepancy was verified.</p> : !current && <form className="grid gap-2" onSubmit={event => {
        event.preventDefault()
        load({ p_fingerprint: review.fingerprint, p_decision: decision, p_evidence: evidence.trim(),
          p_corrected_count: decision === 'correction' ? Number(count) : null })
      }}>
        <label>Resolution <select className="block w-full rounded border bg-transparent p-1" value={decision} onChange={event => setDecision(event.target.value)}>
          {Object.entries(decisions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Evidence and reason <textarea className="block w-full rounded border bg-transparent p-1" required maxLength={1000} value={evidence} onChange={event => setEvidence(event.target.value)} /></label>
        {decision === 'correction' && <label>Verified corrected count <input className="block rounded border bg-transparent p-1" type="number" min={0} max={2147483647} step={1} required value={count} onChange={event => setCount(event.target.value)} /></label>}
        <button className="rounded border px-2 py-1" disabled={busy || !evidence.trim()}>Record audited resolution</button>
      </form>}
      {!!review.history.length && <details>
        <summary>Resolution history</summary>
        <ul>{review.history.map(item => <li key={item.id} className="border-t py-1">
          <p>{new Date(item.recorded_at).toLocaleString()} · {decisions[item.decision]} · Reviewer {item.reviewer}</p>
          <p>GSR {item.observed.expected ?? '—'} · Saved {item.observed.saved ?? '—'} · Receipt {item.observed.receipt ?? '—'}
            {item.corrected_count != null && ` · Corrected count ${item.corrected_count}`}</p>
          <p className="whitespace-pre-wrap">{item.evidence}</p>
        </li>)}</ul>
      </details>}
    </>}
  </div>
}
