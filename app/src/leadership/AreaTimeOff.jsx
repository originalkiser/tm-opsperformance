import { useEffect, useState } from 'react'
import { control, readTimeOff, writeTimeOff } from './areaManagerCompliance'

const dayLabel = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
const rangeLabel = row => row.starts_on === row.ends_on ? dayLabel(row.starts_on) : dayLabel(row.starts_on) + ' – ' + dayLabel(row.ends_on)

// Area Managers schedule their own PTO. A Super Admin can enter it for anyone assigned.
export default function AreaTimeOff({ directory, access, disabled = false, onSaved }) {
  const active = directory.assignments.filter(row => !row.ends_before)
  const people = [...new Map(active.map(row => [row.account_id, row.name])).entries()]
  const assigned = people.some(([id]) => id === access.id)
  const [account, setAccount] = useState(assigned ? access.id : '')
  const [from, setFrom] = useState('')
  const [through, setThrough] = useState('')
  const [rows, setRows] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let current = true
    readTimeOff().then(data => { if (current) setRows(data) })
      .catch(failure => { if (current) setError(failure.message) })
    return () => { current = false }
  }, [])

  async function change(payload, message) {
    if (busy || disabled) return
    setBusy(true); setError(''); setNotice('')
    try {
      setRows(await writeTimeOff(payload))
      setNotice(message)
      if (payload.mode === 'add') { setFrom(''); setThrough('') }
      onSaved()
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }

  const valid = account && from && through && through >= from
  return <details className="rounded border border-slate-300 p-3 dark:border-tm-dark-border" data-update-block={busy || !!from || !!through || undefined}>
    <summary className="cursor-pointer font-bold">Scheduled PTO</summary>
    <div className="space-y-3 pt-2">
      <p className="text-sm">Daily Market Reviews are optional on PTO days and do not count toward compliance. They stay open if you want to complete one. PTO covering every Monday through Friday of a week also makes that weekly checklist optional. Monthly checklists are still required.</p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault()
        if (valid) change({ mode: 'add', account, from, through }, 'PTO saved.')
      }}>
        {access.reviewer && <label className="flex min-w-0 max-w-full flex-col gap-1">Area Manager
          <select className={control} required disabled={busy} value={account} onChange={event => setAccount(event.target.value)}>
            <option value="">Select an Area Manager</option>
            {people.map(([id, name]) => <option key={id} value={id}>{name}{id === access.id ? ' (You)' : ''}</option>)}
          </select>
        </label>}
        <label className="flex flex-col gap-1">First day off
          <input className={control} type="date" required disabled={busy} value={from} onChange={event => {
            setFrom(event.target.value)
            if (!through || through < event.target.value) setThrough(event.target.value)
          }} />
        </label>
        <label className="flex flex-col gap-1">Last day off
          <input className={control} type="date" required disabled={busy} min={from || undefined} value={through} onChange={event => setThrough(event.target.value)} />
        </label>
        <button className={control + ' font-semibold disabled:opacity-50'} disabled={busy || disabled || !valid}>{busy ? 'Saving…' : 'Save PTO'}</button>
      </form>
      {disabled && <p className="text-sm">Finish or save your checklist changes first.</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {rows && !rows.length && <p>No PTO scheduled.</p>}
      {!!rows?.length && <ul className="divide-y dark:divide-tm-dark-border">{rows.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span>{access.reviewer && row.name + ' · '}{rangeLabel(row)}</span>
        <button type="button" className="min-h-11 underline disabled:opacity-50" disabled={busy || disabled}
          aria-label={'Remove PTO ' + (access.reviewer ? 'for ' + row.name + ' ' : '') + rangeLabel(row)}
          onClick={() => {
            if (window.confirm('Remove PTO for ' + rangeLabel(row) + '? If it has already started, days already taken stay excused.')) {
              change({ mode: 'cancel', id: row.id }, 'PTO updated.')
            }
          }}>Remove</button>
      </li>)}</ul>}
    </div>
  </details>
}
