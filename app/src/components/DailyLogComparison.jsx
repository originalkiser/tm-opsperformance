import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { compareDailyLog } from '../utils/dailyLogComparison.js'

export default function DailyLogComparison({ locationId, date, profileId, counts, includeReactivations }) {
  const { data, error, refresh } = useSitePerformanceDvt([{ id: locationId }], { start: date, end: date }, profileId)
  const result = compareDailyLog(data, locationId, date, counts, includeReactivations)
  const line = 'mb-3 rounded-lg border px-3 py-2 text-sm'
  if (!result) return <div role="status" className={line}>
    {error ? <>DVT comparison unavailable. <button type="button" className="underline" onClick={refresh}>Retry</button></>
      : data || !profileId ? 'No verified daily DVT totals available for this date.' : 'Checking DVT totals…'}
  </div>
  const { rows, checked, partial } = result
  const coverage = partial ? ' · Some DVT totals unavailable' : ''
  if (!rows.length) return <div role="status" className={line + (counts ? ' border-teal-500' : '')}>
    {counts ? 'Daily Log matches DVT' : 'No Daily Log counts · Available DVT totals are zero'} · {checked} checked{coverage}
  </div>
  return <section aria-label="Daily Log differences" className={line + ' border-rose-400 bg-rose-50 text-rose-950 dark:bg-rose-950 dark:text-rose-50'}>
    <strong role="status">⚠ {counts ? 'Daily Log differs from DVT' : 'Daily Log missing counts'} · {date}{coverage}</strong>
    <div className="overflow-x-auto">
      <table className="mt-1 w-full max-w-xl text-right text-xs tabular-nums">
        <thead><tr><th className="text-left">Metric</th><th>Daily Log</th><th>DVT</th><th>Log − DVT</th></tr></thead>
        <tbody>{rows.map(({ label, log, dvt, difference }) => <tr key={label}>
          <th scope="row" className="py-1 text-left font-medium">{label}</th>
          <td>{log ?? 'Missing'}</td><td>{dvt}</td>
          <td className="font-bold">{difference > 0 ? '+' : ''}{difference ?? '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>
}
