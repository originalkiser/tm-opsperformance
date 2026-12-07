import { useEffect, useState } from 'react'
import { shiftDate } from '../utils/budgetRevenue'
import { addScores, percent, score } from './areaManagerComplianceScoring'
import AreaComplianceHistory from './AreaComplianceHistory'
import { exportCsv, exportXlsx } from '../utils/exportTable'
import { control, frequencies, readCompliance, statuses, timeLabel, today } from './areaManagerCompliance'

const labels = { signed: 'Submitted', late: 'Submitted late', pending: 'Pending', draft: 'Draft overdue', missing: 'Missing' }
const statusOf = row => row.submitted_at ? Date.parse(row.submitted_at) > Date.parse(row.due_at) ? 'late' : 'signed'
  : row.pending ? 'pending' : row.review_id ? 'draft' : 'missing'

const columns = [
  'Area Manager', 'Market', 'Frequency', 'Period start', 'Status', 'Reviewed', 'Expected', 'Compliance',
  'Due', 'Completed', 'Submitted', 'Question', 'Response', 'Response recorded', 'Details', 'Location', 'Follow-up', 'Resolution', 'Resolved',
].map(label => ({ label, width: ['Details', 'Resolution', 'Question'].includes(label) ? 44 : 22 }))

// Spreadsheet applications may evaluate CSV cells beginning with these characters.
const safeCell = value => typeof value === 'string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value

