import { stagePeriods } from '../utils/dvtUpload.js'
import { withUpdateWork } from '../utils/applicationUpdate.js'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

const field = 'rounded border border-slate-400 bg-transparent p-2'
const button = 'min-h-11 rounded border border-current px-3 py-2 font-semibold disabled:opacity-50'
const section = 'space-y-3 rounded-xl border bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-card'
const easternDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
const formatDate = value => new Date(value).toLocaleString()
async function request(action, payload) {
  const { data, error } = await supabase.rpc('official_dvt_import', { p_action: action, p_request: payload ?? {} })
  if (error) throw new Error(error.message)
  return data
}

async function syncRequest(action, payload = {}) {
  const { data, error } = await supabase.rpc('official_dvt_sync_attempt', { p_action: action, p_request: payload })
  if (error) throw new Error(error.message)
  return data
}

function ActivityReviewImport({ disabled, run }) {
  const [plan, setPlan] = useState(null)
  const [result, setResult] = useState(null)

  async function check(rows, token = null) {
    const { data, error } = await supabase.rpc('import_activity_reviews', { p_rows: rows, p_token: token })
    if (error) throw error
    if (!token && data.new_count) setPlan({ rows, token: data.token })
    setResult(data)
  }

  return <section className={section} data-update-import={!!plan || undefined}>
    <h2 className="text-lg font-bold">Customer reviews · Activity Report</h2>
    <p>Upload separately from the DVT. Overlapping dates are fine. Existing reviews stay in place.</p>
    <label className="grid gap-1">Choose Activity Report
      <input type="file" accept=".xlsx" disabled={disabled} className="max-w-full" onChange={event => {
        const file = event.target.files[0]
        event.target.value = ''
        if (!file) return
        setPlan(null)
        setResult(null)
        run('Checking reviews…', async () => {
          const { readActivity } = await import('../utils/activityReviews.js')
          await check(await readActivity(file))
        })
      }} />
    </label>
    {result && <div role="status" className="space-y-2">
      <p className="font-semibold">{result.applied ? result.new_count + ' reviews imported' : result.new_count + ' new reviews'} · {result.total} rows · {result.first_day} – {result.last_day}</p>
      <p>{result.existing} already saved · {result.repeated} repeated in file · {result.held} uncertain · {result.expired} outside 90 days</p>
      <p>Matching reviews count once even if replies differ. Uncertain matches are skipped. No existing review is overwritten.</p>
      {!!result.skipped_rows.length && <details><summary>Check repeated or uncertain feed rows</summary>
        <p className="break-words">{result.skipped_rows.join(', ')}</p>
      </details>}
    </div>}
    {plan && <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={disabled}
        onClick={() => run('Saving reviews…', async () => {
          setPlan(null)
          setResult(null)
          await check(plan.rows, plan.token)
        })}>Import new reviews</button>
      <button type="button" className={button} disabled={disabled}
        onClick={() => { setPlan(null); setResult(null) }}>Cancel</button>
    </div>}
  </section>
}

async function reviewRequest(action, payload = {}) {
  const { data, error } = await supabase.rpc('official_dvt_review_details', { p_action: action, p_request: payload })
  if (error) throw new Error(error.message)
  return data
}

async function finishReviewDetails() {
  while ((await reviewRequest('drain')).more) {
    // Each request commits at most one bounded batch.
  }
}

