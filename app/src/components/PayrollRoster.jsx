import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fullName } from '../utils/plannerWeek'
import { linkPayrollName } from '../utils/employeeRoster'

export default function PayrollRoster({ site, rows, disabled, save, control }) {
  const [names, setNames] = useState(null)
  const [error, setError] = useState(false)
  const [payroll, setPayroll] = useState('')
  const [choice, setChoice] = useState('')
  const [include, setInclude] = useState(false)
  useEffect(() => {
    let current = true
    async function load() {
      try {
        const { data, error } = await supabase.rpc('planner_names', { p_location: site })
        if (error || !data) throw Error()
        if (current) setNames(data)
      } catch { if (current) setError(true) }
    }
    load()
    return () => { current = false }
  }, [site])
  if (error) return <p role="alert">Unable to load ADP names. Reload Employees to try again.</p>
  if (!names) return <p role="status">Loading ADP names…</p>
  const linked = new Set(Object.values(names.links).map(link => link.payroll?.trim().toLowerCase()))
  const available = names.payroll.filter(n => !linked.has(n.trim().toLowerCase()))
  const previous = rows.filter(r => r.is_active && names.links[r.id]?.payroll && r.name !== fullName(names.links[r.id].payroll))
  const candidates = rows.filter(r => r.is_active && !names.links[r.id]?.payroll)
  const employee = candidates.find(r => r.id === choice)
  const create = choice === 'new'
  const name = fullName(payroll)
  function apply() {
    if (!payroll || (!create && !employee)) return
    const prompt = create
      ? 'Add ' + name + ' to the active roster ' + (include ? 'and the hourly dropdown?' : 'without adding them to the hourly dropdown?')
      : 'Use ' + name + ' for ' + employee.name + ' across TM Ops? Check that these are the same person. Past entries retain their recorded names.'
    if (window.confirm(prompt)) save(() => linkPayrollName(supabase, site, payroll, employee, include),
      name + (create ? ' added to the roster.' : ' matched to ADP.'))
  }
  return <details className="rounded-lg border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">ADP payroll names · {available.length} unmatched</summary>
    <p className="my-2">Match an existing employee first. Add a new employee only if they are missing from the roster. You can leave payroll names unmatched.</p>
    {previous.map(e => {
      const prior = names.links[e.id].payroll
      return <button key={e.id} className={control} disabled={disabled} onClick={() => {
        if (window.confirm('Confirm this existing planner match for the shared roster? Past entries keep their recorded names.'))
          save(() => linkPayrollName(supabase,site,prior,e), 'Roster name updated.')
      }}>Use existing match: {e.name} → {fullName(prior)}</button>
    })}
    {!!available.length && <fieldset disabled={disabled} className="flex flex-wrap items-end gap-3">
      <label className="grid min-w-0 gap-1">ADP name
        <select className={control + ' min-w-0'} value={payroll} onChange={e => {
          setPayroll(e.target.value); setChoice(''); setInclude(false)
        }}>
          <option value="">Select payroll name</option>
          {available.map(n => <option key={n} value={n}>{fullName(n)}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1">Site roster
        <select className={control + ' min-w-0'} disabled={!payroll} value={choice} onChange={e => setChoice(e.target.value)}>
          <option value="">Select employee</option>
          {candidates.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          <option value="new">Add as new employee</option>
        </select>
      </label>
      {create && <label className="py-2"><input type="checkbox" checked={include} onChange={e => setInclude(e.target.checked)} /> Show in hourly entry</label>}
      <button className={control} disabled={!choice || !payroll} onClick={apply}>{create ? 'Add to roster' : 'Match employee'}</button>
    </fieldset>}
    <p className="mt-2">Matches use the ADP name throughout the roster and planner. Existing hourly visibility stays the same.</p>
  </details>
}
