import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { estimateDowntimeImpact } from '../utils/downtimeImpact.js'
import { addDays } from '../utils/laborPlanner.js'
import { localChecklistDate } from '../utils/checklistRules.js'
import { POS_START, readStoredPos } from '../utils/posImportStorage.js'

async function paged(query) {
  const all = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await query().range(offset, offset + 499)
    if (error || !Array.isArray(data)) throw Error('Historical data unavailable.')
    all.push(...data)
    if (data.length < 500) return all
  }
}

async function history(site, events) {
  const dates = events.flatMap(event => [event.started_at, event.ended_at].filter(Boolean))
    .map(value => localChecklistDate(site.timezone, new Date(value))).sort()
  if (!dates.length) return { rows: [], outages: [], closures: [], pos: [], settings: null }
  const start = addDays(dates[0], -56), end = dates.at(-1)
  const [rows, outages, settings, pos] = await Promise.all([
    paged(() => supabase.from('daily_logs').select('log_date,time_slot,split_index,total_washes,member_washes,opportunities,plans_lost_today')
      .eq('location_id', site.id).gte('log_date', start).lte('log_date', end).order('id')),
    paged(() => supabase.from('downtime_logs').select('started_at,ended_at').eq('location_id', site.id)
      .lt('started_at', addDays(end, 2)).or(`ended_at.is.null,ended_at.gte.${addDays(start, -1)}`).order('id')),
    supabase.from('app_settings').select('value').eq('key', 'operating_hours').maybeSingle(),
    readStoredPos(supabase, start < POS_START ? POS_START : start, end).catch(() => []),
  ])
  if (settings.error) throw settings.error
  const closures = []
  for (let from = start; from <= end;) {
    const to = addDays(from, 90) < end ? addDays(from, 90) : end
    const { data, error } = await supabase.rpc('pos_import_center_coverage_report', { p_start: from, p_end: to })
    if (error || !Array.isArray(data?.closures)) throw Error('Historical closures could not be verified.')
    closures.push(...data.closures)
    from = addDays(to, 1)
  }
  return { rows, outages, closures, pos: pos.filter(row => row.location_id === site.id), settings: settings.data?.value }
}

const units = value => value == null ? 'N/A' : Math.round(value).toLocaleString()
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

export default function DowntimeImpact({ locations, logs }) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState('')
  const [result, setResult] = useState(null)
  const site = locations.find(location => location.id === selected) || locations[0]
  const events = logs.filter(event => event.location_id === site?.id)
  useEffect(() => {
    if (!site || !open) return
    let active = true
    setResult(null)
    history(site, logs.filter(event => event.location_id === site.id)).then(data => {
      if (active) setResult({ site, logs, data })
    }).catch(() => { if (active) setResult({ site, logs }) })
    return () => { active = false }
  }, [site, logs, open])
  const ready = result?.site.id === site?.id && result?.logs === logs
  return <details className="mt-4 rounded-lg border p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-bold">Downtime Impact</summary>
    <p className="my-2 text-sm">Site-down estimates use at least four comparable weekday/hour checkpoints from the previous eight weeks. Closures, downtime and unusually high or low traffic are excluded. Estimated retail revenue uses verified daily retail revenue per visit where available. Member visits have no recurring revenue estimate. Cancellation trends are outside this report.</p>
    {site && <label className="text-sm">Impact location <select className="rounded border bg-transparent p-2" value={site.id} onChange={event => setSelected(event.target.value)}>
      {locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
    </select></label>}
    {site && !ready && <p role="status">Loading impact evidence…</p>}
    {ready && !result.data && <p role="status">Historical evidence could not be verified. Estimates are unavailable.</p>}
    {ready && !events.length && <p>No downtime records in this range.</p>}
    {ready && !!events.length && <div className="report-table-scroll"><table className="report-table text-sm">
      <thead><tr>{['Started (site time)', 'Scope', 'Lost retail visits', 'Lost retail revenue', 'Member visits affected', 'Membership opportunities affected'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{events.map(event => {
        const impact = result.data && estimateDowntimeImpact(event, site, result.data)
        return <tr key={event.id}><th scope="row">{new Date(event.started_at).toLocaleString(undefined, { timeZone: site.timezone || 'UTC' })}</th>
          <td>{event.scope}</td><td>{units(impact?.retail)}</td><td>{impact?.revenue == null ? 'N/A' : money.format(impact.revenue)}</td>
          <td>{units(impact?.member)}</td><td>{units(impact?.opportunities)}</td></tr>
      })}</tbody>
    </table></div>}
  </details>
}