export default function OfficialDvtImport() {
  const fileInput = useRef(null)
  const [mode, setMode] = useState('full')
  const [week, setWeek] = useState(null)
  const [file, setFile] = useState(null)
  const [status, setStatus] = useState(null)
  const [staged, setStaged] = useState(null)
  const [preview, setPreview] = useState(null)
  const [acceptedMissing, setAcceptedMissing] = useState(false)
  const [rollback, setRollback] = useState('')
  const [initialRoster, setInitialRoster] = useState('')
  const [newSite, setNewSite] = useState('')
  const [siteReason, setSiteReason] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    request('resume').then(data => { if (active) setStaged(current => current ?? data) })
      .catch(() => {})
    request('overview').then(data => { if (active) setStatus(data) })
      .catch(() => { if (active) setError('Import status is unavailable. Refresh to check the active publication.') })
    return () => { active = false }
  }, [])

  async function run(label, action) {
    setBusy(label)
    setError('')
    setMessage('')
    try { await withUpdateWork(action) } catch (failure) { setError(failure.message) }
    finally { setBusy('') }
  }

  async function tracked(phase, source_at, action) {
    const { id } = await syncRequest('start', { phase, source_at })
    let result
    try {
      result = await withUpdateWork(action)
    } catch (failure) {
      await syncRequest('finish', { id, outcome: 'failed' }).catch(() => {})
      throw failure
    }
    await syncRequest('finish', { id, outcome: result.outcome, snapshot: result.snapshot }).catch(() => {})
    return result
  }

  async function publish(draft, comparison, allowMissing = false) {
    setBusy('Publishing DVT…')
    await tracked('publication', draft.source_at, async () => {
      await request('publish', {
        id: draft.id, baseline: comparison.baseline, comparison_token: comparison.comparison_token,
        allow_missing: allowMissing,
      })
      return { outcome: 'published', snapshot: draft.id }
    })
    setPreview(null)
    setStaged(null)
    setMessage('DVT imported successfully.')
    try {
      await finishReviewDetails()
    } catch {
      setMessage('DVT imported successfully. Customer Reviews will finish syncing on a later import.')
    }
    try {
      setStatus(await request('overview'))
    } catch {
      setMessage('DVT imported successfully. Refresh to see the latest completed business date.')
    }
  }

  async function compareSnapshot(draft) {
    setAcceptedMissing(false)
    setPreview(null)
    setBusy('Comparing staged locations…')
    let result = await request('preview', { id: draft.id })
    while (!result.comparison_token) {
      if (!Number.isInteger(result.compared) || result.compared >= result.total) {
        throw new Error('Import comparison did not return valid progress.')
      }
      setBusy(`Comparing staged locations (${result.compared}/${result.total})…`)
      result = await request('preview', { id: draft.id })
    }
    return { outcome: 'validated', snapshot: draft.id, comparison: result }
  }

  async function completeImport(draft, comparison) {
    if (comparison.missing || comparison.missing_values) {
      setPreview({ draft, comparison })
      return
    }
    await publish(draft, comparison)
  }

  async function applyWeek() {
    await run('Staging seven days…', async () => {
      const { rows, sha256, sourceAt, baseline } = week
      const result = await tracked('validation', sourceAt, async () => {
        const draft = await request('stage_seven', {
          rows, sha256, source_at: sourceAt, file_name: file.name, baseline,
        })
        if (draft.duplicate) {
          setMessage('This workbook was already imported.')
          return { outcome: 'unchanged', snapshot: draft.id }
        }
        const stagedDraft = { id: draft.id, file_name: file.name, source_at: sourceAt }
        setStaged(stagedDraft)
        setWeek(null)
        setFile(null)
        fileInput.current.value = ''
        return { ...await compareSnapshot(stagedDraft), draft: stagedDraft }
      })
      setWeek(null)
      if (result.comparison) {
        if (result.comparison.missing || result.comparison.missing_values) throw new Error('History check failed. Use Full DVT.')
        await publish(result.draft, result.comparison)
      }
    })
  }

  async function prepare(event) {
    event.preventDefault()
    if (!file && !staged) return
    await run(file ? 'Reading workbook…' : 'Resuming staged import…', async () => {
      if (!file) {
        const result = await tracked('validation', staged.source_at, () => compareSnapshot(staged))
        await completeImport(staged, result.comparison)
        return
      }
      const { parseDvtWorkbook, readDvtSourceTime } = await import('../utils/dvtWorkbook')
      const bytes = await file.arrayBuffer()
      const sourceAt = await readDvtSourceTime(bytes)
      const parts = Object.fromEntries(easternDate.formatToParts(new Date(sourceAt)).map(({ type, value }) => [type, value]))
      const sourceDate = [parts.year, parts.month, parts.day].join('-')
      if (mode === 'seven-day') {
        const parsed = await parseDvtWorkbook(bytes, sourceDate, null, undefined, mode)
        setWeek({ ...parsed, sourceAt, baseline: status.current })
        return
      }
      await finishReviewDetails()
      const result = await tracked('validation', sourceAt, async () => {
        const workbook = await parseDvtWorkbook(bytes, sourceDate, status?.roster,
          (done, total) => setBusy(`Validating site tabs (${done}/${total})…`))
        const draft = await request('begin_upload', {
          sha256: workbook.sha256, layout: workbook.layout, file_name: file.name,
          source_at: sourceAt, source_date: sourceDate,
          sites: workbook.sites.map(({ periods, ...site }) => ({ ...site, expected: periods.length })),
        })
        if (draft.unmatched) throw new Error('Unmatched or ambiguous TM Ops location codes: ' + draft.unmatched.join(', '))
        const { error: reviewError } = await supabase.rpc('attach_official_dvt_reviews', {
          p_snapshot: draft.id, p_sha256: workbook.sha256, p_days: workbook.reviews,
        })
        if (reviewError) throw new Error(reviewError.message)
        if (draft.duplicate) {
          setMessage('This workbook was already imported.')
          return { outcome: 'unchanged', snapshot: draft.id }
        }
        const { fingerprint, rows } = workbook.reviewFeed
        const feed = await reviewRequest('begin', { id: draft.id, fingerprint, count: rows.length })
        if (feed.needed) {
          for (let offset = feed.uploaded; offset < rows.length; offset += 100) {
            await reviewRequest('batch', { id: draft.id, offset, rows: rows.slice(offset, offset + 100) })
          }
        }
        await stagePeriods(draft, workbook.sites, request, setBusy)
        const stagedDraft = { id: draft.id, source_at: sourceAt, file_name: file.name }
        setStaged(stagedDraft)
        setFile(null)
        if (fileInput.current) fileInput.current.value = ''
        return { ...await compareSnapshot(stagedDraft), draft: stagedDraft }
      })
      if (result.comparison) await completeImport(result.draft, result.comparison)
    })
  }
  const priorSnapshots = [...new Map(status?.history
    .filter(item => item.snapshot_id !== status.current)
    .map(item => [item.snapshot_id, item]) ?? []).values()]

  return <div data-update-import={!!busy || !!file || !!preview || !!staged || undefined}
    data-update-block={!!(rollback || initialRoster || newSite || siteReason || reason) || undefined} className="space-y-3">
    <section className={section}>
      <h2 className="text-lg font-bold">Official DVT</h2>
      <p>Latest successful import: {status?.published_at ? formatDate(status.published_at) : 'Unavailable'}</p>
      <p>Latest completed business date: {status?.completed_date ?? 'Unavailable'}</p>
      <label className="grid max-w-sm gap-1">DVT format
        <select className={field} value={mode} disabled={!!busy || !!preview}
          onChange={event => {
            setMode(event.target.value)
            setFile(null)
            setWeek(null)
            setError('')
            setMessage('')
            fileInput.current.value = ''
          }}>
          <option value="full">Full DVT</option>
          <option value="seven-day">7-day DVT</option>
        </select>
      </label>
      <p>Blank metric cells import as zero, even if a previous import had a value.</p>
      {mode === 'seven-day' && <p>Refresh Excel links and save before uploading. Use the seven completed dates before the workbook’s save date (Eastern). Earlier history and reviews are retained. Use Full DVT for gaps. Add new reviews separately with the Activity Report below.</p>}
      <form onSubmit={prepare} className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 max-w-full gap-1">Choose workbook
          <input ref={fileInput} className={`${field} min-w-0 max-w-full`} type="file" accept=".xlsx"
            disabled={!!busy || !!preview} onChange={event => { setWeek(null); setFile(event.target.files[0] ?? null) }} />
        </label>
        <button className={button} disabled={!!busy || !!preview || !!week || (!file && !staged) || (mode === 'seven-day' && !!file && !status?.current)}>
          {mode === 'seven-day' && file ? 'Review 7-day DVT' : 'Import DVT'}
        </button>
      </form>
      {mode === 'seven-day' && !status?.current && <p>Publish a full DVT first.</p>}
      {week && <div className="space-y-2 rounded-lg border p-3">
        <h3 className="font-bold">{week.start} through {week.end}</h3>
        <p>{week.count} {week.count === 1 ? 'location' : 'locations'} · {week.rows.length} daily records · saved {formatDate(week.sourceAt)}</p>
        <p>Confirm these dates are complete. Only the metrics included in this export will be updated.</p>
        {!!week.warnings.length && <details>
          <summary className="cursor-pointer">Review {week.warnings.length} checks on tiers and conversion</summary>
          <p>Published totals and rates are kept as supplied.</p>
          <ul className="max-h-48 overflow-auto">{week.warnings.map(w => <li key={w}>{w}</li>)}</ul>
        </details>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={!!busy} onClick={applyWeek}>Import 7-day DVT</button>
          <button type="button" className={button} disabled={!!busy} onClick={() => setWeek(null)}>Cancel</button>
        </div>
      </div>}
      {mode === 'full' && <p className="text-sm">After an interrupted upload, choose the same unchanged workbook under the same account. Import DVT checks saved rows before continuing.</p>}
      {staged && !file && !preview && <p>Ready to resume: {staged.file_name}</p>}
      <p role="status">{busy || message}</p>
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error} {staged && !file && 'Choose Import DVT to retry the staged workbook.'}</p>}
    </section>
    <ActivityReviewImport disabled={!!busy || !!preview || !!week} run={run} />
    {preview && <section className={section} aria-label="DVT import data omissions">
      <h3 className="font-bold">Review data omissions</h3>
      <p>This workbook omits {preview.comparison.missing.toLocaleString()} existing periods and {preview.comparison.missing_values.toLocaleString()} existing metric values.</p>
      <label className="flex gap-2">
        <input type="checkbox" checked={acceptedMissing} onChange={event => setAcceptedMissing(event.target.checked)} />
        I reviewed the omissions and accept the missing data.
      </label>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={!!busy || !acceptedMissing}
          onClick={() => run('Publishing DVT…', () => publish(preview.draft, preview.comparison, true))}>Import with omissions</button>
        <button className={button} disabled={!!busy} onClick={() => { setPreview(null); setAcceptedMissing(false) }}>Back</button>
      </div>
    </section>}
    <details className={section}>
      <summary className="cursor-pointer font-semibold">Publication history and administration</summary>
    {status?.roster?.length === 0 && <section className={section}>
      <h3 className="font-bold">Initialize approved DVT roster</h3>
      <p>Enter one approved site number per line. Add ,historical after a closed site that has no TM Ops location.</p>
      <form className="grid max-w-xl gap-3" onSubmit={event => {
        event.preventDefault()
        run('Initializing approved DVT roster…', async () => {
          const lines = initialRoster.trim().split(/\r?\n/).map(line => line.trim())
          if (lines.some(line => !/^\d{4}(,historical)?$/.test(line))) throw new Error('Check the site number and historical format on each line.')
          const sites = lines.map(line => ({ code: line.slice(0, 4), historical_only: line.endsWith(',historical') }))
          await request('initialize_roster', { sites, reason: siteReason })
          setStatus(await request('overview'))
          setInitialRoster('')
          setSiteReason('')
          setMessage('Approved DVT roster initialized.')
        })
      }}>
        <label className="grid gap-1">Initial approved sites
          <textarea className={field} value={initialRoster} onChange={event => setInitialRoster(event.target.value)} required />
        </label>
        <label className="grid gap-1">Roster change reason
          <input className={field} value={siteReason} maxLength={500} onChange={event => setSiteReason(event.target.value)} required />
        </label>
        <button className={button} disabled={!!busy || !initialRoster.trim() || !siteReason.trim()}>Initialize DVT roster</button>
      </form>
    </section>}
    {status?.roster?.length > 0 && <section className={section}>
      <h3 className="font-bold">Approved DVT roster</h3>
      <p>{status.roster.length} sites · {status.roster.join(', ')}</p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault()
        run('Approving DVT site…', async () => {
          await request('add_site', { site: newSite, reason: siteReason })
          setStatus(await request('overview'))
          setNewSite('')
          setSiteReason('')
          setMessage('Site approved for future DVT imports.')
        })
      }}>
        <label className="grid gap-1">New DVT site number
          <input className={field} value={newSite} inputMode="numeric" pattern="[0-9]{4}" maxLength={4}
            onChange={event => setNewSite(event.target.value)} required />
        </label>
        <label className="grid gap-1">Roster change reason
          <input className={field} value={siteReason} maxLength={500} onChange={event => setSiteReason(event.target.value)} required />
        </label>
        <button className={button} disabled={!!busy || !!preview || !/^\d{4}$/.test(newSite) || !siteReason.trim()}>
          Approve DVT site
        </button>
      </form>
    </section>}
    {!!status?.history.length && <section className={section}>
      <h3 className="font-bold">Publication history</h3>
      <ul className="space-y-1 text-sm">{status.history.map(item => <li key={item.id}>
        {formatDate(item.occurred_at)} · {item.action === 'publish' ? 'Published' : 'Restored'} · {item.file_name} · Source {formatDate(item.source_at)}
        {item.reason ? ' · ' + item.reason : ''}
      </li>)}</ul>
      {!!priorSnapshots.length && <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault()
        run('Restoring snapshot…', async () => {
          await request('rollback', { id: rollback, reason })
          setStatus(await request('overview'))
          setRollback('')
          setReason('')
          setMessage('The earlier DVT snapshot is active.')
        })
      }}>
        <label className="grid gap-1">Earlier snapshot
          <select className={field} value={rollback} onChange={event => setRollback(event.target.value)} required>
            <option value="">Choose a published snapshot</option>
            {priorSnapshots.map(item => <option key={item.snapshot_id} value={item.snapshot_id}>{formatDate(item.source_at)} · {item.file_name}</option>)}
          </select>
        </label>
        <label className="grid gap-1">Rollback reason
          <input className={field} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} required />
        </label>
        <button className={button} disabled={!!busy || !!preview || !rollback || !reason.trim()}>Restore snapshot</button>
      </form>}
    </section>}
    </details>
  </div>
}
