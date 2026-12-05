import ReportInformation from '../components/ReportInformation'
import PosProductReview from '../components/PosProductReview'
import PosReconciliationReview from '../components/PosReconciliationReview'
import { posUsername, saveMembershipProductTier } from '../utils/posMembership.js'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { lastCompletedBusinessDate, shiftDate } from '../utils/budgetRevenue'
import { POS_START } from '../utils/posImportStorage'
import { coverageRows, groupImportDates, importJobReady, importTypes, inspectImportWorkbook, previewImportWorkbook, saveImportWorkbook, supersededCommissionJobs } from '../utils/posImportCenter'

const panel = 'min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-2.5 dark:border-tm-dark-border dark:bg-tm-dark-surface'
const control = 'min-h-11 rounded-md border border-slate-300 px-3 py-2 text-sm dark:border-tm-dark-border dark:bg-tm-dark-card'
const button = 'min-h-11 rounded-md bg-tm-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-tm-teal dark:text-tm-navy'
const badge = {
  Current: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  'Needs Reconciliation': 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-200',
  'Missing Report': 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  'Import Failed': 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
}
const businessDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const shortDay = day => /^\d{4}-\d{2}-\d{2}$/.test(day) ? businessDate.format(new Date(`${day}T00:00:00Z`)) : '—'
const dates = ranges => ranges.map(({ start, end }) => start === end ? shortDay(start) : start.slice(0, 4) === end.slice(0, 4) ? `${shortDay(start)} – ${shortDay(end)}` : `${start} – ${end}`).join(', ') || '—'
const locationLabel = ({ site_code, name }) => !name || site_code === name || site_code.endsWith(`-${name}`)
  ? site_code : `${site_code} · ${name}`
