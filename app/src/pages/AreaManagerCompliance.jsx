import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import NavBar from '../components/NavBar'
import { useAuth } from '../contexts/AuthContext'
import lists from '../leadership/areaManagerCompliance.json'
import { supabase } from '../lib/supabase'
import { shiftDate } from '../utils/budgetRevenue'
import { withViewWrite } from '../utils/managerViewPolicy'

const assignments = 'area_manager_compliance_assignments'
const completions = 'area_manager_compliance_completions'
const control = 'min-h-11 rounded-md border border-slate-400 bg-transparent px-3 py-2'
const title = 'Area Manager Compliance'

export function useComplianceAccess() {
  const { profile, managerPreview } = useAuth()
  const id = profile?.is_active && !profile.deleted_at && !managerPreview ? profile.id : null
  const admin = Boolean(id && profile.role === 'admin')
  const [result, setResult] = useState(null)

  useEffect(() => {
    if (!id) return
    let current = true
    supabase.from(assignments).select('account_id').eq('account_id', id).maybeSingle()
      .then(({ data, error }) => {
        if (current) setResult({ id, assigned: Boolean(data), error: error?.message })
      })
    return () => { current = false }
  }, [id])

  const loaded = result?.id === id ? result : null
  return {
    id, admin, assigned: Boolean(loaded?.assigned), visible: admin || Boolean(loaded?.assigned),
    loading: Boolean(id && !loaded), error: loaded?.error,
    setAssigned: assigned => setResult({ id, assigned }),
  }
}

function periodFor(cadence, date) {
  if (cadence === 'monthly') return date.slice(0, 7) + '-01'
  if (cadence === 'weekly') return shiftDate(date, -new Date(date + 'T00:00:00Z').getUTCDay())
  return date
}

function today() {
  const now = new Date()
  return shiftDate('1970-01-01', Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000))
}

export function AreaManagerCompliancePage({ report = false }) {
  const access = useComplianceAccess()
  return <div className="min-h-screen bg-tm-cream text-tm-navy dark:bg-tm-dark-bg dark:text-tm-dark-text">
    <NavBar />
    <main className="mx-auto max-w-screen-lg space-y-3 p-4 sm:p-6">
      <Link className="inline-block py-2 underline" to={report && access.admin ? '/reports' : '/am-entry/leadership'}
        state={report && access.admin ? { report: 'area_manager_compliance' } : undefined}>
        {report && access.admin ? 'Reports' : 'Leadership Workspace'}
      </Link>
      <AreaManagerCompliance key={access.id} access={access} report={report} />
    </main>
  </div>
}

