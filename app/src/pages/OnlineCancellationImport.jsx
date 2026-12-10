import { useEffect, useState } from 'react'
import useOnlineCancellationAccess from '../hooks/useOnlineCancellationAccess'
import { supabase } from '../lib/supabase'
import { parseOnlineCancellationCsv } from '../utils/onlineCancellationCsv'

export default function OnlineCancellationImport({ locations, accountId }) {
  const access = useOnlineCancellationAccess(accountId)
  const [source, setSource] = useState(null)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [codes, setCodes] = useState([])
  const [history, setHistory] = useState([])
  const [preview, setPreview] = useState(null)
  const [confirmed, setConfirmed] = useState(false)
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const sites = locations.filter(site => !site.exclude_from_reporting)
  const code = site => site.site_code?.split('-')[0]
  const unresolved = (source?.codes ?? []).filter(value => sites.filter(site => code(site) === value).length !== 1)
  const resetReview = () => { setPreview(null); setConfirmed(false); setMessage('') }

  useEffect(() => { if (access?.canImport) void refreshHistory() }, [access?.canImport, accountId])
  async function refreshHistory() {
    const { data, error } = await supabase.rpc('online_cancellation_import', { p_start: null, p_end: null, p_site_codes: null, p_rows: null })
    if (error) setMessage('Import history is unavailable.')
    else setHistory(data.history)
  }

  async function selectFile(file) {
    resetReview()
    setSource(null)
    setReason('')
    if (!file) return
    setBusy(true)
    try {
      if (file.size > 10_000_000) throw new Error('Select a CSV of at most 10 MB.')
      const rows = parseOnlineCancellationCsv(await file.text())
      const dates = rows.map(row => row.cancellation_request_date).sort()
      const found = [...new Set(rows.map(row => row.site_code))]
      setSource({ rows, codes: found })
      setCodes(found)
      setStart(dates[0] ?? '')
      setEnd(dates.at(-1) ?? '')
    } catch (error) {
      setMessage(error.message)
    } finally { setBusy(false) }
  }

  async function submit(save) {
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = await supabase.rpc('online_cancellation_import', {
        p_start: start, p_end: end, p_site_codes: codes, p_rows: source.rows,
        p_expected_revision: save ? preview.revision : null,
        p_correction_reason: save ? reason.trim() || null : null, p_confirm_coverage: save,
      })
      if (error) throw new Error(error.code === '40001' ? 'Import history changed. Preview again.' :
        'Import could not be validated. Check the selected dates, locations and reviewed corrections.')
      if (data.saved || data.duplicate) {
        setPreview(null)
        setConfirmed(false)
        setMessage(data.saved ? 'Cancellation requests and coverage saved.' : 'This export and scope were already imported.')
        if (data.saved) await refreshHistory()
      } else setPreview(data)
    } catch (error) {
      setPreview(null)
      setMessage(error.message)
    } finally { setBusy(false) }
  }

  if (access?.error) return <p role="alert">Online cancellation access could not be verified.</p>
  if (!access) return <p role="status">Checking import access…</p>
  if (!access.canImport) return <p role="alert">Company-wide cancellation import access is required.</p>
  return <section aria-label="Online Cancellation Requests" className="space-y-3 rounded-xl border p-4">
    <h2 className="font-bold">Online Cancellation Requests</h2>
    <label>Source CSV <input type="file" accept=".csv,text/csv" disabled={busy} onChange={event => selectFile(event.target.files?.[0])} /></label>
    {source && <>
      <p>{source.rows.length} requests · {source.rows.filter(row => !row.normalized_reason).length} reasons need review.</p>
      {!!unresolved.length && <p role="alert">Unresolved location codes {unresolved.join(', ')}.</p>}
      <div className="flex flex-wrap gap-3">
        <label>From <input type="date" value={start} disabled={busy} onChange={event => { setStart(event.target.value); resetReview() }} /></label>
        <label>Through <input type="date" value={end} disabled={busy} onChange={event => { setEnd(event.target.value); resetReview() }} /></label>
      </div>
      <details><summary>Locations covered by the export ({codes.length})</summary>
        <div className="grid gap-1 sm:grid-cols-2">
          {sites.map(site => <label key={site.id}><input type="checkbox" checked={codes.includes(code(site))} disabled={busy}
            onChange={event => { setCodes(event.target.checked ? [...codes, code(site)] : codes.filter(value => value !== code(site))); resetReview() }} /> {site.name}</label>)}
        </div>
      </details>
      <button type="button" className="rounded border px-3 py-2" disabled={busy || !start || !end || !codes.length || !!unresolved.length} onClick={() => submit(false)}>Preview import</button>
      {preview && <div className="space-y-2">
        <p>{preview.rows} source requests · {preview.corrections} existing tickets would change.</p>
        {!!preview.corrections && <details>
          <summary>Review existing ticket changes</summary>
          <ul>{preview.changes.map(change => <li key={change.ticket}>
            Ticket {change.ticket} · {change.prior_date} → {change.next_date} · {change.prior_reason || 'No reason'} → {change.next_reason || 'No reason'}
            {change.prior_location !== change.next_location && ` · ${change.prior_location} → ${change.next_location}`}
            {change.prior_start !== change.next_start && ` · Membership start ${change.prior_start ?? 'unknown'} → ${change.next_start ?? 'unknown'}`}
            {String(change.prior_tenure ?? '') !== String(change.next_tenure ?? '') && ` · Tenure ${change.prior_tenure ?? 'unknown'} → ${change.next_tenure ?? 'unknown'} days`}
            {change.comments_changed && ' · Comments updated'}
          </li>)}</ul>
        </details>}
        {!!preview.corrections && <label className="block">Reviewed correction reason <input value={reason} maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} /></label>}
        <label className="block"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /> I verified the export covers every selected location and date, including days without requests.</label>
        <button type="button" className="rounded border px-3 py-2" disabled={busy || !confirmed || !!preview.corrections && !reason.trim()} onClick={() => submit(true)}>Save reviewed import</button>
      </div>}
    </>}
    {message && <p role="status">{message}</p>}
    <h3 className="font-semibold">Recent imports</h3>
    <ul>{history.map(row => <li key={row.id}>{row.start_date} – {row.end_date} · {row.row_count} source requests · {new Date(row.imported_at).toLocaleString()}</li>)}</ul>
  </section>
}