export default function AreaComplianceReport({ directory }) {
  const [cadence, setCadence] = useState('daily')
  const [from, setFrom] = useState(() => shiftDate(today(), -6))
  const [through, setThrough] = useState(() => today())
  const [market, setMarket] = useState('')
  const [account, setAccount] = useState('')
  const [status, setStatus] = useState('all')
  const [result, setResult] = useState(null)
  const [exportError, setExportError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [open, setOpen] = useState({})
  const key = [cadence, from, through, market, account, refresh].join('/')
  const valid = from && through && through >= from && through <= shiftDate(from, 91)
  const settled = result?.key === key ? result : null
  const rows = settled?.rows?.filter(row => status === 'all' || statusOf(row) === status) || []
  const totals = addScores(rows)
  const accounts = [...new Map(directory.assignments.map(row => [row.account_id, row.name])).entries()]
  const markets = [...new Set(directory.assignments.map(row => row.market))].sort()

  useEffect(() => {
    if (!valid) return
    let active = true
    readCompliance({ mode: 'report', cadence, from, through, market: market || null, account: account || null })
      .then(rows => { if (active) setResult({ key, rows }) })
      .catch(error => { if (active) setResult({ key, error: error.message }) })
    return () => { active = false }
  }, [key, valid])

  function exportRows() {
    return rows.flatMap(row => {
      const value = score(row)
      return row.questions.flatMap(question => {
        const answer = row.answers?.[question.id]
        const actions = row.actions.filter(item => item.question_id === question.id)
        return (actions.length ? actions : [null]).map(action => [
          row.name, row.market, frequencies[cadence], row.first_day, labels[statusOf(row)], value.credited,
          value.expected, percent(value), row.due_at, row.completed_at, row.submitted_at, question.text,
          statuses[answer?.status], answer?.answered_at, action?.details || answer?.details, action?.location, action?.follow_up_on,
          action?.resolution, action?.resolved_at,
        ])
      })
    })
  }

  async function download(excel) {
    setBusy(true)
    setExportError('')
    const data = { filename: `am-compliance-${cadence}-${from}-${through}`, columns, rows: exportRows(),
      totalsRow: ['Totals', '', frequencies[cadence], '', '', totals.credited, totals.expected, percent(totals)] }
    try {
      if (excel) await exportXlsx({ ...data, title: 'Area Manager Compliance', subtitle: `${from} to ${through}` })
      else exportCsv({ ...data, rows: data.rows.map(row => row.map(safeCell)) })
    } catch (error) { setExportError(error.message) } finally { setBusy(false) }
  }

  const groups = [...new Set(rows.map(row => row.account_id + '/' + row.market))].map(group => {
    const periods = rows.filter(row => row.account_id + '/' + row.market === group)
    return { group, periods, score: addScores(periods) }
  })

  return <div className="space-y-3">
    <details open className="rounded border border-slate-300 p-3">
      <summary className="cursor-pointer font-bold">Dates and filters</summary>
      <div className="flex flex-wrap items-end gap-3 pt-2">
        <label className="flex flex-col gap-1">Reporting frequency
          <select className={control} value={cadence} onChange={event => setCadence(event.target.value)}>
            {Object.entries(frequencies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">From
          <input className={control} type="date" value={from} onChange={event => setFrom(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1">Through
          <input className={control} type="date" value={through} onChange={event => setThrough(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1">Market
          <select className={control} value={market} onChange={event => setMarket(event.target.value)}>
            <option value="">All visible markets</option>
            {markets.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Area Manager
          <select className={control} value={account} onChange={event => setAccount(event.target.value)}>
            <option value="">All visible accounts</option>
            {accounts.map(([id, name]) => <option key={id} value={id}>{name || 'Account'}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Status
          <select className={control} value={status} onChange={event => setStatus(event.target.value)}>
            <option value="all">All statuses</option>
            {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <button className={control} onClick={() => setRefresh(value => value + 1)}>Reload</button>
      </div>
    </details>
    <details>
      <summary className="cursor-pointer font-semibold">Report Information</summary>
      <p>Compliance counts verified responsibilities in signed submissions, divided by expected responsibilities. A documented Action Required response earns credit. Signed N/A responses and pending periods are excluded. Overdue unsigned periods earn zero. Late signed submissions are identified separately. Date filters include any reporting period they overlap.</p>
    </details>
    <div className="flex flex-wrap gap-2">
      <button className={control} disabled={!rows.length || busy} onClick={() => download(false)}>Export CSV</button>
      <button className={control} disabled={!rows.length || busy} onClick={() => download(true)}>Export Excel</button>
      <button className={control} disabled={!groups.length} onClick={() => setOpen(Object.fromEntries(groups.map(({ group }) => [group, true])))}>Expand All</button>
      <button className={control} disabled={!groups.length} onClick={() => setOpen({})}>Collapse All</button>
    </div>
    {!valid && <p role="alert">Choose a date range of up to 92 days.</p>}
    {valid && !settled && <p role="status">Loading compliance report…</p>}
    {settled?.error && <p role="alert">{settled.error}</p>}
    {exportError && <p role="alert">{exportError}</p>}
    {settled?.rows && !rows.length && <p>No Area Manager Compliance periods match these filters.</p>}
    {rows.length > 0 && <p className="font-semibold">{frequencies[cadence]} compliance {percent(totals)} · {totals.credited} of {totals.expected} responsibilities credited</p>}
    {groups.map(({ group, periods, score: summary }) => <details className="rounded border border-slate-300 p-3"
      key={group} open={!!open[group]} onToggle={event => {
        const expanded = event.currentTarget.open
        setOpen(previous => Boolean(previous[group]) === expanded ? previous : { ...previous, [group]: expanded })
      }}>
      <summary className="cursor-pointer font-semibold">{periods[0].name || 'Area Manager'} · {periods[0].market} · {percent(summary)}</summary>
      {periods.map(row => <details key={row.id + '/' + row.first_day} className="border-t p-2">
        <summary className="cursor-pointer">{row.first_day} · {labels[statusOf(row)]} · {percent(score(row))}</summary>
        <p className="text-sm">Due {timeLabel(row.due_at, row.timezone)} · Completed {timeLabel(row.completed_at, row.timezone)} · Submitted {timeLabel(row.submitted_at, row.timezone)}</p>
        <ul className="divide-y">{row.questions.map(question => {
          const answer = row.answers?.[question.id]
          const actions = row.actions.filter(item => item.question_id === question.id)
          return <li key={question.id} className="py-2">
            <p>{question.text} <strong>· {statuses[answer?.status] || 'Unanswered'}</strong></p>
            {answer?.details && <p>{answer.details}</p>}
            {actions.map(action => <div key={action.id} className="pl-3">
              <p>{action.details}</p>
              <p>{action.location} · Follow up {action.follow_up_on} · {action.resolved_at ? `Resolved: ${action.resolution}` : 'Open'}</p>
            </div>)}
          </li>
        })}</ul>
        {row.review_id && <AreaComplianceHistory assignment={row.id} cadence={cadence} period={row.first_day}
          timezone={row.timezone} questions={row.questions} revision={row.revision} />}
      </details>)}
    </details>)}
  </div>
}
