import { InteractiveReportTable } from '../components/ReportTableLayout'
import { Fragment, useState } from 'react'
import { complianceStatusLabels } from '../utils/checklistCompliance.js'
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

function CompactTable({ title, primary, headings, rows, cells, location, details, layoutId, sortValues }) {
  const renderRow = row => <Fragment key={row.label}><tr className={rowStyle(row)}>
    <th scope="row" data-report-key>{location ? location(row) : row.label}</th>
    {cells(row)}
  </tr>{details?.(row)}</Fragment>
  if (layoutId) return <InteractiveReportTable id={layoutId} label={title} className="text-left"
    rows={rows.filter(row => !row.total)} renderRow={renderRow} footer={rows.filter(row => row.total).map(renderRow)}
    defaultSort={{ col: 'original', dir: 'asc' }}
    columns={[
      { key: 'location', label: primary, type: 'text', reportKey: true, value: row => row.label },
      ...headings.map((label, index) => ({ key: label, label, type: 'number', value: row => sortValues(row)[index] })),
    ]} />
  return <div role="region" aria-label={title} tabIndex={0} className="report-table-scroll rounded-md border border-slate-200 dark:border-tm-dark-border">
    <table className="report-table text-left">
      <thead><tr>
        <th scope="col" data-report-key>{primary}</th>
        {headings.map(label => <th key={label} scope="col" data-report-number>{label}</th>)}
      </tr></thead>
      <tbody>{rows.map(renderRow)}</tbody>
    </table>
  </div>
}

