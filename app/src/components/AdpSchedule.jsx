import { useRef, useState } from 'react'
import { buildShifts, matchRoster } from '../utils/adpSchedule.js'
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
  const [interim, setInterim] = useState(policy.interim)
  const [trainees, setTrainees] = useState([policy.trainees[0] || '', policy.trainees[1] || ''])
  const [vacant, setVacant] = useState(policy.vacant)
  const ids = [interim, ...trainees].filter(Boolean)
  const invalid = new Set(ids).size !== ids.length || ids.some(id => !roster.some(e => e.id === id))
  return <details className="text-sm">
    <summary className="cursor-pointer font-semibold">Leadership assignments</summary>
    <fieldset disabled={disabled} className="mt-3 space-y-3">
      <p>Changes apply from {week} until the next assignment. The hourly interim GM provides leadership coverage and has a 45-hour schedule limit. Trainees do not count as leaders.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1">Hourly interim GM
          <Employee label="Hourly interim GM" roster={roster} id={interim} change={setInterim} blank="Standard GM rules" />
        </label>
        {trainees.map((id, i) => <label key={i} className="grid gap-1">Team lead trainee {i + 1}
          <Employee label={'Team lead trainee ' + (i + 1)} roster={roster} id={id} blank="None"
            change={value => setTrainees(trainees.map((v, j) => i === j ? value : v))} />
        </label>)}
      </div>
      <div className="flex flex-wrap gap-3">Vacant positions
        {leaders.slice(1).map(role => <label key={role}><input type="checkbox" checked={vacant.includes(role)}
          onChange={e => setVacant(e.target.checked ? [...vacant, role] : vacant.filter(r => r !== role))} /> {role}</label>)}
      </div>
      {invalid && <p role="alert">Choose different active employees.</p>}
      <button type="button" className={button} disabled={invalid}
        onClick={() => save({ interim, trainees: trainees.filter(Boolean), vacant })}>Save leadership assignments</button>
    </fieldset>
  </details>
}

export function AdpSchedule({ location, week, roster, policy, inputs, shifts, disabled, apply, onOpen }) {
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
      setReport({ ...result, rows: result.rows.map(row => {
        const employeeId = matchRoster(row.name, roster)
        const previous = employeeId && shifts.find(s => s.employeeId === employeeId)?.role
        return { ...row, employeeId, role: previous?.startsWith('CWA ') ? 'CWA' : previous && leaders.includes(previous) && !policy.vacant.includes(previous) ? previous : '' }
      }) })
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
  return <div className="space-y-3 text-sm">
    <input ref={input} hidden type="file" accept=".pdf,application/pdf" aria-label="ADP schedule PDF"
      onChange={e => { read(e.target.files?.[0]); e.target.value = '' }} />
    <button type="button" disabled={disabled || loading} className={button} onClick={() => input.current.click()}>
      {loading ? 'Reading schedule…' : 'Import ADP schedule'}
    </button>
    {error && <p role="alert">{error}</p>}
    {report && <fieldset className="space-y-3 rounded-lg border p-3" disabled={disabled}>
      <legend className="px-1 font-bold">{location.name} · Week of {week}</legend>
      <p>{report.rows.length} employees · {report.rows.reduce((n, r) => n + r.slots.length, 0)} shifts · {hours(report.sum)} scheduled</p>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
        {days.map((day, i) => <div key={day} className="rounded bg-gray-100 p-2 dark:bg-tm-dark-card">
          <small>{day.slice(0, 3)}</small><strong className="block">{hours(report.minutes[i])}</strong>
        </div>)}
      </div>
      {report.needsSiteConfirmation && <label className="block rounded border border-amber-500 p-3">
        <input type="checkbox" checked={!!report.confirmed} onChange={e => setReport({ ...report, confirmed: e.target.checked })} />
        {' '}ADP lists no department. I confirm this schedule belongs to {location.name} ({location.site_code}).
      </label>}
      <p>Check each name and position. Proposed breaks and Monday admin time are estimates. Edit them in the draft.</p>
      {report.rows.map(({ name, employeeId, role, slots }, i) => <div key={i} className="grid gap-2 border-t py-2 sm:grid-cols-3">
        <div><strong>{name}</strong> · {hours(slots.reduce((n, s) => n + s.end - s.start, 0))}</div>
        <Employee label={'Match ' + name} roster={roster} id={employeeId} blank="Select employee"
          change={value => patch(i, { employeeId: value, role: '' })} />
        {employeeId && policy.interim === employeeId ? <strong>Hourly interim GM</strong> :
          policy.trainees.includes(employeeId) ? <strong>Team lead trainee</strong> :
          <select className={control} aria-label={'Position for ' + name} value={role} onChange={e => patch(i, { role: e.target.value })}>
            <option value="">Select position</option>
            {['CWA', ...leaders].filter(r => !policy.vacant.includes(r) && !(policy.interim && r === 'GM')).map(r => <option key={r}>{r}</option>)}
          </select>}
        <small className="sm:col-span-3">{slots.map(s => days[s.day].slice(0, 3) + ' ' + clock(s.start) + '–' + clock(s.end)).join(' · ')}</small>
      </div>)}
      {issue && <p role="status">{issue}</p>}
      {analysis && <><p className="font-semibold">{hours(analysis.combined)} planned paid time · {analysis.warnings.length} planner warnings</p>
        {!!analysis.warnings.length && <details><summary>Review planner warnings</summary>
          <ul>{analysis.warnings.map(w => <li key={w}>{w}</li>)}</ul></details>}</>}
      <div className="flex flex-wrap gap-2">
        <button className={primary} type="button" disabled={!!issue || !analysis || (report.needsSiteConfirmation && !report.confirmed)} onClick={() => {
          if (shifts.length && !window.confirm('Replace the current draft shifts for this week?')) return
          apply(proposed); close()
        }}>Apply to draft</button>
        <button className={button} type="button" onClick={close}>Cancel</button>
      </div>
      <p>Only Save draft shares changes with TM Ops. The PDF stays on this device.</p>
    </fieldset>}
  </div>
}
