import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { parseMembershipFile } from '../utils/posMembership'

export default function DrbSoldEligibility() {
  const [file, setFile] = useState(null)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [preview, setPreview] = useState(null)
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const reset = () => { setPreview(null); setMessage(''); setReason('') }

  async function review(save) {
    setBusy(true)
    setMessage('')
    try {
      const parsed = save ? preview : await parseMembershipFile(file, start, end)
      const rows = save ? parsed.rows : parsed.soldEligibility
      if (!rows?.length) throw new Error('Select matching dates and a DRB Sold Report with activity.')
      const sha = parsed.sha
      const { data, error } = await supabase.rpc('drb_sold_eligibility_review', {
        p_source_sha: sha, p_rows: rows, p_revision: save ? preview.revision : null,
        p_confirm: save, p_reason: save ? reason.trim() || null : null,
      })
      if (error) throw new Error(error.code === '40001' ? 'Sold data changed. Preview again.' : 'Eligibility could not be recorded. Verify reviewer access, transaction identity and source scope.')
      if (save) {
        setPreview(null)
        setMessage(`${data.saved} eligibility observations recorded.`)
      } else setPreview({ ...data, sha, rows })
    } catch (error) {
      setPreview(null)
      setMessage(error.message)
    } finally { setBusy(false) }
  }

  return <details className="space-y-2">
    <summary className="font-semibold">DRB Sold Report commission eligibility</summary>
    <p className="text-sm">Review the same Sold Report after its transactions are saved. Later exports can amend eligibility without changing employee attribution.</p>
    <div className="flex flex-wrap gap-2">
      <label>Sold Report <input type="file" accept=".xlsx" disabled={busy} onChange={event => { setFile(event.target.files?.[0]); reset() }} /></label>
      <label>From <input type="date" value={start} disabled={busy} onChange={event => { setStart(event.target.value); reset() }} /></label>
      <label>Through <input type="date" value={end} disabled={busy} onChange={event => { setEnd(event.target.value); reset() }} /></label>
      <button type="button" className="rounded border px-2" disabled={busy || !file || !start || !end || start > end} onClick={() => review(false)}>Preview eligibility</button>
    </div>
    {preview && <div className="space-y-2 text-sm">
      <p>{preview.rows.filter(row => row.status === 'eligible').length} eligible · {preview.rows.filter(row => row.status === 'ineligible').length} ineligible ·
        {' '}{preview.rows.filter(row => row.status === 'review').length} need review · {preview.unknown_sales} missing saved sales</p>
      <p>{preview.new_observations} observations to save · {preview.changes} eligibility corrections</p>
      {!!preview.changes && <label>Reviewed correction reason <input value={reason} maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} /></label>}
      <button type="button" className="rounded border px-2" disabled={busy || !!preview.unknown_sales || !preview.new_observations || !!preview.changes && !reason.trim()}
        onClick={() => review(true)}>Save reviewed eligibility</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </details>
}