export function MarketPerformance({ period, interactive }) {
  const [location, setLocation] = useState('')
  const [metric, setMetric] = useState('')
  const filterable = interactive && !!period.dataThrough
  const columns = filterable && metric ? marketColumns.filter(([key]) => key === metric) : marketColumns
  const rows = filterable && location ? period.rows.filter(row => row.label === location && !row.total) : period.rows
  return <section className="space-y-1">
    <h4 className="font-bold">{period.label} <span className="text-xs font-normal">{period.start} – {period.end}</span></h4>
    {period.dataThrough && <p className="text-sm">Data through {period.dataThrough} · Official DVT</p>}
    {filterable && <div className="flex flex-wrap gap-3 text-sm">
      <label>Location <select className="rounded border px-2 py-1" value={location} onChange={event => setLocation(event.target.value)}>
        <option value="">All locations</option>{period.rows.filter(row => !row.total).map(row => <option key={row.label}>{row.label}</option>)}
      </select></label>
      <label>Metric <select className="rounded border px-2 py-1" value={metric} onChange={event => setMetric(event.target.value)}>
        <option value="">All metrics</option>{marketColumns.map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>}
    {period.warnings.map(warning => <p key={warning} role="status" className="text-xs text-amber-800 dark:text-amber-300">{warning}</p>)}
    {period.rows.some(row => row.partial?.length) && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">* Available data only. One or more site-days are missing for the marked metric.</p>}
    {period.rows.some(row => row.provisional) && <p className="text-xs text-amber-800 dark:text-amber-300">Includes provisional financial data. Affected locations are marked below.</p>}
    {!!period.rows.length && <CompactTable title={period.label + ' market performance'} primary="Site # - City"
      headings={columns.map(([, label]) => label)} rows={rows}
      layoutId={interactive ? `draft-market-performance-${period.label}${metric ? '-' + metric : ''}` : undefined}
      sortValues={row => columns.map(([key]) => row.values[key])}
      location={row => <>{row.label}{row.provisional && <span className="block text-xs font-normal">Provisional</span>}</>}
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

export function MarketCompliance({ table, interactive }) {
  const [expanded, setExpanded] = useState({})
  const expandable = table.rows.filter(row => row.details?.length)
  const daily = table.cadence === 'daily'
  const title = table.title ?? (daily ? 'Daily Checklist Compliance' : 'Weekly Checklist Compliance')
  const unit = daily ? 'days' : 'weeks'
  const names = daily ? ['Opening', 'Mid-Day', 'Closing'] : ['Weekly Administrative', 'Weekly PM']
  const progressHeadings = [
    'Expected checklists', 'Manager Administrative completed', 'PM completed',
    'Total completed', 'Pending', 'Overdue',
  ]
  const headings = table.progress ? progressHeadings : [
    `Full ${unit}`, `Expected ${unit}`, `Incomplete ${unit}`, 'Compliance %',
    ...names.map(name => `${name} completed`), 'Missing checklists', ...names.map(name => `${name} %`),
  ]
  const sortValues = ({ values }) => table.progress
    ? [values?.expected, values?.counts[0], values?.counts[1], values?.completed, values?.pending, values?.overdue]
    : [values?.complete, values?.total, values?.incomplete, values?.percent,
      ...names.map((_, i) => values?.counts[i]), values?.missing,
      ...names.map((_, i) => values?.total ? values.counts[i] / values.total : null),
    ]
  return <section className="space-y-1">
    <h4 className="font-bold">{title} <span className="text-xs font-normal">{table.range.start} – {table.range.end}</span></h4>
    {table.progress
      ? <p className="text-xs">Dates follow the checklist cycle. Pending requirements are due by Monday at 11:59 p.m. local time.</p>
      : <p className="text-xs font-semibold">Overall compliance {display(table.rows.at(-1)?.values?.percent, 'percent')}</p>}
    {!table.progress && !!table.pending && <p className="text-xs text-amber-800 dark:text-amber-300">{table.pending} pending site-weeks excluded from scoring.</p>}
    {table.rows.some(row => !row.values) && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">Checklist data is unavailable for one or more locations.</p>}
    {!!expandable.length && <div className="flex gap-2">
      <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => setExpanded(Object.fromEntries(expandable.map(row => [row.label, true])))}>Expand All</button>
      <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => setExpanded({})}>Collapse All</button>
    </div>}
    <CompactTable title={title} primary="Location" headings={headings} rows={table.rows}
      layoutId={interactive ? `draft-market-compliance-${title}${table.progress ? '-completion' : ''}` : undefined}
      sortValues={sortValues}
      location={row => row.details?.length ? <button type="button" aria-expanded={!!expanded[row.label]}
        className="text-left font-semibold" onClick={() => setExpanded(previous => ({ ...previous, [row.label]: !previous[row.label] }))}>
        <span aria-hidden="true">{expanded[row.label] ? '▾ ' : '▸ '}</span>{row.label}
      </button> : row.label}
      details={row => expanded[row.label] && <tr><td colSpan={headings.length + 1}>
        <ul aria-label={row.label + ' completion details'} className="space-y-1 whitespace-normal py-1">
          {row.details.map(detail => <li key={detail.period} className="flex flex-wrap gap-x-3 gap-y-1 border-b py-1 text-xs dark:border-tm-dark-border">
            <strong>{detail.period}{!daily && ` – ${detail.dueDate || detail.end}`}</strong>
            {detail.cells.map(cell => {
              const status = cell.displayStatus || cell.status
              const tone = (table.progress ? cell.status === 'submitted' : ['submitted','submitted_on_time'].includes(status)) ? pctTone(1)
                : status === 'overdue' ? pctTone(0)
                : !daily && ['missing','draft','pending', ...(table.progress ? ['future', 'discarding'] : [])].includes(status) ? pctTone(0.5) : ''
              return <span key={cell.key} className={tone}>{cell.label}: {complianceStatusLabels[status]}</span>
            })}
          </li>)}
        </ul>
      </td></tr>}
      cells={row => sortValues(row).map((value, index) => {
      if (table.progress) {
        const tone = value > 0 && index > 0 ? pctTone(index === 5 ? 0 : index === 4 ? 0.5 : 1) : ''
        return <td key={headings[index]} data-report-number className={tone}>{display(value)}</td>
      }
      const percentage = index > 4 + names.length
      const tone = percentage ? pctTone(value) : index === 4 + names.length && value > 0
        ? 'bg-red-100 text-red-950 dark:bg-red-950 dark:text-red-100' : ''
      return <td key={headings[index]} data-report-number className={tone}>
        {index === 3 ? complianceBar(value) : display(value, percentage ? 'percent' : 'count')}
      </td>
    })} />
  </section>
}

export function MarketReportInformation({ revised = false, friday = false }) {
  return <ReportInformation>
    {revised ? <>
    <p>Retail Washes and Member Penetration use matching wash coverage. Wash Revenue uses Site Performance total revenue. Plan variance compares actuals with targets for matching dates. An asterisk marks available totals with partial coverage.</p>
    <p>Member Growth % and Net New Daily Members use active membership balances. {friday ? 'Friday reporting uses completed Official DVT dates.' : 'Earlier snapshots can include provisional financials.'}</p>
    <p>Expand a location for checklist and morning entry details. Weekly compliance follows the checklist deadlines in effect at the time.</p>
    </> : <>
    <p>Retail Washes is total washes less member washes on matching POS dates. Member Penetration uses the same wash counts. Wash Revenue combines verified retail and member revenue. Plan comparison uses the same period’s verified total revenue and daily revenue plan.</p>
    <p>Active Members uses the period’s ending balance. Members Growth % uses verified MTD balances. Net New Daily Members averages the established Daily Log net count over the full period, with the subtotal weighted by site-days.</p>
    <p>Checklist tables use the meeting’s first reporting period. Historical weeks use completion rules in effect at the time. Timed weeks require on-time submissions, and unscored pending weeks stay outside the totals.</p>
    </>}
  </ReportInformation>
}
