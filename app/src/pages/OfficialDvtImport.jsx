import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const field = 'rounded border border-slate-400 bg-transparent p-2'
const button = 'min-h-11 rounded border border-current px-3 py-2 font-semibold disabled:opacity-50'
const section = 'space-y-3 rounded-xl border bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-card'
const easternDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
const formatDate = value => new Date(value).toLocaleString()
const summaryLabels = { received: 'Received', new: 'New', changed: 'Changed', unchanged: 'Unchanged', missing: 'Missing periods', missing_values: 'Missing values' }
const batchSize = 250
const syncPhases = { retrieval: 'SharePoint check', validation: 'Validation', publication: 'Publication' }
const syncOutcomes = { failed: 'Failed', unchanged: 'Unchanged', validated: 'Ready for review', published: 'Published' }
const syncHistoryWarning = 'TM Ops could not confirm the synchronization history. Refresh to check the latest recorded result.'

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

export default function OfficialDvtImport() {
  const [file, setFile] = useState(null)
  const [coverageError, setCoverageError] = useState(false)
  const [status, setStatus] = useState(null)
  const [syncStatus, setSyncStatus] = useState(null)
  const [syncWarning, setSyncWarning] = useState('')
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
    request('status').then(data => { if (active) setStatus(data) })
      .catch(() => { if (active) setCoverageError(true) })
    syncRequest('status').then(data => { if (active) setSyncStatus(data) })
      .catch(() => { if (active) setSyncWarning(syncHistoryWarning) })
    return () => { active = false }
  }, [])

  async function run(label, action) {
    setBusy(label)
    setError('')
    setMessage('')
    try { await action() } catch (failure) { setError(failure.message) }
    finally { setBusy('') }
  }

  async function refreshSyncStatus() {
    try {
      setSyncStatus(await syncRequest('status'))
      setSyncWarning('')
    } catch {
      setSyncWarning(syncHistoryWarning)
    }
  }

  async function tracked(phase, source_at, action) {
    const { id } = await syncRequest('start', { phase, source_at })
    let result
    try {
      result = await action()
    } catch (failure) {
      try {
        await syncRequest('finish', { id, outcome: 'failed' })
        await refreshSyncStatus()
      } catch {
        setSyncWarning(syncHistoryWarning)
      }
      throw failure
    }
    try {
      await syncRequest('finish', { id, ...result })
      await refreshSyncStatus()
    } catch {
      setSyncWarning(syncHistoryWarning)
    }
  }

  const newestTime = syncStatus?.newest_source_at

  async function recordCheck(outcome) {
    await run('Recording SharePoint check…', async () => {
      await syncRequest('retrieval', { outcome, source_at: outcome === 'unchanged' ? newestTime : null })
      await refreshSyncStatus()
      setMessage(outcome === 'unchanged' ? 'No newer workbook to import.' : 'SharePoint retrieval failure recorded.')
    })
  }

  async function loadCoverage() {
    setCoverageError(false)
    try { setStatus(await request('status')) }
    catch { setCoverageError(true) }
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
    setPreview({ id: draft.id, sourceAt: draft.source_at, ...result })
    return { outcome: 'validated', snapshot: draft.id }
  }

  async function prepare(event) {
    event.preventDefault()
    if (!file) return
    await run('Reading workbook…', async () => {
      const { parseDvtWorkbook, readDvtSourceTime } = await import('../utils/dvtWorkbook')
      const bytes = await file.arrayBuffer()
      const sourceAt = await readDvtSourceTime(bytes)
      const parts = Object.fromEntries(easternDate.formatToParts(new Date(sourceAt)).map(({ type, value }) => [type, value]))
      const sourceDate = [parts.year, parts.month, parts.day].join('-')
      await tracked('validation', sourceAt, async () => {
        const workbook = await parseDvtWorkbook(bytes, sourceDate, status?.roster,
          (done, total) => setBusy(`Validating site tabs (${done}/${total})…`))
        const draft = await request('begin', {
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
          setMessage('Review aggregates verified for this published workbook. Existing site records and publication history are intact.')
          return { outcome: 'unchanged', snapshot: draft.id }
        }
        for (const [index, site] of workbook.sites.entries()) {
          setBusy(`Staging site ${site.code} (${index + 1}/${workbook.sites.length})…`)
          for (let offset = 0; offset < site.periods.length; offset += batchSize) {
            await request('batch', { id: draft.id, site: site.code, periods: site.periods.slice(offset, offset + batchSize) })
          }
        }
        const stagedDraft = { id: draft.id, source_at: sourceAt, file_name: file.name }
        setStaged(stagedDraft)
        return compareSnapshot(stagedDraft)
      })
    })
  }

  const hasMissing = Boolean(preview?.missing || preview?.missing_values)
  const priorSnapshots = [...new Map(status?.history
    .filter(item => item.snapshot_id !== status.current)
    .map(item => [item.snapshot_id, item]) ?? []).values()]

  return <div className="space-y-3">
    <section className={section}>
      <h2 className="text-lg font-bold">Official DVT</h2>
      <p>Download the official workbook from SharePoint and select the .xlsx copy. TM Ops reads the source timestamp from the file.</p>
      {newestTime && <p>Newest published source: <time dateTime={newestTime}>{formatDate(newestTime)}</time></p>}
      <form onSubmit={prepare} className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 max-w-full gap-1">DVT workbook
          <input className={`${field} min-w-0 max-w-full`} type="file" accept=".xlsx" required disabled={!!busy || !!preview}
            onChange={event => setFile(event.target.files[0] ?? null)} />
        </label>
        <button className={button} disabled={!!busy || !!preview || !file}>Validate workbook</button>
      </form>
      {staged && !preview && <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={!!busy}
          onClick={() => run('Resuming import review…', () => tracked('validation', staged.source_at, () => compareSnapshot(staged)))}>
          Resume import review
        </button>
        <span>{staged.file_name} · {formatDate(staged.source_at)}</span>
      </div>}
      <p className="text-sm">Validation checks the approved roster, workbook hash, ratings, and reviews.</p>
      <div className="flex flex-wrap gap-2">
        {newestTime && <button type="button" className={button} disabled={!!busy || !!preview}
          onClick={() => recordCheck('unchanged')}>Record no newer version</button>}
        <button type="button" className={button} disabled={!!busy || !!preview}
          onClick={() => recordCheck('failed')}>Record retrieval failure</button>
      </div>
      {newestTime && <p className="text-sm">Use Record no newer version after confirming SharePoint still shows the published version.</p>}
      <p role="status">{busy || message}</p>
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    </section>
    {preview && <section className={section} aria-label="Review DVT import">
      <h3 className="font-bold">Review DVT import</h3>
      <p>Workbook source · {formatDate(preview.sourceAt)}</p>
      <dl className="flex flex-wrap gap-5">
        {Object.entries(summaryLabels).map(([key, title]) => <div key={key}>
          <dt>{title}</dt><dd className="font-semibold">{preview[key]?.toLocaleString()}</dd>
        </div>)}
      </dl>
      {hasMissing && <label className="flex gap-2">
        <input type="checkbox" checked={acceptedMissing} onChange={event => setAcceptedMissing(event.target.checked)} />
        I reviewed the omissions. Publish this snapshot with the missing data recorded as unavailable.
      </label>}
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={!!busy || (hasMissing && !acceptedMissing)}
          onClick={() => run('Publishing snapshot…', async () => {
            await tracked('publication', preview.sourceAt, async () => {
              await request('publish', { id: preview.id, baseline: preview.baseline, comparison_token: preview.comparison_token, allow_missing: acceptedMissing })
              setPreview(null)
              setStaged(null)
              setMessage('DVT snapshot published in the data layer.')
              return { outcome: 'published', snapshot: preview.id }
            })
            await loadCoverage()
          })}>Publish snapshot</button>
        <button className={button} disabled={!!busy} onClick={() => run('Retrying import comparison…',
          () => tracked('validation', preview.sourceAt, () => compareSnapshot({ id: preview.id, source_at: preview.sourceAt })))}>
          Retry comparison
        </button>
        <button className={button} disabled={!!busy} onClick={() => run('Discarding staged import…', async () => {
          await request('abandon', { id: preview.id })
          setPreview(null)
          setStaged(null)
        })}>Discard staged import</button>
      </div>
    </section>}
    <section className={section}>
      <h3 className="font-bold">Synchronization status</h3>
      {syncWarning && <p role="alert">{syncWarning}</p>}
      {syncStatus?.active && <p>
        Active source {formatDate(syncStatus.active.source_at)} · Activated {formatDate(syncStatus.active.published_at)}
        {' · '}{syncStatus.active.review_last_day
          ? `Ratings and reviews: ${syncStatus.active.review_first_day} to ${syncStatus.active.review_last_day}`
          : 'Ratings and reviews unavailable'}
      </p>}
      {syncStatus && (syncStatus.attempts.length
        ? <ul className="space-y-1 text-sm">{syncStatus.attempts.map(attempt => <li key={attempt.id}>
          {formatDate(attempt.finished_at ?? attempt.started_at)} · {syncPhases[attempt.phase]} · {syncOutcomes[attempt.outcome] ?? 'No result recorded'}
          {attempt.source_at && ` · Source ${formatDate(attempt.source_at)}`}
        </li>)}</ul>
        : <p>No synchronization attempts recorded.</p>)}
    </section>
    <section className={section}>
      <h3 className="font-bold">Location freshness and coverage</h3>
      {coverageError && <button type="button" className={button} onClick={loadCoverage}>Retry loading coverage</button>}
      {!status?.current ? <p>{status ? 'No published DVT snapshots.' : 'DVT snapshot status is unavailable.'}</p> :
        <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr>{['Location','Workbook through','Latest day with washes and revenue','Days with washes and revenue','Monthly','Provisional','Grain pending'].map(label =>
            <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
          <tbody>{status.coverage.map(site => <tr key={site.site_code} className="border-t">
            <th scope="row" className="p-2">{site.sheet}{site.historical_only || site.exclude_from_reporting ? ' (historical only)' : ''}</th>
            <td className="p-2">{site.cutoff}</td><td className="p-2">{site.last_complete_day ?? 'Unavailable'}</td>
            <td className="p-2">{site.days_with_washes_and_revenue} / {site.expected_days}</td>
            <td className="p-2">{site.monthly}</td><td className="p-2">{site.provisional}</td><td className="p-2">{site.unclassified}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>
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
          setStatus(await request('status'))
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
          setStatus(await request('status'))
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
          setStatus(await request('status'))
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
  </div>
}