const formatTime = value => value ? new Date(value).toLocaleString(undefined, {year: '2-digit', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : '—'
const readyStatus = preview => preview.needsScope ? 'Confirm dates' : preview.needsValidation ? 'Confirm DRB validation'
  : preview.repeat ? 'Already imported' : preview.blocked ? 'Needs review' : 'Reviewed'

function Coverage({ rows, canReview }) {
  const dateList = days => dates(groupImportDates(days))
  return <div role="region" aria-label="Import coverage" tabIndex={0} className="report-table-scroll">
    <table className="report-table text-left text-sm">
      <thead className="bg-tm-navy text-white"><tr>{['Location', 'Expected report', 'Coverage', 'Dates to review', 'Reconciliation'].map(label => <th className="px-3 py-2" key={label} data-report-key={label === 'Location' || undefined} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.location_id + row.kind} className="border-b border-slate-200 align-top dark:border-tm-dark-border">
        <th scope="row" data-report-key className="font-semibold">{locationLabel(row)}</th>
        <td className="px-3 py-2">{importTypes[row.kind]}</td>
        <td className="report-detail px-3 py-2">
          <span className={`inline-block rounded px-2 py-1 font-semibold ${badge[row.status] || ''}`}>{row.status}</span>
          <span className="ml-1 text-[11px]">Covered: {dateList(row.covered)}</span>
          {!!row.zeroActivity.length && <div>Confirmed Zero Activity: {dateList(row.zeroActivity)}</div>}
          {!!row.closed.length && <div>Closed: {dateList(row.closed)}</div>}
        </td>
        <td className="report-detail px-3 py-2">
          {!!row.missing.length && <div>Missing Report: {dateList(row.missing)}</div>}
          {!!row.failed.length && <div>Import Failed: {dateList(row.failed)}</div>}
          {!!row.unverified.length && <div>Unverified: {dateList(row.unverified)}</div>}
          {!!row.gsrZero.length && <div>GSR zero sales: {dateList(row.gsrZero)}</div>}
          {!row.missing.length && !row.failed.length && !row.unverified.length && !row.gsrZero.length && '—'}
        </td>
        <td className="report-detail px-3 py-2">{row.reconciliationStatus ? <details>
          <summary className={`cursor-pointer rounded px-2 py-1 font-semibold ${badge[row.reconciliationStatus]}`}>{row.reconciliationStatus}</summary>
          <ul className="mt-1 space-y-1">{row.differences.map(item => <li key={item.start}>
            {dates([item])} · Saved {item.saved}
            {Number.isInteger(item.expected) && `, GSR ${item.expected}`}
            {Number.isInteger(item.receiptRows) && `, receipt ${item.receiptRows}`}
            {canReview && <ReviewDifference row={row} item={item} />}
          </li>)}</ul>
        </details> : '—'}</td>
      </tr>)}</tbody>
    </table>
  </div>
}

function ReviewDifference({ row, item }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="ml-2 underline" onClick={() => setOpen(value => !value)} aria-expanded={open}>Source review</button>
    {open && <PosReconciliationReview location={row.location_id} kind={row.kind} start={item.start} end={item.end} />}
  </>
}

function ReviewHistory({ rows }) {
  const [scope, setScope] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [lookup, setLookup] = useState(null)
  const row = rows.find(item => item.location_id + ':' + item.kind === scope)
  return <details className="rounded border p-2">
    <summary className="cursor-pointer font-semibold">Find a past reconciliation review</summary>
    <form className="my-2 flex flex-wrap gap-2" onSubmit={event => {
      event.preventDefault()
      if (row && start) setLookup({ location: row.location_id, kind: row.kind, start,
        end: row.kind === 'mla-commissions' ? end : start })
    }}>
      <label className="grid gap-1">Location and report<select required className={control} value={scope} onChange={event => setScope(event.target.value)}>
        <option value="">Select report</option>
        {rows.filter(item => item.kind !== 'gsr').map(item => <option key={item.location_id + ':' + item.kind} value={item.location_id + ':' + item.kind}>
          {locationLabel(item)} · {importTypes[item.kind]}
        </option>)}
      </select></label>
      <label className="grid gap-1">Business date or period start<input className={control} required type="date" value={start} onChange={event => setStart(event.target.value)} /></label>
      {row?.kind === 'mla-commissions' && <label className="grid gap-1">Period end<input className={control} required type="date" min={start} value={end} onChange={event => setEnd(event.target.value)} /></label>}
      <button className={button}>Find review</button>
    </form>
    {lookup && <PosReconciliationReview key={JSON.stringify(lookup)} {...lookup} />}
  </details>
}

function Closures({ locations, closures, refresh }) {
  const [day, setDay] = useState(''), [site, setSite] = useState(''), [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const names = new Map(locations.map(location => [location.id, locationLabel(location)]))
  async function save(date, location, description) {
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = await supabase.rpc('pos_import_center_set_closure', {
        p_date: date, p_location: location || null, p_reason: description,
      })
      if (error || data !== true) throw new Error()
      setMessage(description === null ? 'Closure removed.' : 'Closure saved.')
      refresh()
    } catch {
      setMessage('The closure could not be updated.')
    } finally {
      setBusy(false)
    }
  }
  return <details>
    <summary className="cursor-pointer font-semibold">Manage closure dates</summary>
    <form className="my-3 flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault()
      if (!busy && day && reason.trim()) save(day, site, reason.trim())
    }}>
      <label className="grid gap-1 text-sm">Closure date<input type="date" className={control} required value={day} onChange={event => setDay(event.target.value)} /></label>
      <label className="grid gap-1 text-sm">Closure scope<select className={control} value={site} onChange={event => setSite(event.target.value)}>
        <option value="">Entire network</option>
        {locations.map(location => <option key={location.id} value={location.id}>{locationLabel(location)}</option>)}
      </select></label>
      <label className="grid gap-1 text-sm">Reason<input className={control} required maxLength={200} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <button className={button} disabled={busy || !day || !reason.trim()}>Save closure</button>
    </form>
    <p role="status" className="text-sm">{message}</p>
    <ul className="space-y-1 text-sm">{closures.map(closure => {
      const label = `${closure.day} · ${closure.location_id ? names.get(closure.location_id) || 'Historical location' : 'Entire network'}`
      return <li key={label} className="flex flex-wrap items-center gap-2">
        <span>{label} · {closure.reason}</span>
        <button type="button" className={control} disabled={busy} aria-label={`Remove closure for ${label}`}
          onClick={() => save(closure.day, closure.location_id, null)}>Remove</button>
      </li>
    })}</ul>
  </details>
}

