import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { areaChecklistSelection } from '../src/leadership/areaChecklistSelection.js'
import { timingLabels } from '../src/leadership/areaManagerComplianceScoring.js'
import { areaRows } from '../src/utils/dashboardAreaCompliance.js'
import { sites, supabase } from './data'
import { useAuth } from './account'
import Unavailable from './Unavailable'

export default function ReviewPreview() {
  const { profile } = useAuth()
  const { state } = useLocation()
  const [choice, setChoice] = useState(() => ({ assignment: state?.complianceAssignment }))
  const read = payload => supabase.rpc('read_area_manager_compliance', { payload }).data
  const access = { id: profile.id, ...read({ mode: 'access' }) }
  if (!access.assigned && !access.reviewer) return <Unavailable />
  const date = sites[0].local_today
  const assignments = read({ mode: 'report', cadence: 'daily', from: date, through: date })
  const { market, markets, assignment } = areaChecklistSelection({ assignments, markets: [] }, access, choice)
  const [row] = areaRows([assignment], access)
  return <main className="mx-auto max-w-3xl space-y-4 p-5">
    <Link to="/insights" className="text-sm underline">Back to dashboard</Link>
    <h1 className="text-xl font-bold">Area Manager Compliance</h1>
    <p className="text-sm">Read-only sample · Daily checklist · {row.date}</p>
    <div className="flex flex-wrap gap-4">
      <label className="flex flex-col gap-1">Market assignment
        <select className="min-h-11 rounded border bg-transparent px-3" value={market}
          onChange={event => setChoice({ market: event.target.value })}>
          {markets.map(value => <option key={value}>{value}</option>)}
        </select>
      </label>
      <div>Area Manager<p className="mt-3 font-semibold">{row.name}{row.accountId === profile.id && ' (You)'}</p></div>
    </div>
    {row.required ? <ol className="divide-y rounded-xl border px-4">
      {row.tasks.map(task => <li className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm" key={task.id}>
        <span className="max-w-lg">{task.label}</span>
        <strong>{timingLabels[task.status]}</strong>
      </li>)}
    </ol> : <p>No daily review is required on weekends.</p>}
  </main>
}