export function AreaManagerCompliance({ access, report = false }) {
  const [cadence, setCadence] = useState('daily')
  const [date, setDate] = useState(today)
  const [account, setAccount] = useState('')
  const [directory, setDirectory] = useState(null)
  const [directoryError, setDirectoryError] = useState('')
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const items = lists[cadence]
  const period = periodFor(cadence, date)
  const subject = report && access.admin ? account : access.id
  const canRead = Boolean(subject && (access.assigned || (report && access.admin)))
  const key = [subject, cadence, period].join('/')
  const saved = progress?.key === key ? progress : null

  useEffect(() => {
    if (!access.admin) return
    let keep = true
    Promise.all([
      supabase.from('user_profiles').select('id,name,email,is_active,deleted_at').order('name'),
      supabase.from(assignments).select('account_id'),
    ]).then(([profiles, assigned]) => {
      if (!keep) return
      if (profiles.error || assigned.error) {
        setDirectoryError((profiles.error || assigned.error).message)
      } else {
        setDirectory({ profiles: profiles.data, assigned: new Set(assigned.data.map(row => row.account_id)) })
      }
    })
    return () => { keep = false }
  }, [access.admin, access.id])

  useEffect(() => {
    if (!canRead) return
    let keep = true
    supabase.from(completions).select('item_number').eq('account_id', subject)
      .eq('cadence', cadence).eq('period_start', period).then(({ data, error }) => {
        if (keep) setProgress({ key, error: error?.message, checked: new Set(data?.map(row => row.item_number)) })
      })
    return () => { keep = false }
  }, [canRead, key, subject, cadence, period])

  async function change(operation, onSuccess) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await withViewWrite(operation)
      if (result.error) throw result.error
      onSuccess()
    } catch (failure) {
      setError(failure.message)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function setCompletion(number, checked) {
    const row = { account_id: subject, cadence, period_start: period, item_number: number }
    change(() => checked ? supabase.from(completions).upsert(row, { ignoreDuplicates: true }) : supabase.from(completions).delete().match(row).select('item_number').single(), () => {
      const updated = new Set(saved.checked)
      if (checked) updated.add(number)
      else updated.delete(number)
      setProgress({ key, checked: updated })
    })
  }

  function setAssignment() {
    const assigned = directory.assigned.has(account)
    const row = { account_id: account }
    change(() => assigned ? supabase.from(assignments).delete().match(row) : supabase.from(assignments).upsert(row, { ignoreDuplicates: true }), () => {
      const next = new Set(directory.assigned)
      if (assigned) next.delete(account)
      else next.add(account)
      setDirectory({ ...directory, assigned: next })
      if (account === access.id) {
        setProgress(null)
        access.setAssigned(!assigned)
      }
    })
  }

  if (!access.visible) return <p role={access.error ? 'alert' : 'status'}>
    {access.error || (access.loading ? 'Checking access…' : 'An Area Manager Compliance assignment is required.')}
  </p>

  const eligible = directory?.profiles.filter(profile =>
    profile.is_active && !profile.deleted_at || directory.assigned.has(profile.id) || report)
  const assigned = directory?.assigned.has(account)
  const selected = eligible?.find(profile => profile.id === account)

  return <section className="space-y-4 rounded-xl border border-slate-300 bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-surface">
    <h1 className="font-brand text-xl font-bold">{title}</h1>
    {!report && <Link className="inline-block py-2 underline" to={access.admin ? '/reports' : '/reports/compliance/area-manager'}
      state={access.admin ? { report: 'area_manager_compliance' } : undefined}>View compliance report</Link>}
    {access.admin && <div className="flex flex-wrap items-end gap-2">
      {directoryError && <p role="alert">{directoryError}</p>}
      {directory && <label className="flex flex-col gap-1">
        <span>{report ? 'Report account' : 'Assignment account'}</span>
        <select className={control} value={account} disabled={busy} onChange={event => setAccount(event.target.value)}>
          <option value="">Select an account</option>
          {eligible.map(profile => <option key={profile.id} value={profile.id}>
            {profile.name || profile.email || profile.id}{profile.name && profile.email ? ' · ' + profile.email : ''}
            {directory.assigned.has(profile.id) ? ' (Assigned)' : ''}
          </option>)}
        </select>
      </label>}
      {!report && directory && <button type="button" className={control} onClick={setAssignment}
        disabled={busy || !selected || (!assigned && (!selected.is_active || selected.deleted_at))}>
        {assigned ? 'Remove assignment' : 'Assign account'}
      </button>}
    </div>}
    <fieldset className="flex flex-wrap items-end gap-3" disabled={busy}>
      <legend className="sr-only">Checklist period</legend>
      <div role="group" aria-label="Checklist frequency" className="flex flex-wrap gap-2">
        {Object.keys(lists).map(value => <button key={value} type="button" aria-pressed={cadence === value}
          className={control + ' capitalize aria-pressed:bg-tm-teal aria-pressed:text-tm-navy'} onClick={() => setCadence(value)}>
          {value}
        </button>)}
      </div>
      <label className="flex flex-col gap-1">Date
        <input type="date" className={control} value={date} onChange={event => event.target.value && setDate(event.target.value)} />
      </label>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {access.error && <p role="alert">{access.error}</p>}
    {saved?.error && <p role="alert">{saved.error}</p>}
    {canRead && !saved && <p role="status">Loading checklist progress…</p>}
    {cadence !== 'daily' && <p className="text-sm">Period starting {period}</p>}
    {report && access.admin && !subject && <p>Select an account to view checklist progress.</p>}
    {!report && !access.assigned && !access.loading && <p>Assign your account to record checklist progress.</p>}
    {saved && !saved.error && <p className="text-sm" aria-live="polite">{saved.checked.size} of {items.length} complete</p>}
    <ol className="divide-y divide-slate-200 dark:divide-tm-dark-border">
      {items.map((item, index) => <li key={item}>
        <label className="flex min-h-11 items-start gap-3 py-3">
          <input className="mt-1 h-4 w-4 shrink-0 accent-teal-700" type="checkbox"
            checked={Boolean(saved?.checked.has(index + 1))} disabled={report || busy || !saved || Boolean(saved.error)}
            onChange={event => setCompletion(index + 1, event.target.checked)} />
          <span>{item}</span>
        </label>
      </li>)}
    </ol>
  </section>
}
