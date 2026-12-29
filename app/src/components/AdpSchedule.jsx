import { prefillSchedule, positionFor } from '../utils/plannerWeek'
import { useRef, useState } from 'react'
import { buildShifts, remainingExceptions } from '../utils/adpSchedule.js'
import { analyzePlan, clock, days, leaders } from '../utils/laborPlanner.js'

const hours = m => (m / 60).toFixed(2) + ' h'
const control = 'min-w-0 max-w-full rounded-md border p-2 text-sm bg-white dark:bg-tm-dark-card dark:border-tm-dark-border'
const button = control + ' font-semibold disabled:opacity-50 hover:border-tm-teal'
const primary = 'rounded-md bg-blue-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'

function Employee({ id, roster, label, blank, change }) {
  return <select aria-label={label} className={control} value={id} onChange={e => change(e.target.value)}>
    <option value="">{blank}</option>
    {id && !roster.some(r => r.id === id) && <option value={id}>Inactive or unavailable</option>}
    {roster.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
  </select>
}

export function LeadershipSettings({ roster, week, policy, save, disabled }) {
  const [removed, setRemoved] = useState([])
  const [assigned, setAssigned] = useState(policy.assigned || {})
  const assign = (role, id) => {
    const next = { ...assigned }
    if (id) next[role] = id
    else delete next[role]
    setAssigned(next)
    if (id) setVacant(v => v.filter(r => r !== role))
  }
  const { interim, trainees } = remainingExceptions(policy, assigned, removed)
  const [vacant, setVacant] = useState(policy.vacant)
  const ids = [interim, ...trainees, ...Object.values(assigned)].filter(Boolean)
  const invalid = new Set(ids).size !== ids.length || ids.some(id => !roster.some(e => e.id === id))
  return <details open className="text-sm">
    <summary className="cursor-pointer font-semibold">Leadership assignments</summary>
    <fieldset disabled={disabled} className="mt-3 space-y-3">
      <p>Changes apply from {week} until the next assignment. Saved names prefill imports and new schedules. Review positions on existing shifts separately.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {leaders.map((role, i) => {
          const title = ['Salaried GM', 'AGM', 'Team lead 1', 'Team lead 2'][i]
          return <label key={role} className="grid gap-1">{title}
            <Employee label={title} roster={roster} id={assigned[role] || ''} change={id => assign(role, id)}
              blank={vacant.includes(role) ? 'Vacant' : role === 'GM' && interim ? 'Interim GM selected' : 'Unassigned'} />
          </label>
        })}
      </div>
      {[interim, ...trainees].filter(Boolean).map(id => <div key={id} className="flex flex-wrap items-center gap-2">
        <span>{id === interim ? 'Existing interim GM' : 'Existing trainee'} · {roster.find(e => e.id === id)?.name || 'Inactive or unavailable'}</span>
        <button type="button" className={button} onClick={() => setRemoved([...removed, id])}>Remove exception</button>
      </div>)}
      <div className="flex flex-wrap gap-3">Vacant positions
        {leaders.slice(1).map(role => <label key={role}><input type="checkbox" checked={vacant.includes(role)}
          onChange={e => {
            if (e.target.checked) assign(role, '')
            setVacant(e.target.checked ? [...vacant, role] : vacant.filter(r => r !== role))
          }} /> {role} vacant</label>)}
      </div>
      {invalid && <p role="alert">Choose an active employee for each filled position. Each person can hold only one position.</p>}
      <button type="button" className={button} disabled={invalid}
        onClick={() => save({ assigned, interim, trainees, vacant })}>Save leadership assignments</button>
    </fieldset>
  </details>
}

function HoursReview({ report }) {
  const row = (label, minutes, printed) => {
    const listed = (minutes / 60).toFixed(2)
    const difference = Number(listed) - Number(printed)
    return <tr key={label} className="border-t border-amber-200 dark:border-amber-900">
      <th scope="row" className="py-1 text-left">{label}</th>
      <td>{listed}</td>
      <td>{printed}</td>
      <td className={difference ? 'font-semibold text-amber-900 dark:text-amber-200' : ''}>
        {difference > 0 ? '+' : ''}{difference.toFixed(2)}
      </td>
    </tr>
  }
  return <section aria-label="Review hours" className="space-y-2 rounded-lg border border-amber-400 bg-amber-50 p-3 text-gray-900 dark:bg-amber-950/30 dark:text-tm-dark-text">
    <h3 role="alert" className="font-bold">Review hours · Listed times differ from ADP totals</h3>
    <p>Compare hours before applying. TM Ops keeps the listed start and end times and counts all scheduled minutes.</p>
    <table aria-label="Listed and ADP hours" className="w-full max-w-lg text-right text-xs tabular-nums sm:text-sm">
      <thead><tr><th scope="col" className="py-1 text-left">Day</th><th scope="col">Listed</th>
        <th scope="col">ADP</th><th scope="col">Difference</th></tr></thead>
      <tbody>{days.map((day, i) => row(day.slice(0, 3), report.minutes[i], report.adpDaily[i]))}</tbody>
      <tfoot className="font-bold">{row('Week', report.sum, report.adpTotal)}</tfoot>
    </table>
  </section>
}

export function AdpSchedule({ location, week, roster, names, policy, inputs, shifts, hasLeave, disabled, apply, onOpen }) {
  const input = useRef(null)
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  async function read(file) {
    if (!file || disabled || loading) return
    setError(''); setReport(null); setLoading(true); onOpen(true)
    try {
      const { readAdpSchedule } = await import('../utils/readAdpSchedule.js')
      const result = await readAdpSchedule(file, location, week)
      setReport({ ...result, rows: prefillSchedule(result.rows, roster, names, policy, shifts) })
    } catch (e) {
      setError(e.message || 'Unable to read this schedule.'); onOpen(false)
    } finally { setLoading(false) }
  }
  function close() { setReport(null); onOpen(false) }
  function patch(i, changes) {
    setReport({ ...report, rows: report.rows.map((row, j) => i === j ? { ...row, ...changes } : row) })
  }
  let proposed, issue, analysis
  if (report) {
    try {
      proposed = buildShifts(report.rows, roster, policy)
      analysis = analyzePlan(proposed, inputs, roster, policy)
    } catch (e) { issue = e.message }
  }
  const renderRow = ({ name, employeeId, role, slots }, i) => <div key={i} className="grid gap-2 border-t py-2 sm:grid-cols-3">
        <div><strong>{name}</strong> · {hours(slots.reduce((n, s) => n + s.end - s.start, 0))}</div>
        <Employee label={'Match ' + name} roster={roster} id={employeeId} blank="Select employee"
          change={value => patch(i, { employeeId: value, role: positionFor(value, policy, shifts, roster) })} />
        {slots.every(s => s.pto) ? <strong>{slots.every(s => s.sick) ? 'Sick time only' : 'Leave only'}</strong> : employeeId && policy.interim === employeeId ? <strong>Hourly interim GM</strong> :
          policy.trainees.includes(employeeId) ? <strong>Team lead trainee</strong> :
          <select className={control} aria-label={'Position for ' + name} value={role} onChange={e => patch(i, { role: e.target.value })}>
            <option value="">Select position</option>
            {['CWA', ...leaders].filter(r => !policy.vacant.includes(r) && !(policy.interim && r === 'GM')).map(r => <option key={r} value={r}>{r === 'GM' ? 'Salaried GM' : r}</option>)}
          </select>}
        <small className="sm:col-span-3">{slots.map(s => days[s.day].slice(0, 3) + ' ' + clock(s.start) + '–' + clock(s.end) + (s.sick ? ' (Sick)' : s.pto ? ' (PTO)' : '')).join(' · ')}</small>
      </div>
  const remembered = report?.rows.filter(r => r.remembered).length || 0
  return <div className="space-y-3 text-sm">
    <input ref={input} hidden type="file" accept=".pdf,application/pdf" aria-label="ADP schedule PDF"
      onChange={e => { read(e.target.files?.[0]); e.target.value = '' }} />
    <button type="button" disabled={disabled || loading} className={button} onClick={() => input.current.click()}>
      {loading ? 'Reading schedule…' : 'Import ADP schedule'}
    </button>
    {error && <p role="alert">{error}</p>}
    {report && <fieldset className="space-y-3 rounded-lg border p-3" disabled={disabled}>
      <legend className="px-1 font-bold">{location.name} · Week of {week}</legend>
      <p>{report.rows.length} employees · {report.rows.reduce((n, r) => n + r.slots.filter(s => !s.pto).length, 0)} shifts · {hours(report.sum - report.ptoMinutes)} scheduled</p>
      {!!report.ptoMinutes && <p>Listed hours include {hours(report.ptoMinutes - report.sickMinutes)} PTO and {hours(report.sickMinutes)} sick time. Floor coverage and shift hours exclude leave.</p>}
      {report.totalsMismatch ? <HoursReview report={report} /> : <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
        {days.map((day, i) => <div key={day} className="rounded bg-gray-100 p-2 dark:bg-tm-dark-card">
          <small>{day.slice(0, 3)}</small><strong className="block">{hours(report.minutes[i])}</strong>
        </div>)}
      </div>}
      {report.needsSiteConfirmation && <label className="block rounded border border-amber-500 p-3">
        <input type="checkbox" checked={!!report.confirmed} onChange={e => setReport({ ...report, confirmed: e.target.checked })} />
        {' '}ADP lists no department. I confirm this schedule belongs to {location.name} ({location.site_code}).
      </label>}
      <div className="rounded-lg border p-3">
        <strong>{remembered} of {report.rows.length} saved assignments</strong>
        <p>Review new or changed employees below. Saved assignments are reused each week. You can edit them if needed. Monday admin time can be adjusted in the draft.</p>
        {report.rows.map((row, i) => !row.remembered && renderRow(row, i))}
        {!!remembered && <details className="mt-2">
          <summary className="cursor-pointer font-semibold text-teal-800 dark:text-teal-300">Review or edit {remembered} saved {remembered === 1 ? 'assignment' : 'assignments'}</summary>
          {report.rows.map((row, i) => row.remembered && renderRow(row, i))}
        </details>}
      </div>
      {issue && <p role="status">{issue}</p>}
      {analysis && <><p className="font-semibold">{hours(analysis.combined)} planned paid time · {analysis.warnings.length} planner warnings</p>
        {!!analysis.warnings.length && <details><summary>Review planner warnings</summary>
          <ul>{analysis.warnings.map(w => <li key={w}>{w}</li>)}</ul></details>}</>}
      {report.totalsMismatch && <label className="flex items-start gap-2 rounded border border-amber-500 p-3">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={!!report.hoursConfirmed}
          onChange={e => setReport({ ...report, hoursConfirmed: e.target.checked })} />
        I reviewed the hours and want to use the listed shift times.
      </label>}
      <div className="flex flex-wrap gap-2">
        <button className={primary} type="button" disabled={!!issue || !analysis || (report.needsSiteConfirmation && !report.confirmed)
          || (report.totalsMismatch && !report.hoursConfirmed)} onClick={() => {
          if ((shifts.length || hasLeave) && !window.confirm('Replace the current draft shifts and leave for this week?')) return
          const applied = apply(proposed, report.rows.flatMap(row => row.slots.filter(s => s.pto).map(s => ({
            employeeId: row.employeeId, day: s.day, start: s.start, end: s.end, minutes: s.end - s.start, ...(s.sick ? { sick: true } : {}),
          }))), report.rows)
          if (applied !== false) close()
        }}>Apply to draft</button>
        <button className={button} type="button" onClick={close}>Cancel</button>
      </div>
      <p>Choose Save draft to save the schedule and confirmed employee assignments for future weeks. The PDF stays on this device.</p>
    </fieldset>}
  </div>
}
