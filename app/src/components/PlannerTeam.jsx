import { useState } from 'react'
import { fullName, scheduledPayrollReview } from '../utils/plannerWeek'

export function PlannerTeam({ site, roster, names, plan, edit, disabled, add, button, control }) {
  const [name, setName] = useState('')
  const { scheduled, missing } = scheduledPayrollReview(roster, plan)
  return <fieldset disabled={disabled} className="space-y-2 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <strong>ADP employee matches</strong>
      <span>{scheduled.length - missing.length} of {scheduled.length} linked to payroll</span>
    </div>
    <details open={missing.length > 0}>
      <summary className="cursor-pointer font-medium">Review employee matches</summary>
      <p className="my-2">Confirm payroll matches when the correct name is available. If it is missing, leave Awaiting payroll selected and save the schedule. Confirmed matches update the shared roster; pending names stay unchanged.</p>
      {scheduled.map(({ id, original, link }) => <label key={id} className="grid items-center gap-2 border-t py-2 sm:grid-cols-2">
        <span>{original}{link.alias && link.alias !== original && ' · ' + link.alias}</span>
        <select className={control + ' min-w-0'} value={link.payroll || ''} onChange={e => {
          const payroll = e.target.value
          edit(prev => ({ ...prev, nameChanges: { ...prev.nameChanges, [id]: {
            revision: link.revision || 0, ...prev.nameChanges?.[id], payroll,
          } } }))
        }}>
          <option value="" disabled={!!names.links[id]?.payroll}>Awaiting payroll</option>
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
