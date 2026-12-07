import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { summarizeSitePerformance } from '../utils/sitePerformance.js'
import { dvtRevenueAndWashMetrics, readOfficialDvtComparison, selectReportingMetric } from '../utils/dvtMetricAuthority.js'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const count = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const format = (value, currency) => value == null ? '—' : (currency ? money : count).format(value)
const title = { complete: 'Complete', partial: 'Partial', provisional: 'Provisional only', missing: 'Missing', unavailable: 'Unavailable' }

export default function DvtSiteComparison({ sites, range }) {
  const [metric, setMetric] = useState('revenue')
  const [result, setResult] = useState(null)
  const scope = JSON.stringify([range.start, range.end, sites.map(site => site.location.id).sort()])
  useEffect(() => {
    let current = true
    const [start, end, locations] = JSON.parse(scope)
    readOfficialDvtComparison(supabase, locations, { start, end })
      .then(data => { if (current) setResult({ scope, ...data }) })
      .catch(error => { if (current) setResult({ scope, error: error.message }) })
    return () => { current = false }
  }, [scope])

  const current = result?.scope === scope ? result : null
  const { currency } = dvtRevenueAndWashMetrics[metric]
  return <section className="my-3 space-y-3 rounded-lg border p-3" aria-label="Official DVT comparison">
    <p className="text-sm">Development preview for {range.start} through {range.end}. DVT totals include completed coverage only. The existing report may include live or provisional values. Recurring revenue in DVT and membership revenue in TM Ops may use different definitions.</p>
    {current?.error ? <p role="alert">{current.error}</p> : !current ? <p role="status">Loading official DVT data…</p>
      : !current.snapshot ? <p role="status">No DVT snapshot has been published in this development database.</p> : <>
        <p className="text-sm">DVT source publication {new Date(current.sourceAt).toLocaleString()}</p>
        <label className="flex items-center gap-2">Metric
          <select className="rounded border bg-transparent p-2" value={metric} onChange={event => setMetric(event.target.value)}>
            {Object.entries(dvtRevenueAndWashMetrics).map(([key, definition]) => <option key={key} value={key}>{definition.label}</option>)}
          </select>
        </label>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr>{['Site', 'Existing TM Ops', 'DVT completed', 'DVT provisional', 'DVT coverage', 'Workbook through'].map(label =>
            <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
          <tbody>{sites.map(site => {
            const previous = summarizeSitePerformance([site])
            const official = current.byId.get(site.location.id)
            const dvt = selectReportingMetric({ authority: 'dvt', metric, site: official, range })
            const legacyCoverage = previous.coverage[metric]
            return <tr key={site.location.id} className="border-t">
              <th scope="row" className="p-2">{site.location.name}</th>
              <td className="p-2">{format(previous[metric], currency)}
                <span className="block text-xs">{legacyCoverage?.days ?? 0}/{legacyCoverage?.expected ?? 0} days · {legacyCoverage?.sources.join(', ') || 'Unavailable'}</span>
              </td>
              <td className="p-2">{format(dvt.value, currency)}</td>
              <td className="p-2">{format(dvt.provisionalValue, currency)}{dvt.provisionalDays ? ` · ${dvt.provisionalDays} days` : ''}</td>
              <td className="p-2">{title[dvt.status]}{dvt.expectedDays != null && ` · ${dvt.coveredDays}/${dvt.expectedDays} days`}
                {dvt.monthlyDays > 0 && ` · ${dvt.monthlyDays} from monthly totals`}
                {dvt.monthOnlyDays > 0 && ` · ${dvt.monthOnlyDays} days with monthly totals only`}
                {dvt.missingDays > 0 && ` · ${dvt.missingDays} missing`}
                {dvt.unavailableDays > 0 && ` · ${dvt.unavailableDays} unavailable`}
              </td>
              <td className="p-2">{official?.cutoff ?? '—'}</td>
            </tr>
          })}</tbody>
        </table></div>
      </>}
  </section>
}
