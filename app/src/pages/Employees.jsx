import { useInitialLocation, useRememberLocation } from '../hooks/useEntryLocation'
import PayrollRoster from '../components/PayrollRoster'
import useEntryDraft from '../hooks/useEntryDraft'
import EntryDraftNotice from '../components/EntryDraftNotice'
import EmployeeConsolidation, { EmployeeConsolidationHistory } from '../components/EmployeeConsolidation'
import PosEmployeeAliases from '../components/PosEmployeeAliases'
import PreviewReadOnly from '../components/PreviewReadOnly'
import '../styles/operationsColors.css'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import NavBar from '../components/NavBar'
import HistoricalEmployeeMappings from '../components/HistoricalEmployeeMappings'
import { loadMappingHistory, rosterHistoricalUsage } from '../utils/historicalEmployeeMappings.js'
import { setHourlyVisibility, addRosterEmployee, consolidatedRosterIds, filterRoster, loadConsolidatedRoster, loadRoster, reviewRosterDuplicates, rosterError, updateRosterEmployee, validateDuplicateReview } from '../utils/employeeRoster.js'

const control = 'rounded border border-gray-300 dark:border-tm-dark-border bg-white dark:bg-tm-dark-card p-2 text-sm disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-tm-teal'
export default function Employees({ embedded = false } = {}) {
  const { user, profile, managerPreview, locations = [] } = useAuth()
  const [params] = useSearchParams()
  const initialLocation = useInitialLocation()
  const [selected, setSelected] = useState(() => locations.find(row => row.id === params.get('site'))?.id || initialLocation || '')
  const [view, setView] = useState(() => params.get('section') === 'history' ? 'history' : 'roster')
  const allowed = ['admin', 'store'].includes(profile?.role)
    && profile?.is_active === true && !profile?.deleted_at
  const locationId = locations.some(row => row.id === selected) ? selected : locations[0]?.id || ''
  useRememberLocation(locationId, allowed, { change: setSelected })
  return <div className="tm-bold-page tm-operations-page tm-employees-page min-h-screen bg-tm-cream dark:bg-tm-dark-bg text-gray-800 dark:text-tm-dark-text">
    {!embedded && <NavBar />}
    <main className="max-w-5xl mx-auto p-4 space-y-4">
      <header className="tm-operations-title"><h1 className="text-2xl font-brand font-bold">Employees</h1></header>
      {!allowed ? <p role="alert">Your active account must be authorized to maintain a location.</p> : <>
        <label className="tm-employee-location block">Location <select className={control} value={locationId} onChange={e => setSelected(e.target.value)}>
          {!locations.length && <option value="">No assigned locations</option>}
          {locations.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
        {locationId ? <div key={`${user.id}:${locationId}`} className="space-y-6">
            {['admin', 'store'].includes(profile.role) && <nav aria-label="Employee sections" className="tm-employee-tabs flex flex-wrap gap-2">
              <button className={control} aria-pressed={view === 'roster'} onClick={() => setView('roster')}>Roster</button>
              <button className={control} aria-pressed={view === 'history'} onClick={() => setView('history')}>Historical name mapping</button>
            </nav>}
            {view === 'history' && ['admin', 'store'].includes(profile.role)
              ? <PreviewReadOnly><HistoricalEmployeeMappings locationId={locationId} isAdmin={profile.role === 'admin'} /></PreviewReadOnly>
              : <PreviewReadOnly><Roster account={managerPreview ? null : user.id} locationId={locationId} isAdmin={profile.role === 'admin'} /></PreviewReadOnly>}</div>
          : <p>No location is assigned. Ask Admin to check your access.</p>}
      </>}
    </main>
  </div>
}

export function Roster({ locationId, isAdmin, account }) {
  const [rows, setRows] = useState([]), [filter, setFilter] = useState('active')
  const [consolidations, setConsolidations] = useState([])
  const [editing, setEditing] = useState(null)
  const [selected, setSelected] = useState([]), [review, setReview] = useState(false), [primary, setPrimary] = useState(''), [confirmed, setConfirmed] = useState(false)
  const [consolidating,setConsolidating] = useState(false)
  const [verified, setVerified] = useState(false)
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [error, setError] = useState(''), [message, setMessage] = useState('')
  const alive = useRef(true), request = useRef(0), saving = useRef(false)
  async function reload() {
    const version = ++request.current
    setLoading(true); setVerified(false); setError('')
    try {
      const [data, history] = await Promise.all([loadRoster(supabase, locationId), loadConsolidatedRoster(supabase, locationId)])
      if (alive.current && version === request.current) { setRows(data); setConsolidations(history); setVerified(true); setSelected([]); setReview(false); setEditing(null) }
    } catch (e) { if (alive.current && version === request.current) { setRows([]); setConsolidations([]); setError(rosterError(e)) } }
    finally { if (alive.current && version === request.current) setLoading(false) }
  }
  useEffect(() => { alive.current = true; reload(); return () => { alive.current = false; request.current++ } }, [locationId])
  const adding = useEntryDraft('employee', account, locationId, 'new', { name: '' }, verified)
  const rename = useEntryDraft('rename', account, locationId, editing?.id, { name: editing?.name || '' }, verified && !!editing)
  const name = adding.value.name
  const editName = rename.value.name
  async function save(action, success, recovery) {
    if (saving.current) return
    saving.current = true; setBusy(true); setError(''); setMessage('')
    try {
      await action()
      recovery?.clear()
      if (alive.current) { setMessage(success); await reload() }
    } catch (e) { if (alive.current) setError(rosterError(e)) }
    finally { saving.current = false; if (alive.current) setBusy(false) }
  }
  function startReview() {
    try { validateDuplicateReview(rows, selected, selected[0]); setEditing(null); setPrimary(selected[0]); setConfirmed(false); setReview(true); setError('') }
    catch (e) { setError(e.message) }
  }
  const disabled = busy || loading || !verified
  const consolidatedIds = consolidatedRosterIds(consolidations)
  const visibleRows = filterRoster(rows, filter, consolidatedIds)
  const isConsolidatedView = filter === 'consolidated'
  const reviewRows = rows.filter(row => selected.includes(row.id))
  return <section data-update-safe-view={!editing && !review && !selected.length && !busy && !loading && !name || undefined} className="tm-employee-roster space-y-4" aria-label="Employee roster">
    <h2 className="tm-operations-heading font-brand font-bold">Employee roster</h2>
    <p className="text-sm">Your existing roster is ready to review. Deactivation keeps employee records and historical sales. Names are reserved across active and inactive employees at this location.</p>
    {verified && account && <PayrollRoster site={locationId} rows={rows} disabled={disabled || review || !!editing}
      save={save} control={control} />}
    <p className="text-sm">Show in hourly entry controls the Daily Log and Shared Hour lists. Hidden employees stay active for scheduling.</p>
    <form className="tm-employee-add flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); save(() => addRosterEmployee(supabase, locationId, name), 'Employee added.', adding) }}>
      <label>Employee name <input className={control} value={name} onChange={e => adding.change({ name: e.target.value })} disabled={disabled || review} required /></label>
      <button className={control} disabled={disabled || review || !name.trim()}>Add Employee</button>
    </form>
    {adding.info && <EntryDraftNotice info={adding.info} saving={busy} />}
    <div className="tm-employee-filters flex flex-wrap gap-2 items-center">
      <label>Status <select className={control} value={filter} disabled={disabled || review} onChange={e => { setFilter(e.target.value); setSelected([]); setEditing(null) }}>
        <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option><option value="consolidated">Consolidated Records</option>
      </select></label>
      <button className={control} disabled={busy || loading || review} onClick={reload}>Reload roster</button>
      <button className={control} disabled={disabled || review || isConsolidatedView || selected.length < 2} onClick={()=>setConsolidating(true)}>These are the same person</button>
      <button className={control} disabled={disabled || review || isConsolidatedView || selected.length < 2} onClick={startReview}>Review selected duplicates ({selected.length})</button>
    </div>
    {consolidating&&<EmployeeConsolidation locationId={locationId} roster={filterRoster(rows, 'all', consolidatedIds)} initialRecords={selected}
      onClose={()=>setConsolidating(false)} onSaved={()=>{setConsolidating(false);setMessage('Employee identity consolidation saved. Reverse it from Consolidated Records if needed.');reload()}}/>}
    {error && <p role="alert" className="text-red-700 dark:text-red-400">{error}</p>}
    {message && <p role="status">{message}</p>}

    {loading ? <p role="status">Loading roster…</p> : <ul className="space-y-2">
      {visibleRows.map(row => <li key={row.id} data-active={row.is_active === true} className="tm-employee-row border border-gray-200 dark:border-tm-dark-border rounded p-3 flex flex-wrap gap-3 items-center">
        {!isConsolidatedView && <input type="checkbox" aria-label={`Select ${row.name} (${row.id})`} checked={selected.includes(row.id)} disabled={disabled || review}
          onChange={e => setSelected(ids => e.target.checked ? [...ids, row.id] : ids.filter(id => id !== row.id))} />}
        <div className="flex-1 min-w-0" style={{ flexBasis: 200 }}><strong className="break-words">{row.name}</strong><span className="ml-2 text-sm">{isConsolidatedView ? 'Consolidated' : row.is_active === true ? 'Active' : 'Inactive'}</span>
          {isAdmin && <div className="text-xs break-all text-gray-500 dark:text-tm-dark-muted">ID: {row.id}</div>}
        </div>
        {!isConsolidatedView && row.is_active && <label className="text-sm">
          <input type="checkbox" aria-label={'Show ' + row.name + ' in hourly entry'} checked={row.show_hourly !== false}
            disabled={disabled || review || !account} onChange={e => {
              const visible = e.target.checked
              save(() => setHourlyVisibility(supabase, row, visible), row.name + (visible ? ' shown in hourly entry.' : ' hidden from hourly entry.'))
            }} /> Show in hourly entry
        </label>}
        {!isConsolidatedView && <>
          <button className={control} disabled={disabled || review} onClick={() => { setEditing(row) }}>Edit Name</button>
          <button className={control} disabled={disabled || review} onClick={() => save(() => updateRosterEmployee(supabase, row, { is_active: row.is_active !== true }), 'Employee status updated.')}>
            {row.is_active === true ? 'Deactivate' : 'Activate'}</button>
        </>}
      </li>)}
      {!visibleRows.length && <li>No employees match this filter.</li>}
    </ul>}
    {verified && isConsolidatedView && <EmployeeConsolidationHistory locationId={locationId} rosterRuns={consolidations} onReversed={reload} />}
    {verified && <PosEmployeeAliases locationId={locationId} isAdmin={isAdmin} employees={rows} />}
    {editing && !review && <form aria-label="Edit employee name" className="border rounded p-3 space-y-3" onSubmit={e => {
      e.preventDefault()
      if (window.confirm(`Change “${editing.name}” to “${editName.trim()}”? Historical sales retain their originally recorded names and may appear separately in Team Member Sales. No Daily Logs will be renamed.`))
        save(() => updateRosterEmployee(supabase, editing, { name: editName }), 'Employee name updated. Historical sales retain their original names.', rename)
    }}>
      <p>Historical sales retain their original names. This changes the roster display name only.</p>
      {rename.info && <EntryDraftNotice info={rename.info} saving={busy} />}
      <label>New display name <input className={control} value={editName} onChange={e => rename.change({ name: e.target.value })} disabled={busy || rename.conflict} required /></label>
      <button className={control} disabled={disabled || rename.conflict || !editName.trim() || editName === editing.name}>Confirm name change</button>
      <button type="button" className={control} disabled={busy} onClick={() => { rename.clear(); setEditing(null) }}>Cancel</button>
    </form>}

    {review && <section aria-label="Duplicate review" className="border-2 border-tm-teal rounded p-4 space-y-3">
      <h2 className="font-bold">Review duplicate records</h2>
      <p>Choose the record to keep active. All other selected records will be deactivated together. Every ID, name and historical Daily Log is retained. This does not merge historical sales.</p>
      <DuplicateHistoricalUsage locationId={locationId} rows={reviewRows} />
      <fieldset disabled={busy}><legend>Retain one active record</legend>
        {reviewRows.map(row => <label key={row.id} className="block py-2 break-all"><input type="radio" name="primary" value={row.id} checked={primary === row.id} onChange={() => setPrimary(row.id)} /> {row.name} — {row.id} — {row.is_active === true ? 'Active' : 'Inactive'}</label>)}
      </fieldset>
      <label className="block"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} /> I confirm every selected record belongs to the same actual person.</label>
      <button className={control} disabled={disabled || !confirmed} onClick={() => save(() => reviewRosterDuplicates(supabase, rows, selected, primary, confirmed), 'Duplicate review completed. Original records and history retained.')}>Retain selected record and deactivate duplicates</button>
      <button className={control} disabled={busy} onClick={() => { setReview(false); setConfirmed(false) }}>Cancel review</button>
    </section>}
  </section>
}

function DuplicateHistoricalUsage({ locationId, rows }) {
  const [history, setHistory] = useState(null), [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setHistory(null); setError('')
    loadMappingHistory(supabase, locationId).then(result => { if (active) setHistory(result.logs) })
      .catch(error => { if (active) setError(error.message) })
    return () => { active = false }
  }, [locationId])
  if (error) return <p role="alert">Historical usage unavailable: {error}. Do not infer which duplicate owns name-only history.</p>
  if (!history) return <p role="status">Loading historical usage…</p>
  return <div className="space-y-2 text-sm">
    <p>Usage tied to an original employee ID is shown separately from name-only history. Name-only activity cannot identify which duplicate record was used. Keeping a record active does not transfer history.</p>
    {rows.map(row => {
      const usage = rosterHistoricalUsage(history, row)
      return <p key={row.id}><strong>{row.name}</strong> · {row.id}: {usage.appearances} ID-linked appearances · {usage.memberships ?? 'Unknown'} ID-linked membership sales · latest {usage.last_date || 'None'} · {usage.shared_name_appearances} shared name-only appearances / {usage.shared_name_memberships ?? 'Unknown'} membership sales (not assigned to this ID).</p>
    })}
  </div>
}
