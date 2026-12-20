import { InteractiveReportTable } from '../components/ReportTableLayout'
import DrbSoldEligibility from '../components/DrbSoldEligibility'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { summarizeDvtMetric } from '../utils/dvtMetricAuthority'
import { withUpdateWork } from '../utils/applicationUpdate.js'
import { confirmPosMtd, currentProvisionalCheckpoints, readPosMtd } from '../utils/posMtd'
import ReportInformation from '../components/ReportInformation'
import PosProductReview from '../components/PosProductReview'
import { posUsername, saveMembershipProductTier } from '../utils/posMembership.js'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { lastCompletedBusinessDate, shiftDate } from '../utils/budgetRevenue'
import { POS_START } from '../utils/posImportStorage'
import { importCoverage, groupImportDates, importJobReady, importTypes, inspectImportWorkbook, previewImportWorkbook, readDrbGsrZeroEvidence, saveImportWorkbook, supersededCommissionJobs } from '../utils/posImportCenter'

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
const readyStatus = preview => preview.needsScope ? 'Confirm dates'
  : preview.repeat ? 'Already imported' : preview.blocked ? 'Needs review' : 'Reviewed'

function Coverage({ rows }) {
  const reconciled = rows.reduce((count, row) => count + row.reconciledZeros.length, 0)
  const dateList = days => dates(groupImportDates(days))
  return <div role="region" aria-label="Import coverage" tabIndex={0} className="report-table-scroll">
    {reconciled > 0 && <p className="px-3 py-2 text-sm">{reconciled} DRB location-days automatically reconciled from verified GSR zeros.</p>}
    <InteractiveReportTable id="pos-import-coverage" label="Import coverage details" className="text-left text-sm" headerClass="bg-tm-navy text-white"
      columns={[
      { key: 'location', label: 'Location', type: 'text', value: locationLabel },
      { key: 'kind', label: 'Report or workbook', type: 'text', value: row => importTypes[row.kind] },
      { key: 'coverage', label: 'Coverage', type: 'text', value: row => row.status },
      { key: 'review', label: 'Dates to review', type: 'number', value: row => new Set([...row.missing, ...row.failed, ...row.unverified, ...row.gsrZero]).size },
      { key: 'reconciliation', label: 'Reconciliation', type: 'text', value: row => row.reconciliationStatus },
    ]} rows={rows} renderRow={row => <tr key={row.location_id + row.kind} className="border-b border-slate-200 align-top dark:border-tm-dark-border">
        <th scope="row" data-report-key className="font-semibold">{locationLabel(row)}</th>
        <td className="px-3 py-2">{importTypes[row.kind]}</td>
        <td className="report-detail px-3 py-2">
          <span className={`inline-block rounded px-2 py-1 font-semibold ${badge[row.status] || ''}`}>{row.status}</span>
          <span className="ml-1 text-[11px]">{row.kind === 'drb-membership' ? 'Attribution workbook covered' : 'Covered'}: {dateList(row.kind === 'drb-membership'
            ? row.workbookCovered : row.covered)}</span>
          {!!row.reconciledZeros.length && <div>Verified ARM Plans Sold zero: {dateList(row.reconciledZeros)}</div>}
          {!!row.zeroActivity.length && (row.kind !== 'drb-membership' || row.workbookZero.length > 0) &&
            <div>Confirmed Zero Activity: {dateList(row.kind === 'drb-membership' ? row.workbookZero : row.zeroActivity)}</div>}
          {!!row.closed.length && <div>Closed: {dateList(row.closed)}</div>}
        </td>
        <td className="report-detail px-3 py-2">
          {!!row.missing.length && <div>Missing Report: {dateList(row.missing)}</div>}
          {!!row.failed.length && <div>Import Failed: {dateList(row.failed)}</div>}
          {!!row.unverified.length && <div>{row.kind === 'drb-membership' ? 'Attribution workbook coverage not verified' : 'Unverified'}: {dateList(row.unverified)}</div>}
          {!!row.gsrZero.length && <div>GSR zero sales: {dateList(row.gsrZero)}</div>}
          {!row.missing.length && !row.failed.length && !row.unverified.length && !row.gsrZero.length && '—'}
        </td>
        <td className="report-detail px-3 py-2">{row.reconciliationStatus ? <details>
          <summary className={`cursor-pointer rounded px-2 py-1 font-semibold ${badge[row.reconciliationStatus]}`}>{row.reconciliationStatus}</summary>
          <ul className="mt-1 space-y-1">{row.differences.map(item => <li key={item.start}>
            {dates([item])} · {row.kind === 'drb-membership' ? 'Saved transactions' : 'Saved'} {item.saved}
            {Number.isInteger(item.expected) && `, ${row.kind === 'drb-membership' ? 'ARM Plans Sold' : 'GSR'} ${item.expected}`}
            {Number.isInteger(item.receiptRows) && `, receipt ${item.receiptRows}`}
          </li>)}</ul>
          {row.kind === 'drb-membership' && <p className="mt-2 text-xs">
            The saved transaction count differs from the attribution workbook receipt. This does not affect GSR site sales.
          </p>}
        </details> : '—'}</td>
      </tr>} />
  </div>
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
      if (description !== null) setReason(current => current === reason ? '' : current)
      setMessage(description === null ? 'Closure removed.' : 'Closure saved.')
      refresh()
    } catch {
      setMessage('The closure could not be updated.')
    } finally {
      setBusy(false)
    }
  }
  return <details data-update-block={busy || !!reason || undefined}>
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
  return <details data-update-block={busy || !!evidence || undefined}>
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
    {entries.length > 0 && <InteractiveReportTable id="pos-import-history" label="Import history" className="text-left text-sm" defaultSort={{ col: 'timestamp', dir: 'desc' }} headerClass="bg-tm-navy text-white"
      columns={[
      { key: 'workbook', label: 'Workbook', type: 'text', value: entry => entry.file_name },
      { key: 'kind', label: 'Report', type: 'text', value: entry => importTypes[entry.kind] },
      { key: 'locations', label: 'Locations', type: 'text', value: entry => entry.locations.map(id => names.get(id) || 'Historical location').join(', ') },
      { key: 'dates', label: 'Business dates', type: 'number', value: entry => Date.parse(entry.starts) },
      { key: 'status', label: 'Status', type: 'text', value: entry => entry.state },
      { key: 'results', label: 'Import results', sortable: false, width: 224 },
      { key: 'timestamp', label: 'Timestamp', type: 'number', value: entry => Date.parse(entry.attempted_at) },
    ]} rows={entries} renderRow={entry => <tr key={entry.id} className="border-b border-slate-200 align-top dark:border-tm-dark-border">
          <th scope="row" data-report-key className="font-semibold">{entry.file_name || 'Filename unavailable for legacy import'}{entry.results.source === 'DRB automation' &&
            <span className="block text-xs font-normal">DRB automation</span>}</th>
          <td className="px-3 py-2">{importTypes[entry.kind]}</td>
          <td className="px-3 py-2">{entry.locations.map(id => names.get(id) || 'Historical location').join(', ')}</td>
          <td className="whitespace-nowrap">{dates([{ start: entry.starts, end: entry.ends }])}</td>
          <td className="px-3 py-2">{entry.state}</td>
          <td className="px-3 py-2">{entry.state === 'Import Failed' ? 'Import rejected' : Object.entries(entry.results).filter(([key]) => key !== 'source').map(([key, value]) => `${key}: ${typeof value === 'boolean' ? value ? 'Yes' : 'No' : value}`).join(' · ')}</td>
          <td className="whitespace-nowrap">{formatTime(entry.attempted_at)}</td>
        </tr>} />}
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
    <label className="block"><input type="checkbox" checked={!!job.confirmCoverage} onChange={event => update({ confirmCoverage: event.target.checked })} /> I verified the DRB source externally and confirmed all selected sites and dates, including days with zero transactions.</label>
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
    {!!preview?.routineChanges?.length && <details>
      <summary className="cursor-pointer font-semibold">Automatic DRB changes ({preview.routineChanges.length}) · new → regular · no employee sales credit</summary>
      <p>The commission amount is unchanged. Saving records the reason and keeps the previous revision.</p>
      <ul className="mt-2 max-h-56 space-y-1 overflow-auto">{preview.routineChanges.map(detail => <li key={detail}>{detail}</li>)}</ul>
    </details>}
    {!!preview?.changes?.length && <details>
      <summary className="cursor-pointer font-semibold">Review {preview.changes.length} changes</summary>
      <ul className="mt-2 max-h-56 space-y-1 overflow-auto">{preview.changes.map((detail, index) => <li key={index}>{detail}</li>)}</ul>
    </details>}
    {job.results && <p>{Object.entries(job.results).map(([key, value]) => `${key}: ${value}`).join(' · ')}</p>}
    {hasDates && <div className="flex flex-wrap gap-2">
      <label>Business date from <input className={control} type="date" disabled={disabled} value={job.start ?? preview?.start ?? ''} onChange={e => update({ start: e.target.value, confirmCoverage: false, status: 'Scope changed' })} /></label>
      <label>Through <input className={control} type="date" disabled={disabled} value={job.end ?? preview?.end ?? ''} onChange={e => update({ end: e.target.value, confirmCoverage: false, status: 'Scope changed' })} /></label>
    </div>}
    {drb && job.status === 'Reviewed' && <DrbCoverageScope job={job} disabled={disabled} update={update} />}
    {job.status === 'Reviewed' && preview?.correction && <label className="grid gap-1">Correction reason <input disabled={disabled} maxLength={500} className={control} value={job.reason || ''} onChange={e => update({ reason: e.target.value })} /></label>}
    {job.status === 'Reviewed' && preview?.replacement && <label className="block"><input disabled={disabled} type="checkbox" checked={!!job.approveReplacement} onChange={e => update({ approveReplacement: e.target.checked })} /> Approve replacing the previous commission report for this reporting scope</label>}
    {(preview?.needsScope || job.status === 'Import Failed' || job.status === 'Scope changed') && <button type="button" className={control} disabled={disabled || hasDates && !canPreview} onClick={retry}>Preview again</button>}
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
  const [mtd, setMtd] = useState({ rows: [], error: '' })
  const [page, setPage] = useState(0), [type, setType] = useState(''), [site, setSite] = useState('')
  const reportKey = `${profile?.id}:${start}:${end}:${page}:${generation}`
  useEffect(() => {
    if (!authorized || !start || !end || start > end || start < POS_START || end > shiftDate(start, 92)) return
    let current = true
    setReportError('')
    supabase.rpc('pos_import_center_coverage_report', { p_start: start, p_end: end, p_offset: page * 100 }).then(async ({ data, error }) => {
      if (!current) return
      if (error || !data) setReportError('Coverage and unified history could not be loaded. Verify the Import Center database update and your access, then refresh.')
      else {
        let drb_gsr_zero = [], zeroCheckFailed = false
        try { drb_gsr_zero = await readDrbGsrZeroEvidence(supabase, data, start, end) }
        catch { zeroCheckFailed = true }
        if (current) setReport({ key: reportKey, data: { ...data, drb_gsr_zero, zeroCheckFailed } })
      }
    }).catch(() => {
      if (current) setReportError('Coverage and unified history could not be loaded.')
    })
    return () => { current = false }
  }, [authorized, reportKey, start, end, page])

  const locationIds = locations.map(location => location.id).sort().join(',')
  useEffect(() => {
    if (!authorized || !start || !end || end < start || end > shiftDate(start, 92)) return
    let active = true
    const through = end === lastCompletedBusinessDate() ? shiftDate(end, 1) : end
    readPosMtd(supabase, locations, start, through, true).then(rows => {
      if (active) setMtd({ rows, error: '' })
    }).catch(error => { if (active) setMtd({ rows: [], error: error.message }) })
    return () => { active = false }
  }, [authorized, start, end, generation, locationIds])

  function confirmCheckpoint(batchId) {
    return run(async () => {
      try {
        if (!await confirmPosMtd(supabase, batchId)) throw new Error('The checkpoint changed. Refresh before confirming.')
        refresh(n => n + 1)
      } catch (error) { setMtd(previous => ({ ...previous, error: error.message })) }
    })
  }

  const update = (id, changes) => setJobs(values => values.map(job => job.id === id ? { ...job, ...changes } : job))
  async function run(task) {
    if (running.current || !authorized) return
    running.current = true
    setBusy(true)
    try { await withUpdateWork(task) } finally { running.current = false; setBusy(false) }
  }

  async function preview(job, seen) {
    update(job.id, { status: 'Reviewing', error: '', reason: '', approveReplacement: false, confirmCoverage: false, selectedSites: undefined })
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

  const provisional = new Set(currentProvisionalCheckpoints(mtd.rows))
  const checkpoints = new Map()
  for (const item of mtd.rows) {
    if (item.status === 'provisional' && !provisional.has(item)) continue
    if (site && item.location_id !== site || type === 'gsr-mtd' && item.period_kind !== 'mtd'
      || type === 'gsr-provisional' && item.period_kind !== 'daily') continue
    const batch = checkpoints.get(item.batch_id) ?? { ...item, completed: 0, provisional: 0 }
    batch[item.status]++
    batch.confirmable ||= item.confirmable
    checkpoints.set(item.batch_id, batch)
  }
  const data = authorized && report?.key === reportKey ? report.data : null
  const visibleHistory = data?.history.filter(entry => (!type || entry.kind === type) && (!site || entry.locations.includes(site)))
  const configuredCutover = import.meta.env?.VITE_DVT_IMPORT_CUTOVER
  const cutover = /^\d{4}-\d{2}-\d{2}$/.test(configuredCutover ?? '') ? configuredCutover : null
  const officialSites = cutover ? locations.filter(location => !location.exclude_from_reporting) : []
  const officialRange = cutover ? { start: start > cutover ? start : cutover, end } : null
  const official = useSitePerformanceDvt(officialSites, officialRange, authorized ? profile.id : null)
  const officialGaps = official.data?.enabled && officialRange.start <= end ? officialSites.filter(location => {
    const snapshot = official.data.byId.get(location.id)
    return ['revenue', 'tw', 'ms'].some(metric => summarizeDvtMetric(snapshot, officialRange, metric).status !== 'complete')
  }) : []
  const dvtCutover = official.data?.enabled ? cutover : null
  const coverage = data ? importCoverage(data, start, end, new Date(), { type, site, cutover, dvtCutover })
    .sort((a, b) => a.site_code.localeCompare(b.site_code) || a.kind.localeCompare(b.kind)) : []
  if (!authorized) return <p role="alert" className="p-4">Active Admin access is required.</p>
  return <section data-update-import={busy || jobs.some(job => !job.results && !job.preview?.repeat &&
    !['Duplicate in batch', 'Superseded in batch'].includes(job.status)) || undefined} aria-label="POS Reports"  className="report-toolbar space-y-3">
    <header className="space-y-2">
      <p className="text-sm">Upload daily or MTD financial reports and membership workbooks together.</p>
    </header>
    <section className={panel} aria-labelledby="pos-upload-heading">
      <h2 id="pos-upload-heading" className="text-lg font-bold">Upload workbooks</h2>
      {cutover && <p className="text-sm">Daily imports include Official DVT, seven Micrologic Sales Commissions workbooks,
        one combined Unlimited Detailed Report and one DRB Sold Report. Legacy financial imports remain available for historical corrections.</p>}
      {official.error && <p role="alert">Official DVT coverage could not be verified.</p>}
      {!!officialGaps.length && <p role="status">Official DVT coverage needs review for {officialGaps.map(location => location.name).join(', ')}.</p>}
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
      <DrbSoldEligibility />
      <div className="flex flex-wrap gap-2 text-sm">
        <Link className="underline" to="/daily-pos-import">GSR comparisons and historical reprocessing</Link>
        <Link className="underline" to="/sales-reconciliation">Membership review and legacy reconciliation</Link>
      </div>
    </section>
    {(!type || type === 'gsr-mtd' || type === 'gsr-provisional') && <section className={panel} aria-labelledby="pos-mtd-heading">
      <h2 id="pos-mtd-heading" className="text-lg font-bold">Financial checkpoints</h2>
      {mtd.error && <p role="alert">{mtd.error}</p>}
      {!checkpoints.size && !mtd.error && <p className="text-sm">No checkpoints in this period.</p>}
      <ul className="space-y-2 text-sm">{[...checkpoints.values()].reverse().map(batch => <li key={batch.batch_id}>
        <strong>{batch.file_name}</strong> · {dates([{ start: batch.period_kind === 'daily' ? batch.period_end : batch.month_start, end: batch.period_end }])}
        {' · '}{batch.completed} completed · {batch.provisional} provisional locations
        {batch.confirmable && !site && <label className="ml-2">
          <input type="checkbox" disabled={busy} checked={false} onChange={() => confirmCheckpoint(batch.batch_id)} /> Confirm Completed Period
        </label>}
        {batch.provisional > 0 && !batch.confirmable && <p>Source indicates a partial period.</p>}
      </li>)}</ul>
    </section>}
    <section className={panel} aria-labelledby="pos-coverage-heading">
      <h2 id="pos-coverage-heading" className="text-lg font-bold">Import coverage</h2>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">From<input className={control} type="date" min={POS_START} value={start} onChange={e => { setStart(e.target.value); setPage(0) }} /></label>
        <label className="grid gap-1 text-sm">Through<input className={control} type="date" min={start} value={end} onChange={e => { setEnd(e.target.value); setPage(0) }} /></label>
        <label className="grid gap-1 text-sm">Report<select className={control} value={type} onChange={e => setType(e.target.value)}><option value="">All current reports</option>{Object.entries(importTypes).map(([id, label]) => <option value={id} key={id}>{id === 'gsr' ? 'Daily GSR (historical)' : label}</option>)}</select></label>
        <label className="grid gap-1 text-sm">Location<select className={control} value={site} onChange={e => setSite(e.target.value)}><option value="">All locations</option>{locations.filter(l => l.exclude_from_reporting !== true).map(l => <option value={l.id} key={l.id}>{l.site_code}</option>)}</select></label>
        <button type="button" className={control} onClick={() => refresh(n => n + 1)}>Refresh</button>
      </div>
      {type === 'gsr' && <p className="text-sm">Daily GSR coverage only applies before {cutover || '2026-12-10'}. Use Official DVT for later dates.</p>}
      <ReportInformation><p>Coverage uses completed local business dates. Missing Report identifies a date requiring a source report. Unverified means coverage still needs source evidence. Daily GSR is available for historical review. Verified historical GSR zeros reconcile automatically. DRB Employee Sales Attribution tracks workbook coverage separately. A missing workbook does not affect GSR site coverage or totals. Only internal receipt conflicts require reconciliation here.</p></ReportInformation>
      {data?.zeroCheckFailed && <p role="status">DRB GSR zero evidence could not be loaded. Refresh to try again.</p>}
      {data && <Closures locations={locations.filter(location => location.exclude_from_reporting !== true)}
        closures={data.closures || []} refresh={() => refresh(n => n + 1)} />}
      {data?.reviewer && <MlaZeroActivity locations={data.coverage.filter(row => row.kind === 'mla-activity')
        .sort((a, b) => a.site_code.localeCompare(b.site_code))} confirmations={data.mla_zero || []} refresh={() => refresh(n => n + 1)} />}
      {data && !data.reviewer && <p className="text-sm">Membership imports, coverage and history require separately authorized sales reviewer access.</p>}
      {!start || !end || start > end || start < POS_START || end > shiftDate(start, 92) ? <p role="alert">Choose up to 93 days starting November 1, 2026 or later.</p>
        : reportError ? <p role="alert">{reportError}</p> : data ? coverage.length ? <Coverage rows={coverage} /> : <p>No eligible reports for these filters.</p> : <p role="status">Loading coverage…</p>}
    </section>
    {data && <section className={panel} aria-labelledby="pos-history-heading">
      <h2 id="pos-history-heading" className="text-lg font-bold">Import history</h2>
      <History entries={visibleHistory} locations={locations} page={page} hasMore={data.has_more} setPage={setPage} />
    </section>}
  </section>
}
