import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import NavBar from '../components/NavBar'
import { useAuth } from '../contexts/AuthContext'
import { control, frequencies, readCompliance } from '../leadership/areaManagerCompliance'
import { areaChecklistSelection } from '../leadership/areaChecklistSelection'
import AreaComplianceReview from '../leadership/AreaComplianceReview'
import AreaComplianceReport from '../leadership/AreaComplianceReport'
import AreaComplianceAdministration from '../leadership/AreaComplianceAdministration'

const title = 'Area Manager Compliance'

export function useComplianceAccess() {
  const { profile, managerPreview } = useAuth()
  const id = profile?.is_active && !profile.deleted_at && !managerPreview ? profile.id : null
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!id) return
    let current = true
    readCompliance({ mode: 'access' }).then(data => {
      if (current) setResult({ id, ...data })
    }).catch(error => {
      if (current) setResult({ id, error: error.message })
    })
    return () => { current = false }
  }, [id])
  const access = result?.id === id ? result : null
  return { ...access, id, visible: !!(access?.reviewer || access?.assigned), loading: !!id && !access }
}

export function AreaManagerCompliancePage({ report = false, administration = false }) {
  const access = useComplianceAccess()
  return <div className="min-h-screen bg-tm-cream text-tm-navy dark:bg-tm-dark-bg dark:text-tm-dark-text">
    <NavBar />
    <main className="mx-auto max-w-screen-xl space-y-3 p-4 sm:p-6">
      <Link className="inline-block py-2 underline" to="/am-entry/leadership">Leadership Workspace</Link>
      <AreaManagerCompliance key={access.id} access={access} report={report} administration={administration} />
    </main>
  </div>
}

export function AreaManagerCompliance({ access, report = false, administration = false }) {
  const [directory, setDirectory] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!access.visible) return
    let current = true
    readCompliance({ mode: 'directory' }).then(data => {
      if (current) { setDirectory(data); setError('') }
    }).catch(failure => {
      if (current) setError(failure.message)
    })
    return () => { current = false }
  }, [access.visible, access.id, reload])

  if (access.loading) return <p role="status">Checking access…</p>
  if (!access.visible) return <p role="alert">{access.error || 'An Area Manager Compliance assignment is required.'}</p>
  return <section data-update-safe-view={!report && !administration && !pending && !error && !!directory || undefined} className="space-y-4 rounded-xl border border-slate-300 bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-surface">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="font-brand text-xl font-bold">{title}{administration ? ' Administration' : ''}</h1>
      {!report && !administration && <nav className="flex flex-wrap gap-3">
        <Link className="underline" to="/reports/compliance/area-manager">View compliance report</Link>
        {access.reviewer && <Link className="underline" to="/admin/area-manager-compliance">Manage checklists and assignments</Link>}
      </nav>}
    </header>
    {error && <p role="alert">{error} <button className="underline" onClick={() => setReload(value => value + 1)}>Retry</button></p>}
    {!directory && !error && <p role="status">Loading compliance…</p>}
    {directory && (administration
      ? access.reviewer && <AreaComplianceAdministration directory={directory} refresh={() => setReload(value => value + 1)} />
      : report ? <AreaComplianceReport directory={directory} />
      : <AreaChecklist directory={directory} access={access} pending={pending} onPending={setPending} />)}
  </section>
}

export function AreaChecklist({ directory, access, pending, onPending }) {
  const { state } = useLocation()
  const [choice, setChoice] = useState(() => ({ assignment: state?.complianceAssignment, date: state?.complianceDate }))
  const [cadence, setCadence] = useState('daily')
  // Do not let a re-render at midnight move an open draft to another day.
  const [openedAt] = useState(() => new Date())
  const { markets, market, assignments, assignment, date, localDay, readOnly } =
    areaChecklistSelection(directory, access, choice, openedAt)
  if (!markets.length) return <p>No active market assignment is available.</p>
  return <>
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex min-w-0 max-w-full flex-col gap-1">Market assignment
        <select className={control} disabled={pending} value={market} onChange={event => setChoice({ market: event.target.value })}>
          {markets.map(value => <option key={value}>{value}</option>)}
        </select>
      </label>
      {assignment && <>
        {access.reviewer && <label className="flex min-w-0 max-w-full flex-col gap-1">Area Manager
          <select className={control} disabled={pending} value={assignment.id}
            onChange={event => setChoice({ assignment: event.target.value, date })}>
            {assignments.map(row => <option key={row.id} value={row.id}>{row.name}{row.account_id === access.id ? ' (You)' : ''}</option>)}
          </select>
        </label>}
        <label className="flex flex-col gap-1">Checklist frequency
          <select className={control} disabled={pending} value={cadence} onChange={event => setCadence(event.target.value)}>
            {Object.entries(frequencies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Checklist date
          <input type="date" className={control} disabled={pending} value={date} min={assignment.starts_on} max={localDay}
            onChange={event => event.target.value && setChoice({ assignment: assignment.id, date: event.target.value })} />
        </label>
      </>}
    </div>
    {readOnly && <p role="status">Viewing {assignment.name}’s checklist. Only the assigned Area Manager can make changes here.</p>}
    {assignment ? <AreaComplianceReview key={[assignment.id, cadence, date].join(':')} assignment={assignment}
      cadence={cadence} date={date} readOnly={readOnly} onPending={onPending} />
      : <p role="status">No active Area Manager assignment for {market}.</p>}
  </>
}
