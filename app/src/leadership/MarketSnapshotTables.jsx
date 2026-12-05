import ReportInformation from '../components/ReportInformation'
import { marketColumns } from './marketSnapshot.js'

const formats = {
  money: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }),
  percent: new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  count: new Intl.NumberFormat('en-US'),
  average: new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
}
const display = (value, format = 'count') => Number.isFinite(value) ? formats[format].format(value) : 'N/A'
const pctTone = value => value === 1 ? 'bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100'
  : value === 0 ? 'bg-red-100 text-red-950 dark:bg-red-950 dark:text-red-100'
    : Number.isFinite(value) ? 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100' : ''
const rowStyle = row => row.total ? 'bg-tm-sky/30 font-semibold dark:bg-tm-dark-card' : 'even:bg-slate-50 dark:even:bg-tm-dark-card'

function CompactTable({ title, primary, headings, rows, cells }) {
  return <div role="region" aria-label={title} tabIndex={0} className="report-table-scroll rounded-md border border-slate-200 dark:border-tm-dark-border">
    <table className="report-table text-left">
      <thead><tr>
        <th scope="col" data-report-key>{primary}</th>
        {headings.map(label => <th key={label} scope="col" data-report-number>{label}</th>)}
      </tr></thead>
      <tbody>{rows.map(row => <tr key={row.label} className={rowStyle(row)}>
        <th scope="row" data-report-key>{row.label}</th>
        {cells(row)}
      </tr>)}</tbody>
    </table>
  </div>
}

export function MarketPerformance({ period, legacy = false }) {
  const columns = legacy ? marketColumns.filter(([key]) => key !== 'opp') : marketColumns
  return <section className="space-y-1">
    <h4 className="font-bold">{period.label} <span className="text-xs font-normal">{period.start} – {period.end}</span></h4>
    {period.warnings.map(warning => <p key={warning} role="status" className="text-xs text-amber-800 dark:text-amber-300">{warning}</p>)}
    {period.rows.some(row => row.partial?.length) && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">* Available data only. One or more site-days are missing for the marked metric.</p>}
    {!!period.rows.length && <CompactTable title={period.label + ' market performance'} primary="Site # - City"
      headings={columns.map(([, label]) => label)} rows={period.rows}
      cells={row => columns.map(([key, , format]) => <td key={key} data-report-number>
        {display(row.values[key], format)}{row.partial?.includes(key) && ' *'}
      </td>)} />}
  </section>
}

function complianceBar(value) {
  return <div className={`relative isolate min-w-16 overflow-hidden rounded px-1 ${pctTone(value)}`}>
    {Number.isFinite(value) && <span aria-hidden="true" className="absolute inset-y-0 left-0 -z-10 bg-teal-600/25 dark:bg-teal-300/30" style={{ width: `${value * 100}%` }} />}
    {display(value, 'percent')}
  </div>
}

export function MarketCompliance({ table }) {
  const daily = table.cadence === 'daily'
  const title = daily ? 'Daily Checklist Compliance' : 'Weekly Checklist Compliance'
  const unit = daily ? 'days' : 'weeks'
  const names = daily ? ['Opening', 'Mid-Day', 'Closing'] : ['Weekly Administrative', 'Weekly PM']
  const headings = [
    `Full ${unit}`, `Expected ${unit}`, `Incomplete ${unit}`, 'Compliance %',
    ...names.map(name => `${name} completed`), 'Missing checklists', ...names.map(name => `${name} %`),
  ]
  return <section className="space-y-1">
    <h4 className="font-bold">{title} <span className="text-xs font-normal">{table.range.start} – {table.range.end}</span></h4>
    <p className="text-xs font-semibold">Overall compliance {display(table.rows.at(-1)?.values?.percent, 'percent')}</p>
    {!!table.pending && <p className="text-xs text-amber-800 dark:text-amber-300">{table.pending} pending site-weeks excluded from scoring.</p>}
    {table.rows.some(row => !row.values) && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">Checklist data is unavailable for one or more locations.</p>}
    <CompactTable title={title} primary="Location" headings={headings} rows={table.rows} cells={({ values }) => [
      values?.complete, values?.total, values?.incomplete, values?.percent,
      ...names.map((_, i) => values?.counts[i]), values?.missing,
      ...names.map((_, i) => values?.total ? values.counts[i] / values.total : null),
    ].map((value, index) => {
      const percentage = index > 4 + names.length
      const tone = percentage ? pctTone(value) : index === 4 + names.length && value > 0
        ? 'bg-red-100 text-red-950 dark:bg-red-950 dark:text-red-100' : ''
      return <td key={headings[index]} data-report-number className={tone}>
        {index === 3 ? complianceBar(value) : display(value, percentage ? 'percent' : 'count')}
      </td>
    })} />
  </section>
}

export function MarketReportInformation() {
  return <ReportInformation>
    <p>Retail Washes subtracts member redemptions from matching POS vehicle counts. Member Penetration uses those same counts. DRB opportunities, conversion, and Retail Premium % are unavailable pending denominator reconciliation. Mixed definitions have no subtotal. Wash Revenue combines verified retail and member revenue. Plan comparison uses the same period’s verified total revenue and daily revenue plan.</p>
    <p>Active Members uses the period’s ending balance. Members Growth % uses verified MTD balances. Net New Daily Members averages the established Daily Log net count over the full period, with the subtotal weighted by site-days.</p>
    <p>Checklist tables use the meeting’s first reporting period. Historical weeks use completion rules in effect at the time. Timed weeks require on-time submissions, and unscored pending weeks stay outside the totals.</p>
  </ReportInformation>
}
