import { useState } from 'react'
import { fullName } from '../utils/plannerWeek'

export function PlannerTeam({ site, roster, names, plan, week, edit, disabled, add, button, control }) {
  const [name, setName] = useState('')
  const used = new Set([...plan.shifts, ...(plan.pto || [])].map(s => s.employeeId))
  const scheduled = roster.filter(p => used.has(p.id))
  const missing = scheduled.filter(p => !p.link.payroll)
  const required = missing.filter(p => p.link.first < week)
  return <fieldset disabled={disabled} className="space-y-2 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <strong>ADP employee matches</strong>
      <span>{scheduled.length - missing.length} of {scheduled.length} linked to payroll</span>
    </div>
    {required.length > 0 && <p role="alert" className="font-semibold text-red-700">Match before saving this week: {required.map(e => e.name).join(', ')}.</p>}
    <details open={missing.length > 0}>
      <summary className="cursor-pointer font-medium">Review employee matches</summary>
      <p className="my-2">Confirm each scheduled employee once. Save draft updates the shared roster and future hourly entries with the ADP name. New hires can work one week before a payroll match is required.</p>
      {scheduled.map(({ id, original, link }) => <label key={id} className="grid items-center gap-2 border-t py-2 sm:grid-cols-2">
        <span>{original}{link.alias && link.alias !== original && ' · ' + link.alias}</span>
        <select className={control + ' min-w-0'} value={link.payroll || ''} onChange={e => {
          const payroll = e.target.value
          edit(prev => ({ ...prev, nameChanges: { ...prev.nameChanges, [id]: {
            revision: link.revision || 0, ...prev.nameChanges?.[id], payroll,
          } } }))
        }}>
          <option value="" disabled={!!names.links[id]?.payroll}>{link.first < week ? 'Select payroll name (required)' : 'Awaiting payroll'}</option>
          {[...new Set([...names.payroll, ...(link.payroll ? [link.payroll] : [])])].map(n =>
            <option key={n} value={n} disabled={roster.some(p => p.id !== id && p.link.payroll === n)}>{fullName(n)}</option>)}
        </select>
      </label>)}
    </details>
    <p>To add payroll employees or choose who appears in hourly entry, open <a className="underline" href={'#/employees?site=' + encodeURIComponent(site)}>Employees</a>.</p>
    <form className="flex flex-wrap gap-2" onSubmit={async e => {
      e.preventDefault()
      if (await add(name.trim())) setName('')
    }}>
      <input className={control} value={name} onChange={e => setName(e.target.value)} placeholder="New employee name" aria-label="New employee name" />
      <button className={button} disabled={!name.trim()}>Add employee</button>
    </form>
  </fieldset>
}

export function CopySchedule({ roster, plan, button, control, disabled, copy, paste, cancel, clip, next }) {
  const [id, setId] = useState('')
  const rows = [...plan.shifts, ...(plan.pto || [])]
  const employees = roster.filter(e => rows.some(s => s.employeeId === e.id))
  return <fieldset disabled={disabled} className="flex flex-wrap items-center gap-2 text-sm">
    {clip ? <>
      <span>{clip.employeeId ? roster.find(e => e.id === clip.employeeId)?.name || 'Unavailable employee' : 'Entire schedule'} · {clip.shifts.length} shifts · {clip.pto.length} leave entries</span>
      <button className={button} onClick={paste}>Paste schedule</button>
      <button className={button} onClick={cancel}>Cancel copy</button>
    </> : <>
      <select className={control} aria-label="Schedule to copy" value={id} onChange={e => setId(e.target.value)}>
        <option value="">Entire schedule</option>
        {employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
      </select>
      <button className={button} disabled={!rows.length || !!id && !employees.some(e => e.id === id)} onClick={() => copy(id)}>Copy to next week</button>
      <span>Week of {next}</span>
    </>}
  </fieldset>
}
