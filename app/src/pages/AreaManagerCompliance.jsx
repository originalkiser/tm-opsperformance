import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import NavBar from '../components/NavBar'
import { useAuth } from '../contexts/AuthContext'
import { control, frequencies, readCompliance, today } from '../leadership/areaManagerCompliance'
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
  const [cadence, setCadence] = useState('daily')
  const [date, setDate] = useState(() => today())
  const [selection, setSelection] = useState('')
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
  const assignments = directory?.assignments.filter(row => row.account_id === access.id) || []
  const assignment = assignments.find(row => row.id === selection) || assignments.find(row => !row.ends_before) || assignments[0]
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
      : assignment ? <>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">Market assignment
            <select className={control} disabled={pending} value={assignment.id} onChange={event => setSelection(event.target.value)}>
              {assignments.map(row => <option key={row.id} value={row.id}>{row.market}{row.ends_before ? ' (Ended)' : ''}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">Checklist frequency
            <select className={control} disabled={pending} value={cadence} onChange={event => setCadence(event.target.value)}>
              {Object.entries(frequencies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">Checklist date
            <input type="date" className={control} disabled={pending} value={date} max={today(assignment.timezone)} onChange={event => event.target.value && setDate(event.target.value)} />
          </label>
        </div>
        <AreaComplianceReview key={[assignment.id, cadence, date].join(':')} assignment={assignment} cadence={cadence} date={date} onPending={setPending} />
      </> : <p>Choose a market assignment in Administration to start a checklist.</p>)}
  </section>
}