function MlaZeroActivity({ locations, confirmations, refresh }) {
  const [site, setSite] = useState(''), [day, setDay] = useState(''), [evidence, setEvidence] = useState('')
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(''), [error, setError] = useState('')
  const names = new Map(locations.map(location => [location.location_id, locationLabel(location)]))
  async function confirm(event) {
    event.preventDefault()
    if (busy || !site || !day || !evidence.trim()) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const { data, error: failure } = await supabase.rpc('pos_import_center_confirm_mla_zero', {
        p_location: site, p_date: day, p_evidence: evidence.trim(),
      })
      if (failure) throw new Error(failure.message)
      if (typeof data !== 'boolean') throw new Error('The confirmation could not be verified.')
      setStatus(data ? 'Zero activity confirmed.' : 'Zero activity was already confirmed for this location and date.')
      setEvidence('')
      refresh()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }
  return <details>
    <summary className="cursor-pointer font-semibold">Confirm Unlimited Detailed zero activity</summary>
    <form onSubmit={confirm} className="my-3 flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-sm">Micrologic location<select className={control} required disabled={busy} value={site}
        onChange={event => setSite(event.target.value)}>
        <option value="">Choose a location</option>
        {locations.map(location => <option key={location.location_id} value={location.location_id}>{locationLabel(location)}</option>)}
      </select></label>
      <label className="grid gap-1 text-sm">Business date<input type="date" className={control} required disabled={busy}
        min={POS_START} value={day} onChange={event => setDay(event.target.value)} /></label>
      <label className="grid gap-1 text-sm">Source evidence<input className={control} required maxLength={300} disabled={busy}
        value={evidence} onChange={event => setEvidence(event.target.value)} /></label>
      <button className={button} disabled={busy || !site || !day || !evidence.trim()}>Confirm zero activity</button>
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    <ul className="space-y-1 text-sm">{confirmations.map(row => <li key={row.location_id + row.day}>
      {names.get(row.location_id) || 'Historical location'} · {row.day} · {row.evidence} · {formatTime(row.recorded_at)}
      {row.superseded && ' · Saved activity now covers this day'}
    </li>)}</ul>
  </details>
}

