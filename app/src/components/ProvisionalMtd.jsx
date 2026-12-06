import { checkpointSummary } from '../utils/posMtd'
import { displayCount, displayMoney } from '../utils/budgetDisplay'

const percent = value => value == null ? '—' : `${(100 * value).toFixed(1)}%`
const money = cents => displayMoney(cents == null ? null : cents / 100)

export default function ProvisionalMtd({ rows = [], locations }) {
  if (!rows.length) return null
  const names = new Map(locations.map(site => [site.id, site.site_code || site.name]))
  return <section className="my-3 rounded-lg border border-amber-400 p-2">
    <h3 className="font-semibold">Current financial performance</h3>
    <p className="text-sm">Official KPIs, scores and rankings use the report’s completed-day cutoff.</p>
    <div className="report-table-scroll" role="region" aria-label="Current financial performance" tabIndex={0}>
      <table className="report-table text-sm">
        <thead><tr>{['Location','Period','Through','Status','Total washes','Member washes','Sales','Opportunities','Conversion','Sold P-Mix','Revenue','Retail revenue','Member revenue']
          .map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => {
          const m = row.summary ?? checkpointSummary(row)
          return <tr key={row.location_id + ':' + row.period_kind}>
            <th scope="row">{names.get(row.location_id)}</th><td>{row.period_kind === 'daily' ? 'Daily' : 'MTD'}</td><td>{row.period_end}</td><td>{row.status === 'completed' ? 'Confirmed complete' : 'Provisional'}</td>
            {[displayCount(m.washes), displayCount(m.redemptions), displayCount(m.sales), displayCount(m.opportunities),
              percent(m.conversion), percent(m.mix), money(m.revenue), money(m.retail), money(m.member)]
              .map((value, index) => <td className="text-right tabular-nums" key={index}>{value}</td>)}
          </tr>
        })}</tbody>
      </table>
    </div>
  </section>
}
