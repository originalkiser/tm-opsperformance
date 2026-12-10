import { InteractiveReportTable } from './ReportTableLayout'
import { checkpointSummary } from '../utils/posMtd'
import { displayCount, displayMoney } from '../utils/budgetDisplay'

const percent = value => value == null ? '—' : `${(100 * value).toFixed(1)}%`
const money = cents => displayMoney(cents == null ? null : cents / 100)

export default function ProvisionalMtd({ rows = [], locations }) {
  if (!rows.length) return null
  const names = new Map(locations.map(site => [site.id, site.site_code || site.name]))
  const summary = row => row.summary ?? checkpointSummary(row)
  return <section className="my-3 rounded-lg border border-amber-400 p-2">
    <h3 className="font-semibold">Current financial performance</h3>
    <p className="text-sm">Official KPIs, scores and rankings use the report’s completed-day cutoff.</p>
    <InteractiveReportTable id="provisional-financials" label="Current financial performance" className="text-left text-sm"
      columns={[
      { key: 'location', label: 'Location', type: 'text', value: row => names.get(row.location_id) },
      { key: 'period', label: 'Period', type: 'text', value: row => row.period_kind },
      { key: 'through', label: 'Through', type: 'number', value: row => Date.parse(row.period_end) },
      { key: 'status', label: 'Status', type: 'text', value: row => row.status },
      ...[['washes', 'Total washes'], ['redemptions', 'Member washes'], ['sales', 'Sales'],
        ['opportunities', 'Opportunities'], ['conversion', 'Conversion'], ['mix', 'Sold P-Mix'],
        ['revenue', 'Revenue'], ['retail', 'Retail revenue'], ['member', 'Member revenue']]
        .map(([key, label]) => ({ key, label, type: 'number', value: row => summary(row)[key] })),
    ]} rows={rows} renderRow={row => { const m = summary(row); return <tr key={row.location_id + ':' + row.period_kind}>
            <th scope="row">{names.get(row.location_id)}</th><td>{row.period_kind === 'daily' ? 'Daily' : 'MTD'}</td><td>{row.period_end}</td><td>{row.status === 'completed' ? 'Confirmed complete' : 'Provisional'}</td>
            {[displayCount(m.washes), displayCount(m.redemptions), displayCount(m.sales), displayCount(m.opportunities),
              percent(m.conversion), percent(m.mix), money(m.revenue), money(m.retail), money(m.member)]
              .map((value, index) => <td className="text-right tabular-nums" key={index}>{value}</td>)}
          </tr>
    }} />
  </section>
}
