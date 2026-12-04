import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import useSitePerformanceSources from '../hooks/useSitePerformanceSources'
import useBudgetReport from '../hooks/useBudgetReport'
import { shiftDate } from '../utils/budgetRevenue.js'
import { buildSitePerformance, summarizeSitePerformance } from '../utils/sitePerformance.js'
import { fetchChecklistCompliance, summarizeCompliance, buildComplianceRows } from '../utils/checklistCompliance.js'
import { meetingRanges } from './meetingModel.js'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const number = new Intl.NumberFormat('en-US')
const metrics = [['revenue', 'Revenue', money], ['tw', 'Washes', number], ['ms', 'Membership sales', number], ['rpc', 'RPC', money]]

function CapturePeriod({ locations, range, capture }) {
  const month = range.label === 'MTD' && range.end >= range.start
  const budgetSites = useMemo(() => locations.filter(site => site.show_budget_tracking), [locations])
  const budget = useBudgetReport(budgetSites, month ? shiftDate(range.end, 1) : null)
  const sources = useSitePerformanceSources(locations, range, true, false)
  useEffect(() => {
    if (!sources || range.end < range.start || (month && budget.loading)) return
    const sites = buildSitePerformance({
      ...sources, locations,
      range: { ...range, preset: month ? 'month_to_date' : 'custom' },
      budgetRows: month && !budget.error ? budget.rows : [],
    })
    const row = (label, list) => {
      const values = summarizeSitePerformance(list)
      return {
        label, values: Object.fromEntries(metrics.map(([key]) => [key, values[key] ?? null])),
        imported: list.reduce((sum, site) => sum + site.imported, 0),
        expected: list.reduce((sum, site) => sum + site.expected, 0),
        revenueDays: values.coverage.revenue.days,
      }
    }
    const period = { ...range, warnings: [...sources.errors, ...(month && budget.error ? [budget.error] : [])], rows: [
      ...(sites.length > 1 ? [row('Market total', sites)] : []),
      ...sites.map(site => row(site.location.name, [site])),
    ] }
    capture(previous => JSON.stringify(previous) === JSON.stringify(period) ? previous : period)
  }, [sources, locations, range, capture, month, budget.loading, budget.rows, budget.error])
  return null
}

export function SnapshotView({ snapshot }) {
  return <div className="space-y-3">
    {(snapshot.periods || []).map(period => <div key={period.label} className="space-y-1">
      <h4 className="font-bold">{period.label} <span className="text-sm font-normal">{period.start} through {period.end}</span></h4>
      {period.warnings.map(warning => <p key={warning} role="status" className="text-sm text-amber-800 dark:text-amber-300">{warning}</p>)}
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-sm">
          <thead><tr><th scope="col" className="p-2">Location</th>
            {metrics.map(([key, label]) => <th key={key} scope="col" className="p-2">{label}</th>)}
            <th scope="col" className="p-2">Coverage</th></tr></thead>
          <tbody>{period.rows.map(row => <tr key={row.label} className="border-t border-slate-200 dark:border-tm-dark-border">
            <th scope="row" className="p-2 font-semibold">{row.label}</th>
            {metrics.map(([key, , format]) => <td className="p-2" key={key}>{row.values[key] == null ? '—' : format.format(row.values[key])}</td>)}
            <td className="p-2">{row.imported}/{row.expected} POS · {row.revenueDays}/{row.expected} revenue days</td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>)}
    {snapshot.compliance?.map(item => <p key={item.cadence} className="text-sm">
      {item.cadence === 'daily' ? 'Daily checklist' : 'Weekly checklist'} compliance: {item.submitted}/{item.expected} complete periods
    </p>)}
    {snapshot.complianceError && <p role="status" className="text-sm">{snapshot.complianceError}</p>}
  </div>
}

export default function MeetingSnapshot({ kind, date, locations, onCapture }) {
  const ranges = useMemo(() => meetingRanges(kind, date, locations), [kind, date, locations])
  const first = ranges[0]
  const blank = range => range.end < range.start ? { ...range, rows: [], warnings: ['No completed business dates in this period.'] } : null
  const [firstPeriod, setFirstPeriod] = useState(() => blank(ranges[0]))
  const [secondPeriod, setSecondPeriod] = useState(() => blank(ranges[1]))
  const [compliance, setCompliance] = useState(null)
  useEffect(() => {
    if (kind !== 'one_on_one') return
    let active = true
    fetchChecklistCompliance(supabase, first).then(data => {
      if (!active) return
      const ids = new Set(locations.map(site => site.id))
      const scoped = { ...data, locations: data.locations.filter(site => ids.has(site.id)) }
      setCompliance({ compliance: ['daily','weekly'].map(cadence => {
        const rows = buildComplianceRows(scoped, cadence, first)
        const total = summarizeCompliance(rows)
        return { cadence, submitted: total.complete, expected: total.total }
      }) })
    }).catch(() => { if (active) setCompliance({ complianceError: 'Checklist compliance could not be loaded for this snapshot.' }) })
    return () => { active = false }
  }, [kind, first, locations])
  const ready = !!firstPeriod && !!secondPeriod && (kind !== 'one_on_one' || compliance)
  const snapshot = useMemo(() => ready ? { periods: [firstPeriod, secondPeriod], ...compliance } : null,
    [ready, firstPeriod, secondPeriod, compliance])
  useEffect(() => { if (snapshot) onCapture(snapshot) }, [snapshot, onCapture])
  return <div className="space-y-2">
    <CapturePeriod locations={locations} range={first} capture={setFirstPeriod} />
    <CapturePeriod locations={locations} range={ranges[1]} capture={setSecondPeriod} />
    {snapshot ? <SnapshotView snapshot={snapshot} /> : <p role="status">Loading POS, Budget Tracker and checklist coverage…</p>}
  </div>
}