function History({ entries, locations, page, hasMore, setPage }) {
  const names = new Map(locations.map(site => [site.id, site.site_code]))
  return <>
    {entries.length === 0 && <p className="text-sm">No imports overlap these dates.</p>}
    {entries.length > 0 && <div role="region" aria-label="Import history" tabIndex={0} className="report-table-scroll">
      <table className="report-table text-left">
        <thead className="bg-tm-navy text-white"><tr>{['Workbook', 'Report', 'Locations', 'Business dates', 'Status', 'Import results', 'Timestamp'].map(label => <th scope="col" data-report-key={label === 'Workbook' || undefined} className="px-3 py-2" key={label}>{label}</th>)}</tr></thead>
        <tbody>{entries.map(entry => <tr key={entry.id} className="border-b border-slate-200 align-top dark:border-tm-dark-border">
          <th scope="row" data-report-key className="font-semibold">{entry.file_name || 'Filename unavailable for legacy import'}{entry.results.source === 'DRB automation' &&
            <span className="block text-xs font-normal">DRB automation</span>}</th>
          <td className="px-3 py-2">{importTypes[entry.kind]}</td>
          <td className="px-3 py-2">{entry.locations.map(id => names.get(id) || 'Historical location').join(', ')}</td>
          <td className="whitespace-nowrap">{dates([{ start: entry.starts, end: entry.ends }])}</td>
          <td className="px-3 py-2">{entry.state}</td>
          <td className="px-3 py-2">{entry.state === 'Import Failed' ? 'Import rejected' : Object.entries(entry.results).filter(([key]) => key !== 'source').map(([key, value]) => `${key}: ${typeof value === 'boolean' ? value ? 'Yes' : 'No' : value}`).join(' · ')}</td>
          <td className="whitespace-nowrap">{formatTime(entry.attempted_at)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {(page > 0 || hasMore) && <div className="flex flex-wrap gap-2">
      <button type="button" className={control} disabled={page === 0} onClick={() => setPage(page - 1)}>Previous page</button>
      <button type="button" className={control} disabled={!hasMore} onClick={() => setPage(page + 1)}>Next page</button>
    </div>}
  </>
}

function DrbCoverageScope({ job, disabled, update }) {
  const { preview } = job
  const selected = job.selectedSites ?? preview.sites
  const omitted = preview.availableSites.filter(code => !preview.sites.includes(code))
  const selectedOmitted = omitted.filter(code => selected.includes(code))
  return <fieldset disabled={disabled} className="space-y-2">
    <legend className="font-semibold">DRB coverage locations</legend>
    {!!omitted.length && <p>No workbook rows for: {omitted.join(', ')}</p>}
    <div className="flex flex-wrap gap-3">{preview.availableSites.map(code => <label key={code} className="flex items-center gap-1">
      <input type="checkbox" checked={selected.includes(code)} disabled={preview.sites.includes(code)} onChange={event =>
        update({ selectedSites: event.target.checked ? [...selected, code] : selected.filter(site => site !== code), confirmCoverage: false })} />
      {code}
    </label>)}</div>
    {!!selectedOmitted.length && <p role="status">Confirm zero activity for these selected locations only with source evidence: {selectedOmitted.join(', ')}.</p>}
    <label className="block"><input type="checkbox" checked={!!job.confirmCoverage} onChange={event => update({ confirmCoverage: event.target.checked })} /> I verified the selected locations and every business date in the range, including dates with zero source rows.</label>
  </fieldset>
}

function WorkbookReview({ job, disabled, retry, update, superseded, classify }) {
  const { preview } = job
  const drb = preview?.kind === 'drb-membership'
  const hasDates = preview?.needsScope || drb
  const canPreview = (job.start ?? preview?.start) && (job.end ?? preview?.end)
  return <li className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-tm-dark-border">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <strong className="break-all">{job.file.name}</strong><span role="status" className="font-semibold">{job.status}</span>
    </div>
    {preview && <p>{importTypes[preview.kind]}{preview.start && ` · ${dates([{ start: preview.start, end: preview.end }])}`}{Number.isInteger(preview.count) && ` · ${preview.count} source records or units`}</p>}
    {!!preview?.sites?.length && <p>{preview.sites.join(', ')}</p>}
    {job.error && <p className="text-red-700 dark:text-red-300" role="alert">{job.error}</p>}
    {preview?.blocked && <p role="status">{preview.blocked}</p>}
    <PosProductReview products={preview?.unknownProducts} disabled={disabled} classify={classify} />
    {preview?.notes?.map((note, i) => <p key={i}>{note}</p>)}
    {superseded && <p role="status">A newer commission workbook for this location and start date is in the batch. Only the latest will be saved.</p>}
    {!!preview?.changes?.length && <details>
      <summary className="cursor-pointer font-semibold">Review {preview.changes.length} changes</summary>
      <ul className="mt-2 max-h-56 space-y-1 overflow-auto">{preview.changes.map((detail, index) => <li key={index}>{detail}</li>)}</ul>
    </details>}
    {job.results && <p>{Object.entries(job.results).map(([key, value]) => `${key}: ${value}`).join(' · ')}</p>}
    {hasDates && <div className="flex flex-wrap gap-2">
      <label>Business date from <input className={control} type="date" disabled={disabled} value={job.start ?? preview?.start ?? ''} onChange={e => update({ start: e.target.value, confirmCoverage: false, status: 'Scope changed' })} /></label>
      <label>Through <input className={control} type="date" disabled={disabled} value={job.end ?? preview?.end ?? ''} onChange={e => update({ end: e.target.value, confirmCoverage: false, status: 'Scope changed' })} /></label>
    </div>}
    {preview?.needsValidation && <label className="block"><input type="checkbox" disabled={disabled} checked={!!job.externallyValidated} onChange={e => update({ externallyValidated: e.target.checked })} /> DRB source has been externally validated</label>}
    {drb && job.status === 'Reviewed' && <DrbCoverageScope job={job} disabled={disabled} update={update} />}
    {job.status === 'Reviewed' && preview?.correction && <label className="grid gap-1">Correction reason <input disabled={disabled} maxLength={500} className={control} value={job.reason || ''} onChange={e => update({ reason: e.target.value })} /></label>}
    {job.status === 'Reviewed' && preview?.replacement && <label className="block"><input disabled={disabled} type="checkbox" checked={!!job.approveReplacement} onChange={e => update({ approveReplacement: e.target.checked })} /> Approve replacing the previous commission report for this reporting scope</label>}
    {(preview?.needsScope || preview?.needsValidation || job.status === 'Import Failed' || job.status === 'Scope changed') && <button type="button" className={control} disabled={disabled || preview?.needsValidation && !job.externallyValidated || hasDates && !canPreview} onClick={retry}>Preview again</button>}
  </li>
}

export default function PosImportCenter() {
  const { profile, locations, managerPreview } = useAuth()
  const authorized = profile?.role === 'admin' && profile.is_active === true && !profile.deleted_at && !managerPreview
  const [jobs, setJobs] = useState([]), [busy, setBusy] = useState(false)
  const nextId = useRef(0), running = useRef(false)
  const [end, setEnd] = useState(lastCompletedBusinessDate)
  const [start, setStart] = useState(() => [POS_START, shiftDate(lastCompletedBusinessDate(), -29)].sort().at(-1))
  const [report, setReport] = useState(null), [reportError, setReportError] = useState(''), [generation, refresh] = useState(0)
  const [page, setPage] = useState(0), [type, setType] = useState(''), [site, setSite] = useState('')
  const reportKey = `${profile?.id}:${start}:${end}:${page}:${generation}`
  useEffect(() => {
    if (!authorized || !start || !end || start > end || start < POS_START || end > shiftDate(start, 92)) return
    let current = true
    setReportError('')
    supabase.rpc('pos_import_center_coverage_report', { p_start: start, p_end: end, p_offset: page * 100 }).then(({ data, error }) => {
      if (!current) return
      if (error || !data) setReportError('Coverage and unified history could not be loaded. Verify the Import Center database update and your access, then refresh.')
      else setReport({ key: reportKey, data })
    }).catch(() => {
      if (current) setReportError('Coverage and unified history could not be loaded.')
    })
    return () => { current = false }
  }, [authorized, reportKey, start, end, page])

  const update = (id, changes) => setJobs(values => values.map(job => job.id === id ? { ...job, ...changes } : job))
  async function run(task) {
    if (running.current || !authorized) return
    running.current = true
    setBusy(true)
    try { await task() } finally { running.current = false; setBusy(false) }
  }

  async function preview(job, seen) {
    update(job.id, { status: 'Reviewing', error: '', reason: '', approveReplacement: false, confirmCoverage: false })
    try {
      const inspected = await inspectImportWorkbook(job.file)
      if (seen?.has(inspected.sha)) {
        update(job.id, { status: 'Duplicate in batch', preview: null, sha: inspected.sha })
        return
      }
      seen?.add(inspected.sha)
      const review = await previewImportWorkbook(supabase, job.file, locations, inspected, job)
      update(job.id, { preview: review, status: readyStatus(review), sha: inspected.sha })
    } catch (error) { update(job.id, { status: 'Import Failed', error: error.message, preview: null }) }
  }

  function classifyProduct(job, product, tier) {
    return run(async () => {
      try {
        await saveMembershipProductTier(supabase, job.preview.system, product, tier)
        for (const queued of jobs) {
          if (queued.preview?.system === job.preview.system &&
              queued.preview.unknownProducts?.some(item => posUsername(item.product) === posUsername(product))) {
            await preview(queued)
          }
        }
      } catch (error) {
        update(job.id, { error: error.message })
      }
    })
  }

  function addFiles(files) {
    const added = Array.from(files).map(file => ({ file, id: ++nextId.current, status: 'Queued' }))
    if (!added.length) return
    return run(async () => {
      setJobs(values => [...values, ...added])
      const seen = new Set(jobs.filter(job => job.status !== 'Import Failed').map(job => job.sha).filter(Boolean))
      for (const job of added) await preview(job, seen)
    })
  }

  const superseded = supersededCommissionJobs(jobs)
  const eligible = jobs.filter(job => !superseded.has(job.id) && importJobReady(job))
  function saveBatch() {
    if (!eligible.length) return
    return run(async () => {
      for (const job of eligible) {
        update(job.id, { status: 'Saving', error: '' })
        try {
          const outcome = await saveImportWorkbook(supabase, job)
          update(job.id, { status: outcome.status, results: outcome.results, preview: null })
          if (job.preview.kind === 'mla-commissions') {
            for (const older of jobs) {
              if (superseded.has(older.id) && older.preview.request.site === job.preview.request.site
                && older.preview.start === job.preview.start && older.preview.end < job.preview.end) {
                update(older.id, { status: 'Superseded in batch', preview: null })
              }
            }
          }
        } catch (error) {
          update(job.id, { status: 'Import Failed', error: error.message })
        }
      }
      setPage(0)
      refresh(n => n + 1)
    })
  }

  const data = authorized && report?.key === reportKey ? report.data : null
  const visibleHistory = data?.history.filter(entry => (!type || entry.kind === type) && (!site || entry.locations.includes(site)))
  if (!authorized) return <p role="alert" className="p-4">Active Admin access is required.</p>
  const coverage = data ? coverageRows(data, start, end).filter(row => (!type || row.kind === type) && (!site || row.location_id === site))
    .sort((a, b) => a.site_code.localeCompare(b.site_code) || a.kind.localeCompare(b.kind)) : []
  return <section aria-label="POS Reports" className="report-toolbar space-y-3">
    <header className="space-y-2">
      <p className="text-sm">Upload daily financial reports and membership workbooks together.</p>
    </header>
    <section className={panel} aria-labelledby="pos-upload-heading">
      <h2 id="pos-upload-heading" className="text-lg font-bold">Upload workbooks</h2>
      <div className="rounded-lg border border-dashed border-tm-blue p-3 dark:border-tm-teal" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!busy) addFiles(e.dataTransfer.files) }}>
        <label className="grid gap-2 font-semibold">Choose or drop Excel workbooks
          <input className="max-w-full text-sm" accept=".xlsx" type="file" multiple disabled={busy} onChange={e => { addFiles(e.currentTarget.files); e.currentTarget.value = '' }} />
        </label>
      </div>
      {jobs.length > 0 && <>
        <ul className="space-y-2">{jobs.map(job => <WorkbookReview key={job.id} job={job} disabled={busy} superseded={superseded.has(job.id)} classify={(product, tier) => classifyProduct(job, product, tier)} retry={() => run(() => preview(job))} update={changes => update(job.id, changes)} />)}</ul>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy || !eligible.length} onClick={saveBatch}>Save eligible workbooks ({eligible.length})</button>
          <button type="button" className={control} disabled={busy} onClick={() => setJobs([])}>Clear batch</button>
        </div>
      </>}
      <div className="flex flex-wrap gap-2 text-sm">
        <Link className="underline" to="/daily-pos-import">GSR comparisons and historical reprocessing</Link>
        <Link className="underline" to="/sales-reconciliation">Membership review and legacy reconciliation</Link>
      </div>
    </section>
    <section className={panel} aria-labelledby="pos-coverage-heading">
      <h2 id="pos-coverage-heading" className="text-lg font-bold">Import coverage</h2>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">From<input className={control} type="date" min={POS_START} value={start} onChange={e => { setStart(e.target.value); setPage(0) }} /></label>
        <label className="grid gap-1 text-sm">Through<input className={control} type="date" min={start} value={end} onChange={e => { setEnd(e.target.value); setPage(0) }} /></label>
        <label className="grid gap-1 text-sm">Report<select className={control} value={type} onChange={e => setType(e.target.value)}><option value="">All eligible reports</option>{Object.entries(importTypes).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></label>
        <label className="grid gap-1 text-sm">Location<select className={control} value={site} onChange={e => setSite(e.target.value)}><option value="">All locations</option>{locations.filter(l => l.exclude_from_reporting !== true).map(l => <option value={l.id} key={l.id}>{l.site_code}</option>)}</select></label>
        <button type="button" className={control} onClick={() => refresh(n => n + 1)}>Refresh</button>
      </div>
      <ReportInformation><p>Coverage uses completed local business dates. Missing Report identifies a date requiring a source report. Unverified means coverage still needs source evidence. Reconciliation compares saved counts with GSR separately.</p></ReportInformation>
      {data && <Closures locations={locations.filter(location => location.exclude_from_reporting !== true)}
        closures={data.closures || []} refresh={() => refresh(n => n + 1)} />}
      {data?.reviewer && <MlaZeroActivity locations={data.coverage.filter(row => row.kind === 'mla-activity')
        .sort((a, b) => a.site_code.localeCompare(b.site_code))} confirmations={data.mla_zero || []} refresh={() => refresh(n => n + 1)} />}
      {data && !data.reviewer && <p className="text-sm">Membership imports, coverage and history require separately authorized sales reviewer access.</p>}
      {!start || !end || start > end || start < POS_START || end > shiftDate(start, 92) ? <p role="alert">Choose up to 93 days starting November 1, 2026 or later.</p>
        : reportError ? <p role="alert">{reportError}</p> : data ? coverage.length ? <Coverage rows={coverage} canReview={data.reviewer === true} /> : <p>No eligible reports for these filters.</p> : <p role="status">Loading coverage…</p>}
      {data?.reviewer === true && <ReviewHistory rows={data.coverage} />}
    </section>
    {data && <section className={panel} aria-labelledby="pos-history-heading">
      <h2 id="pos-history-heading" className="text-lg font-bold">Import history</h2>
      <History entries={visibleHistory} locations={locations} page={page} hasMore={data.has_more} setPage={setPage} />
    </section>}
  </section>
}
